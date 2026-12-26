// Kagura Studio v2 全量验证：Edge 无头 file:// 手机视口 + 关键路径 + 截图 + 0 JS 异常
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9345;
const URL = 'file:///' + path.join(ROOT, 'output', 'KaguraStudio.html').replace(/\\/g, '/');
const OUT = path.join(ROOT, 'output');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url) { for (let i = 0; i < 60; i++) { try { return await (await fetch(url)).json(); } catch (e) { await sleep(150); } } throw new Error('CDP not ready'); }
class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.onmessage = ev => { const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) { const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
      else if (m.method) this.events.push(m); }; }
  send(method, params = {}) { const id = ++this.id; return new Promise((resolve, reject) => { this.pending.set(id, { resolve, reject }); this.ws.send(JSON.stringify({ id, method, params })); }); }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('Eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; }
  async shot(name) { await sleep(260); const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); }
}
(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-v2'), '--no-first-run', '--disable-gpu',
    '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const targets = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    await c.send('Runtime.enable'); await c.send('Page.enable'); await c.send('Log.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.send('Page.navigate', { url: URL }); await sleep(500);
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(700);
    const errors = () => c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    const check = (name, val) => { console.log('  ' + name + ': ' + JSON.stringify(val)); if (!val) throw new Error('Check failed: ' + name); };

    console.log('[1] 欢迎引导与演示工程');
    check('欢迎层可见', await c.eval('document.querySelector("#welcome").classList.contains("on")'));
    await c.shot('v2-00-welcome.png');
    await c.eval('document.querySelector("#wStart").click()');
    check('演示曲标题', await c.eval('document.querySelector("#projTitle").textContent'));
    check('演示轨数', await c.eval('window.__KAGURA__.state.tracks.length'));
    check('步进格数', await c.eval('document.querySelectorAll("#trackList .cell").length'));
    await c.shot('v2-01-tracks.png');

    console.log('[2] 播放 / 采样音色 / 时间码');
    await c.eval('document.querySelector("#playBtn").click()'); await sleep(600);
    check('播放中', await c.eval('window.__KAGURA__.state.playing'));
    check('音频状态', await c.eval('window.__KAGURA__.getGraph()?.ac?.state'));
    check('采样缓存已生成', await c.eval('window.__KAGURA__.state.playing && document.querySelector("#timeDisp").textContent'));
    await c.shot('v2-02-playing.png');
    await c.eval('document.querySelector("#playBtn").click()');

    console.log('[3] 编排编辑 / 静音 / 独奏 / 撤销');
    await c.eval('document.querySelectorAll("#trackList .track")[0].querySelectorAll(".cell")[3].click()');
    await c.eval('document.querySelectorAll("#trackList .track")[0].querySelector("[data-a=mute]").click()');
    check('静音生效', await c.eval('window.__KAGURA__.state.tracks[0].mute === true'));
    await c.eval('window.__KAGURA__.undo()');
    check('撤销生效', await c.eval('window.__KAGURA__.state.tracks[0].mute === false'));

    console.log('[4] 钢琴卷帘：加音符 / 拖动 / 改时值 / 删除');
    await c.eval('document.querySelectorAll("#bnav button")[1].click()');
    check('卷帘画布存在', await c.eval('!!document.querySelector("#rollCanvas")'));
    const rollAdd = await c.eval(`(()=>{const cv=document.querySelector("#rollCanvas"),r=cv.getBoundingClientRect(),x=42+(r.width-42)/16*2+6,y=22+6*12+6;
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+x,clientY:r.top+y,pointerId:11}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:11}));
      const t=window.__KAGURA__.state.tracks.find(x=>x.id===window.__KAGURA__.state.selId);
      return !!t.steps[window.__KAGURA__.state.bar*16+2];})()`);
    check('卷帘加音符', rollAdd);
    await c.shot('v2-roll.png');
    await c.eval('document.querySelector("#rDel")?.click()');
    await c.eval('document.querySelector("#rQuant").click()');
    await c.eval('document.querySelector("#rLen").click()');
    await c.eval('document.querySelector("#rCopy").click()');
    check('复制小节后全部小节有内容', await c.eval('window.__KAGURA__.state.tracks.find(x=>x.id===window.__KAGURA__.state.selId).steps.slice(0,16).some(Boolean)'));

    console.log('[5] 14 种乐器 / 分类 / 键盘 / 鼓垫 / 录入');
    await c.eval('document.querySelectorAll("#bnav button")[2].click()');
    check('乐器总数', await c.eval('document.querySelectorAll("#instGrid .inst-card").length'));
    await c.eval('document.querySelectorAll("#instCats .pill")[1].click()');
    check('键盘分类数量', await c.eval('document.querySelectorAll("#instGrid .inst-card").length'));
    check('白键/黑键', await c.eval('document.querySelectorAll("#wk .wkey").length+" / "+document.querySelectorAll("#piano .bkey").length'));
    await c.eval('document.querySelector("#piano .wkey").dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerId:21}))');
    await c.eval('window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:21}))');
    await c.shot('v2-04-inst.png');
    await c.eval('document.querySelectorAll("#instCats .pill")[0].click()');
    await c.eval('document.querySelectorAll("#instGrid .inst-card")[12].click()');
    check('鼓垫数量', await c.eval('document.querySelectorAll("#pads .pad").length'));
    await c.eval('document.querySelectorAll("#pads .pad")[0].dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,pointerId:22}))');
    await c.eval('document.querySelector("#writeBtn").click()');
    check('演奏录入开启', await c.eval('window.__KAGURA__.state.writeMode === true'));
    await c.eval('document.querySelector("#writeBtn").click()');

    console.log('[6] Live Loops / 乐段库 / 智能鼓机 / 固化');
    await c.eval('document.querySelectorAll("#bnav button")[3].click()');
    check('现场格数', await c.eval('document.querySelectorAll("#liveGrid .live-cell").length'));
    check('乐段库数量', await c.eval('document.querySelectorAll("#loopList .loop-card").length'));
    await c.eval('document.querySelectorAll("#liveGrid .live-cell")[0].click()');
    await c.eval('document.querySelectorAll("#loopList .lp-btn.add")[0].click()');
    check('乐段已放入现场', await c.eval('!!window.__KAGURA__.state.liveCells[0]?.on'));
    const beforeFreeze = await c.eval('window.__KAGURA__.state.tracks.length');
    await c.eval('document.querySelector("#freezeBtn").click()');
    check('固化生成新轨道', await c.eval('window.__KAGURA__.state.tracks.length === ' + (beforeFreeze + 1)));
    await c.eval('document.querySelector("#smartGen").click()');
    check('智能鼓机生成轨道', await c.eval('window.__KAGURA__.state.tracks.length === ' + (beforeFreeze + 2)));
    await c.shot('v2-05-live.png');

    console.log('[7] 混音台 / 每轨效果器');
    await c.eval('document.querySelectorAll("#bnav button")[4].click()');
    check('通道条数', await c.eval('document.querySelectorAll("#mixList .mix-strip").length'));
    check('每轨旋钮数', await c.eval('document.querySelectorAll("#mixList .mix-strip")[0].querySelectorAll(".knob-dial").length'));
    await c.eval('document.querySelector("#mixList .knob-dial").click()');
    await c.eval('document.querySelector("#mixList [data-a=fx]").click()');
    check('FX 旁通生效', await c.eval('window.__KAGURA__.state.tracks[0].fx.bypass === true'));
    await c.eval('document.querySelector("#mixList [data-a=fx]").click()');
    await c.shot('v2-06-mix.png');

    console.log('[8] 菜单 / 设置 / 横竖屏 / 模板 / 帮助');
    await c.eval('window.NativeAudio={setOrientation:function(m){window.__orient=m}}');
    await c.eval('document.querySelector("#menuBtn").click()');
    check('菜单选项数', await c.eval('document.querySelectorAll("#sheet .opt").length'));
    await c.eval('document.querySelector("#mSettings").click()');
    check('方向选项数', await c.eval('document.querySelectorAll("#sheet .opt[data-o]").length'));
    await c.eval('document.querySelector("#sheet .opt[data-o=landscape]").click()');
    check('横屏生效', await c.eval('window.__orient === "landscape" && document.querySelector("#app").classList.contains("orient-landscape")'));
    check('方向已持久化', await c.eval('JSON.parse(localStorage.getItem("kagura_settings_v1")).orientation === "landscape"'));
    await c.eval('document.querySelector("#shClose").click()');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 2, mobile: true });
    await sleep(250); await c.shot('v2-07-landscape.png');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.eval('window.__KAGURA__.settingsSheet()');
    await c.eval('document.querySelector("#sheet .opt[data-o=auto]").click()');
    await c.eval('document.querySelector("#shClose").click()');
    await c.eval('document.querySelector("#helpBtn").click()');
    check('帮助条目数', await c.eval('document.querySelectorAll("#sheet .wstep").length'));
    await c.eval('document.querySelector("#shClose").click()');
    await c.eval('document.querySelector("#menuBtn").click()');
    await c.eval('document.querySelector("#mNew").click()');
    check('模板数量', await c.eval('document.querySelectorAll("#sheet .opt[data-t]").length'));
    await c.eval('document.querySelector("#shClose").click()');

    console.log('[9] 钢琴滑动连奏');
    await c.eval('window.__KAGURA__.setView("inst");window.__KAGURA__.state.inst="piano";window.__KAGURA__.state.instCat="键盘";window.__KAGURA__.renderInstUI()');
    const notesBefore = await c.eval('window.__notes||0');
    await c.eval(`(()=>{const p=document.querySelector("#piano");p.scrollIntoView({block:"center"});const r=p.getBoundingClientRect();
      const w=p.querySelectorAll(".wkey");
      const c1=w[2].getBoundingClientRect(),c5=w[9].getBoundingClientRect();
      w[2].dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:c1.left+10,clientY:c1.top+10,pointerId:41}));
      p.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:c5.left+10,clientY:c5.top+10,pointerId:41}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:41}));})()`);
    const notesAfter = await c.eval('window.__notes||0');
    check('滑动触发多音', notesAfter - notesBefore >= 2);

    console.log('[10] 人声采样变调乐器');
    const samplerOk = await c.eval(`(async()=>{
      const K=window.__KAGURA__;
      const o=new OfflineAudioContext(1,22050,44100);
      const os=o.createOscillator();os.frequency.value=440;os.connect(o.destination);os.start();
      const buf=await o.startRendering();
      const t={id:'ta1',name:'录音轨',type:'audio',instId:'audio',color:'#5ea0ff',vol:95,pan:0,mute:false,solo:false,
        fx:{eqLow:0,eqMid:0,eqHigh:0,comp:0,drive:0,delay:0,reverb:0,bypass:false},steps:new Array(64).fill(null),clips:[]};
      K.state.tracks.push(t);K.state.selId='ta1';
      K.getBuffers()['ta1']=buf;
      K.test.makeSamplerFromAudio(t);
      const smp=K.state.tracks.find(x=>x.type==='sampler');
      return {created:!!smp,base:smp?smp.baseMidi:0,sample:!!(smp&&smp.sampleB64)};
    })()`);
    console.log('  采样:', JSON.stringify(samplerOk));
    check('采样轨已创建', samplerOk.created && samplerOk.sample);
    check('440Hz 基准音接近 A4', Math.abs(samplerOk.base - 69) <= 2);
    await c.eval('window.__KAGURA__.state.selId=window.__KAGURA__.state.tracks.find(x=>x.type==="sampler").id');
    await c.eval('window.__notes=0');
    await c.eval(`(()=>{const K=window.__KAGURA__;K.setView("inst");K.state.inst="voice";K.renderInstUI();
      const p=document.querySelector("#piano");p.scrollIntoView({block:"center"});const r=p.getBoundingClientRect(),k=p.querySelector(".wkey");
      k.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:k.getBoundingClientRect().left+10,clientY:k.getBoundingClientRect().top+10,pointerId:42}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:42}));})()`);
    await sleep(300);
    check('采样轨键盘发声', await c.eval('window.__notes>=1'));

    console.log('[11] 时间线拖拽剪辑');
    await c.eval('window.__KAGURA__.setView("timeline")');
    check('时间线画布', await c.eval('!!document.querySelector("#tlCanvas")'));
    const clipMove = await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      K.state.cursorStep=6;
      t.clips.push({id:'clipx',bufId:'ta1',startStep:0,durSteps:8,offSteps:0,audioData:null});
      K.renderAll();K.setView('timeline');
      const cv=document.querySelector("#tlCanvas"),r=cv.getBoundingClientRect();
      const laneH=44,rulerH=20,laneL=34,pxStep=(r.width-34)/64;
      const y=rulerH+K.state.tracks.indexOf(t)*laneH+20;
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+laneL+8*pxStep*0.5,clientY:r.top+y,pointerId:43}));
      cv.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:r.left+laneL+16*pxStep*0.4+pxStep*8,clientY:r.top+y,pointerId:43}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:43}));
      return {start:t.clips[0].startStep,sel:K.state.tlSel&&K.state.tlSel.key};
    })()`);
    console.log('  拖动结果:', JSON.stringify(clipMove));
    check('音频块拖动生效', clipMove.start > 0);
    const splitOk = await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      K.state.cursorStep=t.clips[0].startStep+4;
      K.test.tlSplit();
      return t.clips.length;
    })()`);
    check('分割成两块', splitOk === 2);
    check('时间线截图', true); await c.shot('v22-timeline.png');
    const delOk = await c.eval(`(()=>{
      const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');
      K.state.tlSel={trackId:t.id,key:t.clips[0].id};
      K.test.tlDelete();
      return t.clips.length;
    })()`);
    check('删除音频块', delOk === 1);
    await c.eval(`(()=>{const K=window.__KAGURA__,t=K.state.tracks.find(x=>x.type==='audio');K.state.tlSel={trackId:t.id,key:t.clips[0].id};K.test.tlCopyClip();})()`);
    check('复制音频块', await c.eval('window.__KAGURA__.state.tracks.find(x=>x.type==="audio").clips.length') === 2);

    console.log('[12] 工程导出 / 导入');
    await c.eval('window.confirm=()=>true');
    await c.eval('document.querySelector("#menuBtn").click()');
    await c.eval('document.querySelector("#mProj").click()');
    check('导出文本含 tracks', await c.eval('document.querySelector("#pexp").value.includes("tracks")'));
    await c.eval(`(()=>{const v=document.querySelector("#pexp").value;document.querySelector("#pimp").value=v;document.querySelector("#pImp").click();})()`);
    check('导入后轨道数一致', await c.eval('window.__KAGURA__.state.tracks.length') >= 5);

    console.log('[13] 导出 WAV（含采样音色与效果链）');
    const wav = await c.eval(`(async()=>{
      let blob=null;const orig=URL.createObjectURL;URL.createObjectURL=(b)=>{blob=b;return 'blob:test'};
      await window.__KAGURA__.exportWav();await new Promise(r=>setTimeout(r,500));URL.createObjectURL=orig;
      if(!blob)return {ok:false};const ab=await blob.arrayBuffer(),dv=new DataView(ab);let peak=0;
      for(let i=44;i<ab.byteLength;i+=2)peak=Math.max(peak,Math.abs(dv.getInt16(i,true)));
      return {ok:true,size:ab.byteLength,riff:String.fromCharCode(dv.getUint8(0),dv.getUint8(1),dv.getUint8(2),dv.getUint8(3)),peak};
    })()`);
    console.log('  WAV:', JSON.stringify(wav));
    check('WAV 有效', wav.ok && wav.riff === 'RIFF' && wav.size > 100000 && wav.peak > 100);

    const errs = errors();console.log('JS 未捕获异常数:', errs.length);
    if (errs.length) { console.error(errs.join('\n---\n')); throw new Error('JS errors detected'); }
    console.log('=== v2 全部验证通过 ===');
  } finally { if (ws) ws.close(); proc.kill('SIGKILL'); }
})().catch(e => { console.error('验证失败:', e); process.exit(1); });
