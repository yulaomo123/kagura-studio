// Kagura Studio v2.2 可疑缺陷复现脚本（基于创作工程 examples/rainy-neon.json）
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9347;
const URL = 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url) { for (let i = 0; i < 60; i++) { try { return await (await fetch(url)).json(); } catch (e) { await sleep(150); } } throw new Error('CDP not ready'); }
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } else if (m.method) this.events.push(m); }; }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; }
}
(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-probe'), '--no-first-run', '--disable-gpu',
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
    const proj = fs.readFileSync(path.join(ROOT, 'examples', 'rainy-neon.json'), 'utf8');
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(600);
    await c.eval('window.confirm=()=>true;document.querySelector("#wStart").click();document.querySelector("#menuBtn").click();document.querySelector("#mProj").click()');
    await c.eval(`document.querySelector("#pimp").value=${JSON.stringify(proj)};document.querySelector("#pImp").click()`);
    console.log('导入工程轨数:', await c.eval('window.__KAGURA__.state.tracks.length'));

    // P1 卷帘拖动音符是否覆盖目标格已有音符
    const p1 = await c.eval(`(()=>{
      const K=window.__KAGURA__;K.setView('roll');
      const t=K.state.tracks.find(x=>x.id===K.state.selId);
      const base=K.state.bar*16;
      t.steps[base+1]={n:60,v:.8,l:2};t.steps[base+4]={n:67,v:.8,l:2};
      const cv=document.querySelector("#rollCanvas"),r=cv.getBoundingClientRect();
      const keyW=42,rulerH=22,velH=38,rows=24,rowH=(r.height-rulerH-velH)/rows,stepW=(r.width-keyW)/16;
      const row=23-(60-48);
      const x1=keyW+1*stepW+stepW*0.3,y=rulerH+row*rowH+rowH*0.5;
      const x2=keyW+4*stepW+stepW*0.3;
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+x1,clientY:r.top+y,pointerId:201}));
      cv.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:r.left+x2,clientY:r.top+y,pointerId:201}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:201}));
      return {orig:t.steps[base+1],target:t.steps[base+4]};
    })()`);
    console.log('P1 卷帘拖到有音符格:', JSON.stringify(p1), p1.orig && p1.target ? 'PASS(已交换)' : 'BUG: 目标格音符丢失');

    // P2 多 clip 录音转采样只取 clips[0]
    const p2 = await c.eval(`(async()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      K.test.ensureAudioClips(t);t.clips=[];
      const mk=async(freq,amp)=>{
        const o=new OfflineAudioContext(1,44100,44100),os=o.createOscillator(),g=o.createGain();
        os.frequency.value=freq;g.gain.value=amp;os.connect(g);g.connect(o.destination);os.start();
        return await o.startRendering();};
      const b1=await mk(440,.25),b2=await mk(660,.65);
      K.getBuffers()[t.id]=b1;K.getBuffers()['second']=b2;
      t.clips.push({id:'c1',bufId:t.id,startStep:0,durSteps:4,offSteps:0,audioData:null});
      t.clips.push({id:'c2',bufId:'second',startStep:8,durSteps:4,offSteps:0,audioData:null});
      K.test.makeSamplerFromAudio(t);
      const smp=K.state.tracks.filter(x=>x.type==='sampler').pop();
      const nBefore=K.state.tracks.length;
      return {baseMidi:smp?.baseMidi,expectFromFirst:69,expectFromSecond:81,clipCount:t.clips.length};
    })()`);
    console.log('P2 两段录音转采样:', JSON.stringify(p2), p2.baseMidi === 76 ? 'PASS(取最响的第 2 段 660Hz=E5)' : 'BUG: 未选最响片段');

    // P3 时间线页撤销是否重绘画布
    const p3 = await c.eval(`(()=>{
      const K=window.__KAGURA__;
      K.setView('timeline');
      const cv=document.querySelector('#tlCanvas');
      const snap=()=>cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data.reduce((a,v)=>a+v,0);
      const before=snap();
      const t=K.state.tracks.find(x=>x.type==='audio');
      const origId=t.clips[0].id;
      K.state.tlSel={trackId:t.id,key:origId};
      K.test.tlDelete();
      const afterDelete=snap();
      K.undo();
      const fresh=K.state.tracks.find(x=>x.type==='audio');
      return {clipRestored:fresh.clips.some(c=>c.id===origId),paintedAfterDelete:afterDelete!==before,paintedAfterUndo:before===snap(),view:K.state.view};
    })()`);
    console.log('P3 时间线页撤销:', JSON.stringify(p3), p3.clipRestored && p3.paintedAfterDelete && p3.paintedAfterUndo ? 'PASS' : 'BUG');

    // P4 点击时间线标尺能否定位分割播放头
    const p4 = await c.eval(`(()=>{
      const K=window.__KAGURA__;K.setView('timeline');
      K.state.cursorStep=0;
      const cv=document.querySelector('#tlCanvas'),r=cv.getBoundingClientRect();
      const px=34+((r.width-34)/64)*20;
      cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+px,clientY:r.top+10,pointerId:202}));
      window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:202}));
      return K.state.cursorStep;
    })()`);
    console.log('P4 点击标尺第 20 格后 cursorStep:', p4, p4 === 20 ? 'PASS' : 'BUG: 标尺不可定位');

    // P5 静音工程下节拍器是否混进导出 WAV
    const p5 = await c.eval(`(async()=>{
      const K=window.__KAGURA__;K.state.tracks.forEach(t=>t.mute=true);K.state.liveCells=new Array(16).fill(null);
      const peak=async(metro)=>{
        K.state.metro=metro;
        let blob=null;const orig=URL.createObjectURL;URL.createObjectURL=(b)=>{blob=b;return 'blob:p5'};
        await K.exportWav();await new Promise(r=>setTimeout(r,250));URL.createObjectURL=orig;
        const dv=new DataView(await blob.arrayBuffer());let pk=0;
        for(let i=44;i<44+44100*4*0.2;i+=2)pk=Math.max(pk,Math.abs(dv.getInt16(i,true)));
        return pk;
      };
      const off=await peak(false),on=await peak(true);
      K.state.metro=false;K.state.tracks.forEach(t=>t.mute=false);
      return {offPeak:off,onPeak:on};
    })()`);
    console.log('P5 静音工程节拍器导出:', JSON.stringify(p5), p5.offPeak === 0 && p5.onPeak === 0 ? 'PASS(节拍器不进成品)' : 'BUG: 节拍器混入');

    // P6 时间线复制靠后音频块是否越界重叠
    const p6 = await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      t.clips=[{id:'late',bufId:t.id,startStep:56,durSteps:8,offSteps:0,audioData:null}];
      K.state.tlSel={trackId:t.id,key:'late'};
      K.test.tlCopyClip();
      return t.clips.map(c=>({start:c.startStep,dur:c.durSteps}));
    })()`);
    console.log('P6 靠后块复制结果:', JSON.stringify(p6), p6.length === 2 && p6[1].start + p6[1].dur <= 64 ? 'PASS(放到左侧空位)' : 'FAIL');

    // P7 编排页音高条全半音 + 八度切换
    const p7 = await c.eval(`(()=>{
      const K=window.__KAGURA__,b=K.state.tracks.find(x=>x.instId==='bass');
      K.state.selId=b.id;K.renderTracks();K.renderNoteBar();
      const oct=K.state.noteOct;
      const pills=Array.from(document.querySelectorAll('#noteBar .pill')).map(x=>x.textContent).filter(x=>x!=='−'&&x!=='+'&&!x.startsWith('和弦'));
      document.querySelector('#nOctDn').click();
      const low=Array.from(document.querySelectorAll('#noteBar .pill')).map(x=>x.textContent);
      return {bassOct:oct,pills,hasA1AfterDown:low.includes('A1'),hasF1AfterDown:low.includes('F1'),chordBtn:!!document.querySelector('#chordBtn')};
    })()`);
    console.log('P7 编排页音高条:', JSON.stringify(p7), p7.pills.length === 12 && p7.hasA1AfterDown && p7.hasF1AfterDown ? 'PASS' : 'FAIL');

    // P8 和弦模式：卷帘同格叠 3 音 + 删 1 音
    const p8 = await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.id===K.state.selId);
      K.state.chordMode=true;K.state.rollOct=3;K.state.bar=0;K.setView('roll');K.renderNoteBar();K.renderRollTools();
      const cv=document.querySelector('#rollCanvas'),r=cv.getBoundingClientRect();
      const keyW=42,rulerH=22,velH=38,rows=24,rowH=(r.height-rulerH-velH)/rows,stepW=(r.width-keyW)/16;
      const tap=(step,row,id)=>{
        cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:r.left+keyW+step*stepW+stepW*0.3,clientY:r.top+rulerH+row*rowH+rowH*0.5,pointerId:id}));
        window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:id}));
      };
      tap(0,23,301);tap(0,19,302);tap(0,16,303);
      const chord=t.steps[0]?.n;
      const px=keyW+0*stepW+stepW*0.3,py=rulerH+19*rowH+rowH*0.5;
      tap(0,19,304);
      const afterDel=t.steps[0]?.n;
      const fresh=K.state.tracks.find(x=>x.id===K.state.selId).steps[0]?.n;
      K.state.chordMode=false;
      return {chord,afterDel,fresh,sameRef:fresh===chord,scrollY:document.querySelector('.content').scrollTop};
    })()`);
    console.log('P8 和弦写入/删单音:', JSON.stringify(p8), Array.isArray(p8.chord) && p8.chord.length === 3 && Array.isArray(p8.afterDel) && p8.afterDel.length === 2 ? 'PASS' : 'FAIL');

    const errs = c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    console.log('JS 异常:', errs.length, errs.join(' | '));
    console.log('=== 复现结束 ===');
  } finally { if (ws) ws.close(); proc.kill('SIGKILL'); }
})().catch(e => { console.error('复现失败:', e); process.exit(1); });
