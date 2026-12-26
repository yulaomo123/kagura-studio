const { spawn } = require('child_process');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const p = spawn(EDGE, ['--headless=new', '--remote-debugging-port=9356', '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-d5'),
  '--no-first-run', '--disable-gpu', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let t; for (let i = 0; i < 50; i++) { try { t = (await (await fetch('http://127.0.0.1:9356/json/list')).json()).find(x => x.type === 'page'); break; } catch (e) { await sleep(150); } }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const send = (m, pa = {}) => new Promise((res, rej) => { const i = ++id; const f = e => { const d = JSON.parse(e.data); if (d.id === i) { ws.removeEventListener('message', f); d.error ? rej(d.error) : res(d.result); } }; ws.addEventListener('message', f); ws.send(JSON.stringify({ id: i, method: m, params: pa })); });
  await send('Runtime.enable');
  await send('Page.navigate', { url: 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/') }); await sleep(700);
  const ev = async ex => { const r = await send('Runtime.evaluate', { expression: ex, returnByValue: true }); if (r.exceptionDetails) console.log('EXC:', r.exceptionDetails.exception?.description); return r.result && r.result.value; };
  await ev('window.addEventListener("error",e=>{window.__err=(window.__err||"")+e.message+" | "+e.filename+":"+e.lineno+"\\n"});window.addEventListener("unhandledrejection",e=>{window.__err=(window.__err||"")+e.reason+"\\n"});"ok"');
  console.log('clicked:', await ev('document.querySelector("#menuBtn").click();document.querySelector("#mProj").click();"done"'));
  console.log('err:', await ev('window.__err||"none"'));
  console.log('pexp:', await ev('!!document.querySelector("#pexp")'));
  ws.close(); p.kill('SIGKILL');
})();
