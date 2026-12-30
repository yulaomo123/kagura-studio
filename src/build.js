// Kagura Studio v2 单文件构建：template.html + app.js + 数据 → 单文件 index.html
const fs = require('fs');
const path = require('path');
const SRC = __dirname;
const ROOT = path.resolve(SRC, '..');
const OUT = path.join(ROOT, 'app', 'src', 'main', 'assets', 'index.html');
const PREVIEW = path.join(ROOT, 'output', 'KaguraStudio.html');

const instruments = [
  { id: 'piano',      name: '原声钢琴',   cat: '键盘', color: '#f3d08a', engine: 'piano' },
  { id: 'rhodes',     name: '电钢 Rhodes',cat: '键盘', color: '#43cbb8', engine: 'rhodes' },
  { id: 'organ',      name: '复古风琴',   cat: '键盘', color: '#e8d06a', engine: 'organ' },
  { id: 'guitar',     name: '原声吉他',   cat: '吉他', color: '#e9a86e', engine: 'guitar' },
  { id: 'electrics',  name: '清音电吉他', cat: '吉他', color: '#f17494', engine: 'electrics' },
  { id: 'bass',       name: '原声贝斯',   cat: '贝斯', color: '#8b7bf6', engine: 'bass' },
  { id: 'sub',        name: '合成贝斯',   cat: '贝斯', color: '#6f63e8', engine: 'synth', preset: 'bass' },
  { id: 'strings',    name: '弦乐合奏',   cat: '弦乐', color: '#c3a0ff', engine: 'strings' },
  { id: 'pad',        name: '模拟铺底',   cat: '合成', color: '#5ea0ff', engine: 'synth', preset: 'pad' },
  { id: 'pluck',      name: '霓虹拨弦',   cat: '合成', color: '#43cbb8', engine: 'synth', preset: 'pluck' },
  { id: 'lead',       name: '主音合成',   cat: '合成', color: '#f17494', engine: 'synth', preset: 'lead' },
  { id: 'bell',       name: '玻璃钟琴',   cat: '合成', color: '#f7dcab', engine: 'synth', preset: 'bell' },
  { id: 'drum808',    name: '808 鼓机',   cat: '鼓组', color: '#f3a257', engine: 'drums' },
  { id: 'drumAcoustic',name:'原声鼓组',   cat: '鼓组', color: '#e8d06a', engine: 'drums' },
  { id: 'voice',      name: '人声采样',   cat: '采样', color: '#f7a8c4', engine: 'sampler' }
];
const drums = [
  { name: '底鼓', en: 'KICK',  color: '#f3a257' },
  { name: '军鼓', en: 'SNARE', color: '#f17494' },
  { name: '闭镲', en: 'C-HAT', color: '#e8d06a' },
  { name: '开镲', en: 'O-HAT', color: '#e8d06a' },
  { name: '拍手', en: 'CLAP',  color: '#43cbb8' },
  { name: '低通', en: 'TOM L', color: '#8b7bf6' },
  { name: '中通', en: 'TOM M', color: '#8b7bf6' },
  { name: '高通', en: 'TOM H', color: '#8b7bf6' },
  { name: '边击', en: 'RIM',   color: '#5ea0ff' },
  { name: '吊镲', en: 'CRASH', color: '#f7dcab' },
  { name: '叮镲', en: 'RIDE',  color: '#e8d06a' },
  { name: '沙锤', en: 'SHAKER',color: '#f7dcab' }
];

const BARS = 4, STEP = 16, TOTAL = BARS * STEP;
const stepArr = () => new Array(TOTAL).fill(null);
function put(arr, bar, step, n, v, l) { const i = bar * STEP + step; if (i >= 0 && i < arr.length) arr[i] = { n, v: v || .8, l: l || 2 }; }

// 演示曲：Midnight Neon（A小调 92BPM）
const demoDrums = stepArr(), demoBass = stepArr(), demoKeys = stepArr(), demoGuitar = stepArr(), demoLead = stepArr();
const roots = [33, 29, 36, 31], chords = [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]];
for (let b = 0; b < BARS; b++) {
  put(demoDrums, b, 0, 0, .95, 1); put(demoDrums, b, 8, 0, .88, 1);
  put(demoDrums, b, 4, 1, .84, 1); put(demoDrums, b, 12, 1, .86, 1);
  put(demoDrums, b, b % 2 ? 10 : 6, 0, .64, 1);
  for (let i = 0; i < 16; i += 2) put(demoDrums, b, i, 2, i % 4 ? .34 : .5, 1);
  if (b === 0) put(demoDrums, b, 0, 9, .42, 1);
  if (b === 3) put(demoDrums, b, 14, 3, .55, 1);
  const r = roots[b];
  put(demoBass, b, 0, r, .9, 4); put(demoBass, b, 6, r, .72, 2);
  put(demoBass, b, 10, r + 12, .62, 2); put(demoBass, b, 14, r + 7, .7, 2);
  const ch = chords[b];
  put(demoKeys, b, 0, ch, .78, 5); put(demoKeys, b, 6, ch, .58, 3); put(demoKeys, b, 11, ch, .66, 4);
  [0, 3, 6, 8, 11, 14].forEach((s, i) => put(demoGuitar, b, s, [ch[0] + 12, ch[1] + 12, ch[2] + 12][i % 3], .48 + (i % 2) * .12, 2));
  const arp = [ch[0] + 12, ch[1] + 12, ch[2] + 12, ch[1] + 24, ch[2] + 12, ch[0] + 12];
  [2, 4, 7, 9, 12, 14].forEach((s, i) => put(demoLead, b, s, arp[(i + b) % arp.length], i % 2 ? .55 : .72, 2));
}

const fxDef = (o) => Object.assign({ eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0, drive: 0, delay: 0, reverb: 0, bypass: false }, o || {});
const track = (id, name, instId, color, steps, fx, vol, pan) => ({
  id, name, type: instruments.find(i => i.id === instId).engine === 'drums' ? 'drums' : 'inst',
  instId, color, vol: vol || 78, pan: pan || 0, mute: false, solo: false,
  fx: fxDef(fx), steps
});

const loops = [
  { id: 'neon_drums', name: '霓虹鼓组', cat: '鼓组', bpm: 92, key: '—', color: '#f3a257', instId: 'drum808', seed: 11,
    pattern: [[0,0,.95],[8,0,.88],[4,1,.84],[12,1,.86],[6,0,.62],[0,2,.5],[2,2,.34],[4,2,.5],[6,2,.34],[8,2,.5],[10,2,.34],[12,2,.5],[14,2,.34]] },
  { id: 'lofi_break', name: 'Lo-Fi 碎拍', cat: '鼓组', bpm: 84, key: '—', color: '#e8d06a', instId: 'drumAcoustic', seed: 27,
    pattern: [[0,0,.9],[3,2,.28],[6,0,.55],[7,1,.72],[10,2,.3],[12,1,.78],[14,0,.6],[15,2,.26],[12,4,.36]] },
  { id: 'trap_hats', name: '陷阱节拍', cat: '鼓组', bpm: 140, key: '—', color: '#f17494', instId: 'drum808', seed: 43,
    pattern: [[0,0,.92],[6,0,.7],[10,0,.76],[8,1,.82],[0,2,.42],[1,2,.3],[2,2,.45],[4,2,.38],[5,2,.28],[7,2,.42],[9,2,.34],[11,2,.4],[12,2,.48],[14,3,.5],[15,2,.42]] },
  { id: 'house_groove', name: '浩室四拍', cat: '鼓组', bpm: 124, key: '—', color: '#5ea0ff', instId: 'drumAcoustic', seed: 61,
    pattern: [[0,0,.95],[4,0,.9],[8,0,.92],[12,0,.9],[4,4,.65],[12,4,.65],[2,3,.45],[6,3,.45],[10,3,.45],[14,3,.45],[0,11,.3],[4,11,.3],[8,11,.3],[12,11,.3]] },
  { id: 'deep_bass', name: '深潜贝斯', cat: '贝斯', bpm: 92, key: 'A min', color: '#8b7bf6', instId: 'bass', seed: 59,
    pattern: [[0,33,.9],[6,33,.7],[10,45,.6],[14,40,.72]] },
  { id: 'warm_keys', name: '暖调电钢', cat: '和弦', bpm: 92, key: 'A min', color: '#43cbb8', instId: 'rhodes', seed: 73,
    pattern: [[0,[57,60,64],.76],[6,[57,60,64],.54],[11,[57,60,64],.62]] },
  { id: 'piano_ballad', name: '叙事钢琴', cat: '和弦', bpm: 76, key: 'C maj', color: '#f3d08a', instId: 'piano', seed: 83,
    pattern: [[0,[48,55,60,64],.75],[4,67,.55],[8,[53,60,65,69],.72],[12,72,.5]] },
  { id: 'glass_arp', name: '玻璃琶音', cat: '旋律', bpm: 110, key: 'C maj', color: '#5ea0ff', instId: 'pluck', seed: 89,
    pattern: [[0,72,.7],[2,76,.62],[4,79,.68],[6,84,.58],[8,79,.66],[10,76,.6],[12,74,.64],[14,79,.7]] },
  { id: 'air_pad', name: '氛围铺底', cat: '和弦', bpm: 80, key: 'F maj', color: '#c3a0ff', instId: 'pad', seed: 101,
    pattern: [[0,[53,57,60,64],.68],[8,[55,59,62,65],.62]] },
  { id: 'bell_drop', name: '钟琴点缀', cat: '旋律', bpm: 96, key: 'A min', color: '#f7dcab', instId: 'bell', seed: 131,
    pattern: [[0,81,.62],[3,84,.5],[7,88,.55],[10,84,.48],[14,79,.6]] },
  { id: 'acoustic_strum', name: '吉他扫弦', cat: '吉他', bpm: 96, key: 'G maj', color: '#e9a86e', instId: 'guitar', seed: 149,
    pattern: [[0,[55,59,62,67],.7],[6,[55,59,62,67],.55],[8,[57,60,64,67],.68],[14,[55,59,62,67],.6]] },
  { id: 'sub_pulse', name: '低频脉冲', cat: '贝斯', bpm: 124, key: 'F min', color: '#6f63e8', instId: 'sub', seed: 163,
    pattern: [[0,41,.9],[3,41,.65],[6,41,.75],[8,48,.8],[11,44,.7],[14,41,.72]] }
];

const smartStyles = [
  { id: 'pop',    name: '流行 Pop',    bpm: 100, kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  { id: 'rock',   name: '摇滚 Rock',   bpm: 128, kick: [0, 3, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14] },
  { id: 'hiphop', name: '嘻哈 Hip-Hop',bpm: 90,  kick: [0, 6, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14, 15] },
  { id: 'edm',    name: '电子 EDM',    bpm: 126, kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14] },
  { id: 'lofi',   name: 'Lo-Fi',       bpm: 82,  kick: [0, 7, 10], snare: [4, 12], hat: [0, 3, 6, 9, 12, 15] },
  { id: 'trap',   name: '陷阱 Trap',   bpm: 140, kick: [0, 6, 10], snare: [8], hat: [0, 1, 2, 4, 6, 7, 9, 11, 12, 14, 15] }
];

const demo = {
  name: 'Midnight Neon', bpm: 92, bars: BARS, masterVol: 85,
  tracks: [
    track('t_drums', '808 鼓组', 'drum808', '#f3a257', demoDrums, { reverb: 4 }, 74),
    track('t_bass', '原声贝斯', 'bass', '#8b7bf6', demoBass, { eqLow: 2, comp: 25 }, 68),
    track('t_keys', '电钢 Rhodes', 'rhodes', '#43cbb8', demoKeys, { reverb: 26, delay: 10 }, 82, -14),
    track('t_guitar', '原声吉他', 'guitar', '#e9a86e', demoGuitar, { reverb: 18 }, 78, 16),
    track('t_lead', '霓虹拨弦', 'pluck', '#f17494', demoLead, { reverb: 32, delay: 28 }, 78, 10)
  ]
};

function makeTemplate(id, name, bpm, specs) {
  const tracks = specs.map((s, i) => track('tp_' + id + '_' + i, s[0], s[1], instruments.find(x => x.id === s[1]).color, stepArr(), s[2] || {}, s[3] || 76));
  return { id, name, bpm, bars: BARS, tracks };
}
const templates = [
  { id: 'blank', name: '空白工程', desc: '从零开始，只留一条钢琴轨', bpm: 100,
    tracks: [track('t0', '原声钢琴', 'piano', '#f3d08a', stepArr(), { reverb: 12 }, 80)] },
  { id: 'band', name: '流行乐队', desc: '原声鼓 + 贝斯 + 钢琴 + 吉他', bpm: 100,
    tracks: [
      track('b0', '原声鼓组', 'drumAcoustic', '#e8d06a', stepArr(), {}, 82),
      track('b1', '原声贝斯', 'bass', '#8b7bf6', stepArr(), { comp: 20 }, 78),
      track('b2', '原声钢琴', 'piano', '#f3d08a', stepArr(), { reverb: 15 }, 72),
      track('b3', '原声吉他', 'guitar', '#e9a86e', stepArr(), { reverb: 12 }, 68)
    ] },
  { id: 'edm', name: '电子舞曲', desc: '808 鼓 + 合成贝斯 + 铺底 + 主音', bpm: 126,
    tracks: [
      track('e0', '808 鼓机', 'drum808', '#f3a257', stepArr(), {}, 84),
      track('e1', '合成贝斯', 'sub', '#6f63e8', stepArr(), { drive: 12 }, 80),
      track('e2', '模拟铺底', 'pad', '#5ea0ff', stepArr(), { reverb: 35 }, 68),
      track('e3', '主音合成', 'lead', '#f17494', stepArr(), { delay: 30, reverb: 22 }, 70)
    ] },
  { id: 'vocal', name: '人声弹唱', desc: '吉他 + 钢琴 + 预留人声录音轨', bpm: 88,
    tracks: [
      track('v0', '原声吉他', 'guitar', '#e9a86e', stepArr(), { reverb: 18 }, 78),
      track('v1', '原声钢琴', 'piano', '#f3d08a', stepArr(), { reverb: 20 }, 70),
      { id: 'v2', name: '人声录音', type: 'audio', instId: 'audio', color: '#5ea0ff', vol: 95, pan: 0,
        mute: false, solo: false, fx: fxDef({ reverb: 12, comp: 30 }), steps: stepArr(), startStep: 0, durationSteps: 0, audioData: null }
    ] }
];

const DATA = { instruments, drums, loops, smartStyles, templates, demo };
const tpl = fs.readFileSync(path.join(SRC, 'template.html'), 'utf8');
const core = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
const oPath = path.join(SRC, 'onboarding.js');
const onboarding = fs.existsSync(oPath) ? fs.readFileSync(oPath, 'utf8') : '';
const qPath = path.join(SRC, 'quality.js');
const quality = fs.existsSync(qPath) ? fs.readFileSync(qPath, 'utf8') : '';
const js = core + '\n' + onboarding + '\n' + (quality ? quality : '})();');
const html = tpl.replace('__APP_JS__', () => js).replace('__DATA_JSON__', () => JSON.stringify(DATA));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.mkdirSync(path.dirname(PREVIEW), { recursive: true });
fs.writeFileSync(OUT, html, 'utf8');
fs.writeFileSync(PREVIEW, html, 'utf8');
console.log('Built v2:', OUT, (html.length / 1024).toFixed(1) + ' KB');
