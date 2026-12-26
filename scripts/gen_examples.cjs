// 生成 examples/ 示例工程文件（可在 App 菜单「导出/导入工程」粘贴导入）
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'examples');
fs.mkdirSync(OUT, { recursive: true });
const STEP = 16, BARS = 4, TOTAL = BARS * STEP;
const steps = () => new Array(TOTAL).fill(null);
const put = (arr, bar, s, n, v, l) => { const i = bar * STEP + s; if (i < arr.length) arr[i] = { n, v: v || .8, l: l || 2 }; };
const fx = o => Object.assign({ eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0, drive: 0, delay: 0, reverb: 0, bypass: false }, o || {});
const track = (name, instId, type, color, st, f, vol, pan) => ({ id: 'ex_' + name, name, type, instId, color, vol: vol || 78, pan: pan || 0, mute: false, solo: false, fx: fx(f), steps: st });
const proj = (name, bpm, tracks) => ({ name, bpm, bars: BARS, swing: 0, masterVol: 85, tracks, liveCells: new Array(16).fill(null) });

/* ---------- Lo-Fi Chill · 84BPM ---------- */
const lofiDrums = steps(), lofiBass = steps(), lofiKeys = steps(), lofiBell = steps();
for (let b = 0; b < BARS; b++) {
  put(lofiDrums, b, 0, 0, .9, 1); put(lofiDrums, b, 7, 0, .55, 1); put(lofiDrums, b, 10, 0, .62, 1);
  put(lofiDrums, b, 4, 1, .7, 1); put(lofiDrums, b, 12, 1, .74, 1); put(lofiDrums, b, 12, 4, .32, 1);
  [0, 3, 6, 9, 12, 15].forEach(s => put(lofiDrums, b, s, 2, .26 + (s % 6 ? 0 : .1), 1));
  if (b === 3) { put(lofiDrums, b, 14, 5, .5, 1); put(lofiDrums, b, 15, 3, .4, 1); }
  const r = [33, 33, 29, 31][b];
  put(lofiBass, b, 0, r, .85, 6); put(lofiBass, b, 10, r + 7, .6, 4);
  const ch = [[57, 60, 64], [57, 60, 64], [53, 57, 60], [55, 59, 62]][b];
  put(lofiKeys, b, 0, ch, .6, 7); put(lofiKeys, b, 9, ch, .45, 4);
  put(lofiBell, b, 2, [76, 76, 72, 74][b], .5, 2); put(lofiBell, b, 8, [79, 81, 76, 79][b], .48, 2);
}
fs.writeFileSync(path.join(OUT, 'lofi-chill.json'), JSON.stringify(proj('Lo-Fi Chill（示例）', 84, [
  track('Lo-Fi 鼓组', 'drumAcoustic', 'drums', '#e8d06a', lofiDrums, { comp: 20 }, 82),
  track('Lo-Fi 贝斯', 'bass', 'inst', '#8b7bf6', lofiBass, { eqLow: 3, comp: 25 }, 78),
  track('电钢和弦', 'rhodes', 'inst', '#43cbb8', lofiKeys, { reverb: 30, delay: 12 }, 70, -8),
  track('钟琴点缀', 'bell', 'inst', '#f7dcab', lofiBell, { reverb: 35, delay: 30 }, 58, 12)
])));

/* ---------- Trap Beat · 140BPM ---------- */
const trapDrums = steps(), trap808 = steps(), trapArp = steps();
for (let b = 0; b < BARS; b++) {
  put(trapDrums, b, 0, 0, .95, 1); put(trapDrums, b, 6, 0, .7, 1); put(trapDrums, b, 10, 0, .76, 1);
  put(trapDrums, b, 8, 1, .8, 1);
  [0, 1, 2, 4, 6, 7, 9, 11, 12, 14, 15].forEach((s, i) => put(trapDrums, b, s, 2, .3 + (i % 3 ? 0 : .15), 1));
  if (b % 2) put(trapDrums, b, 14, 3, .5, 1);
  const r = [33, 33, 36, 31][b];
  put(trap808, b, 0, r, .95, 6); put(trap808, b, 6, r, .75, 4); put(trap808, b, 10, r + 3, .8, 5);
  const arp = [69, 72, 76, 81];
  [0, 2, 4, 7, 9, 12, 14].forEach((s, i) => put(trapArp, b, s, arp[(i + b) % 4], .5 + (i % 2) * .12, 2));
}
fs.writeFileSync(path.join(OUT, 'trap-beat.json'), JSON.stringify(proj('Trap Beat（示例）', 140, [
  track('陷阱鼓组', 'drum808', 'drums', '#f17494', trapDrums, {}, 84),
  track('808 贝斯', 'sub', 'inst', '#6f63e8', trap808, { drive: 15, comp: 25 }, 80),
  track('暗色琶音', 'pluck', 'inst', '#5ea0ff', trapArp, { delay: 28, reverb: 20 }, 64)
])));

console.log('examples written:', fs.readdirSync(OUT).join(', '));
