/* ==================== Kagura Studio v3.1 · 首次使用分步实操引导 ==================== */
/* 拼在 app.js 之后、quality.js 之前，同一个 IIFE 内共享 state 与全部引擎函数 */

const gd = {
  active: false, step: 0, advancing: false, created: false, polished: false, exported: false,
  exportBase: 0, melodyBase: 0, timer: null, name: '我的第一首歌', bpm: 100,
  maskObs: null, doneSteps: {}
};

function gdCount(t) {
  return t && Array.isArray(t.steps) ? t.steps.filter(Boolean).length : 0;
}
function gdAllNotes() {
  return state.tracks.reduce((n, t) => n + (t.type === 'drums' ? 0 : gdCount(t)), 0);
}
function gdNote(t, bar, step, n, v, l) {
  const i = bar * 16 + step;
  if (i >= 0 && i < t.steps.length) t.steps[i] = { n, v: v || .8, l: l || 2 };
}
function gdLog(action, label, detail) {
  try { if (typeof studioLog !== 'undefined' && studioLog.record) studioLog.record(action, label, detail); } catch (e) {}
}
function gdSaveFlag(done) {
  try { localStorage.setItem('kagura_onboard_v1', JSON.stringify({ done: !!done, step: gd.step, at: Date.now() })); } catch (e) {}
}

function gdCreateProject() {
  const inp = $('#gdName');
  const name = (inp && inp.value.trim() || '我的第一首歌').slice(0, 40);
  const bpm = gd.bpm;
  if (gd.created && !confirm('重新建一个「' + name + '」会替换当前工程，确定吗？')) return;
  const mk = (id, name, instId, color, vol, fx) => ({
    id, name, type: instById(instId).engine === 'drums' ? 'drums' : 'inst',
    instId, color, vol, pan: 0, mute: false, solo: false,
    fx: fxDef(fx), steps: new Array(state.bars * 16).fill(null)
  });
  stopPlay(true);
  state.name = name; state.bpm = bpm;
  state.tracks = [
    mk('gd_d', '808 鼓组', 'drum808', '#f3a257', 78, { reverb: 6 }),
    mk('gd_b', '原声贝斯', 'bass', '#8b7bf6', 76, { eqLow: 2, comp: 18 }),
    mk('gd_k', '电钢 Rhodes', 'rhodes', '#43cbb8', 80, { reverb: 24, delay: 8 }),
    mk('gd_l', '霓虹拨弦', 'pluck', '#f17494', 74, { reverb: 28, delay: 22 })
  ];
  state.selId = state.tracks[0].id; state.bar = 0; state.cursorStep = 0; state.playhead = 0;
  state.liveCells = new Array(16).fill(null);
  state.arrangement = new Array(state.bars).fill(1);
  state.masterEQ = { low: -3, mid: 2, high: 4 }; state.masterTrim = 1; state.polished = false;
  state.rollSel = null; state.rollOct = 3; state.noteOct = 2; state.drum = 0; state.note = 60;
  state.chordMode = false; state.writeMode = false;
  undoStack.length = 0; redoStack.length = 0;
  stepDur = 60 / state.bpm / 4;
  rebuildNodes(); renderAll(); save();
  gd.created = true; gd.name = name;
  gdLog('onboarding', '引导 · 创建第一首作品', { name, bpm, tracks: state.tracks.length });
  toast('工程已创建 · ' + name);
}

function gdFillDrums() {
  const t = state.tracks[0]; if (!t) return;
  pushUndo();
  [0, 8].forEach(s => noteDrum(t, s, 0, .95));
  [4, 12].forEach(s => noteDrum(t, s, 1, .86));
  for (let i = 0; i < 16; i += 2) noteDrum(t, i, 2, i % 4 ? .34 : .5);
  renderTracks(); markDirty(); buzz(20);
}
function noteDrum(t, s, n, v) { const i = s; if (i < t.steps.length) t.steps[i] = { n, v, l: 1 }; }

function gdFillBass() {
  const t = state.tracks[1]; if (!t) return;
  pushUndo();
  gdNote(t, 0, 0, 33, .9, 4); gdNote(t, 0, 6, 33, .72, 2);
  gdNote(t, 0, 8, 40, .82, 4); gdNote(t, 0, 14, 40, .68, 2);
  renderTracks(); renderNoteBar(); markDirty(); buzz(20);
}
function gdFillMelody() {
  const t = state.tracks[2]; if (!t) return;
  pushUndo();
  [[0, 57], [4, 60], [8, 64], [12, 69]].forEach(([s, n]) => gdNote(t, 0, s, n, .76, 3));
  state.selId = t.id; renderTracks(); renderNoteBar(); drawRoll(); markDirty(); buzz(20);
}
async function gdDoPolish() {
  if (typeof polishBusy !== 'undefined' && polishBusy) { toast('正在打磨，稍等一下'); return; }
  try {
    const r = await autoPolish({ rounds: 2, resetBaseline: true });
    if (r) { gd.polished = true; gdLog('onboarding', '引导 · 一键质检打磨', { before: r.before, after: r.after }); }
  } catch (e) { toast('打磨异常：' + (e && e.message || e)); }
}
function gdDoExport() {
  if (state.playing) stopPlay(true);
  exportWav();
  gdLog('onboarding', '引导 · 导出第一首 WAV', { name: state.name });
}

const GD_STEPS = [
  {
    id: 'create', view: 'tracks', title: '第 1 步 · 建你的第一个工程',
    desc: '给作品起个名字、挑个速度，点「创建我的工程」生成 4 条空白轨道，从演示曲切换到属于你的画布。',
    tip: '预计 3 分钟完成。每一步都能点「给我灵感」一键铺好，也能直接跳过。',
    extra: () => '<div class="gd-field"><label>作品名</label><input class="gd-input" id="gdName" value="' + esc(gd.name) + '" maxlength="40"></div>' +
      '<div class="gd-field"><label>速度</label><div class="gd-bpm">' + [80, 100, 120].map(b =>
        '<button data-bpm="' + b + '" class="' + (gd.bpm === b ? 'on' : '') + '">' + b + ' BPM</button>').join('') + '</div></div>',
    check: () => gd.created,
    primary: '创建我的工程', onPrimary: gdCreateProject
  },
  {
    id: 'drums', view: 'tracks', title: '第 2 步 · 点亮鼓点',
    desc: '点第一条「808 鼓组」的格子写节拍：第 1 格底鼓、第 5 和第 13 格军鼓、隔一格点一下踩镲。点亮 4 个格子就过关。',
    tip: '上方「鼓件」可切换底鼓/军鼓/踩镲，每点一格都会立刻试听。',
    target: '#trackList .track:nth-child(1)',
    quick: '给我一个基础律动', onQuick: gdFillDrums,
    check: () => gdCount(state.tracks[0]) >= 4
  },
  {
    id: 'bass', view: 'tracks', title: '第 3 步 · 铺一条低音线',
    desc: '点第二条「原声贝斯」的格子，用 −/+ 选低音音高，在第 1 小节点两三个格子。有了低音，节奏就有了重量。',
    tip: '点轨道名字可选中该轨，音高条会跟着切换；也可以先点「给我灵感」看效果再改。',
    target: '#trackList .track:nth-child(2)',
    quick: '帮我铺根音', onQuick: gdFillBass,
    check: () => gdAllNotes() >= 2
  },
  {
    id: 'melody', view: 'roll', title: '第 4 步 · 在卷帘里画旋律',
    desc: '横轴是 16 个步进，纵轴是音高。点空格加音符，按住拖动可改位置与音高，拖右缘改长短。写 3 个音符就过关。',
    tip: '开「和弦」后点同一格的不同音高，可以叠多声部和弦。',
    target: '#rollCanvas',
    quick: '给个 A 小调琶音', onQuick: gdFillMelody,
    onEnter: () => {
      const t = state.tracks[2]; if (t) state.selId = t.id;
      state.rollOct = 3; state.bar = 0;
      renderTracks(); renderNoteBar(); renderInstTarget(); setView('roll');
      gd.melodyBase = gdAllNotes();
    },
    check: () => gdAllNotes() - gd.melodyBase >= 3
  },
  {
    id: 'listen', view: 'tracks', title: '第 5 步 · 听一听你的作品',
    desc: '点金色播放键试听 4 小节。想换感觉可以点顶部 BPM 改速度，或到「混音」页转效果旋钮。',
    tip: '播放时上方走带会显示当前小节与电平表；满意了再继续。',
    target: '#playBtn',
    check: () => state.playing === true
  },
  {
    id: 'polish', view: 'studio', title: '第 6 步 · 让软件自动打磨',
    desc: '在「打磨」页运行质检，看看六维评分与问题清单，再点「一键智能打磨」自动收紧混音与编曲。',
    tip: '每轮调整都会保存中间音频与版本节点，可随时回放、A/B 试听或回滚。',
    target: '#studioTools',
    quick: '一键质检并打磨', onQuick: gdDoPolish,
    onEnter: () => {
      stopPlay(true); setView('studio');
      gd.polishBase = (typeof studioLog !== 'undefined' ? studioLog.events.filter(e => e.action === 'polish_done').length : 0);
    },
    check: () => gd.polished || state.polished === true ||
      (typeof studioLog !== 'undefined' && studioLog.events.filter(e => e.action === 'polish_done').length > gd.polishBase)
  },
  {
    id: 'export', view: 'studio', title: '第 7 步 · 导出第一首成品',
    desc: '点下方按钮导出 WAV 混音，也能走右上角菜单 → 导出 WAV。文件会存到手机里，作品同时自动保存在本机。',
    tip: '导出的 WAV 包含全部轨道与效果器，可直接分享或导出到音乐App。',
    target: '#menuBtn',
    quick: '导出 WAV 成品', onQuick: gdDoExport,
    onEnter: () => { gd.exportBase = (typeof studioLog !== 'undefined' ? studioLog.events.filter(e => e.action === 'export').length : 0); },
    check: () => gd.exported ||
      (typeof studioLog !== 'undefined' && studioLog.events.filter(e => e.action === 'export').length > gd.exportBase) ||
      /导出成功/.test(($('#toast') || {}).textContent || '')
  }
];

function gdApplyHighlight(force) {
  if (!force && $('.gd-hi')) return;
  $$('.gd-hi').forEach(el => el.classList.remove('gd-hi'));
  if (!gd.active) return;
  const st = GD_STEPS[gd.step];
  if (!st || !st.target) return;
  const el = $(st.target);
  if (!el) return;
  const hi = el.closest('.roll-wrap,.track') || el;
  hi.classList.add('gd-hi');
}
function gdRender() {
  if (!gd.active) return;
  const st = GD_STEPS[gd.step], card = $('#gdCard');
  const dots = GD_STEPS.map((_, i) => '<i class="' + (i < gd.step ? 'done' : i === gd.step ? 'on' : '') + '"></i>').join('');
  card.innerHTML =
    '<div class="gd-top"><span class="gd-step">新手引导 · ' + (gd.step + 1) + ' / ' + GD_STEPS.length + '</span>' +
      '<div class="gd-dots">' + dots + '</div><button class="gd-x" id="gdX" title="退出引导">×</button></div>' +
    '<div class="gd-title">' + st.title + '</div>' +
    '<div class="gd-desc">' + st.desc + '</div>' +
    (st.extra ? '<div class="gd-extra">' + st.extra() + '</div>' : '') +
    (st.tip ? '<div class="gd-tip">' + st.tip + '</div>' : '') +
    '<div class="gd-actions">' +
      (st.onPrimary ? '<button class="mini-btn gd-main" id="gdPrimary">' + st.primary + '</button>' : '') +
      (st.onQuick ? '<button class="mini-btn gd-main" id="gdQuick">' + st.quick + '</button>' : '') +
      (gd.step > 0 ? '<button class="mini-btn gd-ghost" id="gdPrev">上一步</button>' : '') +
      (gd.step < GD_STEPS.length - 1 ? '<button class="mini-btn gd-ghost" id="gdSkip">跳过此步</button>' : '') +
    '</div>';
  $('#gdX').onclick = () => gdExit(false);
  if (st.onPrimary) {
    $$('#gdCard .gd-bpm button').forEach(b => b.onclick = () => {
      gd.bpm = +b.dataset.bpm; $$('#gdCard .gd-bpm button').forEach(x => x.classList.toggle('on', x === b));
    });
    $('#gdPrimary').onclick = st.onPrimary;
  }
  if (st.onQuick) $('#gdQuick').onclick = st.onQuick;
  if ($('#gdPrev')) $('#gdPrev').onclick = () => gdGoto(gd.step - 1);
  if ($('#gdSkip')) $('#gdSkip').onclick = () => {
    gd.doneSteps[gd.step] = true; gdLog('onboarding', '引导 · 跳过 ' + st.title);
    toast('已跳过，继续下一步'); gdGoto(gd.step + 1);
  };
  gdApplyHighlight(true);
  if (st.target) {
    const el = $(st.target);
    if (el) {
      const hi = el.closest('.roll-wrap,.track') || el;
      try { hi.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    }
  }
}
function gdGoto(i) {
  if (!gd.active) return;
  if (i >= GD_STEPS.length) { gdFinish(); return; }
  gd.step = Math.max(0, i); gd.advancing = false;
  const st = GD_STEPS[gd.step];
  if (st.onEnter) st.onEnter();
  else if (st.view && state.view !== st.view) setView(st.view);
  gdRender();
}
function gdFinish() {
  gd.active = false; clearInterval(gd.timer); gd.timer = null;
  $$('.gd-hi').forEach(el => el.classList.remove('gd-hi'));
  $('#gdShade').classList.remove('on'); $('#gdCard').classList.remove('on');
  gdSaveFlag(true);
  gdLog('onboarding', '引导完成 · 第一首作品已导出', { name: state.name, tracks: state.tracks.length });
  const rep = (typeof lastReport !== 'undefined') ? lastReport : null;
  const card = $('#gdCard');
  card.innerHTML =
    '<div class="gd-top"><span class="gd-step">完成 · 1 / 1</span><div class="gd-dots">' +
      GD_STEPS.map(() => '<i class="done"></i>').join('') + '</div><button class="gd-x" id="gdX">×</button></div>' +
    '<div class="gd-title">第一首作品完成</div>' +
    '<div class="gd-desc">「' + esc(state.name) + '」已导出 WAV 并自动保存在本机。' +
      (rep ? '质检评分 ' + rep.score.total + ' 分，' + rep.issues.length + ' 项待优化。' : '') +
      ' 接下来可以录人声、用钢琴变调，或到「打磨」跑一轮自动优化。</div>' +
    '<div class="gd-actions"><button class="mini-btn gd-main" id="gdDone">完成引导</button>' +
      '<button class="mini-btn" id="gdReplay">再听一遍</button></div>';
  card.classList.add('on'); $('#gdShade').classList.add('on');
  const gdCloseFinish = () => { card.classList.remove('on'); $('#gdShade').classList.remove('on'); $('#toast').classList.remove('gd-up'); };
  $('#gdX').onclick = gdCloseFinish;
  $('#gdDone').onclick = () => { gdCloseFinish(); toast('引导完成 · 尽情创作吧'); };
  $('#gdReplay').onclick = () => { gdCloseFinish(); startPlay(); };
  buzz(45);
}
function gdTick() {
  if (!gd.active || gd.advancing) return;
  gdApplyHighlight();
  const st = GD_STEPS[gd.step];
  let ok = false;
  try { ok = !!st.check(); } catch (e) { ok = false; }
  if (!ok) return;
  gd.advancing = true; gd.doneSteps[gd.step] = true;
  gdLog('onboarding', '引导完成 · ' + st.title, { step: gd.step + 1 });
  buzz(22); toast('完成 · ' + st.title.replace(/^第 \d+ 步 · /, ''));
  const at = gd.step;
  setTimeout(() => { if (gd.active && gd.step === at) gdGoto(at + 1); }, 720);
}
function gdExit(completed) {
  gd.active = false; clearInterval(gd.timer); gd.timer = null;
  $$('.gd-hi').forEach(el => el.classList.remove('gd-hi'));
  $('#gdShade').classList.remove('on'); $('#gdCard').classList.remove('on');
  $('#toast').classList.remove('gd-up');
  gdSaveFlag(completed);
}
function startOnboarding(fresh) {
  if ($('#welcome')) $('#welcome').classList.remove('on');
  $('#toast').classList.add('gd-up');
  gd.active = false; clearInterval(gd.timer);
  if (fresh !== false) {
    gd.step = 0; gd.created = false; gd.polished = false; gd.exported = false;
    gd.doneSteps = {}; gd.advancing = false;
  }
  gd.active = true;
  $('#gdShade').classList.add('on'); $('#gdCard').classList.add('on');
  if (!gd.maskObs && typeof MutationObserver !== 'undefined') {
    gd.maskObs = new MutationObserver(() => {
      const c = $('#gdCard');
      if (c) c.classList.toggle('gd-hidden', $('#mask').classList.contains('on'));
    });
    gd.maskObs.observe($('#mask'), { attributes: true, attributeFilter: ['class'] });
  }
  gdGoto(gd.step);
  gd.timer = setInterval(gdTick, 200);
}
function initOnboarding() {
  const g = $('#wGuide');
  if (g) g.onclick = () => startOnboarding(true);
}
