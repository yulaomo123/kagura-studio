const { spawn } = require('child_process');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const p = spawn(EDGE, ['--headless=new', '--remote-debugging-port=9346', '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-diag'),
  '--no-first-run', '--disable-gpu', '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let t; for (let i = 0; i < 50; i++) { try { t = (await (await fetch('http://127.0.0.1:9346/json/list')).json()).find(x => x.type === 'page'); break; } catch (e) { await sleep(150); } }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const send = (m, pa = {}) => new Promise((res, rej) => { const i = ++id; const f = e => { const d = JSON.parse(e.data); if (d.id === i) { ws.removeEventListener('message', f); d.error ? rej(d.error) : res(d.result); } }; ws.addEventListener('message', f); ws.send(JSON.stringify({ id: i, method: m, params: pa })); });
  await send('Runtime.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/') }); await sleep(700);
  await send('Runtime.evaluate', { expression: 'localStorage.clear()' }); await send('Page.reload'); await sleep(600);
  await send('Runtime.evaluate', { expression: 'document.querySelector("#wStart")?.click()' });
  const r = await send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async()=>{
    const S=window.__KAGURA__.state, out=[];
    for(const tr of S.tracks){
      S.tracks.forEach(x=>{x.mute=(x.id!==tr.id);x.solo=false;});
      let blob=null;const orig=URL.createObjectURL;URL.createObjectURL=b=>{blob=b;return 'blob:x'};
      await window.__KAGURA__.exportWav();await new Promise(r=>setTimeout(r,120));URL.createObjectURL=orig;
      const dv=new DataView(await blob.arrayBuffer());let peak=0;
      for(let i=44;i<dv.byteLength;i+=2)peak=Math.max(peak,Math.abs(dv.getInt16(i,true)));
      out.push(tr.name+':'+peak);
    }
    S.tracks.forEach(x=>x.mute=false);
    return out.join(' | ');
  })()` });
  console.log(r.result.value); ws.close(); p.kill('SIGKILL');
})();
