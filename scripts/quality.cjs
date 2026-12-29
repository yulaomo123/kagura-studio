// v3.0 音质打磨与制作过程录制验收：初稿 -> 质检 -> 自主打磨 -> 回放/追溯 -> 回滚
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9350;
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
  async shot(name) { await sleep(280); const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); }
}
const check = (name, val, detail) => { console.log((val ? '  PASS ' : '  FAIL ') + name + (detail !== undefined ? ' · ' + JSON.stringify(detail) : '')); if (!val) throw new Error('Check failed: ' + name); };

(async () => {
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-v3quality'), '--no-first-run', '--disable-gpu',
    '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', 'about:blank'], { stdio: 'ignore' });
  let ws;
  try {
    const targets = await getJson('http://127.0.0.1:' + PORT + '/json/list');
    ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const c = new CDP(ws);
    await c.send('Runtime.enable'); await c.send('Page.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await c.send('Page.navigate', { url: URL }); await sleep(600);
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(700);
    const errors = () => c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    await c.eval('window.confirm=()=>true');
    await c.eval('document.querySelector("#wStart").click()');

    console.log('=== 0. 真实 UI 制作操作（录制验证） ===');
    await c.eval('window.__KAGURA__.setGuardian(false);window.__KAGURA__.studioLog.clear();');
    await c.eval('document.querySelectorAll("#trackList .track")[0].querySelectorAll(".cell")[5].click()');
    await c.eval('document.querySelectorAll("#trackList .track")[1].querySelectorAll(".cell")[3].click()');
    await c.eval('document.querySelector("#bnav button[data-v=roll]").click()');
    await c.eval(`(()=>{const cv=document.querySelector("#rollCanvas"),r=cv.getBoundingClientRect();
      cv.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:r.left+80,clientY:r.top+120,pointerId:11}));
      window.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,pointerId:11}));})()`);
    await c.eval('document.querySelector("#bnav button[data-v=mix]").click()');
    await c.eval('document.querySelector("#mixList .knob-dial").click()');
    await c.eval('document.querySelector("#bpmChip").click();document.querySelector("#shClose").click()');
    await c.eval('document.querySelector("#playBtn").click()'); await sleep(250);
    await c.eval('document.querySelector("#playBtn").click()');
    await c.eval('document.querySelector("#bnav button[data-v=studio]").click()');
    const uiLog = await c.eval('window.__KAGURA__.studioLog.events.map(e=>e.action+":"+e.label)');
    check('UI 操作已录制', uiLog.filter(x => x.startsWith('edit:')).length >= 2 && uiLog.some(x => x.startsWith('view:')), uiLog.length);
    check('打磨页可见', await c.eval('document.querySelector("#v-studio").classList.contains("on")'));
    check('导航页数', await c.eval('document.querySelectorAll("#bnav button").length'), 7);

    console.log('=== 1. 初稿分析 ===');
    await c.eval('window.__KAGURA__.setGuardian(false);');
    const draft = await c.eval(`(async()=>{
      const K=window.__KAGURA__,rep=await K.analyzeProject(K.projectJSON(),'初稿');
      return {score:rep.score,metrics:rep.metrics,issues:rep.issues,key:rep.key,
        wav:K.toBase64(K.encodeWav(await K.renderOffline(null,{rate:44100})))};
    })()`);
    fs.writeFileSync(path.join(OUT, 'v3-draft.wav'), Buffer.from(draft.wav, 'base64'));
    console.log('  初稿评分:', JSON.stringify(draft.score), '指标:', JSON.stringify(draft.metrics));
    console.log('  初稿诊断:', draft.issues.map(i => i.sev + ':' + i.code).join(', '));
    check('初稿存在可改进项', draft.issues.length > 0, draft.issues.length);
    check('初稿音频有效', draft.metrics.duration > 15 && draft.metrics.clipSamples === 0);

    console.log('=== 2. 自主打磨闭环 ===');
    const t0 = Date.now();
    const polish = await c.eval(`(async()=>{
      const K=window.__KAGURA__,r=await K.autoPolish({rounds:3,resetBaseline:true});
      return {before:r.before,after:r.after,rounds:r.rounds,trace:r.trace,
        report:{score:r.report.score,metrics:r.report.metrics,issues:r.report.issues},
        wav:K.toBase64(K.encodeWav(await K.renderOffline(null,{rate:44100})))};
    })()`);
    console.log('  打磨耗时:', Date.now() - t0, 'ms');
    console.log('  分数轨迹:', polish.trace.map(t => 'R' + t.round + '=' + t.score + '(' + t.issues + '项)').join(' -> '));
    console.log('  成品指标:', JSON.stringify(polish.report.metrics));
    console.log('  成品诊断:', polish.report.issues.map(i => i.sev + ':' + i.code).join(', ') || '无');
    fs.writeFileSync(path.join(OUT, 'v3-master.wav'), Buffer.from(polish.wav, 'base64'));
    await c.shot('v3-studio.png');
    check('演示曲评分提升 >= 2', polish.after - polish.before >= 2, polish.before + ' -> ' + polish.after);
    check('段落保持起伏', polish.report.metrics.barStd >= 0.9, 'barStd ' + polish.report.metrics.barStd);
    check('成品无削波', polish.report.metrics.clipSamples === 0, polish.report.metrics.peakDb);
    check('成品峰值安全', polish.report.metrics.peakDb <= -0.3 && polish.report.metrics.peakDb >= -4, polish.report.metrics.peakDb);
    check('成品 RMS 达标', polish.report.metrics.rmsDb >= -14 && polish.report.metrics.rmsDb <= -7.5, polish.report.metrics.rmsDb);
    check('待优化项下降', polish.report.issues.length < draft.issues.length, draft.issues.length + ' -> ' + polish.report.issues.length);
    check('P0/P1 清零', polish.report.issues.filter(i => i.sev === 'P0' || i.sev === 'P1').length === 0);

    console.log('=== 3. 制作过程录制 / 回放 / 追溯 / 回滚 ===');
    const log = await c.eval(`(()=>{
      const K=window.__KAGURA__,L=K.studioLog;
      return {events:L.events.length,versions:L.versions.length,
        audioVersions:L.versions.filter(v=>!!v.audioB64).length,
        actions:[...new Set(L.events.map(e=>e.action))],
        labels:L.versions.map(v=>v.id+':'+v.label+':'+v.score.total),
        scoreCard:document.querySelector('#scoreCard').textContent.slice(0,60),
        versionHTML:document.querySelector('#versionList').textContent.slice(0,80)};
    })()`);
    console.log('  事件:', log.events, '版本:', log.versions, '含音频版本:', log.audioVersions);
    console.log('  动作类型:', log.actions.join(', '));
    console.log('  版本节点:', log.labels.join(' | '));
    check('事件流完整', log.events >= 12, log.events);
    check('版本节点 >= 3', log.versions >= 3, log.versions);
    check('中间音频齐全', log.audioVersions === log.versions, log.audioVersions + '/' + log.versions);
    check('含打磨与快照动作', log.actions.includes('polish_start') && log.actions.includes('polish_round') && log.actions.includes('snapshot'));
    check('页面显示评分与版本', log.scoreCard.includes('/ 100') && log.versionHTML.includes('试听'));

    const played = await c.eval(`(async()=>{
      const L=window.__KAGURA__.studioLog,id=L.versions[0].id;
      const ok=await L.play(id);return {ok,playingId:L.playingId,id};
    })()`);
    check('中间音频可回放', played.ok && played.playingId === played.id, JSON.stringify(played));
    await c.eval('window.__KAGURA__.studioLog.stop()');

    // 回滚到初稿，验证工程恢复
    const rolled = await c.eval(`(async()=>{
      const K=window.__KAGURA__,L=K.studioLog,v0=L.versions[0];
      L.rollback(v0.id);
      const rep=await K.analyzeProject(K.projectJSON(),'回滚校验');
      return {score:rep.score.total,expect:v0.score.total,match:K.projectJSON().masterVol===v0.project.masterVol};
    })()`);
    check('回滚恢复初稿状态', rolled.match && Math.abs(rolled.score - rolled.expect) <= 3, JSON.stringify(rolled));
    check('回滚写入日志', await c.eval('window.__KAGURA__.studioLog.events.some(e=>e.action==="rollback")'));

    // 实时守护：编辑后自动分析并告警
    console.log('=== 4. 实时质检守护 ===');
    await c.eval(`(()=>{
      const K=window.__KAGURA__;K.setGuardian(true);
      K.state.masterVol=100;K.state.masterEQ={low:14,mid:20,high:-10};
      K.state.tracks.forEach(t=>{t.pan=0;t.fx.hpf=0;t.fx.eqLow=50;t.fx.eqMid=45;t.fx.reverb=70;});
      K.markDirty();
    })()`);
    await sleep(2200);
    for (let i = 0; i < 40; i++) { if (!(await c.eval('window.__KAGURA__.getStudioFlags().liveBusy'))) break; await sleep(200); }
    const guard = await c.eval('(()=>{const K=window.__KAGURA__;return {report:!!K.getLastReport(),label:K.getLastReport()?.label,score:K.getLastReport()?.score.total,issues:K.getLastReport()?.issues.map(i=>i.sev+":"+i.code),alerts:K.studioLog.events.filter(e=>e.action==="alert").length,recent:K.studioLog.events.slice(-8).map(e=>e.action+":"+e.label),badge:document.querySelector("#qualityBadge").textContent};})()');
    check('实时检测触发', guard.report && guard.badge.includes('质检'), JSON.stringify(guard));
    check('失衡告警记录', guard.alerts >= 1, guard.alerts);

    console.log('=== 5. 粗糙初稿自主优化压测 ===');
    const rough = await c.eval(`(async()=>{
      const K=window.__KAGURA__,S=K.state;
      K.setGuardian(false);
      S.masterVol=100;S.arrangement=new Array(S.bars).fill(1);
      S.sidechain=false;S.humanize=0;S.width=1;S.masterEQ={low:12,mid:14,high:-8};
      S.tracks.forEach(t=>{
        t.pan=0;t.fx=Object.assign(t.fx||{},{hpf:0,eqLow:38,eqMid:55,eqHigh:-20,reverb:75,delay:30});
        if(t.type!=='drums'&&Array.isArray(t.steps))t.steps.forEach(ev=>{if(ev&&typeof ev.n==='number')ev.n=ev.n+1;});
      });
      const before=await K.analyzeProject(K.projectJSON(),'粗糙初稿');
      const res=await K.autoPolish({rounds:4,resetBaseline:true,startLabel:'粗糙初稿'});
      return {before:{score:before.score.total,issues:before.issues.map(i=>i.sev+':'+i.code),metrics:before.metrics},
              after:{score:res.after,issues:res.report.issues.map(i=>i.sev+':'+i.code),metrics:res.report.metrics,scoreDetail:res.report.score},
              trace:res.trace};
    })()`);
    console.log('  粗糙初稿:', rough.before.score, '分 ·', rough.before.issues.join(', '));
    console.log('  自主优化:', rough.after.score, '分 ·', rough.after.issues.join(', ') || '无');
    console.log('  轨迹:', rough.trace.map(t => 'R' + t.round + '=' + t.score + '(' + t.issues + '项)').join(' -> '));
    console.log('  细分 前:', JSON.stringify(rough.before.scoreDetail));
    console.log('  细分 后:', JSON.stringify(rough.after.scoreDetail));
    console.log('  指标 后:', JSON.stringify(rough.after.metrics));
    await c.shot('v3-rough-polished.png');
    check('识别出粗糙问题', rough.before.issues.filter(i => i.startsWith('P0') || i.startsWith('P1')).length >= 2, rough.before.issues.length);
    check('自主优化提升 >= 12', rough.after.score - rough.before.score >= 12, rough.before.score + ' -> ' + rough.after.score);
    check('粗糙初稿 P0/P1 清零', rough.after.issues.filter(i => i.startsWith('P0') || i.startsWith('P1')).length === 0, rough.after.issues.join(','));

    check('0 JS 异常', errors().length === 0, errors());
    const report = { draft: { score: draft.score, metrics: draft.metrics, issues: draft.issues },
      master: { score: polish.report.score, metrics: polish.report.metrics, issues: polish.report.issues },
      polish: { before: polish.before, after: polish.after, rounds: polish.rounds, trace: polish.trace, elapsedMs: Date.now() - t0 },
      roughCase: rough, processLog: log, rollback: rolled, guardian: guard, jsErrors: errors() };
    fs.writeFileSync(path.join(OUT, 'quality-report.json'), JSON.stringify(report, null, 2));
    console.log('=== v3.0 质检与打磨验收全部通过 ===');
  } finally { if (ws) ws.close(); proc.kill('SIGKILL'); }
})().catch(e => { console.error(e); process.exit(1); });
