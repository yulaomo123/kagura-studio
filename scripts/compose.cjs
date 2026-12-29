// Kagura Studio 真实创作 + 体验诊断脚本
// 用 UI 操作完成一首原创曲《Rainy Neon》，导出 WAV / 工程 JSON，并输出体验问题报告
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9346;
const URL = 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'output');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const issues = [];
const log = (...a) => console.log(...a);
const issue = (id, severity, title, detail) => { issues.push({ id, severity, title, detail }); log('  [发现 ' + id + '] ' + title); };

async function getJson(url) {
  for (let i = 0; i < 60; i++) { try { return await (await fetch(url)).json(); } catch (e) { await sleep(150); } }
  throw new Error('CDP not ready');
}
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else if (m.method) this.events.push(m);
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async shot(name) {
    await sleep(220);
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  }
}

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-compose'), '--no-first-run', '--disable-gpu',
    '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const targets = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    await c.send('Runtime.enable'); await c.send('Page.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.send('Page.navigate', { url: URL }); await sleep(500);
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(700);
    const errors = () => c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    const check = (name, val) => { if (!val) throw new Error('Check failed: ' + name); };

    log('=== 1. 新建工程《Rainy Neon》 ===');
    await c.eval('document.querySelector("#wStart").click()');
    await c.eval('document.querySelector("#menuBtn").click();document.querySelector("#mNew").click()');
    await c.eval('window.confirm=()=>true;document.querySelector("#sheet .opt[data-t=blank]").click()');
    await c.eval('document.querySelector("#projBox").click();document.querySelector("#rname").value="Rainy Neon";document.querySelector("#rOk").click()');
    await c.eval('document.querySelector("#bpmChip").click();const r=document.querySelector("#bpmRange");r.value=88;r.dispatchEvent(new Event("input",{bubbles:true}));const s=document.querySelector("#swRange");s.value=18;s.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("#shClose").click()');
    check('工程名', await c.eval('window.__KAGURA__.state.name === "Rainy Neon"'));
    check('BPM 88', await c.eval('window.__KAGURA__.state.bpm === 88'));
    log('  88 BPM / Swing 18% / 空白模板');

    // 用菜单真实添加轨道
    const addTrack = async (name) => {
      await c.eval('document.querySelector("#menuBtn").click();document.querySelector("#mAdd").click()');
      const idx = await c.eval(`Array.from(document.querySelectorAll("#sheet .opt")).findIndex(b=>b.textContent.includes(${JSON.stringify(name)}))`);
      if (idx < 0) throw new Error('找不到音色: ' + name);
      await c.eval(`document.querySelectorAll("#sheet .opt")[${idx}].click()`);
    };
    for (const n of ['808 鼓机', '原声贝斯', '原声吉他', '玻璃钟琴', '人声/乐器录音轨']) await addTrack(n);
    log('  轨道:', await c.eval('window.__KAGURA__.state.tracks.map(t=>t.name).join(" / ")'));
    check('6 轨', await c.eval('window.__KAGURA__.state.tracks.length === 6'));

    log('=== 2. 编排页：真实点击写鼓与贝斯 ===');
    // 辅助：选中轨道 + 选胶囊 + 点格子
    const selTrack = async (name) => {
      const idx = await c.eval(`window.__KAGURA__.state.tracks.findIndex(t=>t.name===${JSON.stringify(name)})`);
      await c.eval(`document.querySelectorAll("#trackList .track")[${idx}].querySelector(".tr-name").click()`);
    };
    const pickPill = async (label) => {
      const ok = await c.eval(`(()=>{const b=Array.from(document.querySelectorAll("#noteBar .pill")).find(x=>x.textContent===${JSON.stringify(label)});if(!b)return false;b.click();return true;})()`);
      if (!ok) throw new Error('找不到胶囊: ' + label);
    };
    const clickCell = async (trackName, bar, step) => {
      const idx = await c.eval(`window.__KAGURA__.state.tracks.findIndex(t=>t.name===${JSON.stringify(trackName)})`);
      await c.eval(`document.querySelector("#barRow").children[${bar}].click()`);
      await c.eval(`document.querySelectorAll("#trackList .track")[${idx}].querySelectorAll(".cell")[${step}].click()`);
    };
    await selTrack('808 鼓机');
    for (let b = 0; b < 4; b++) {
      await pickPill('底鼓'); for (const s of [0, 6, 10]) await clickCell('808 鼓机', b, s);
      await pickPill('军鼓'); for (const s of [4, 12]) await clickCell('808 鼓机', b, s);
      await pickPill('闭镲'); for (let s = 0; s < 16; s += 2) await clickCell('808 鼓机', b, s);
      await pickPill('开镲'); await clickCell('808 鼓机', b, 14);
      if (b % 2 === 1) { await pickPill('沙锤'); for (const s of [3, 11]) await clickCell('808 鼓机', b, s); }
    }
    await selTrack('原声贝斯');
    const bassCaps = await c.eval('Array.from(document.querySelectorAll("#noteBar #pillRow .pill")).map(b=>b.textContent)');
    log('  贝斯轨八度自动切换:', await c.eval('window.__KAGURA__.state.noteOct'), '可选半音:', bassCaps.join(' '));
    check('音高条 12 半音含 A1/F1', bassCaps.length === 12 && bassCaps.includes('A1') && bassCaps.includes('F1'));
    const bassRoots = ['A1', 'F1', 'C1', 'G1'];
    for (let b = 0; b < 4; b++) {
      await pickPill(bassRoots[b]);
      for (const s of [0, 6, 10]) await clickCell('原声贝斯', b, s);
    }
    await c.shot('compose-01-tracks.png');
    log('  鼓与贝斯已写入，事件数:', await c.eval('window.__KAGURA__.state.tracks.reduce((a,t)=>a+(t.steps||[]).filter(Boolean).length,0)'));

    log('=== 3. 卷帘页：和弦模式写四小节和声 ===');
    await selTrack('原声钢琴');
    await c.eval('document.querySelector("#chordBtn").click()'); // 开启和弦叠加
    await c.eval('document.querySelector("#bnav button[data-v=roll]").click()');
    await c.eval('document.querySelector("#rOctUp").click()'); // C3–B4，覆盖中音区和弦
    await c.eval('document.querySelector("#rLen").click()');   // 时值 1/4
    // 注入通用卷帘点击助手（模拟真实 PointerEvent）
    await c.eval(`window.__tapRoll = function(bar, step, row, pid) {
      const K=window.__KAGURA__,cv=document.querySelector("#rollCanvas"),r=cv.getBoundingClientRect();
      const keyW=42,rulerH=22,velH=38,rows=24,rowH=(r.height-rulerH-velH)/rows,stepW=(r.width-keyW)/16;
      K.state.bar=bar;
      const x=keyW+step*stepW+stepW*0.3,y=rulerH+row*rowH+rowH*0.5;
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+x,clientY:r.top+y,pointerId:pid}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:pid}));
    };`);
    // Am7 → Fmaj7 → Cmaj7 → G6，每小节两个和弦位
    const chords = [[57,60,64],[53,57,60],[48,52,55,59],[55,59,62,64]];
    await c.eval(`(()=>{
      const chords=${JSON.stringify(chords)};
      for(let b=0;b<4;b++)for(const st of [0,8]){
        chords[b].forEach((m,i)=>{
          const row=23-(m-48);
          if(row>=0&&row<24)window.__tapRoll(b,st,row,60+b*20+st+i);
        });
      }
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.id===K.state.selId);
      return t.steps.slice(0,64).filter(e=>e&&Array.isArray(e.n)&&e.n.length>=3).length;
    })()`).then(n => { check('和弦写入', n >= 8); log('  三音以上和弦格数:', n); });
    await c.eval('document.querySelector("#rChord").click()'); // 关闭和弦模式
    await c.shot('compose-02-roll.png');

    log('=== 4. 吉他与钟琴（卷帘单音） ===');
    for (const [name, oct, pat] of [['原声吉他', 3, [0, 4, 7, 11]], ['玻璃钟琴', 4, [0, 7, 12, 16]]]) {
      await selTrack(name);
      await c.eval(`(()=>{
        const K=window.__KAGURA__;K.state.rollOct=${oct};K.setView('roll');
        const p=${JSON.stringify(pat)};
        for(let b=0;b<4;b++)for(let i=0;i<4;i++){
          const step=i*4+(b%2),row=23-p[(i+b)%p.length];
          window.__tapRoll(b,step,row,90+b*10+i);
        }
      })()`);
    }

    log('=== 5. 模拟人声哼唱录音 → 转采样 → 变调 ===');
    // 通过原生桥模拟返回 base64 录音（与真机路径同构）
    const wavB64 = await c.eval(`(async()=>{
      const o=new OfflineAudioContext(1,44100*2,44100);
      const os=o.createOscillator(),g=o.createGain(),lfo=o.createOscillator(),lg=o.createGain();
      os.type='sawtooth';os.frequency.value=440;lfo.frequency.value=5;lg.gain.value=6;lfo.connect(lg);lg.connect(os.detune);
      g.gain.setValueAtTime(0.001,0);g.gain.linearRampToValueAtTime(0.16,0.1);g.gain.setValueAtTime(0.16,1.6);g.gain.exponentialRampToValueAtTime(0.001,1.99);
      os.connect(g);g.connect(o.destination);os.start();lfo.start();
      const buf=await o.startRendering();
      const ch=buf.getChannelData(0),ab=new ArrayBuffer(44+ch.length*2),v=new DataView(ab);
      const wr=(p,s)=>{for(let i=0;i<s.length;i++)v.setUint8(p+i,s.charCodeAt(i));};
      wr(0,'RIFF');v.setUint32(4,ab.byteLength-8,true);wr(8,'WAVE');wr(12,'fmt ');v.setUint32(16,16,true);
      v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,44100,true);v.setUint32(28,88200,true);
      v.setUint16(32,2,true);v.setUint16(34,16,true);wr(36,'data');v.setUint32(40,ch.length*2,true);
      for(let i=0;i<ch.length;i++){const s=Math.max(-1,Math.min(1,ch[i]));v.setInt16(44+i*2,s<0?s*0x8000:s*0x7fff,true);}
      let bin='';const u8=new Uint8Array(ab);for(let i=0;i<u8.length;i+=0x8000)bin+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));
      return btoa(bin);
    })()`);
    // 通过真实 UI 录音键 + 原生桥 stopRecord 走与真机完全一致的解码->clip 写入路径
    await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      K.state.selId=t.id;K.state.recStartStep=8;
      window.NativeAudio={stopRecord:()=>'${wavB64}',setOrientation:()=>{}};
      K.state.recording=true;document.querySelector('#recBtn').classList.add('on');
      document.querySelector('#recBtn').click();
      return t.name;
    })()`);
    await sleep(600);
    const clipCount = await c.eval('window.__KAGURA__.state.tracks.find(x=>x.type==="audio").clips.length');
    log('  录音写入 clip 数:', clipCount);
    check('录音 clip 写入', clipCount >= 1);

    // 点录音轨「转采样」按钮
    await c.eval('document.querySelector("#bnav button[data-v=tracks]").click()');
    await c.eval('Array.from(document.querySelectorAll("#trackList [data-a=smp]"))[0].click()');
    const sampler = await c.eval('(()=>{const s=window.__KAGURA__.state.tracks.find(x=>x.type==="sampler");return s?{name:s.name,base:s.baseMidi,hasSample:!!s.sampleB64}:null;})()');
    log('  采样轨:', JSON.stringify(sampler));
    check('采样生成', sampler && sampler.hasSample);

    // 用采样轨在卷帘写变调旋律（rollOct=4 → base=48，row = 23 - (midi - 48)）
    await c.eval(`(()=>{
      const K=window.__KAGURA__;K.state.rollOct=4;K.setView('roll');
      const notes=[21,24,28,33,28,24];
      for(let b=0;b<4;b++)for(let i=0;i<6;i++){
        const step=i*2+(b%2),row=23-notes[(i+b)%6];
        if(row<0||row>=24)continue;
        window.__tapRoll(b,step,row,130+b*10+i);
      }
    })()`);
    await c.shot('compose-03-sampler.png');

    log('=== 6. 混音：点旋钮调效果 ===');
    await c.eval('document.querySelector("#bnav button[data-v=mix]").click()');
    await c.eval(`(()=>{
      const dial=(trackIdx,key,times)=>{
        const row=document.querySelectorAll("#mixList .mix-strip")[trackIdx];
        const b=row.querySelector('[data-k="'+key+'"]');
        for(let i=0;i<times;i++)b.click();
      };
      dial(0,'eqLow',1);dial(0,'comp',2);
      dial(1,'eqLow',2);dial(1,'comp',2);
      dial(2,'eqHigh',2);dial(2,'reverb',2);dial(2,'delay',1);
      dial(3,'eqHigh',1);dial(3,'reverb',1);
      dial(4,'eqHigh',2);dial(4,'delay',2);dial(4,'reverb',2);
      dial(5,'eqHigh',2);dial(5,'comp',2);dial(5,'reverb',1);
      const p=document.querySelectorAll("#mixList .mp");p[2].value=-22;p[2].dispatchEvent(new Event('input',{bubbles:true}));
      p[3].value=24;p[3].dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await c.shot('compose-04-mix.png');

    log('=== 7. 现场：点亮 Live Loop ===');
    await c.eval('document.querySelector("#bnav button[data-v=live]").click()');
    await c.eval('document.querySelectorAll("#liveGrid .live-cell")[0].click()');
    const loopIdx = await c.eval('Array.from(document.querySelectorAll("#loopList .loop-card b")).findIndex(b=>b.textContent.includes("氛围铺底"))');
    await c.eval(`document.querySelectorAll("#loopList .lp-btn.add")[${loopIdx}].click()`);
    log('  现场循环:', await c.eval('window.__KAGURA__.state.liveCells.filter(Boolean).map(x=>x.loopId).join(",")'));

    log('=== 8. 时间线：拖块 / 分割 / 修剪 ===');
    await c.eval('document.querySelector("#bnav button[data-v=timeline]").click()');
    const tlidx = await c.eval('window.__KAGURA__.state.tracks.findIndex(t=>t.type==="audio")');
    const moveRes = await c.eval(`(()=>{
      const K=window.__KAGURA__,cv=document.querySelector("#tlCanvas"),r=cv.getBoundingClientRect();
      const laneH=44,rulerH=20,laneL=34,pxStep=(r.width-34)/64;
      const y=rulerH+${tlidx}*laneH+20;
      const clip=K.state.tracks[${tlidx}].clips[0];
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+laneL+(clip.startStep+2)*pxStep,clientY:r.top+y,pointerId:150}));
      cv.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:r.left+laneL+(clip.startStep+4)*pxStep,clientY:r.top+y,pointerId:150}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:150}));
      return K.state.tracks[${tlidx}].clips[0].startStep;
    })()`);
    log('  音频块移动后起点:', moveRes);
    await c.eval(`(()=>{const K=window.__KAGURA__,clip=K.state.tracks[${tlidx}].clips[0];K.state.cursorStep=clip.startStep+4;K.state.tlSel={trackId:K.state.tracks[${tlidx}].id,key:clip.id};K.test.tlSplit();})()`);
    log('  分割后 clip 数:', await c.eval(`window.__KAGURA__.state.tracks[${tlidx}].clips.length`));
    await c.shot('compose-05-timeline.png');

    log('=== 9. 播放与导出 WAV ===');
    await c.eval('document.querySelector("#playBtn").click()');
    await sleep(1200);
    const playState = await c.eval('(()=>{const g=window.__KAGURA__.getGraph();return {playing:window.__KAGURA__.state.playing,ac:g?.ac?.state,time:document.querySelector("#timeDisp").textContent};})()');
    log('  播放状态:', JSON.stringify(playState));
    check('播放正常', playState.playing && playState.ac === 'running');
    await c.eval('document.querySelector("#playBtn").click()');

    // 导出 WAV 并落盘
    const wavData = await c.eval(`(async()=>{
      let blob=null;const orig=URL.createObjectURL;URL.createObjectURL=(b)=>{blob=b;return 'blob:compose'};
      await window.__KAGURA__.exportWav();await new Promise(r=>setTimeout(r,400));URL.createObjectURL=orig;
      if(!blob)return null;
      const ab=await blob.arrayBuffer();const u8=new Uint8Array(ab);let s='';
      for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));
      return btoa(s);
    })()`);
    check('WAV 已导出', !!wavData);
    const wavBuf = Buffer.from(wavData, 'base64');
    fs.writeFileSync(path.join(OUT, 'Rainy Neon.wav'), wavBuf);
    log('  WAV 大小:', (wavBuf.length / 1048576).toFixed(2), 'MB');

    // WAV 质量分析
    const ab = wavBuf.buffer.slice(wavBuf.byteOffset, wavBuf.byteOffset + wavBuf.byteLength);
    const dv = new DataView(ab);
    const ch = dv.getUint16(22, true), sr = dv.getUint32(24, true), frames = dv.getUint32(40, true) / (ch * 2);
    let peak = 0, sumSq = 0, clipSamples = 0, dc = 0;
    const tailStart = Math.floor((frames - 1.4) * sr);
    let tailPeak = 0, tailRms = 0;
    const secRms = [];
    for (let i = 0; i < frames; i++) {
      let s = 0;
      for (let k = 0; k < ch; k++) {
        const v = dv.getInt16(44 + (i * ch + k) * 2, true) / 32768;
        s += v; peak = Math.max(peak, Math.abs(v)); sumSq += v * v;
        if (Math.abs(v) >= 0.999) clipSamples++;
      }
      dc += s / ch;
      if (i >= tailStart) tailPeak = Math.max(tailPeak, Math.abs(s / ch));
      if (i % Math.floor(sr) === 0) secRms.push(0);
      if (secRms.length) secRms[secRms.length - 1] += (s / ch) * (s / ch);
    }
    const rms = Math.sqrt(sumSq / (frames * ch));
    const tailRmsVal = Math.sqrt(secRms[secRms.length - 1] / sr);
    const audio = {
      channels: ch, sampleRate: sr, durationSec: +(frames / sr).toFixed(2),
      peakDb: +(20 * Math.log10(peak)).toFixed(2), rmsDb: +(20 * Math.log10(rms)).toFixed(2),
      clipSamples, dcOffset: +(dc / frames).toFixed(6),
      tailPeakDb: +(20 * Math.log10(Math.max(tailPeak, 1e-6))).toFixed(2),
      tailRmsDb: +(20 * Math.log10(Math.max(tailRmsVal, 1e-6))).toFixed(2),
      perSecondRmsDb: secRms.map(x => +(20 * Math.log10(Math.max(Math.sqrt(x / sr), 1e-6))).toFixed(1))
    };
    audio.masterTrim = await c.eval('window.__KAGURA__.getLastOfflineTrim()');
    log('  音频指标:', JSON.stringify(audio));
    if (audio.rmsDb > -7) issue('QUALITY-01', 'P1', '成品过响、动态被压扁', `RMS ${audio.rmsDb} dBFS，母带自动配平 trim=${audio.masterTrim}`);
    if (audio.clipSamples > 0) issue('BUG-03', 'P1', '导出 WAV 出现削波', `削波样本 ${audio.clipSamples} 个，峰值 ${audio.peakDb} dBFS`);
    const lastTwo = audio.perSecondRmsDb.slice(-2);
    if (lastTwo.every(x => x < -70)) issue('BUG-04', 'P2', '导出 WAV 尾部多余静音', `结尾超过 1 秒几乎静音（末尾秒 RMS ${lastTwo.join(' / ')} dBFS）`);

    // 导出工程 JSON 到 examples/
    await c.eval('window.confirm=()=>true;document.querySelector("#menuBtn").click();document.querySelector("#mProj").click()');
    const projJson = await c.eval('document.querySelector("#pexp").value');
    fs.writeFileSync(path.join(ROOT, 'examples', 'rainy-neon.json'), projJson, 'utf8');
    log('  工程已保存: examples/rainy-neon.json');

    const errs = errors();
    log('  JS 未捕获异常数:', errs.length);
    if (errs.length) { log(errs.join('\n')); issue('BUG-05', 'P0', '创作流程出现 JS 异常', errs.join(' | ')); }

    fs.writeFileSync(path.join(OUT, 'compose-report.json'), JSON.stringify({ project: 'Rainy Neon', bpm: 88, swing: 0.18, audio, issues, jsErrors: errs.length }, null, 2), 'utf8');
    log('=== 创作完成 ===');
    log('记录问题数:', issues.length);
  } finally { if (ws) ws.close(); proc.kill('SIGKILL'); }
})().catch(e => { console.error('创作失败:', e); process.exit(1); });
