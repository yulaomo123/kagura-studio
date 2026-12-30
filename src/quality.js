/* ==================== Kagura Studio v3.0 · 质检 / 自主打磨 / 制作过程录制 ==================== */
/* 本文件拼在 app.js 之后、同一个 IIFE 内，直接复用音频引擎与 state */

/* ---------- 基础工具 ---------- */
const dbfs = x => 20 * Math.log10(Math.max(1e-9, x));
const r2 = x => Math.round(x * 100) / 100;
const PC_MAJ = [6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88];
const PC_MIN = [6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17];
const NOTE_CN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];

function fftRadix(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; const u = im[i]; im[i] = im[j]; im[j] = u; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let lr = 1, li = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * lr - im[i + j + len / 2] * li;
        const vi = re[i + j + len / 2] * li + im[i + j + len / 2] * lr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const nr = lr * wr - li * wi; li = lr * wi + li * wr; lr = nr;
      }
    }
  }
}
function encodeMonoWavB64(f32, sr) {
  const bytes = 44 + f32.length * 2, ab = new ArrayBuffer(bytes), v = new DataView(ab);
  const wr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); v.setUint32(4, bytes - 8, true); wr(8, 'WAVE'); wr(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  wr(36, 'data'); v.setUint32(40, f32.length * 2, true);
  let o = 44;
  for (let i = 0; i < f32.length; i++) { const s = clamp(f32[i], -1, 1); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return toBase64(new Uint8Array(ab));
}
function downsampleMono(buf, sr = 11025) {
  const step = buf.sampleRate / sr, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const n = Math.floor(buf.length / step), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * step), b = Math.min(L.length, Math.floor((i + 1) * step));
    let s = 0; for (let j = a; j < b; j++) s += (L[j] + R[j]) * 0.5;
    out[i] = b > a ? s / (b - a) : 0;
  }
  return out;
}

/* ---------- 音频指标与工程规则分析 ---------- */
function noteEvents(proj) {
  const list = [];
  proj.tracks.forEach(t => {
    if (t.type === 'drums' || t.type === 'audio' || !Array.isArray(t.steps)) return;
    t.steps.forEach((ev, s) => {
      if (!ev) return;
      (Array.isArray(ev.n) ? ev.n : [ev.n]).forEach(m => {
        if (typeof m === 'number' && m >= 24 && m <= 96) list.push({ track: t.id, inst: t.instId, step: s, len: ev.l || 2, m, v: ev.v || .8 });
      });
    });
  });
  return list;
}
function inferKey(notes) {
  if (!notes.length) return { tonic: 9, mode: 'min', inKeyRatio: 1, outNotes: [] };
  const hist = new Array(12).fill(0);
  notes.forEach(n => hist[((n.m % 12) + 12) % 12] += 1);
  let best = { score: -1e9, tonic: 0, mode: 'maj' };
  for (let t = 0; t < 12; t++) for (const [mode, tpl] of [['maj', PC_MAJ], ['min', PC_MIN]]) {
    let s = 0; for (let pc = 0; pc < 12; pc++) s += hist[(t + pc) % 12] * tpl[pc];
    if (s > best.score) best = { score: s, tonic: t, mode };
  }
  const scale = best.mode === 'maj' ? [0,2,4,5,7,9,11] : [0,2,3,5,7,8,10];
  const outNotes = notes.filter(n => !scale.includes(((n.m - best.tonic) % 12 + 12) % 12));
  return { tonic: best.tonic, mode: best.mode, inKeyRatio: 1 - outNotes.length / notes.length, outNotes };
}
function analyzeBuffer(buf, proj) {
  const sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const N = 1024, win = new Float32Array(N), re = new Float32Array(N), im = new Float32Array(N);
  const bands = [['sub',20,60],['bass',60,200],['lowMid',200,500],['mid',500,2000],['highMid',2000,6000],['air',6000,Math.min(11000,sr/2)]];
  const energy = { sub:0,bass:0,lowMid:0,mid:0,highMid:0,air:0 };
  let peak = 0, sum2 = 0, sumL2 = 0, sumR2 = 0, sumLR = 0, clipSamples = 0, dc = 0;
  for (let i = 0; i < L.length; i++) {
    const l = L[i], r = R[i], m = (l + r) * 0.5;
    const a = Math.max(Math.abs(l), Math.abs(r));
    if (a > peak) peak = a;
    if (a >= 0.999) clipSamples++;
    sum2 += m * m; sumL2 += l * l; sumR2 += r * r; sumLR += l * r; dc += m;
  }
  const nS = L.length, rms = Math.sqrt(sum2 / nS);
  const corr = sumL2 > 0 && sumR2 > 0 ? sumLR / Math.sqrt(sumL2 * sumR2) : 1;
  const width = clamp(1 - corr, 0, 2);
  let windows = 0;
  for (let start = 0; start + N <= L.length; start += N) {
    let wsum = 0;
    for (let i = 0; i < N; i++) { win[i] = (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1))) * ((L[start + i] + R[start + i]) * 0.5); wsum += win[i]; }
    for (let i = 0; i < N; i++) { re[i] = win[i]; im[i] = 0; }
    fftRadix(re, im);
    for (const [name, f0, f1] of bands) {
      const k0 = Math.max(1, Math.floor(f0 * N / sr)), k1 = Math.min(N / 2 - 1, Math.ceil(f1 * N / sr));
      let e = 0; for (let k = k0; k <= k1; k++) e += re[k] * re[k] + im[k] * im[k];
      energy[name] += e; // 按整段频带总能量计权，避免窄带(如 sub 3 个 bin)被平均放大
    }
    windows++;
  }
  let tot = 0; Object.keys(energy).forEach(k => { energy[k] /= Math.max(1, windows); tot += energy[k]; });
  const share = {}; Object.keys(energy).forEach(k => share[k] = energy[k] / Math.max(1e-12, tot));
  const bars = proj.bars || 4, loops = S().loop ? 2 : 1;
  const secDur = 60 / proj.bpm * 4, barDur = secDur * loops / bars;
  const barRms = [];
  for (let b = 0; b < bars; b++) {
    const a = Math.floor(b * barDur * sr), z = Math.min(L.length, Math.floor((b + 1) * barDur * sr));
    let s = 0; for (let i = a; i < z; i++) { const m = (L[i] + R[i]) * 0.5; s += m * m; }
    barRms.push(dbfs(Math.sqrt(s / Math.max(1, z - a))));
  }
  const avgBar = barRms.reduce((a, b) => a + b, 0) / Math.max(1, barRms.length);
  const barStd = Math.sqrt(barRms.reduce((a, b) => a + (b - avgBar) ** 2, 0) / Math.max(1, barRms.length));
  const barRange = Math.max(...barRms) - Math.min(...barRms);
  const peakDb = dbfs(peak), rmsDb = dbfs(rms);
  return { peakDb: r2(peakDb), rmsDb: r2(rmsDb), crest: r2(peakDb - rmsDb), clipSamples,
    dcOffset: r2(dc / nS), width: r2(width), share: Object.fromEntries(Object.entries(share).map(([k, v]) => [k, r2(v)])),
    barRms: barRms.map(r2), barStd: r2(barStd), barRange: r2(barRange), duration: r2(L.length / sr) };
}

function diagnose(metrics, proj) {
  const issues = [];
  const add = (code, sev, cat, title, detail, fix) => issues.push({ code, sev, cat, title, detail, fix });
  const sh = metrics.share, low = sh.sub + sh.bass, high = sh.highMid + sh.air;
  if (metrics.clipSamples > 0) add('clip','P0','动态','导出存在削波', `共 ${metrics.clipSamples} 个样本触顶`, '自动回收总音量并 tightening 限幅余量');
  if (metrics.peakDb > -0.35 || metrics.rmsDb > -7.5) add('too_loud','P1','响度','整体过响、动态余量不足', `峰值 ${metrics.peakDb} dBFS / RMS ${metrics.rmsDb} dBFS`, '按目标响度回收总音量');
  if (metrics.rmsDb < -17.5) add('too_quiet','P1','响度','整体偏轻', `RMS ${metrics.rmsDb} dBFS`, '提升总音量至广播级约 -11.5 dBFS');
  if (low > .56 && low / Math.max(.01, sh.mid + sh.highMid + sh.air) > 1.35)
    add('low_buildup','P1','频段','低频堆积、混音发闷', `低频占比 ${Math.round(low*100)}%（中高频 ${Math.round((1-low)*100)}%）`, '非低音轨加高通、贝斯收中低频');
  if (sh.lowMid > .27 || sh.lowMid / Math.max(.01, sh.mid) > 1.25)
    add('mud','P1','频段','中低频浑浊、声部糊在一起', `200–500Hz 占 ${Math.round(sh.lowMid*100)}%`, '和声轨降中频并加高通，清理发送混响');
  if (high > .36) add('harsh','P2','频段','高频偏刺耳', `2kHz 以上占 ${Math.round(high*100)}%`, '母带高频微收、降低旋律轨高频推量');
  if (metrics.width < .14) add('narrow','P2','声场','立体声偏窄、层次贴在一起', `声场宽度 ${metrics.width}`, '按声部分配声像并微展宽 M/S');
  if (metrics.barRange < 2.2 || metrics.barStd < .85) add('flat_dynamic','P1','层次','段落起伏平淡、全程同一能量', `小节 RMS 极差 ${metrics.barRange} dB`, '启用 4 小节动态曲线，做出起承转合');
  if (metrics.crest > 18) add('harsh_crest','P2','动态','瞬态过冲、听感发冲', `波峰因数 ${metrics.crest} dB`, '收紧分组总线压缩');
  if (metrics.crest < 6) add('squashed','P2','动态','动态被压扁', `波峰因数 ${metrics.crest} dB`, '适度回升总音量与动态空间');

  const ev = noteEvents(proj), key = inferKey(ev);
  if (key.inKeyRatio < .88 && ev.length >= 8) add('out_of_key','P1','和声','存在明显调外音', `最佳调性 ${NOTE_CN[key.tonic]} ${key.mode === 'maj' ? '大调' : '小调'}，调内率 ${Math.round(key.inKeyRatio*100)}%`, '把冲突音吸附到最近调内音');
  // 同格和声碰撞
  const T = (proj.bars || 4) * 16;
  const activeAt = new Array(T).fill(null).map(() => []);
  ev.forEach(n => { for (let k = 0; k < n.len && n.step + k < activeAt.length; k++) activeAt[n.step + k].push(n); });
  let clash = 0;
  activeAt.forEach(list => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const d = Math.abs(a.m - b.m);
      if (d === 1 || d === 13) clash++; // 实际音高差 1 半音 / 小九度才是刺耳摩擦；大七度(11)不算冲突
    }
  });
  if (clash >= 3) add('harmonic_clash','P1','和声','声部出现密集小二度碰撞', `检测到 ${clash} 处半音邻接`, '将冲突声部吸附到调内三度/五度');
  // 节奏：同格底鼓密度 / kick-bass 同步
  let kickSteps = 0, kickBass = 0, drumClash = 0, denseSteps = 0;
  for (let s = 0; s < T; s++) {
    let kick = 0, drumHits = 0;
    proj.tracks.forEach(t => {
      if (t.type === 'drums' && t.steps && t.steps[s]) {
        const ns = Array.isArray(t.steps[s].n) ? t.steps[s].n : [t.steps[s].n];
        if (ns.includes(0)) kick++;
        if (ns.length > 1) drumClash++;
        drumHits += ns.length;
      }
    });
    if (kick) kickSteps++;
    const bassNotes = activeAt[s].filter(n => n.inst === 'bass' || n.inst === 'sub');
    if (kick && bassNotes.length) kickBass++;
    if (drumHits >= 4) denseSteps++;
  }
  if (kickBass >= 2 && !proj.sidechain) add('kick_bass','P1','节奏','底鼓与贝斯低频正面相撞', `${kickBass} 个步进同时触发且未开闪避`, '开启底鼓触发的贝斯/和声闪避');
  if (drumClash >= 3) add('drum_clash','P2','节奏','同格堆叠过多鼓件', `${drumClash} 处同格多鼓`, '按拍点疏密精简重叠鼓件');
  if (denseSteps >= 4) add('over_dense','P2','节奏','节奏过密、缺少呼吸感', `${denseSteps} 个步进同时触发 4 件以上鼓`, '稀疏化弱拍鼓点');
  // 层次：声像与轨道角色
  const panned = proj.tracks.filter(t => Math.abs(t.pan || 0) >= 8).length;
  if (proj.tracks.length >= 4 && panned <= 1) add('no_stereo_role','P2','层次','多轨挤在中央、缺少声部分离', `只有 ${panned} 条轨做了声像安排`, '按乐器角色分配左右声像');
  const hpfCount = proj.tracks.filter(t => (t.fx && t.fx.hpf || 0) >= 80).length;
  if (proj.tracks.length >= 4 && hpfCount === 0) add('no_hpf','P2','层次','未针对角色配置额外高通', '仅使用引擎基础高通，缺少逐轨低频分工', '给非低音轨加 140Hz 以上角色高通');
  const arr = proj.arrangement || [];
  if (proj.tracks.length >= 4 && (arr.length !== proj.bars || arr.every(x => Math.abs(x - 1) < .01)))
    add('no_arrangement','P2','层次','缺少段落强弱设计', '4 小节能量恒定，听感像循环片段', '加入起承转合的段落动态曲线');
  // 旋律轮廓
  const melodic = ev.filter(n => n.inst !== 'bass' && n.inst !== 'sub');
  if (melodic.length >= 8) {
    const ms = melodic.map(n => n.m), mean = ms.reduce((a,b)=>a+b,0)/ms.length;
    const sd = Math.sqrt(ms.reduce((a,b)=>a+(b-mean)**2,0)/ms.length);
    const uniq = new Set(ms).size / ms.length;
    if (sd < 2.1 && uniq < .45) add('flat_melody','P2','旋律','旋律音高变化少、略显机械', `音高标准差 ${r2(sd)} 半音，重复率 ${Math.round((1-uniq)*100)}%`, '开启人性化微力度/时值并适当扩展音区');
  }
  return { issues, key: { tonic: key.tonic, mode: key.mode, inKeyRatio: r2(key.inKeyRatio) } };
}

function scoreOf(metrics, diagRes, proj) {
  const sh = metrics.share, issues = diagRes.issues;
  const penalty = (code, amount) => issues.some(i => i.code === code) ? amount : 0;
  const clampScore = v => Math.round(clamp(v, 20, 99));
  const targetRms = -11.5, rmsErr = Math.abs(metrics.rmsDb - targetRms);
  const mix = clampScore(100 - rmsErr * 2.8 - Math.abs(metrics.peakDb + .9) * 3 - penalty('clip',22) - penalty('low_buildup',9) - penalty('too_loud',7) - penalty('too_quiet',9) - penalty('squashed',5) - penalty('harsh_crest',4));
  // 频段目标按「整段频带总能量」口径校准：真实混音 2kHz 以上瞬态天然只占 6–10%
  const tone = clampScore(96 - Math.abs(sh.lowMid - .15) * 110 - Math.abs(sh.mid - .27) * 70 - Math.abs(sh.highMid + sh.air - .095) * 120 - penalty('mud',10) - penalty('harsh',8) - penalty('narrow',6));
  const depth = clampScore(76 + Math.min(12, metrics.width * 24) + Math.min(10, metrics.barStd * 4.5) + (proj.tracks.filter(t => (t.fx && t.fx.hpf || 0) >= 80).length * 2) - penalty('flat_dynamic',14) - penalty('no_stereo_role',7) - penalty('no_hpf',5) - penalty('no_arrangement',5));
  const rhythm = clampScore(94 - penalty('kick_bass',12) - penalty('drum_clash',7) - penalty('over_dense',6) + (proj.humanize > 0 ? 3 : -3) + (proj.sidechain ? 4 : 0));
  const harmony = clampScore(50 + diagRes.key.inKeyRatio * 48 - penalty('out_of_key',10) - penalty('harmonic_clash',12));
  const melody = clampScore(88 - penalty('flat_melody',16) + (proj.arrangement && proj.arrangement.some(x => x > 1.05) ? 5 : 0));
  const total = Math.round(mix * .22 + tone * .18 + depth * .18 + rhythm * .16 + harmony * .14 + melody * .12);
  return { total, mix, tone, depth, rhythm, harmony, melody };
}

async function analyzeProject(proj, label) {
  const buf = await renderOffline(proj, { rate: 22050 });
  const metrics = analyzeBuffer(buf, proj);
  const diagRes = diagnose(metrics, proj);
  const score = scoreOf(metrics, diagRes, proj);
  return { label, time: Date.now(), metrics, issues: diagRes.issues, key: diagRes.key, score, buffer: buf, masterTrim: lastOfflineTrim };
}

/* ---------- 自主修复策略 ---------- */
function nearestInScale(m, tonic, mode) {
  const scale = mode === 'maj' ? [0,2,4,5,7,9,11] : [0,2,3,5,7,8,10];
  let best = m, bd = 99;
  for (let o = -12; o <= 12; o++) {
    const c = m + o;
    if (c < 24 || c > 96) continue;
    if (scale.includes(((c - tonic) % 12 + 12) % 12)) { const d = Math.abs(c - m); if (d < bd) { bd = d; best = c; } }
  }
  return best;
}
function fixHarmonyClashes(proj) {
  const T = (proj.bars || 4) * 16, active = new Array(T).fill(0).map(() => []);
  proj.tracks.forEach(t => {
    if (!Array.isArray(t.steps) || t.type === 'drums' || t.type === 'audio') return;
    t.steps.forEach((ev, s) => {
      if (!ev) return;
      (Array.isArray(ev.n) ? ev.n : [ev.n]).forEach(m => {
        if (typeof m !== 'number') return;
        for (let k = 0; k < (ev.l || 2) && s + k < T; k++) active[s + k].push({ t, m, s, ev, chord: Array.isArray(ev.n) });
      });
    });
  });
  const touched = new Set(); let changed = 0;
  const moveCost = x => (x.chord ? 1 : 2) - ((x.t.instId === 'bass' || x.t.instId === 'sub') ? 3 : 0);
  active.forEach(list => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j], d = Math.abs(a.m - b.m);
      if (d !== 1 && d !== 13) continue;
      const cand = moveCost(a) >= moveCost(b) ? a : b;
      const key = cand.s + ':' + cand.t.id + ':' + cand.m;
      if (touched.has(key)) continue;
      // 只做最小移动：小二度拉开成三度/四度，小九度收敛成纯八度或七度
      const delta = d === 1 ? (cand.m > b.m || cand.m > a.m ? 2 : -2) : (cand.m > (cand === a ? b.m : a.m) ? -1 : 1);
      const nm = clamp(cand.m + delta, 24, 96);
      if (Array.isArray(cand.ev.n)) cand.ev.n = cand.ev.n.map(v => v === cand.m ? nm : v);
      else cand.ev.n = nm;
      touched.add(key); changed++;
    }
  });
  return changed;
}
function applyDiagnosis(rep, proj) {
  const fixes = [];
  const fx = t => { t.fx = fxDef(t.fx); return t.fx; };
  const roleOf = t => trackGroup(t);
  const codes = new Set(rep.issues.map(i => i.code));
  const setMaster = (val, why) => { const before = proj.masterVol; proj.masterVol = clamp(Math.round(val), 35, 100); if (before !== proj.masterVol) fixes.push({ code:'master_vol', target:'总音量', before: before + '%', after: proj.masterVol + '%', reason: why }); };
  // 1) 响度 / 削波
  if (codes.has('clip') || codes.has('too_loud')) {
    const d = rep.metrics.rmsDb > -11.5 ? (rep.metrics.rmsDb + 11.5) : (rep.metrics.peakDb + 1.2);
    setMaster(proj.masterVol - Math.max(3, d * 1.5), '回收响度，留出安全峰值余量');
  } else if (codes.has('too_quiet')) {
    setMaster(proj.masterVol + Math.min(18, (-11.5 - rep.metrics.rmsDb) * 1.4), '提升到目标 RMS -11.5 dBFS');
  }
  // 1.5) 母带频谱倾斜：用母带三段 EQ 扶正整体频段平衡
  proj.masterEQ = Object.assign({ low:-3, mid:2, high:4 }, proj.masterEQ || {});
  const meqBefore = JSON.stringify(proj.masterEQ);
  if (codes.has('low_buildup')) { proj.masterEQ.low = Math.min(proj.masterEQ.low, -7.5); proj.masterEQ.mid = Math.max(proj.masterEQ.mid, 3); proj.masterEQ.high = Math.max(proj.masterEQ.high, 5); }
  if (codes.has('mud')) { proj.masterEQ.mid = Math.min(proj.masterEQ.mid, 1); proj.masterEQ.high = Math.max(proj.masterEQ.high, 4.5); }
  if (codes.has('harsh')) { proj.masterEQ.high = Math.min(proj.masterEQ.high, 0); }
  // 母带三段 EQ 向参考曲线收敛，避免极端倾斜（如中频 +14 / 高频 -8）拖垮整体音色
  if (!codes.has('harsh')) {
    proj.masterEQ.mid = clamp(proj.masterEQ.mid, -4, 4);
    proj.masterEQ.high = clamp(proj.masterEQ.high, 3, 9);
    proj.masterEQ.low = clamp(proj.masterEQ.low, -9, 0);
  }
  if (meqBefore !== JSON.stringify(proj.masterEQ)) fixes.push({ code:'master_eq', target:'母带 EQ', before:meqBefore, after:JSON.stringify(proj.masterEQ), reason:'修正全曲频谱倾斜' });
  // 2) 低频分工 / 中频浑浊 / 轨级极端 EQ 收敛
  const freqImbalance = codes.has('low_buildup') || codes.has('mud') || codes.has('harsh') || codes.has('no_hpf');
  const extremeFx = proj.tracks.some(t => {
    const f = t.fx || {}; return Math.abs(f.eqMid || 0) > 32 || Math.abs(f.eqLow || 0) > 35 || (f.eqHigh || 0) < -10;
  });
  if (freqImbalance || extremeFx) {
    proj.tracks.forEach(t => {
      if (t.type === 'audio') return;
      const g = roleOf(t), f = fx(t), before = f.hpf || 0;
      if (g === 'drums') {
        if (codes.has('low_buildup')) { const b = f.eqLow; f.eqLow = clamp(f.eqLow - 14, -70, 22); if (b !== f.eqLow) fixes.push({ code:'eq_low', target:t.name, before:b, after:f.eqLow, reason:'收紧底鼓超低频，让出空间' }); }
        return;
      }
      f.hpf = Math.max(f.hpf || 0, g === 'bass' ? 46 : 140);
      if (before !== f.hpf) fixes.push({ code:'hpf', target:t.name, before: before + 'Hz', after: f.hpf + 'Hz', reason:'按角色清理低频争抢' });
      if (g === 'harmony') {
        const b = f.eqMid; f.eqMid = clamp(f.eqMid - (codes.has('mud') ? 16 : 6), -18, 10);
        if (b !== f.eqMid) fixes.push({ code:'eq_mid', target:t.name, before:b, after:f.eqMid, reason:'挖出中频清晰度' });
        const bh = f.eqHigh; f.eqHigh = clamp(f.eqHigh + 8, 2, 22); if (bh !== f.eqHigh) fixes.push({ code:'eq_high', target:t.name, before:bh, after:f.eqHigh, reason:'提升泛音空气感' });
      }
      if (g === 'bass') {
        const bm = f.eqMid; f.eqMid = clamp(bm, -20, 8); if (bm !== f.eqMid) fixes.push({ code:'eq_mid', target:t.name, before:bm, after:f.eqMid, reason:'避免贝斯中频堆积' });
        if (codes.has('low_buildup')) { const b = f.eqLow; f.eqLow = clamp(f.eqLow - 8, -35, 22); if (b !== f.eqLow) fixes.push({ code:'eq_low', target:t.name, before:b, after:f.eqLow, reason:'削减过量次低频' }); }
      }
      if (g === 'lead') {
        const lm = f.eqMid; f.eqMid = clamp(lm - (codes.has('mud') ? 10 : 4), -12, 14);
        if (lm !== f.eqMid) fixes.push({ code:'eq_mid', target:t.name, before:lm, after:f.eqMid, reason:'收窄主旋律中频浑浊区' });
        const bh = f.eqHigh; f.eqHigh = clamp(f.eqHigh + 6, 2, 24); if (bh !== f.eqHigh) fixes.push({ code:'eq_high', target:t.name, before:bh, after:f.eqHigh, reason:'提升主旋律穿透力' });
      }
      const fl = f.eqLow; const lowCap = g === 'bass' ? 35 : 5;
      if (g !== 'bass' && fl > lowCap) { f.eqLow = lowCap; fixes.push({ code:'eq_low', target:t.name, before:fl, after:lowCap, reason:'避免非低音轨争抢低频' }); }
    });
    if (codes.has('mud')) {
      proj.tracks.forEach(t => { const f = fx(t); if (roleOf(t) === 'harmony') f.reverb = Math.min(f.reverb, 22); });
    }
  }
  // 3) 声场展开
  if (codes.has('narrow') || codes.has('no_stereo_role')) {
    const panMap = { drums:0, bass:0, harmony:-18, lead:14 };
    proj.tracks.forEach(t => {
      const g = roleOf(t), want = panMap[g] + (g === 'harmony' && t.instId === 'guitar' ? 36 : 0) + (g === 'lead' && t.instId === 'pad' ? -28 : 0);
      const b = t.pan || 0; t.pan = clamp(Math.round(want), -45, 45);
      if (Math.abs(b - t.pan) >= 6) fixes.push({ code:'pan', target:t.name, before:b, after:t.pan, reason:'按声部分配立体声位置' });
    });
    proj.width = 1.14;
    fixes.push({ code:'width', target:'母带立体声', after:'1.14', reason:'M/S 轻微展宽' });
  }
  if (codes.has('harsh')) { proj.tracks.forEach(t => { const f = fx(t); if (roleOf(t) === 'lead') f.eqHigh = clamp(f.eqHigh - 12, -70, 70); }); }
  // 4) 段落动态曲线
  if (codes.has('flat_dynamic') || codes.has('no_arrangement')) {
    const bars = proj.bars || 4;
    const curve = [];
    for (let b = 0; b < bars; b++) {
      const x = bars === 1 ? 1 : b / (bars - 1);
      curve.push(r2(bars === 4 ? [0.66, 0.90, 1.20, 0.92][b] : 0.72 + 0.46 * Math.sin(x * Math.PI)));
    }
    const before = JSON.stringify(proj.arrangement || []);
    proj.arrangement = curve;
    if (codes.has('flat_dynamic')) proj.tracks.forEach(t => { const f = fx(t); if (f.reverb > 24) f.reverb = 22; });
    fixes.push({ code:'arrangement', target:'段落能量', before, after: curve.join(' / '), reason:'建立起承转合的能量起伏' });
  }
  // 5) 节奏与律动
  if (codes.has('kick_bass')) { proj.sidechain = true; fixes.push({ code:'sidechain', target:'底鼓闪避', after:'开启', reason:'底鼓触发时轻压贝斯/和声' }); }
  if (codes.has('flat_melody')) { proj.humanize = Math.max(.32, proj.humanize || 0); fixes.push({ code:'humanize', target:'人性化力度/微时值', after:proj.humanize, reason:'打破机械重复' }); }
  // 6) 和声修正：调外音只做 ≤2 半音的小步吸附，半音摩擦直接做最小音程修正
  if (codes.has('out_of_key') || codes.has('harmonic_clash')) {
    let changed = 0;
    if (codes.has('out_of_key')) {
      const key = inferKey(noteEvents(proj));
      const scale = key.mode === 'maj' ? [0,2,4,5,7,9,11] : [0,2,3,5,7,8,10];
      proj.tracks.forEach(t => {
        if (!Array.isArray(t.steps) || t.type === 'drums' || t.type === 'audio') return;
        t.steps.forEach(ev => {
          if (!ev) return;
          const shift = ms => ms.map(m => {
            if (m < 24 || m > 96 || scale.includes(((m - key.tonic) % 12 + 12) % 12)) return m;
            const nm = nearestInScale(m, key.tonic, key.mode);
            if (nm !== m && Math.abs(nm - m) <= 2) { changed++; return nm; }
            return m;
          });
          ev.n = Array.isArray(ev.n) ? shift(ev.n) : shift([ev.n])[0];
        });
      });
      if (changed) fixes.push({ code:'harmony', target:'调内音小步吸附', after:changed + ' 个音', reason:'统一到 '+NOTE_CN[key.tonic]+(key.mode==='maj'?' 大调':' 小调') });
    }
    const clashes = fixHarmonyClashes(proj);
    if (clashes) fixes.push({ code:'harmonic_fix', target:'半音摩擦修正', after:clashes + ' 处', reason:'最小音程移动，消除刺耳小二度' });
  }
  // 7) 氛围与分离度微调：混响/延迟按角色收放
  proj.tracks.forEach(t => {
    const f = fx(t), g = roleOf(t);
    if (g === 'drums') f.reverb = Math.min(f.reverb, 8);
    if (g === 'harmony' && t.instId === 'pad') f.reverb = Math.max(f.reverb, 24);
    if (g === 'lead' && t.instId === 'pluck') f.delay = Math.max(f.delay, 16);
  });
  if (!proj.sidechain) proj.sidechain = true;
  if (typeof proj.humanize !== 'number') proj.humanize = .3;
  if (!proj.width) proj.width = 1.08;
  return fixes;
}

/* ---------- 制作过程录制器 ---------- */
const studioLog = {
  recording: true, events: [], versions: [], audioCache: {}, activeVersion: null,
  playingId: null, playNode: null, replayOrder: [], replayIdx: 0, replayTimer: null,
  editCount: 0, lastEditAt: 0, lastEditKey: '', seq: 0,
  record(action, label, detail, metrics) {
    if (!this.recording) return;
    this.events.push({ id: ++this.seq, t: Date.now(), action, label, detail: detail || null,
      metrics: metrics ? { score: metrics.score, peakDb: metrics.metrics.peakDb, rmsDb: metrics.metrics.rmsDb, width: metrics.metrics.width, clip: metrics.metrics.clipSamples } : null });
    if (this.events.length > 320) this.events.shift();
    this.saveMeta();
  },
  noteEdit() {
    if (!this.recording) return;
    const now = Date.now(), key = state.view + ':' + (state.selId || '');
    this.editCount++;
    if (window.__studioDirty) window.__studioDirty(); // 每次编辑都重置质检防抖，避免节流合并时漏检
    if (now - this.lastEditAt < 600 && key === this.lastEditKey) return;
    this.lastEditAt = now; this.lastEditKey = key;
    const t = selTrack();
    this.record('edit', '编辑操作', { view: state.view, track: t ? t.name : '—', note: statsBrief() });
  },
  snapshot(label, rep, keepAudio) {
    const p = projectJSON(), id = 'V' + String(this.versions.length + 1).padStart(2, '0') + '_' + Date.now().toString(36).slice(-4);
    let audioB64 = null;
    if (keepAudio && rep && rep.buffer) {
      audioB64 = encodeMonoWavB64(downsampleMono(rep.buffer, 11025), 11025);
      this.audioCache[id] = audioB64;
    }
    const v = { id, label, t: Date.now(), project: clone(p),
      metrics: rep ? rep.metrics : null, score: rep ? rep.score : null,
      issues: rep ? rep.issues.map(i => ({ code:i.code, sev:i.sev, cat:i.cat, title:i.title })) : [],
      key: rep ? rep.key : null, audioB64, presetTouched: true };
    this.versions.push(v);
    if (this.versions.length > 16) { const old = this.versions.shift(); delete this.audioCache[old.id]; }
    this.record('snapshot', '版本节点 · ' + label, { id, score: v.score ? v.score.total : null, issues: v.issues.length, hasAudio: !!audioB64 });
    this.saveMeta();
    return v;
  },
  saveMeta() {
    try {
      localStorage.setItem('kagura_studio_log_v1', JSON.stringify({
        events: this.events.slice(-160), versions: this.versions.map(v => Object.assign({}, v, { audioB64: null }))
      }));
    } catch (e) {}
  },
  loadMeta() {
    try {
      const s = localStorage.getItem('kagura_studio_log_v1'); if (!s) return;
      const j = JSON.parse(s);
      if (Array.isArray(j.events)) this.events = j.events;
      if (Array.isArray(j.versions)) this.versions = j.versions.map(v => Object.assign({}, v, { audioB64: null }));
      this.seq = this.events.reduce((a, e) => Math.max(a, e.id || 0), 0);
    } catch (e) {}
  },
  async play(id) {
    this.stop();
    const b64 = this.audioCache[id];
    const v = this.versions.find(x => x.id === id);
    if (!b64 || !v) { toast('该版本无中间音频，点「重建音频」可补录'); return false; }
    ensureAudio();
    try {
      const ab = await fetch('data:audio/wav;base64,' + b64).then(r => r.arrayBuffer());
      const buf = await ctx.decodeAudioData(ab);
      const s = ctx.createBufferSource(), g = ctx.createGain();
      s.buffer = buf; g.gain.value = 1; s.connect(g); g.connect(ctx.destination);
      s.onended = () => { if (this.playingId === id) { this.playingId = null; this.playNode = null; updateStudioUI(); } };
      s.start(); this.playNode = s; this.playingId = id; this.activeVersion = id;
      updateStudioUI(); toast('正在回放 · ' + v.label); return true;
    } catch (e) { toast('回放失败：' + e.message); return false; }
  },
  stop() {
    if (this.playNode) { try { this.playNode.stop(); } catch (e) {} this.playNode = null; }
    this.playingId = null; clearTimeout(this.replayTimer); this.replayTimer = null; this.replayOrder = [];
  },
  async replayAll() {
    if (!this.versions.length) { toast('还没有版本节点'); return; }
    this.replayOrder = this.versions.filter(v => this.audioCache[v.id]).map(v => v.id);
    if (!this.replayOrder.length) { toast('当前会话还没有中间音频，请先跑一次智能打磨'); return; }
    this.replayIdx = 0; toast('按顺序回放 ' + this.replayOrder.length + ' 个版本');
    const next = async () => {
      if (this.replayIdx >= this.replayOrder.length) { this.replayOrder = []; updateStudioUI(); return; }
      const id = this.replayOrder[this.replayIdx];
      await this.play(id);
      if (!this.replayOrder.length) return;
      this.replayTimer = setTimeout(() => { this.replayIdx++; next(); }, 550);
    };
    next();
  },
  rollback(id) {
    const v = this.versions.find(x => x.id === id); if (!v) return;
    if (!confirm('回滚到「' + v.label + '」的工程状态？当前改动可用撤销恢复')) return;
    pushUndo(); stopPlay(true);
    Object.assign(state, clone(v.project));
    state.tracks = clone(v.project.tracks); state.liveCells = clone(v.project.liveCells || new Array(16).fill(null));
    state.arrangement = clone(v.project.arrangement || new Array(state.bars).fill(1));
    stepDur = 60 / state.bpm / 4; rebuildNodes(); renderAll(); markDirty();
    this.record('rollback', '回滚版本 · ' + v.label, { id, score: v.score ? v.score.total : null });
    updateStudioUI(); toast('已回滚到 ' + v.label);
  },
  exportReport() {
    const report = { app:'Kagura Studio', version:'3.0', exportedAt:new Date().toISOString(), project:projectJSON(),
      events:this.events, versions:this.versions.map(v => Object.assign({}, v)),
      criteria:{ total:lastReport ? lastReport.score.total : null, before:firstScore, after:lastReport ? lastReport.score.total : null } };
    const blob = new Blob([JSON.stringify(report)], { type:'application/json' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = (state.name || 'KaguraStudio') + '-制作过程报告.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
    toast('制作过程报告已导出（含 ' + this.events.length + ' 事件 / ' + this.versions.length + ' 版本与中间音频）');
  },
  clear() { this.stop(); this.events = []; this.versions = []; this.audioCache = {}; this.activeVersion = null; this.saveMeta(); updateStudioUI(); toast('制作日志已清空'); }
};

function statsBrief() {
  const steps = state.tracks.reduce((a, t) => a + (t.steps || []).filter(Boolean).length, 0);
  return state.tracks.length + ' 轨 · ' + steps + ' 事件 · ' + state.bpm + ' BPM';
}
let firstScore = null, lastReport = null, liveCheckTimer = null, guardian = true, polishBusy = false, liveBusy = false;
const SEV_ORDER = { P0:0, P1:1, P2:2 };

/* ---------- 实时轻量质检（不触发离线渲染） ---------- */
function quickCheck() {
  const p = projectJSON(), m = { share:{ sub:.16,bass:.19,lowMid:.2,mid:.25,highMid:.15,air:.05 },
    peakDb:-1.5, rmsDb:-11.5, crest:10, width:.35, barRange:3, barStd:1.4, clipSamples:0 };
  const dr = diagnose(m, p);
  return { issues: dr.issues, score: scoreOf(m, dr, p), key: dr.key };
}
function scheduleLiveCheck() {
  clearTimeout(liveCheckTimer);
  liveCheckTimer = setTimeout(async () => {
    if (!guardian || polishBusy || liveBusy || state.playing || Date.now() - studioLog.lastEditAt < 600) return;
    liveBusy = true;
    const b0 = $('#qualityBadge'); if (b0) b0.textContent = '质检中…';
    try {
      const rep = await analyzeProject(projectJSON(), '实时质检');
      lastReport = rep; updateStudioUI(rep);
      studioLog.record('check', '实时质检', { score: rep.score.total, issues: rep.issues.length });
      if (graph && ctx && rep.masterTrim) graph.master.gain.setTargetAtTime(state.masterVol / 100 * 0.82 * rep.masterTrim, ctx.currentTime, .05);
      const badge = $('#qualityBadge');
      if (badge) { badge.textContent = '质检 ' + rep.score.total + ' 分 · ' + rep.issues.length + ' 项'; badge.className = 'tr-tag' + (rep.issues.some(i => i.sev === 'P0') ? ' warn' : ''); }
      const high = rep.issues.filter(i => i.sev === 'P0' || i.sev === 'P1');
      if (high.length) { studioLog.record('alert', '实时质检告警', { issues: high.map(i => i.title), score: rep.score.total }); toast('检测到 ' + high.length + ' 项失衡 · 到「打磨」一键修正'); }
    } catch (e) { studioLog.record('error', '实时质检异常', { msg: String(e && e.message || e) }); }
      finally { liveBusy = false; }
  }, 1400);
}

/* ---------- 自主打磨闭环 ---------- */
async function autoPolish(opts) {
  if (polishBusy) { toast('正在打磨，稍等一下'); return; }
  polishBusy = true; const o = opts || {}, rounds = o.rounds || 3;
  if (typeof studioLog !== 'undefined' && o.record !== false) studioLog.record('polish_start', '启动智能打磨', { rounds, before: statsBrief() });
  try {
    const init = await analyzeProject(projectJSON(), '初稿');
    if (firstScore === null || o.resetBaseline) firstScore = init.score.total;
    studioLog.snapshot(o.startLabel || '初稿', init, true);
    let best = projectJSON(), bestRep = init, bestScore = init.score.total;
    const trace = [{ round:0, score:init.score.total, issues:init.issues.length }];
    for (let r = 1; r <= rounds; r++) {
      const candidate = clone(best);
      const fixes = applyDiagnosis(bestRep, candidate);
      if (!fixes.length) break;
      let rep = await analyzeProject(candidate, '第 ' + r + ' 轮');
      // 响度二次收敛：一次线性估算可能过冲，按测量值回拉
      if (Math.abs(rep.metrics.rmsDb + 11.5) > 2.6 || rep.metrics.peakDb > -0.35) {
        const adjust = clamp(Math.round((-11.5 - rep.metrics.rmsDb) * 1.25 - Math.max(0, rep.metrics.peakDb + .8) * 2), -18, 18);
        if (adjust) {
          candidate.masterVol = clamp(candidate.masterVol + adjust, 35, 100);
          fixes.push({ code:'master_trim', target:'总音量微调', after:candidate.masterVol + '%', reason:'按实测 RMS 二次收敛' });
          rep = await analyzeProject(candidate, '第 ' + r + ' 轮 · 收敛');
        }
      }
      // 收敛判据：分数和问题数都不再改善就停止，避免无意义的重复渲染与版本噪音
      if (rep.score.total < bestScore || (rep.score.total === bestScore && rep.issues.length >= bestRep.issues.length)) break;
      studioLog.record('polish_round', '第 ' + r + ' 轮分析→修复', { fixes, score: rep.score.total, before: bestScore, delta: rep.score.total - bestScore });
      studioLog.snapshot('第 ' + r + ' 轮打磨', rep, true);
      trace.push({ round:r, score:rep.score.total, issues:rep.issues.length, fixes:fixes.length });
      if (rep.score.total >= bestScore) { best = candidate; bestScore = rep.score.total; bestRep = rep; }
      else break;
    }
    // 终稿精修：在安全峰值余量内把 RMS 推向 -12 dBFS，并留存最终版本节点
    const fine = clone(best);
    const volDelta = bestRep.metrics.rmsDb < -12.2 && bestRep.metrics.peakDb <= -0.5
      ? clamp(Math.round((-12 - bestRep.metrics.rmsDb) * 1.1), 1, 6) : 0;
    if (volDelta > 0 && fine.masterVol < 100) {
      fine.masterVol = clamp(fine.masterVol + volDelta, 35, 100);
      const fineRep = await analyzeProject(fine, '终稿精修');
      studioLog.record('polish_round', '终稿响度精修', {
        fixes: [{ code:'master_trim', target:'总音量', after: fine.masterVol + '%', reason:'推向 -12 dBFS 目标 RMS' }],
        score: fineRep.score.total, before: bestScore });
      studioLog.snapshot('成品定稿', fineRep, true);
      trace.push({ round: trace.length, score: fineRep.score.total, issues: fineRep.issues.length, fixes: 1 });
      if (fineRep.score.total >= bestScore && fineRep.metrics.clipSamples === 0) { best = fine; bestScore = fineRep.score.total; bestRep = fineRep; }
    } else studioLog.snapshot('成品定稿', bestRep, true);
    // 写回最佳工程
    pushUndo(); stopPlay(true);
    Object.assign(state, clone(best)); state.tracks = clone(best.tracks); state.liveCells = clone(best.liveCells || state.liveCells);
    state.arrangement = clone(best.arrangement || new Array(state.bars).fill(1));
    state.masterTrim = best.masterTrim || bestRep.masterTrim || 1;
    state.polished = true; stepDur = 60 / state.bpm / 4;
    rebuildNodes(); renderAll(); markDirty();
    if (graph && ctx) graph.master.gain.setTargetAtTime(state.masterVol / 100 * 0.82 * state.masterTrim, ctx.currentTime, .05);
    lastReport = bestRep; studioLog.record('polish_done', '打磨完成', { before: init.score.total, after: bestScore, rounds: trace.length - 1 });
    updateStudioUI(bestRep);
    toast('智能打磨完成 · 评分 ' + init.score.total + ' → ' + bestScore);
    return { before: init.score.total, after: bestScore, rounds: trace.length - 1, report: bestRep, trace, initReport: init };
  } finally { polishBusy = false; }
}

/* ---------- 「打磨」页面 ---------- */
function studioTools() {
  if (!$('#studioTools')) return;
  const rec = studioLog.recording;
  $('#studioTools').innerHTML =
    '<button class="mini-btn gold" id="sPolish">一键智能打磨</button>'+
    '<button class="mini-btn" id="sCheck">重新质检</button>'+
    '<button class="mini-btn'+(guardian?' gold':'')+'" id="sGuard">实时守护 '+(guardian?'开':'关')+'</button>'+
    '<button class="mini-btn" id="sReplay">回放全部版本</button>'+
    '<button class="mini-btn" id="sStop">停止回放</button>'+
    '<button class="mini-btn" id="sExport">导出制作报告</button>'+
    '<button class="mini-btn'+(rec?'':' gold')+'" id="sRec">'+(rec?'暂停录制':'开启录制')+'</button>';
  $('#sPolish').onclick = () => autoPolish();
  $('#sCheck').onclick = async () => { const rep = await analyzeProject(projectJSON(), '手动质检'); lastReport = rep; studioLog.record('check', '手动质检', { score: rep.score.total, issues: rep.issues.length }); updateStudioUI(rep); toast('质检 ' + rep.score.total + ' 分 · ' + rep.issues.length + ' 项待优化'); };
  $('#sGuard').onclick = () => { guardian = !guardian; studioTools(); toast(guardian ? '实时守护已开启：发现失衡会提示' : '实时守护已关闭'); };
  $('#sReplay').onclick = () => studioLog.replayAll();
  $('#sStop').onclick = () => { studioLog.stop(); updateStudioUI(); toast('已停止回放'); };
  $('#sExport').onclick = () => studioLog.exportReport();
  $('#sRec').onclick = () => { studioLog.recording = !studioLog.recording; studioTools(); updateStudioUI(); toast(studioLog.recording ? '制作过程录制中' : '已暂停录制'); };
}
function renderScoreCard(rep) {
  const el = $('#scoreCard'); if (!el) return;
  if (!rep) { el.innerHTML = '<div style="font-size:12px;color:var(--muted);line-height:1.7">点「重新质检」或「一键智能打磨」，App 会离线渲染当前工程，分析频段能量、动态余量、立体声宽度、段落起伏与和声冲突，给出六维评分。</div>'; return; }
  const S = rep.score, dims = [['混音','mix'],['音色','tone'],['层次','depth'],['节奏','rhythm'],['和声','harmony'],['旋律','melody']];
  const m = rep.metrics;
  el.innerHTML = '<div style="display:flex;align-items:center;gap:14px;margin-bottom:10px">'+
    '<div style="font-size:34px;font-weight:750;color:var(--gold-hi);line-height:1">'+S.total+'<small style="font-size:11px;color:var(--muted);font-weight:400"> / 100</small></div>'+
    '<div style="flex:1;font-size:10px;color:var(--muted);line-height:1.7">调性 '+NOTE_CN[rep.key.tonic]+(rep.key.mode==='maj'?' 大调':' 小调')+' · 调内率 '+Math.round(rep.key.inKeyRatio*100)+'%<br>'+
    '峰值 '+m.peakDb+' dBFS · RMS '+m.rmsDb+' dBFS · 宽 '+m.width+' · '+rep.issues.length+' 项待优化</div></div>'+
    dims.map(([label,k])=>'<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><span style="font-size:10px;color:var(--muted);width:30px">'+label+'</span>'+
      '<div style="flex:1;height:5px;border-radius:4px;background:rgba(255,255,255,.08);overflow:hidden"><i style="display:block;height:100%;width:'+S[k]+'%;border-radius:4px;background:linear-gradient(90deg,var(--teal),var(--gold))"></i></div>'+
      '<span class="tnum" style="font-size:10px;width:24px;text-align:right;color:var(--gold-hi)">'+S[k]+'</span></div>').join('');
}
function renderDiagList(rep) {
  const el = $('#diagList'); if (!el) return;
  if (!rep) { el.innerHTML = '<div class="card-title">实时检测</div><div style="font-size:10px;color:var(--dim)">尚未运行分析</div>'; return; }
  const issues = rep.issues.slice().sort((a,b) => (SEV_ORDER[a.sev] || 9) - (SEV_ORDER[b.sev] || 9));
  el.innerHTML = '<div class="card-title">诊断与修正建议 · '+issues.length+' 项</div>'+
    (issues.length ? issues.map(i => '<div style="padding:8px 0;border-top:1px solid var(--line)">'+
      '<div style="display:flex;align-items:center;gap:6px"><span class="tr-tag" style="color:'+(i.sev==='P0'?'#ff6b7f':i.sev==='P1'?'var(--gold-hi)':'var(--muted)')+'">'+i.sev+'</span>'+
      '<b style="font-size:11px">'+esc(i.title)+'</b></div>'+
      '<div style="font-size:10px;color:var(--muted);margin-top:3px;line-height:1.5">'+esc(i.detail)+'</div>'+
      '<div style="font-size:10px;color:var(--teal);margin-top:2px">→ '+esc(i.fix)+'</div></div>').join('')
      : '<div style="font-size:11px;color:var(--teal);padding:6px 0">没有检测到明显失衡或冲突，当前版本状态良好。</div>');
}
function renderProcessLog() {
  const es = $('#eventList'), vs = $('#versionList'); if (!es || !vs) return;
  $('#logStat').textContent = studioLog.events.length + ' 事件 · ' + studioLog.versions.length + ' 版本';
  es.innerHTML = '<div class="card-title">关键操作流（最近 18 条）</div>'+
    (studioLog.events.slice(-18).reverse().map(e => '<div style="display:flex;gap:8px;padding:5px 0;border-top:1px solid var(--line);font-size:10px">'+
      '<span style="color:var(--dim);width:44px;flex-shrink:0">'+new Date(e.t).toTimeString().slice(0,8)+'</span>'+
      '<span style="color:var(--gold);width:52px;flex-shrink:0">'+esc(e.action)+'</span>'+
      '<span style="color:var(--muted);flex:1;line-height:1.4">'+esc(e.label)+(e.detail && e.detail.note ? ' · '+esc(e.detail.note) : '')+
      (e.metrics ? ' · '+e.metrics.score.total+'分' : '')+'</span></div>').join('') || '<div style="font-size:10px;color:var(--dim)">还没有操作记录</div>');
  vs.innerHTML = '<div class="card-title">版本节点 · 中间音频可回放</div>'+
    (studioLog.versions.map(v => {
      const playing = studioLog.playingId === v.id;
      return '<div style="padding:9px 0;border-top:1px solid var(--line)">'+
        '<div style="display:flex;align-items:center;gap:7px"><span class="tr-tag" style="color:var(--gold-hi)">'+v.id+'</span>'+
        '<b style="font-size:11px;flex:1">'+esc(v.label)+'</b>'+
        '<span class="tnum" style="font-size:11px;color:var(--gold-hi)">'+(v.score ? v.score.total+' 分' : '—')+'</span></div>'+
        '<div style="font-size:10px;color:var(--muted);margin-top:3px">'+
        (v.metrics ? '峰值 '+v.metrics.peakDb+' dB · RMS '+v.metrics.rmsDb+' dB · '+v.issues.length+' 项问题 · ' : '')+
        (v.audioB64 ? '含中间音频' : '暂无音频')+'</div>'+
        '<div style="display:flex;gap:6px;margin-top:7px">'+
        '<button class="pill'+(playing?' on':'')+'" data-vp="'+v.id+'">'+(playing?'停止回放':'▶ 试听')+'</button>'+
        '<button class="pill" data-vr="'+v.id+'">回滚此版</button>'+
        '<button class="pill" data-vd="'+v.id+'">问题追溯</button></div>'+
        '<div id="diff-'+v.id+'" style="display:none;font-size:10px;color:var(--muted);margin-top:6px;line-height:1.6">'+
        (v.issues.length ? v.issues.map(i => '· ['+i.sev+'] '+esc(i.title)).join('<br>') : '· 无诊断问题')+'</div></div>';
    }).join('') || '<div style="font-size:10px;color:var(--dim)">点「一键智能打磨」自动生成初稿与优化版本节点</div>');
  $$('#versionList [data-vp]').forEach(b => b.onclick = () => studioLog.playingId === b.dataset.vp ? studioLog.stop() : studioLog.play(b.dataset.vp));
  $$('#versionList [data-vr]').forEach(b => b.onclick = () => studioLog.rollback(b.dataset.vr));
  $$('#versionList [data-vd]').forEach(b => b.onclick = () => { const d = $('#diff-' + b.dataset.vd); d.style.display = d.style.display === 'none' ? 'block' : 'none'; });
}
function updateStudioUI(rep) {
  if (rep) lastReport = rep;
  const r = lastReport || (quickCheck());
  renderScoreCard(lastReport);
  renderDiagList(lastReport);
  renderProcessLog();
  const badge = $('#qualityBadge');
  if (badge) badge.textContent = '质检 ' + (lastReport ? lastReport.score.total : r.score.total) + ' 分 · ' + (lastReport ? lastReport.issues.length : r.issues.length) + ' 项';
}

/* ---------- 初始化与钩子 ---------- */
function initStudio() {
  const badge = $('#qualityBadge');
  if (badge) badge.textContent = '质检待运行';
  studioLog.loadMeta();
  const baseMark = markDirty;
  markDirty = function () { studioLog.noteEdit(); return baseMark(); };
  const baseExport = exportWav;
  exportWav = async function () { studioLog.record('export', '导出 WAV 成品', { name: state.name }); const r = await baseExport(); updateStudioUI(); return r; };
  const baseUndo = undo, baseRedo = redo;
  undo = function () { const r = baseUndo(); studioLog.record('undo', '撤销操作', { note: statsBrief() }); updateStudioUI(); return r; };
  redo = function () { const r = baseRedo(); studioLog.record('redo', '重做操作', { note: statsBrief() }); updateStudioUI(); return r; };
  const baseStart = startPlay;
  startPlay = function () { const r = baseStart(); if (state.playing) studioLog.record('transport', '开始播放', { pos: state.cursorStep }); return r; };
  const baseSetView = setView;
  setView = function (v) { const r = baseSetView(v); studioLog.record('view', '切换页面 · ' + v); if (v === 'studio') { studioTools(); updateStudioUI(); } return r; };
  window.__studioDirty = () => { if (guardian) scheduleLiveCheck(); };
  updateStudioUI();
}

boot();
if (typeof initOnboarding === 'function') initOnboarding();
Object.assign(window.__KAGURA__, {
  analyzeProject, analyzeBuffer, diagnose, scoreOf, autoPolish, applyDiagnosis,
  studioLog, quickCheck, renderOffline, updateStudioUI, studioTools, encodeWav, toBase64,
  downsampleMono, encodeMonoWavB64, renderScoreCard,
  startOnboarding: typeof startOnboarding === 'function' ? startOnboarding : null,
  getOnboardingState: () => (typeof gd !== 'undefined' ? { active: gd.active, step: gd.step, doneSteps: Object.assign({}, gd.doneSteps) } : null),
  getLastReport: () => lastReport, setGuardian: v => { guardian = !!v; },
  getStudioFlags: () => ({ guardian, polishBusy, liveBusy, playing: state.playing, timer: !!liveCheckTimer, lastEditAt: studioLog.lastEditAt, now: Date.now() })
});
})();
