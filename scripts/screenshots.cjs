// 批量截取使用说明所需界面截图 → docs/images/
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9352;
const URL = 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'docs', 'images');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url) { for (let i = 0; i < 60; i++) { try { return await (await fetch(url)).json(); } catch (e) { await sleep(150); } } throw new Error('CDP not ready'); }
class CDP {
  constructor() { this.id = 0; this.pending = new Map(); this.ws = null; }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; }
  async shot(name) { await sleep(350); const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); console.log('  ', name); }
}
(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-shots'), '--no-first-run', '--disable-gpu',
    '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const t = (await getJson('http://127.0.0.1:' + PORT + '/json/list')).find(x => x.type === 'page');
    ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(); c.ws = ws;
    ws.onmessage = ev => { const m = JSON.parse(ev.data);
      if (m.id && c.pending.has(m.id)) { const p = c.pending.get(m.id); c.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } };
    await c.send('Runtime.enable'); await c.send('Page.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.send('Page.navigate', { url: URL }); await sleep(500);
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(700);

    await c.shot('01-welcome.png');
    await c.eval('document.querySelector("#wGuide").click()');
    await c.shot('19-onboard.png');
    await c.eval('document.querySelector("#gdX").click()');
    await c.shot('02-tracks.png');

    await c.eval('window.__KAGURA__.setView("roll")');
    await c.eval(`(()=>{const t=window.__KAGURA__.state.tracks.find(x=>x.type==='inst');
      window.__KAGURA__.state.selId=t.id;window.__KAGURA__.renderAll();
      const cv=document.querySelector("#rollCanvas"),r=cv.getBoundingClientRect();
      const px=r.left+42+(r.width-42)/16*0+8, py=r.top+22+8*12+8;
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:px,clientY:py,pointerId:31}));
      cv.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:px+60,clientY:py,pointerId:31}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:31}));})()`);
    await c.shot('03-roll.png');

    await c.eval('window.__KAGURA__.setView("inst")');
    await c.eval('window.__KAGURA__.state.instCat="键盘";window.__KAGURA__.renderInstUI()');
    await c.shot('04-inst-keys.png');
    await c.eval('window.__KAGURA__.state.inst="drum808";window.__KAGURA__.state.instCat="鼓组";window.__KAGURA__.renderInstUI()');
    await c.eval('document.querySelectorAll("#pads .pad")[0].dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerId:32}))');
    await c.shot('05-inst-drums.png');

    await c.eval('window.__KAGURA__.setView("live")');
    await c.eval('window.__KAGURA__.state.liveCells[0]={loopId:"neon_drums",on:true};window.__KAGURA__.state.liveCells[5]={loopId:"deep_bass",on:true};window.__KAGURA__.renderLiveGrid()');
    await c.eval('window.__KAGURA__.startPlay()');
    await c.shot('06-live.png');
    await c.eval('window.__KAGURA__.stopPlay(true)');
    await c.eval('window.__KAGURA__.state.liveCells=new Array(16).fill(null);window.__KAGURA__.renderLiveGrid()');

    await c.eval('window.__KAGURA__.setView("mix")');
    await c.eval('window.__KAGURA__.startPlay()');
    await c.shot('07-mix.png');
    await c.eval('window.__KAGURA__.stopPlay(true)');

    await c.eval('document.querySelector("#menuBtn").click()');
    await c.shot('08-menu.png');
    await c.eval('document.querySelector("#mSettings").click()');
    await c.shot('09-settings.png');
    await c.eval('document.querySelector("#shClose").click()');
    await c.eval('document.querySelector("#helpBtn").click()');
    await c.shot('10-help.png');
    await c.eval('document.querySelector("#shClose").click()');
    await c.eval('document.querySelector("#menuBtn").click()');
    await c.eval('document.querySelector("#mNew").click()');
    await c.shot('11-template.png');
    await c.eval('document.querySelector("#shClose").click()');

    await c.eval('window.NativeAudio={setOrientation:function(){}}');
    await c.eval('window.__KAGURA__.applyOrientation("landscape",true)');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await c.eval('window.__KAGURA__.setView("tracks")');
    await c.shot('12-landscape.png');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.eval('window.__KAGURA__.applyOrientation("auto",true)');

    // v2.2：人声采样乐器 + 时间线
    await c.eval(`(async()=>{
      const K=window.__KAGURA__;
      const o=new OfflineAudioContext(1,22050,44100);
      const os=o.createOscillator();os.frequency.value=440;os.connect(o.destination);os.start();
      const buf=await o.startRendering();
      const t={id:'shot_a1',name:'录音轨',type:'audio',instId:'audio',color:'#5ea0ff',vol:95,pan:0,mute:false,solo:false,
        fx:{eqLow:0,eqMid:0,eqHigh:0,comp:0,drive:0,delay:0,reverb:0,bypass:false},steps:new Array(64).fill(null),clips:[
          {id:'shot_c1',bufId:'shot_c1',startStep:0,durSteps:16,offSteps:0}]};
      K.state.tracks.push(t);K.state.selId='shot_a1';K.getBuffers()['shot_c1']=buf;
      K.test.makeSamplerFromAudio(t);
      K.setView('inst');K.state.inst='voice';K.state.instCat='采样';K.renderInstUI();
      document.querySelector('#piano').scrollIntoView({block:'center'});
    })()`);
    await c.shot('13-sampler.png');

    await c.eval(`(()=>{
      const K=window.__KAGURA__;
      const t=K.state.tracks.find(x=>x.type==='audio');
      t.clips.push({id:'shot_c2',bufId:'shot_c1',startStep:20,durSteps:10,offSteps:0});
      K.setView('timeline');K.renderAll();K.drawTimeline();
    })()`);
    await c.shot('14-timeline.png');

    // v2.3：全半音音高条 + 和弦模式
    await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.instId==='rhodes');
      K.state.selId=t.id;K.state.chordMode=true;K.state.rollOct=4;
      const chords=[[57,60,64],[53,57,60],[48,52,55,59],[55,59,62,64]];
      for(let b=0;b<4;b++)for(const st of [0,8])t.steps[b*16+st]={n:chords[b],v:.8,l:4};
      K.renderAll();K.setView('tracks');
    })()`);
    await c.shot('15-chord.png');
    await c.eval('window.__KAGURA__.setView("roll")');
    await c.shot('16-chord-roll.png');

    // v3.0：质检 + 自主打磨 + 制作过程录制
    await c.eval(`(async()=>{
      const K=window.__KAGURA__;K.setGuardian(false);K.studioLog.clear();
      await K.analyzeProject(K.projectJSON(),'初稿');K.setView('studio');
    })()`);
    await c.shot('17-studio.png');
    await c.eval(`(async()=>{
      const K=window.__KAGURA__,r=await K.autoPolish({rounds:3,resetBaseline:true,startLabel:'初稿'});
      K.setView('studio');K.updateStudioUI(r.report);
    })()`);
    await c.shot('18-polished.png');
    console.log('done');
  } finally { if (ws) ws.close(); proc.kill('SIGKILL'); }
})().catch(e => { console.error('failed:', e); process.exit(1); });
