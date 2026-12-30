// Kagura Studio v3.1 首次使用分步引导专项验证：7 步全流程 + 跳过/重开 + 0 JS 异常
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9349;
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
    '--user-data-dir=' + path.join(ROOT, 'build-native', 'edge-onboard'), '--no-first-run', '--disable-gpu',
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
    await c.eval('localStorage.clear()'); await c.send('Page.reload'); await sleep(750);
    const errors = () => c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text);
    const check = (name, val) => { console.log('  ' + name + ': ' + JSON.stringify(val)); if (!val) throw new Error('Check failed: ' + name); };
    const waitFor = async (expr, ms = 12000) => { const t0 = Date.now();
      while (Date.now() - t0 < ms) { if (await c.eval(expr)) return true; await sleep(160); }
      return false; };
    const step = () => c.eval('window.__KAGURA__.getOnboardingState().step');

    console.log('[1] 首次启动欢迎引导入口');
    check('欢迎层可见', await c.eval('document.querySelector("#welcome").classList.contains("on")'));
    check('引导入口按钮存在', await c.eval('!!document.querySelector("#wGuide")'));
    check('兼容旧入口按钮', await c.eval('!!document.querySelector("#wStart")'));
    await c.shot('19-onboard-welcome.png');
    await c.eval('document.querySelector("#wGuide").click()'); await sleep(300);
    check('进入第 1 步', await step() === 0);
    check('引导卡片可见', await c.eval('document.querySelector("#gdCard").classList.contains("on")'));
    check('引导遮罩可见', await c.eval('document.querySelector("#gdShade").classList.contains("on")'));

    console.log('[2] 第 1 步 · 创建第一个工程');
    await c.eval('document.querySelector("#gdName").value="My First Beat";document.querySelector("#gdName").dispatchEvent(new Event("input",{bubbles:true}));document.querySelectorAll("#gdCard .gd-bpm button")[0].click()');
    await c.eval('document.querySelector("#gdPrimary").click()');
    check('自动进入第 2 步', await waitFor('window.__KAGURA__.getOnboardingState().step===1'));
    check('工程名已生效', await c.eval('window.__KAGURA__.state.name') === 'My First Beat');
    check('BPM 已生效', await c.eval('window.__KAGURA__.state.bpm') === 80);
    check('生成 4 条空白轨', await c.eval('window.__KAGURA__.state.tracks.length') === 4);
    check('初始为空工程', await c.eval('window.__KAGURA__.state.tracks.every(t=>(t.steps||[]).filter(Boolean).length===0)'));
    check('高亮鼓轨', await c.eval('!!document.querySelector("#trackList .track:nth-child(1).gd-hi")'));
    await c.shot('20-onboard-drums.png');

    console.log('[3] 第 2 步 · 真实点亮鼓点');
    await c.eval('(()=>{[0,4,8,12].forEach(i=>document.querySelectorAll("#trackList .track:nth-child(1) .cell")[i].click());})()');
    check('自动进入第 3 步', await waitFor('window.__KAGURA__.getOnboardingState().step===2'));
    check('鼓轨写入 4 格', await c.eval('window.__KAGURA__.state.tracks[0].steps.filter(Boolean).length') === 4);
    check('高亮贝斯轨', await c.eval('!!document.querySelector("#trackList .track:nth-child(2).gd-hi")'));

    console.log('[4] 第 3 步 · 铺低音线');
    await c.eval('document.querySelector("#gdQuick").click()');
    check('自动进入第 4 步', await waitFor('window.__KAGURA__.getOnboardingState().step===3'));
    check('贝斯轨写入 4 格', await c.eval('window.__KAGURA__.state.tracks[1].steps.filter(Boolean).length') === 4);
    check('切到卷帘页', await c.eval('window.__KAGURA__.state.view') === 'roll');
    check('高亮卷帘', await c.eval('!!document.querySelector(".roll-wrap.gd-hi")'));

    console.log('[5] 第 4 步 · 卷帘画旋律');
    await c.shot('21-onboard-roll.png');
    await c.eval('document.querySelector("#gdQuick").click()');
    check('自动进入第 5 步', await waitFor('window.__KAGURA__.getOnboardingState().step===4'));
    check('电钢轨写入 4 个音符', await c.eval('window.__KAGURA__.state.tracks[2].steps.filter(Boolean).length') === 4);
    check('高亮播放键', await c.eval('document.querySelector("#playBtn").classList.contains("gd-hi")'));

    console.log('[6] 第 5 步 · 试听');
    await c.eval('document.querySelector("#playBtn").click()'); await sleep(250);
    check('自动进入第 6 步', await waitFor('window.__KAGURA__.getOnboardingState().step===5', 9000));
    check('切到打磨页', await c.eval('window.__KAGURA__.state.view') === 'studio');
    check('试听后自动停止播放', await c.eval('window.__KAGURA__.state.playing === false'));
    check('高亮打磨工具', await c.eval('document.querySelector("#studioTools").classList.contains("gd-hi")'));

    console.log('[7] 第 6 步 · 质检与一键打磨');
    await c.eval('document.querySelector("#gdQuick").click()');
    check('自动进入第 7 步', await waitFor('window.__KAGURA__.getOnboardingState().step===6', 45000));
    check('打磨标记生效', await c.eval('window.__KAGURA__.state.polished === true'));
    check('生成质检报告', await c.eval('!!window.__KAGURA__.getLastReport()'));
    check('制作日志含引导事件', await c.eval('window.__KAGURA__.studioLog.events.some(e=>e.action==="onboarding")'));

    console.log('[8] 第 7 步 · 导出 WAV 与完成页');
    await c.eval('document.querySelector("#gdQuick").click()');
    check('显示完成页', await waitFor('document.querySelector("#gdCard").textContent.includes("第一首作品完成")', 20000));
    check('导出事件已记录', await c.eval('window.__KAGURA__.studioLog.events.some(e=>e.action==="export")'));
    await c.shot('22-onboard-finish.png');
    await c.eval('document.querySelector("#gdDone").click()'); await sleep(200);
    check('完成页已关闭', await c.eval('!document.querySelector("#gdCard").classList.contains("on")'));
    check('完成标记持久化', await c.eval('JSON.parse(localStorage.getItem("kagura_onboard_v1")).done === true'));

    console.log('[9] 跳过 / 重开 / 退出');
    await c.eval('document.querySelector("#menuBtn").click()');
    check('菜单含引导入口', await c.eval('!!document.querySelector("#mGuide")'));
    await c.eval('document.querySelector("#mGuide").click()'); await sleep(250);
    check('可从菜单重开第 1 步', await step() === 0);
    await c.eval('document.querySelector("#gdSkip").click()'); await sleep(150);
    check('跳过此步生效', await step() === 1);
    await c.eval('document.querySelector("#gdX").click()'); await sleep(150);
    check('退出引导清理高亮', await c.eval('!document.querySelector("#gdCard").classList.contains("on") && !document.querySelector(".gd-hi")'));
    await c.eval('document.querySelector("#helpBtn").click()');
    check('帮助页含引导入口', await c.eval('!!document.querySelector("#hGuide")'));

    const errs = errors();
    check('JS 未捕获异常数', errs.length === 0);
    if (errs.length) console.log(errs.join('\n'));
    console.log('=== 首次使用引导全部验证通过 ===');
  } finally {
    try { ws && ws.close(); } catch (e) {}
    try { proc.kill(); } catch (e) {}
  }
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
