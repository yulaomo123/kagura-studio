const { spawn } = require('child_process');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const p = spawn(EDGE, ['--headless=new', '--remote-debugging-port=9349', '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-v3diag'),
  '--no-first-run', '--disable-gpu', '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let t; for (let i = 0; i < 50; i++) { try { t = (await (await fetch('http://127.0.0.1:9349/json/list')).json()).find(x => x.type === 'page'); break; } catch (e) { await sleep(150); } }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0, ex = [];
  const send = (m, pa = {}) => new Promise((res, rej) => { const i = ++id; const f = e => { const d = JSON.parse(e.data);
    if (d.method === 'Runtime.exceptionThrown') ex.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    if (d.id === i) { ws.removeEventListener('message', f); d.error ? rej(d.error) : res(d.result); } };
    ws.addEventListener('message', f); ws.send(JSON.stringify({ id: i, method: m, params: pa })); });
  const ev = async s => { const r = await send('Runtime.evaluate', { expression: s, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  await send('Runtime.enable');
  await send('Page.navigate', { url: 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/') }); await sleep(600);
  await ev('localStorage.clear()'); await send('Page.reload'); await sleep(600);
  await ev('document.querySelector("#wStart")?.click()');
  await ev('document.querySelector("#playBtn").click()'); await sleep(400);
  console.log('playing=', await ev('window.__KAGURA__.state.playing'));
  console.log('errBox=', await ev('document.querySelector("#errBox").textContent'));
  console.log('exceptions=', ex.join('\n---\n'));
  const fft = await ev(`(()=>{
    const c=new OfflineAudioContext(1,44100,44100),o=c.createOscillator(),g=c.createGain();
    o.frequency.value=440;g.gain.value=.5;o.connect(g);g.connect(c.destination);o.start();
    return c.startRendering().then(b=>window.__KAGURA__.analyzeBuffer(b,window.__KAGURA__.projectJSON()).share);
  })()`);
  console.log('440Hz FFT share=', JSON.stringify(fft));
  ws.close(); p.kill('SIGKILL');
})();
