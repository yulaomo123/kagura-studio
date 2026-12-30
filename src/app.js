(function(){
'use strict';
const DATA=__DATA_JSON__;
const $=s=>document.querySelector(s), $$=(s,r)=>Array.from((r||document).querySelectorAll(s));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const rrect=(x,a,b,w,h,r)=>{if(x.roundRect)x.roundRect(a,b,w,h,r);else x.rect(a,b,w,h);};
const NOTE=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const noteName=m=>NOTE[((m%12)+12)%12]+(Math.floor(m/12)-1);
const midiHz=m=>440*Math.pow(2,(m-69)/12);
const uid=()=>Math.random().toString(36).slice(2,9);
const clone=o=>JSON.parse(JSON.stringify(o));
const instById=id=>DATA.instruments.find(x=>x.id===id)||DATA.instruments[0];
const SAMPLE_ENGINES=['piano','rhodes','guitar','electrics','bass','strings'];
const isDrumInst=id=>instById(id).engine==='drums';
const isSampleInst=id=>SAMPLE_ENGINES.includes(instById(id).engine);
const fxDef=o=>Object.assign({eqLow:0,eqMid:0,eqHigh:0,comp:0,drive:0,delay:0,reverb:0,hpf:0,bypass:false},o||{});

const state={
  name:DATA.demo.name,bpm:DATA.demo.bpm,bars:DATA.demo.bars,swing:0,masterVol:DATA.demo.masterVol,
  loop:true,metro:false,playing:false,tracks:clone(DATA.demo.tracks),selId:DATA.demo.tracks[0].id,
  bar:0,note:60,drum:0,vel:.85,noteOct:2,chordMode:false,orientation:'auto',view:'tracks',inst:'piano',octave:3,sustain:false,writeMode:false,
  loopCat:'全部',smartStyle:'pop',smartDensity:70,slot:null,liveCells:new Array(16).fill(null),
  rollOct:3,rollLen:2,rollSnap:1,rollSel:null,rollPitchBase:48,
  cursorStep:0,playhead:0,recording:false,recStartStep:0,lastVisStep:-1,lastBar:-1,dirty:false,
  arrangement:new Array(4).fill(1),sidechain:true,humanize:.3,width:1.08,polished:false,
  masterEQ:{low:-3,mid:2,high:4},masterTrim:1
};
let graph=null,ctx=null,schedTimer=null,rafId=null,saveTimer=null,toastTimer=null,previewTimer=null;
let RX=null,renderChain=Promise.resolve(); // 离线渲染独立上下文 + 串行锁，避免并发渲染互相覆盖 RX
const S=()=>RX||state;
let lastOfflineTrim=1;
let rngState=20261229;
const rnd=()=>{rngState=(Math.imul(rngState,1664525)+1013904223)>>>0;return rngState/4294967296;};
let stepDur=60/state.bpm/4,audioTrackBuffers={},sampleCache={};
const undoStack=[],redoStack=[];
let vuBars=null,scopeCanvas=null,freqData=null,liveBars=null,frameCount=0;
const buzz=ms=>{try{if(navigator.vibrate)navigator.vibrate(ms);}catch(e){}};

/* ==================== Utils ==================== */
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('on'),1900);}
function totalSteps(){return S().bars*16;}
function selTrack(){return state.tracks.find(t=>t.id===state.selId)||state.tracks[0];}
function anySolo(tracks){return (tracks||S().tracks).some(t=>t.solo);}
function isAudible(t,tracks){return !t.mute&&(!anySolo(tracks||S().tracks)||t.solo);}
function ensureSteps(t){if(!Array.isArray(t.steps)||t.steps.length!==totalSteps()){const n=new Array(totalSteps()).fill(null);if(Array.isArray(t.steps))for(let i=0;i<Math.min(n.length,t.steps.length);i++)n[i]=t.steps[i];t.steps=n;}}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function projectJSON(){return {name:state.name,bpm:state.bpm,bars:state.bars,swing:state.swing,masterVol:state.masterVol,
  tracks:state.tracks,liveCells:state.liveCells,arrangement:state.arrangement,sidechain:state.sidechain,
  humanize:state.humanize,width:state.width,polished:state.polished,masterEQ:state.masterEQ,masterTrim:state.masterTrim};}
function markDirty(){state.dirty=true;$('#saveState').textContent='未保存';clearTimeout(saveTimer);saveTimer=setTimeout(save,700);}
function save(){try{localStorage.setItem('kagura_project_v2',JSON.stringify(projectJSON()));state.dirty=false;$('#saveState').textContent='已自动保存';}catch(e){$('#saveState').textContent='存储已满';}}
function pushUndo(){undoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));if(undoStack.length>30)undoStack.shift();redoStack.length=0;}
function undo(){if(!undoStack.length){toast('没有可撤销的操作');return;}redoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));const s=JSON.parse(undoStack.pop());state.tracks=s.tracks;state.liveCells=s.liveCells;rebuildNodes();renderAll();markDirty();toast('已撤销');}
function redo(){if(!redoStack.length){toast('没有可重做的操作');return;}undoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));const s=JSON.parse(redoStack.pop());state.tracks=s.tracks;state.liveCells=s.liveCells;rebuildNodes();renderAll();markDirty();toast('已重做');}
function makeTrack(instId,name){const ins=instById(instId);return {id:uid(),name:name||ins.name,type:ins.engine==='drums'?'drums':'inst',
  instId,color:ins.color,vol:78,pan:0,mute:false,solo:false,fx:fxDef({reverb:ins.engine==='drums'?4:16}),steps:new Array(totalSteps()).fill(null)};}

/* ==================== Audio Graph ==================== */
function makeNoise(ac,sec){const len=Math.floor(ac.sampleRate*sec),b=ac.createBuffer(1,len,ac.sampleRate),d=b.getChannelData(0);for(let i=0;i<len;i++)d[i]=rnd()*2-1;return b;}
function makeIR(ac,sec,decay){const len=Math.floor(ac.sampleRate*sec),b=ac.createBuffer(2,len,ac.sampleRate);
  for(let c=0;c<2;c++){const d=b.getChannelData(c);for(let i=0;i<len;i++){const t=i/len;d[i]=(rnd()*2-1)*Math.pow(1-t,decay);}}return b;}
function driveCurve(amount){const n=1024,c=new Float32Array(n),k=1+amount/100*18;for(let i=0;i<n;i++){const x=i*2/n-1;c[i]=Math.tanh(x*k)/Math.tanh(k);}return c;}
function makeWidth(ac,W){
  const split=ac.createChannelSplitter(2),merge=ac.createChannelMerger(2);
  const gLL=ac.createGain(),gLR=ac.createGain(),gRL=ac.createGain(),gRR=ac.createGain();
  const setW=w=>{const a=(1+w)/2,b=(1-w)/2;gLL.gain.value=a;gRR.gain.value=a;gLR.gain.value=b;gRL.gain.value=b;};
  setW(W);
  split.connect(gLL,0,0);gLL.connect(merge,0,0);split.connect(gLR,1,0);gLR.connect(merge,0,0);
  split.connect(gRL,0,0);gRL.connect(merge,0,1);split.connect(gRR,1,0);gRR.connect(merge,0,1);
  return {input:split,output:merge,setW};
}
function trackGroup(t){
  if(t.type==='drums')return 'drums';
  if(t.type==='audio'||t.type==='sampler')return 'lead';
  const id=t.instId||'';
  if(id==='bass'||id==='sub')return 'bass';
  if(id==='piano'||id==='rhodes'||id==='organ'||id==='strings'||id==='pad')return 'harmony';
  return 'lead';
}
function mixTrim(P){
  const all=P.tracks||[],tracks=all.filter(t=>!t.mute&&(!anySolo(all)||t.solo));
  let e=0;
  tracks.forEach(t=>{
    const n=(t.steps||[]).filter(Boolean).length+(t.clips?t.clips.length*8:0);
    e+=(t.vol/100)*Math.sqrt(Math.max(4,n)/24);
  });
  return clamp(Math.pow(Math.max(.4,e)/3.0,-.8),.32,1.25);
}
function createGraph(ac,offline){
  const P=S(),master=ac.createGain();master.gain.value=P.masterVol/100*0.82*(P.masterTrim||mixTrim(P));
  const dc=ac.createBiquadFilter();dc.type='highpass';dc.frequency.value=22;
  const meq=Object.assign({low:-3,mid:2,high:4},P.masterEQ||{});
  const meqL=ac.createBiquadFilter();meqL.type='lowshelf';meqL.frequency.value=95;meqL.gain.value=meq.low;
  const meqM=ac.createBiquadFilter();meqM.type='peaking';meqM.frequency.value=2200;meqM.Q.value=.9;meqM.gain.value=meq.mid;
  const meqH=ac.createBiquadFilter();meqH.type='highshelf';meqH.frequency.value=6500;meqH.gain.value=meq.high;
  const width=makeWidth(ac,P.width||1.08);
  const comp=ac.createDynamicsCompressor();comp.threshold.value=-9;comp.ratio.value=1.9;comp.attack.value=.01;comp.release.value=.2;
  const makeup=ac.createGain();makeup.gain.value=1.5; // 轻胶水压缩 + 固定补偿，配合 mixTrim 保持编曲动态
  const limiter=ac.createDynamicsCompressor();limiter.threshold.value=-1.8;limiter.ratio.value=18;limiter.attack.value=.0004;limiter.release.value=.08;
  const soft=ac.createWaveShaper(),sc=new Float32Array(2048);
  for(let i=0;i<2048;i++){const x=i*2/2047-1;sc[i]=Math.tanh(x*1.25)/Math.tanh(1.25)*.91;}soft.curve=sc;
  const analyser=ac.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=.78;
  master.connect(dc);dc.connect(meqL);meqL.connect(meqM);meqM.connect(width.input);
  width.output.connect(meqH);meqH.connect(comp);comp.connect(makeup);makeup.connect(limiter);limiter.connect(soft);soft.connect(analyser);
  if(!offline)analyser.connect(ac.destination);else soft.connect(ac.destination);
  // 分组总线：鼓 / 贝斯 / 和声 / 旋律，各自轻度胶水压缩
  const buses={};
  [['drums',-.14,1.8],['bass',-16,2.2],['harmony',-18,1.5],['lead',-16,1.7]].forEach(([k,th,r])=>{
    const inp=ac.createGain(),c=ac.createDynamicsCompressor();
    c.threshold.value=th;c.ratio.value=r;c.attack.value=.008;c.release.value=.15;
    inp.connect(c);c.connect(master);buses[k]={input:inp,comp:c};
  });
  // 混响/延迟发送先做频段清理，避免低频堆积与高频毛刺
  const revHP=ac.createBiquadFilter();revHP.type='highpass';revHP.frequency.value=200;
  const revLP=ac.createBiquadFilter();revLP.type='lowpass';revLP.frequency.value=6800;
  const conv=ac.createConvolver();conv.buffer=makeIR(ac,2.1,2.9);
  const revRet=ac.createGain();revRet.gain.value=.5;
  revHP.connect(revLP);revLP.connect(conv);conv.connect(revRet);revRet.connect(master);
  const delHP=ac.createBiquadFilter();delHP.type='highpass';delHP.frequency.value=260;
  const delay=ac.createDelay(1.5);delay.delayTime.value=clamp((60/P.bpm)*.75,.08,1.2);
  const fb=ac.createGain();fb.gain.value=.24;const delRet=ac.createGain();delRet.gain.value=.36;
  delHP.connect(delay);delay.connect(fb);fb.connect(delay);delay.connect(delRet);delRet.connect(master);
  const liveBus=ac.createGain();liveBus.gain.value=.8;liveBus.connect(buses.harmony.input);
  return {ac,offline:!!offline,tracks:P.tracks,master,dc,meqL,meqM,meqH,width,comp,limiter,soft,analyser,conv,delay,buses,revHP,delHP,liveBus,noise:makeNoise(ac,2),nodes:{}};
}
function nodeFor(t,gr){
  const G=gr||graph;if(!G)return null;
  if(!G.nodes[t.id]){
    const ac=G.ac;
    const drive=ac.createWaveShaper();drive.oversample='2x';
    const hpf=ac.createBiquadFilter();hpf.type='highpass';hpf.frequency.value=0;
    const eqL=ac.createBiquadFilter();eqL.type='lowshelf';eqL.frequency.value=120;
    const eqM=ac.createBiquadFilter();eqM.type='peaking';eqM.frequency.value=1100;eqM.Q.value=.9;
    const eqH=ac.createBiquadFilter();eqH.type='highshelf';eqH.frequency.value=6000;
    const comp=ac.createDynamicsCompressor();comp.attack.value=.006;comp.release.value=.14;comp.threshold.value=-18;comp.ratio.value=1.5;
    const pan=ac.createStereoPanner?ac.createStereoPanner():null;
    const g=ac.createGain(),rev=ac.createGain(),del=ac.createGain();
    drive.connect(hpf);hpf.connect(eqL);eqL.connect(eqM);eqM.connect(eqH);eqH.connect(comp);
    if(pan){comp.connect(pan);pan.connect(g);}else comp.connect(g);
    const bus=(G.buses&&G.buses[trackGroup(t)])||{input:G.master};
    g.connect(bus.input);g.connect(rev);rev.connect(G.revHP);g.connect(del);del.connect(G.delHP);
    G.nodes[t.id]={drive,hpf,eqL,eqM,eqH,comp,pan,g,rev,del,lastDrive:-1};
  }
  const n=G.nodes[t.id],now=G.ac.currentTime,fx=fxDef(t.fx),active=!fx.bypass;
  const set=(p,v,tc)=>G.offline?p.setValueAtTime(v,now):p.setTargetAtTime(v,now,tc);
  set(n.g.gain,isAudible(t,G.tracks)?t.vol/100:0,.015);
  const baseHPF={drums:28,bass:32,harmony:110,lead:95}[trackGroup(t)]||0;
  set(n.hpf.frequency,active?clamp(Math.max(baseHPF,fx.hpf||0),0,300):0,.02);
  if(n.pan)set(n.pan.pan,(t.pan||0)/100,.02);
  if(fx.drive!==n.lastDrive){n.drive.curve=fx.drive>0?driveCurve(fx.drive):null;n.lastDrive=fx.drive;}
  set(n.eqL.gain,active?fx.eqLow*.12:0,.02);
  set(n.eqM.gain,active?fx.eqMid*.12:0,.02);
  set(n.eqH.gain,active?fx.eqHigh*.12:0,.02);
  set(n.comp.threshold,active?(-18+fx.comp*.14):-18,.02);
  set(n.comp.ratio,1+(active?fx.comp/100*6:0),.02);
  set(n.rev.gain,active?fx.reverb/100:0,.02);
  set(n.del.gain,active?fx.delay/100:0,.02);
  return n;
}
function syncNodes(gr){const G=gr||graph;((G&&G.tracks)||state.tracks).forEach(t=>nodeFor(t,G));}
function rebuildNodes(){if(graph)Object.keys(graph.nodes).forEach(k=>delete graph.nodes[k]);syncNodes();}
function ensureAudio(){
  if(ctx){if(ctx.state==='suspended')ctx.resume();return true;}
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC){toast('不支持 Web Audio');return false;}
  ctx=new AC();graph=createGraph(ctx,false);syncNodes();return true;
}

/* ==================== Sample-based Synthesis ==================== */
function makeSample(ac,instId,midi,velLayer){
  const key=instId+'_'+midi+'_'+velLayer;
  if(sampleCache[key])return sampleCache[key];
  const sr=22050,f=midiHz(midi),dur={piano:2.7,rhodes:2.4,guitar:2.1,electrics:2.2,bass:1.9,strings:2.8}[instId]||2.2;
  const len=Math.floor(sr*dur),buf=ac.createBuffer(2,len,sr),dL=buf.getChannelData(0),dR=buf.getChannelData(1);
  const amp=(.8+velLayer*.25)*(instId==='rhodes'?.64:(instId==='piano'?.95:(instId==='bass'?.72:1.25)));
  if(instId==='piano'){
    const B=.00016*(1+(midi-60)/45),tau=2.1*Math.exp(-(midi-48)/26);
    for(let k=1;k<=14;k++){
      const fk=f*k*Math.sqrt(1+B*k*k);if(fk>sr*.46)break;
      const wL=2*Math.PI*fk*(1-.00026)/sr,wR=2*Math.PI*fk*(1+.00026)/sr;
      const pk=Math.pow(k,-1.22)*(k%2?.9:1),dec=tau/(1+.24*k);
      let phL=rnd()*.1,phR=phL+.09+k*.015;
      for(let i=0;i<len;i++){
        const t=i/sr,env=Math.exp(-t/dec)*.78+Math.exp(-t/(dec*3.1))*.22;
        dL[i]+=amp*pk*Math.sin(phL)*env;dR[i]+=amp*pk*Math.sin(phR)*env;
        phL+=wL;phR+=wR;
      }
    }
    // 音板共鸣与琴槌瞬态
    const bodyF=180+(midi-48)*2.4,hn=Math.floor(sr*.009);
    for(let i=0;i<len;i++){const t=i/sr,be=Math.exp(-t/.09)*amp*.045;
      const b=Math.sin(2*Math.PI*bodyF*t);dL[i]+=b*be;dR[i]+=b*be*.92;}
    for(let i=0;i<hn;i++){const n=(rnd()*2-1)*amp*.12*(1-i/hn);dL[i]+=n;dR[i]+=n*.86;}
  }else if(instId==='rhodes'){
    const tau=1.9*Math.exp(-(midi-48)/36),w=2*Math.PI*f/sr;
    for(let i=0;i<len;i++){const t=i/sr;
      const body=Math.sin(w*t)*Math.exp(-t/tau);
      const tine=Math.sin(w*4*t)*Math.exp(-t/.085)*.22;
      const bell=Math.sin(w*2.003*t)*Math.exp(-t/.5)*.12;
      const trem=1+.07*Math.sin(2*Math.PI*4.6*t);
      const a=amp*(body+tine+bell)*trem;
      dL[i]=a*(1+.05*Math.sin(2*Math.PI*.35*t));
      dR[i]=a*(1-.05*Math.sin(2*Math.PI*.35*t));
    }
  }else if(instId==='guitar'||instId==='electrics'||instId==='bass'){
    const L=Math.max(8,Math.round(sr/f));
    const bright=instId==='bass'?.38:(instId==='electrics'?.86:.74);
    const damp=instId==='bass'?.9968:(instId==='electrics'?.9986:.9974);
    const rings=[new Float32Array(L),new Float32Array(L)];
    rings.forEach(r=>{let lp=0;for(let i=0;i<L;i++){const n=(rnd()*2-1);lp=lp*(1-bright)+n*bright;r[i]=lp;}});
    for(let i=0;i<len;i++)for(let c=0;c<2;c++){
      const r=rings[c],j=i%L,prev=r[(j+1)%L],v=(r[j]+prev)*.5*damp;r[j]=v;
      (c?dR:dL)[i]=v*amp;
    }
    // 琴体共振峰，让拨弦有木头/箱体感而不是纯噪声
    const bf=instId==='bass'?98:210,pb=2*Math.PI*bf/sr;
    for(let i=0;i<len;i++){const t=i/sr,be=Math.exp(-t/.18)*amp*.09*Math.sin(pb*i);dL[i]+=be;dR[i]+=be;}
    if(instId==='bass'){for(let i=0;i<len;i++){
      const sb=Math.sin(2*Math.PI*f*i/sr)*Math.exp(-i/sr/1.1)*amp*.38;dL[i]=dL[i]*.62+sb;dR[i]=dR[i]*.62+sb;}}
  }else if(instId==='strings'){
    const det=[-.006,0,.006,0.009],pan=[-.7,.25,.7,-.25],atk=Math.min(.18,dur*.2);
    for(let v=0;v<4;v++){const fv=f*(1+det[v]);let ph=rnd()*6.28;
      for(let i=0;i<len;i++){const t=i/sr,env=Math.min(1,t/atk)*Math.exp(-Math.max(0,t-atk)/2.2);
        const vib=1+.004*Math.sin(2*Math.PI*5.1*t+v);
        let s=0;for(let k=1;k<=7;k++)s+=Math.sin(ph*k)/k;ph+=2*Math.PI*fv*vib/sr;
        const val=amp*s*.16*env;
        dL[i]+=val*(1-pan[v]*.5);dR[i]+=val*(1+pan[v]*.5);
      }
    }
  }
  const keys=Object.keys(sampleCache);if(keys.length>100)delete sampleCache[keys[0]];
  sampleCache[key]=buf;return buf;
}
function playSample(g,instId,midi,time,vel,dur){
  const layer=vel>.72?2:(vel>.42?1:0),buf=makeSample(g.context,instId,midi,layer);
  const ac=g.context,s=ac.createBufferSource(),eg=ac.createGain();
  s.buffer=buf;eg.gain.setValueAtTime(.0001,time);eg.gain.linearRampToValueAtTime(clamp(vel,0.05,1)*1.25,time+.006);
  const hold=Math.max(.08,dur),rel=instId==='piano'?.38:(instId==='strings'?.32:.18);
  eg.gain.setValueAtTime(clamp(vel,0.05,1)*1.25,time+Math.min(hold,buf.duration*.5));
  eg.gain.exponentialRampToValueAtTime(.0001,time+Math.min(buf.duration,hold+rel));
  s.connect(eg);eg.connect(g);s.start(time);s.stop(time+Math.min(buf.duration,hold+rel)+.02);
}

/* ==================== Synth & Drums ==================== */
function playSynth(g,midi,time,vel,dur,preset){
  const ac=g.context,f=midiHz(midi),out=ac.createGain(),flt=ac.createBiquadFilter();
  flt.type='lowpass';flt.Q.value=1.1;flt.connect(out);out.connect(g);
  const P={bass:{a:.004,d:.42,s:.35,r:.14,f1:880,f2:190,w1:'sawtooth',w2:'sine',h:.5,hg:.5,det:0},
    pad:{a:.16,d:.5,s:.68,r:.65,f1:1900,f2:1100,w1:'sawtooth',w2:'sawtooth',h:1,hg:.5,det:9},
    pluck:{a:.003,d:.32,s:.06,r:.18,f1:4600,f2:480,w1:'sawtooth',w2:'square',h:1,hg:.22,det:4},
    lead:{a:.012,d:.3,s:.62,r:.24,f1:3800,f2:1900,w1:'sawtooth',w2:'triangle',h:1,hg:.2,det:6},
    bell:{a:.002,d:1.3,s:.03,r:.5,f1:7000,f2:2200,w1:'sine',w2:'sine',h:2.76,hg:.26,det:0},
    organ:{a:.008,d:.2,s:.85,r:.12,f1:4200,f2:3200,w1:'sine',w2:'sine',h:2,hg:.35,det:0}}[preset]||{a:.005,d:.5,s:.3,r:.3,f1:3000,f2:900,w1:'sine',w2:'triangle',h:2,hg:.15,det:4};
  const hold=Math.max(.08,dur),aEnd=time+Math.min(P.a,hold*.3),dEnd=aEnd+Math.max(.02,hold*.45),sEnd=Math.max(dEnd+.01,time+hold);
  const pk=vel*1.18;
  out.gain.setValueAtTime(.0001,time);out.gain.linearRampToValueAtTime(pk,aEnd);
  out.gain.exponentialRampToValueAtTime(Math.max(.0002,pk*P.s),dEnd);
  out.gain.setValueAtTime(Math.max(.0002,pk*P.s),sEnd);
  out.gain.exponentialRampToValueAtTime(.0001,sEnd+P.r);
  flt.frequency.setValueAtTime(P.f1,time);flt.frequency.exponentialRampToValueAtTime(Math.max(120,P.f2),time+Math.max(.08,P.d));
  const oscs=[];
  const o1=ac.createOscillator(),g1=ac.createGain();o1.type=P.w1;o1.frequency.value=f;o1.detune.value=-P.det;g1.gain.value=.8;o1.connect(g1);g1.connect(flt);oscs.push(o1);
  const o2=ac.createOscillator(),g2=ac.createGain();o2.type=P.w2;o2.frequency.value=f*P.h;o2.detune.value=P.det;g2.gain.value=P.hg;o2.connect(g2);g2.connect(flt);oscs.push(o2);
  if(preset==='bass'){const sub=ac.createOscillator(),sg=ac.createGain();sub.type='sine';sub.frequency.value=f/2;sg.gain.value=.45;sub.connect(sg);sg.connect(flt);oscs.push(sub);}
  let lfo=null;
  if(preset==='lead'||preset==='pad'){lfo=ac.createOscillator();const lg=ac.createGain();lfo.frequency.value=preset==='pad'?3.2:5.5;lg.gain.value=preset==='pad'?8:5;lfo.connect(lg);lg.connect(o1.detune);lg.connect(o2.detune);lfo.start(time);lfo.stop(sEnd+P.r+.05);}
  const end=sEnd+P.r+.06;oscs.forEach(o=>{o.start(time);o.stop(end);});
}
function playDrum(g,idx,time,vel,noise,kit){
  const ac=g.context,out=ac.createGain();out.gain.setValueAtTime(clamp(vel,0.05,1)*1.25,time);out.connect(g);
  const acoustic=kit==='drumAcoustic',nSrc=()=>{const s=ac.createBufferSource();s.buffer=noise;return s;};
  if(idx===0){ // 底鼓：pitch envelope + click + 轻饱和
    const o=ac.createOscillator(),eg=ac.createGain(),sat=ac.createWaveShaper();o.type='sine';
    sat.curve=ac.__kickCurve||(ac.__kickCurve=driveCurve(26));
    o.frequency.setValueAtTime(acoustic?148:182,time);o.frequency.exponentialRampToValueAtTime(acoustic?49:44,time+.085);
    o.frequency.exponentialRampToValueAtTime(acoustic?44:39,time+.32);
    eg.gain.setValueAtTime(.86,time);eg.gain.exponentialRampToValueAtTime(.001,time+(acoustic?.24:.32));
    o.connect(sat);sat.connect(eg);eg.connect(out);o.start(time);o.stop(time+.35);
    const c=ac.createOscillator(),cg=ac.createGain();c.type='triangle';c.frequency.setValueAtTime(1050,time);c.frequency.exponentialRampToValueAtTime(90,time+.018);
    cg.gain.setValueAtTime(.28,time);cg.gain.exponentialRampToValueAtTime(.001,time+.028);c.connect(cg);cg.connect(out);c.start(time);c.stop(time+.035);
    const b=ac.createOscillator(),bg=ac.createGain();b.type='sine';b.frequency.setValueAtTime(110,time);b.frequency.exponentialRampToValueAtTime(64,time+.07);
    bg.gain.setValueAtTime(.22,time);bg.gain.exponentialRampToValueAtTime(.001,time+.13);b.connect(bg);bg.connect(out);b.start(time);b.stop(time+.15);
  }else if(idx===1){ // 军鼓：噪声双层 + 鼓腔
    const s=nSrc(),hp=ac.createBiquadFilter(),bp=ac.createBiquadFilter(),ng=ac.createGain(),bg=ac.createGain();
    hp.type='highpass';hp.frequency.value=acoustic?1800:1400;bp.type='bandpass';bp.frequency.value=3400;bp.Q.value=.7;
    ng.gain.setValueAtTime(.88,time);ng.gain.exponentialRampToValueAtTime(.001,time+(acoustic?.17:.21));
    bg.gain.setValueAtTime(.36,time);bg.gain.exponentialRampToValueAtTime(.001,time+.09);
    s.connect(hp);hp.connect(ng);ng.connect(out);s.connect(bp);bp.connect(bg);bg.connect(out);
    s.start(time,(time*5.3)%1.4);s.stop(time+.22);
    const o=ac.createOscillator(),og=ac.createGain();o.type='triangle';o.frequency.setValueAtTime(225,time);o.frequency.exponentialRampToValueAtTime(132,time+.075);
    og.gain.setValueAtTime(.52,time);og.gain.exponentialRampToValueAtTime(.001,time+.12);o.connect(og);og.connect(out);o.start(time);o.stop(time+.14);
  }else if(idx===2||idx===3){ // 闭镲 / 开镲：金属多振荡器 + 噪声层
    const open=idx===3,dec=open?.36:.052,metal=ac.createGain(),hp=ac.createBiquadFilter(),eg=ac.createGain();
    hp.type='highpass';hp.frequency.value=open?4200:4800;
    metal.gain.value=open?.5:.44;eg.gain.setValueAtTime(open?.72:.58,time);eg.gain.exponentialRampToValueAtTime(.001,time+dec);
    [205.3,304.4,369.6,522.7,540,800].forEach((f,i)=>{const o=ac.createOscillator();o.type='square';o.frequency.value=f*10.2;
      const g=ac.createGain();g.gain.value=.16/(1+i*.18);o.connect(g);g.connect(metal);o.start(time);o.stop(time+dec+.02);});
    const s=nSrc(),ng=ac.createGain(),s2=nSrc(),air=ac.createBiquadFilter(),ag=ac.createGain();
    ng.gain.value=.7;air.type='highpass';air.frequency.value=8200;
    ag.gain.setValueAtTime(open?.82:.62,time);ag.gain.exponentialRampToValueAtTime(.001,time+dec*.85);
    metal.connect(hp);s.connect(ng);ng.connect(hp);hp.connect(eg);eg.connect(out);
    s2.connect(air);air.connect(ag);ag.connect(out);
    const off=(time*3.7)%1.5;s.start(time,off);s.stop(time+dec+.02);s2.start(time,off+.25);s2.stop(time+dec+.02);
  }else if(idx===4){ // 拍手
    [0,.012,.025].forEach((d,k)=>{const s=nSrc(),bp=ac.createBiquadFilter(),eg=ac.createGain();bp.type='bandpass';bp.frequency.value=1550;bp.Q.value=1.2;
      eg.gain.setValueAtTime(.68-k*.1,time+d);eg.gain.exponentialRampToValueAtTime(.001,time+d+.04);s.connect(bp);bp.connect(eg);eg.connect(out);s.start(time+d,((time+d)*4.1)%1.3);s.stop(time+d+.04);});
  }else if(idx>=5&&idx<=7){ // 低/中/高通鼓
    const base=[180,145,115][idx-5],o=ac.createOscillator(),eg=ac.createGain();o.type='sine';
    o.frequency.setValueAtTime(base,time);o.frequency.exponentialRampToValueAtTime(base*.48,time+.22);
    eg.gain.setValueAtTime(.8,time);eg.gain.exponentialRampToValueAtTime(.001,time+.3);o.connect(eg);eg.connect(out);o.start(time);o.stop(time+.32);
  }else if(idx===8){ // 边击
    const o=ac.createOscillator(),eg=ac.createGain();o.type='square';o.frequency.value=430;
    eg.gain.setValueAtTime(.3,time);eg.gain.exponentialRampToValueAtTime(.001,time+.035);o.connect(eg);eg.connect(out);o.start(time);o.stop(time+.045);
    const s=nSrc(),bp=ac.createBiquadFilter(),sg=ac.createGain();bp.type='bandpass';bp.frequency.value=2600;
    sg.gain.setValueAtTime(.3,time);sg.gain.exponentialRampToValueAtTime(.001,time+.025);s.connect(bp);bp.connect(sg);sg.connect(out);s.start(time);s.stop(time+.03);
  }else if(idx===9){ // 吊镲
    const s=nSrc(),hp=ac.createBiquadFilter(),eg=ac.createGain();hp.type='highpass';hp.frequency.value=4600;
    eg.gain.setValueAtTime(.42,time);eg.gain.exponentialRampToValueAtTime(.001,time+1.05);s.connect(hp);hp.connect(eg);eg.connect(out);s.start(time);s.stop(time+1.08);
  }else if(idx===10){ // 叮叮镲
    const s=nSrc(),bp=ac.createBiquadFilter(),eg=ac.createGain();bp.type='bandpass';bp.frequency.value=6200;bp.Q.value=1.4;
    eg.gain.setValueAtTime(.32,time);eg.gain.exponentialRampToValueAtTime(.001,time+.55);s.connect(bp);bp.connect(eg);eg.connect(out);s.start(time);s.stop(time+.58);
  }else{ // 沙锤
    const s=nSrc(),hp=ac.createBiquadFilter(),eg=ac.createGain();hp.type='highpass';hp.frequency.value=7800;
    eg.gain.setValueAtTime(.26,time);eg.gain.exponentialRampToValueAtTime(.001,time+.055);s.connect(hp);hp.connect(eg);eg.connect(out);s.start(time);s.stop(time+.07);
  }
}

/* ==================== Trigger / Scheduler ==================== */
function triggerEv(dest,t,ev,time,dur,noise){
  const notes=Array.isArray(ev.n)?ev.n:[ev.n],vel=ev.v||.8,ins=instById(t.instId);
  if(t.type==='sampler'){notes.forEach(m=>playSampler(dest,t,m,time,vel,dur));return;}
  if(t.type==='drums'){notes.forEach(k=>playDrum(dest,k,time,vel,noise,t.instId));return;}
  const H=S().humanize,strum=notes.length>1&&(t.instId==='guitar'||t.instId==='electrics')&&H>0;
  notes.forEach((m,i)=>{
    const tm=strum?time+i*.014*H:time,vv=strum?clamp(vel*(1-i*.055),.08,1):vel;
    if(isSampleInst(t.instId))playSample(dest,t.instId,m,tm,vv,dur);
    else playSynth(dest,m,tm,vv,dur,ins.preset||'pluck');
  });
}
function getSampleBuf(t){
  const key='smp_'+t.id;
  if(audioTrackBuffers[key])return audioTrackBuffers[key];
  if(t.sampleB64&&!t._decoding&&ctx){
    t._decoding=true;
    fetch(t.sampleB64).then(r=>r.arrayBuffer()).then(ab=>ctx.decodeAudioData(ab)).then(buf=>{audioTrackBuffers[key]=buf;t._decoding=false;if(state.view==='inst')renderPlaySurface();}).catch(()=>{t._decoding=false;});
  }
  return null;
}
function playSampler(dest,t,midi,time,vel,dur){
  const buf=getSampleBuf(t);if(!buf)return;
  const ac=dest.context,s=ac.createBufferSource(),g=ac.createGain();
  s.buffer=buf;const rate=Math.pow(2,(midi-(t.baseMidi||48))/12);
  s.playbackRate.value=clamp(rate,.25,4);
  const durS=Math.min(buf.duration/rate,Math.max(.12,dur+.1));
  g.gain.setValueAtTime(.0001,time);g.gain.linearRampToValueAtTime(clamp(vel,0.05,1)*.85,time+.012);
  g.gain.setValueAtTime(clamp(vel,0.05,1)*.85,time+durS*.6);
  g.gain.exponentialRampToValueAtTime(.0001,time+durS);
  s.connect(g);g.connect(dest);s.start(time);s.stop(time+durS+.02);
}
function ensureAudioClips(t){
  if(!t||t.type!=='audio'||Array.isArray(t.clips))return;
  t.clips=(t.durationSteps>0&&t.audioData)?[{id:uid(),bufId:t.id,startStep:clamp(t.startStep||0,0,totalSteps()-1),
    durSteps:clamp(t.durationSteps,1,totalSteps()),offSteps:0,audioData:t.audioData}]:[];
}
const clipPeaks={};
function getClipBuf(c){
  const bid=c.bufId||c.id;
  if(audioTrackBuffers[bid])return audioTrackBuffers[bid];
  if(c.audioData&&!c._decoding&&ctx){
    c._decoding=true;
    fetch(c.audioData).then(r=>r.arrayBuffer()).then(ab=>ctx.decodeAudioData(ab)).then(buf=>{
      audioTrackBuffers[bid]=buf;c._decoding=false;computePeaks(bid,buf);if(state.view==='timeline')drawTimeline();}).catch(()=>{c._decoding=false;});
  }
  return null;
}
function computePeaks(id,buf,n=96){
  const d=buf.getChannelData(0),win=Math.max(1,Math.floor(d.length/n)),pk=new Float32Array(n);
  for(let i=0;i<n;i++){let m=0;for(let j=i*win;j<Math.min((i+1)*win,d.length);j+=8){const v=Math.abs(d[j]);if(v>m)m=v;}pk[i]=m;}
  clipPeaks[id]=pk;
}
function encodeWavBuf(ac,buf){return encodeWav(buf);}
function detectPitch(buf,start,len){
  const d=buf.getChannelData(0),sr=buf.sampleRate,minL=Math.floor(sr/800),maxL=Math.min(Math.floor(sr/60),len-1);
  let energy=0;for(let i=start;i<start+len;i++)energy+=d[i]*d[i];
  if(energy<1e-4)return 0;
  let bestL=0,bestC=0;
  for(let L=minL;L<=maxL;L++){let c=0;for(let i=start;i<start+len-L;i+=2)c+=d[i]*d[i+L];
    if(c>bestC){bestC=c;bestL=L;}}
  return bestL?sr/bestL:0;
}
function makeSamplerFromAudio(t){
  ensureAudioClips(t);
  let buf=null,clipNo=0;
  const clips=t.clips||[];
  if(clips.length>1){
    let bestScore=-1;
    clips.forEach((c,i)=>{
      const b=audioTrackBuffers[c.bufId||c.id];if(!b||b.length<b.sampleRate*.12)return;
      const d=b.getChannelData(0);let e=0;for(let j=0;j<d.length;j+=16)e+=d[j]*d[j];
      const score=Math.sqrt(e/(d.length/16))*Math.min(1,b.duration/1.2);
      if(score>bestScore){bestScore=score;buf=b;clipNo=i+1;}
    });
  }
  if(!buf){const bid=(clips[0]&&clips[0].bufId)||t.id;buf=audioTrackBuffers[bid];clipNo=1;}
  if(!buf){toast('这条录音还没有音频数据，请先录音');return;}
  ensureAudio();
  const sr=buf.sampleRate,ch0=buf.getChannelData(0),frame=Math.floor(sr*.2);
  let best=0,bestRms=0;
  for(let f=0;f+frame<ch0.length;f+=Math.floor(sr*.1)){
    let e=0;for(let i=f;i<f+frame;i+=4)e+=ch0[i]*ch0[i];
    const rms=Math.sqrt(e/(frame/4));if(rms>bestRms){bestRms=rms;best=f;}
  }
  const winLen=Math.min(Math.floor(sr*1.2),ch0.length-best);
  const start=Math.max(0,best-Math.floor(sr*.05));
  const f=detectPitch(buf,start,Math.min(winLen,Math.floor(sr*.6)));
  const baseMidi=f>60&&f<1000?Math.round(69+12*Math.log2(f/440)):48;
  const fade=Math.floor(sr*.01),cut=new Float32Array(winLen);
  for(let i=0;i<winLen;i++){let v=0;for(let c=0;c<buf.numberOfChannels;c++)v+=buf.getChannelData(c)[start+i]/buf.numberOfChannels;
    let g=1;if(i<fade)g=i/fade;if(i>winLen-fade)g=(winLen-i)/fade;cut[i]=clamp(v*2.2,-1,1)*g;}
  const clipBuf=ctx.createBuffer(1,winLen,sr);clipBuf.getChannelData(0).set(cut);
  const b64='data:audio/wav;base64,'+toBase64(encodeWav(clipBuf));
  const st={id:uid(),name:'人声采样 · '+noteName(baseMidi),type:'sampler',instId:'voice',color:'#f7a8c4',
    vol:90,pan:0,mute:false,solo:false,fx:fxDef({comp:15,reverb:6}),baseMidi,sampleB64:b64,
    steps:new Array(totalSteps()).fill(null)};
  audioTrackBuffers['smp_'+st.id]=clipBuf;
  pushUndo();state.tracks.push(st);state.selId=st.id;syncNodes();renderAll();markDirty();
  toast('采样乐器已创建'+(clips.length>1?' · 取自第 '+clipNo+' 段录音':'')+' · 基准音 '+noteName(baseMidi)+' · 到「乐器」页弹奏变调');
}
const hash01=s=>{let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}return ((h>>>0)%10000)/10000;};
function sectionGain(step){
  const a=S().arrangement;
  if(!Array.isArray(a)||!a.length)return 1;
  return clamp(+a[Math.floor(step/16)%a.length]||1,.4,1.35);
}
function duckAt(G,time,depth){
  if(!S().sidechain)return;
  (G.tracks||S().tracks).forEach(o=>{
    if(o.type==='drums'||o.type==='audio'||!isAudible(o,G.tracks))return;
    const n=G.nodes[o.id];if(!n)return;
    const base=o.vol/100,t0=Math.max(G.ac.currentTime,time);
    n.g.gain.cancelScheduledValues(t0);
    n.g.gain.setValueAtTime(base,t0);
    n.g.gain.linearRampToValueAtTime(base*depth,t0+.012);
    n.g.gain.linearRampToValueAtTime(base,t0+Math.min(.26,stepDur*1.1));
  });
}
function triggerStep(t,step,time,gr){
  const ev=t.steps[step];if(!ev)return;
  const G=gr||graph;if(!G)return;
  const n=nodeFor(t,G);if(!n)return;
  const sec=sectionGain(step);
  if(t.type==='audio'){
    (t.clips||[]).forEach(c=>{
      if(c.startStep!==step)return;
      const buf=getClipBuf(c);if(!buf)return;
      const off=(c.offSteps||0)*stepDur,len=Math.min(Math.max(.05,c.durSteps*stepDur),Math.max(0,buf.duration-off));
      if(len<=0)return;
      const s=G.ac.createBufferSource(),g=G.ac.createGain();g.gain.value=sec;
      s.buffer=buf;s.connect(g);g.connect(n.g);s.start(time,off,len);
    });
    return;
  }
  let tm=time,v=ev.v||.8;
  if(S().humanize>0){
    tm+=(hash01(t.id+':'+step)-.5)*.011*S().humanize;
    v=clamp(v*(1+(hash01('v'+t.id+':'+step)-.5)*.11*S().humanize),.08,1);
  }
  v=clamp(v*sec,.06,1.2);
  triggerEv(n.g,t,Object.assign({},ev,{v}),tm,(ev.l||2)*stepDur,G.noise);
}
function triggerLive(step,time,G){
  const g=G||graph;if(!g)return;
  const local=step%16,sec=sectionGain(step);
  S().liveCells.forEach(c=>{
    if(!c||!c.on)return;
    const loop=DATA.loops.find(l=>l.id===c.loopId);if(!loop)return;
    const dest=g.liveBus;
    loop.pattern.forEach(p=>{if(p[0]===local){
      const vel=clamp((p[2]||.8)*sec,.06,1.2);
      if(loop.instId&&isDrumInst(loop.instId))playDrum(dest,p[1],time,vel,g.noise,loop.instId);
      else{const fake={instId:loop.instId,type:'inst'};triggerEv(dest,fake,{n:p[1],v:vel,l:2},time,stepDur*2,g.noise);}
    }});
  });
}
function playMetro(time,beat){if(!graph)return;const o=graph.ac.createOscillator(),g=graph.ac.createGain();o.type='sine';o.frequency.value=beat?1320:880;g.gain.setValueAtTime(.16,time);g.gain.exponentialRampToValueAtTime(.001,time+.045);o.connect(g);g.connect(graph.master);o.start(time);o.stop(time+.05);}
function scheduleStep(step,time,G){
  const g=G||graph;if(!g)return;
  (g.tracks||S().tracks).forEach(t=>triggerStep(t,step,time,g));
  let kick=false;
  (g.tracks||S().tracks).forEach(t=>{if(t.type!=='drums'||!isAudible(t,g.tracks))return;const ev=t.steps[step];
    if(ev&&(Array.isArray(ev.n)?ev.n:[ev.n]).includes(0))kick=true;});
  if(kick)duckAt(g,time,.58);
  triggerLive(step,time,g);
  if(!g.offline&&S().metro&&step%4===0)playMetro(time,(step/4)%4===0);
}
function scheduler(){if(!state.playing||!ctx)return;
  while(state.nextTime<ctx.currentTime+.15){const off=(state.swing&&state.schedStep%2)?stepDur*state.swing:0;
    scheduleStep(state.schedStep,state.nextTime+off);state.nextTime+=stepDur;state.schedStep=(state.schedStep+1)%totalSteps();}
}
function startPlay(){if(!ensureAudio())return;if(state.playing)return;
  stepDur=60/state.bpm/4;state.playing=true;state.nextTime=ctx.currentTime+.05;state.playStart=state.nextTime;
  state.startStep=state.schedStep=state.cursorStep%totalSteps();syncNodes();schedTimer=setInterval(scheduler,25);scheduler();updatePlayBtn();frame();
}
function stopPlay(reset){state.playing=false;clearInterval(schedTimer);schedTimer=null;cancelAnimationFrame(rafId);
  state.cursorStep=reset?0:Math.floor(state.playhead)%totalSteps();state.playhead=state.cursorStep;state.lastVisStep=-1;
  updatePlayBtn();renderTrackHeads();updateTimeDisp(state.cursorStep);drawRoll();updateLiveProgress();}
function frame(){if(!state.playing)return;
  const elapsed=ctx.currentTime-state.playStart,raw=state.startStep+elapsed/stepDur;
  if(raw>=totalSteps()){if(state.loop){state.startStep=0;state.playStart=ctx.currentTime-(raw-totalSteps())*stepDur;}else{stopPlay(false);return;}}
  state.playhead=((state.startStep+(ctx.currentTime-state.playStart)/stepDur)%totalSteps()+totalSteps())%totalSteps();
  const st=Math.floor(state.playhead);
  frameCount++;
  if(st!==state.lastVisStep){state.lastVisStep=st;state.cursorStep=st;renderTrackHeads();updateLiveProgress();}
  if(frameCount%2===0){updateTimeDisp(state.playhead);drawVU();
    if(state.view==='roll')drawRoll();
    if(state.view==='timeline')drawTimeline();
    if(state.view==='mix')drawScope();
    if(state.view==='live')updateLiveProgress();}
  rafId=requestAnimationFrame(frame);
}
function updateTimeDisp(sf){const s=Math.floor(sf)%totalSteps(),bar=Math.floor(s/16);
  $('#timeDisp').textContent=(bar+1)+'.'+(Math.floor((s%16)/4)+1)+'.'+(s%4+1);
  $('#barDisp').textContent='第 '+(bar+1)+' 小节';if(bar!==state.lastBar){state.lastBar=bar;}}
function drawVU(force){if(!vuBars)vuBars=$$('#vu i');
  if(!graph||!state.playing){if(force)vuBars.forEach(b=>b.style.height='4px');return;}
  if(!freqData||freqData.length!==graph.analyser.frequencyBinCount)freqData=new Uint8Array(graph.analyser.frequencyBinCount);
  graph.analyser.getByteFrequencyData(freqData);
  let s=0;for(let i=0;i<40;i++)s+=freqData[i];const l=clamp(s/40/190,0,1);
  vuBars.forEach((b,i)=>{b.style.height=(4+l*(6+i*.85))+'px';b.style.background=l>.78?'#f17494':(l>.55?'#e9b96e':'#43cbb8');});}
function drawScope(){if(!scopeCanvas)scopeCanvas=$('#scope');if(!scopeCanvas)return;
  const x=scopeCanvas.getContext('2d'),w=scopeCanvas.width,h=scopeCanvas.height;
  x.clearRect(0,0,w,h);x.strokeStyle='rgba(255,255,255,.05)';for(let i=1;i<4;i++){x.beginPath();x.moveTo(0,h*i/4);x.lineTo(w,h*i/4);x.stroke();}
  if(!graph){x.fillStyle='rgba(141,147,166,.5)';x.font='22px sans-serif';x.textAlign='center';x.fillText('点击播放显示实时频谱',w/2,h/2+7);return;}
  if(!freqData||freqData.length!==graph.analyser.frequencyBinCount)freqData=new Uint8Array(graph.analyser.frequencyBinCount);
  graph.analyser.getByteFrequencyData(freqData);
  const n=64,bw=w/n,g=x.createLinearGradient(0,h,0,0);g.addColorStop(0,'#43cbb8');g.addColorStop(.55,'#e9b96e');g.addColorStop(1,'#f17494');x.fillStyle=g;
  for(let i=0;i<n;i++){const v=freqData[Math.floor(i*1.3)]/255,bh=Math.max(2,v*h*.9);x.beginPath();rrect(x,i*bw+1,h-bh,bw-3,bh,2);x.fill();}}

/* ==================== Render: Tracks ==================== */
function renderBars(){const el=$('#barRow');el.innerHTML='';
  for(let i=0;i<state.bars;i++){const b=document.createElement('button');b.className='bar-chip'+(state.bar===i?' on':'');b.textContent='小节 '+(i+1);
    b.onclick=()=>{state.bar=i;state.cursorStep=i*16;renderBars();renderTracks();drawRoll();};el.appendChild(b);}
  $('#projInfo').textContent=state.tracks.length+' 轨 · '+state.bars+' 小节';}
function renderNoteBar(){const t=selTrack(),el=$('#noteBar');if(!t){el.innerHTML='';return;}
  const drums=t.type==='drums';
  const base=12*(state.noteOct+1);
  const opts=drums?DATA.drums.map((d,i)=>({v:i,label:d.name,black:false})):
    Array.from({length:12},(_,i)=>({v:base+i,label:NOTE[i]+state.noteOct,black:[1,3,6,8,10].includes(i)}));
  const cur=drums?state.drum:clamp(state.note,base,base+11);
  if(!drums)state.note=cur;
  el.innerHTML='<label>'+(drums?'鼓件':'音高')+'</label>'+
    (drums?'':'<button class="pill" id="nOctDn" title="降八度">−</button><button class="pill" id="nOctUp" title="升八度">+</button>')+
    '<div class="pill-row" id="pillRow"></div><label>力度</label><input type="range" id="velRange" style="width:64px;flex:0 0 64px" min="20" max="100" value="'+Math.round(state.vel*100)+'">'+
    '<button class="mini-btn'+(state.chordMode?' gold':'')+'" id="chordBtn">和弦：'+(state.chordMode?'开':'关')+'</button>';
  const pr=$('#pillRow');opts.forEach(o=>{const b=document.createElement('button');b.className='pill'+(o.black?' black':'')+(cur===o.v?' on':'');b.textContent=o.label;
    b.onclick=()=>{if(drums)state.drum=o.v;else state.note=o.v;renderNoteBar();};pr.appendChild(b);});
  if(!drums){
    $('#nOctDn').onclick=()=>{state.noteOct=clamp(state.noteOct-1,1,6);state.note=12*(state.noteOct+1)+(state.note%12);renderNoteBar();};
    $('#nOctUp').onclick=()=>{state.noteOct=clamp(state.noteOct+1,1,6);state.note=12*(state.noteOct+1)+(state.note%12);renderNoteBar();};
  }
  $('#chordBtn').onclick=()=>{state.chordMode=!state.chordMode;renderNoteBar();renderRollTools();toast(state.chordMode?'和弦叠加已开启 · 点同格不同音高叠成和弦':'和弦叠加已关闭');};
  $('#velRange').oninput=e=>{state.vel=+e.target.value/100;};}
function renderTrackHeads(){const st=Math.floor(state.playhead)%16,bar=Math.floor(state.playhead/16);
  $$('.steps').forEach(g=>{g.classList.toggle('cur',state.playing&&bar===state.bar);$$('.cell',g).forEach((c,i)=>c.classList.toggle('play',i===st));});}
function renderTracks(){state.tracks.forEach(ensureSteps);const el=$('#trackList');el.innerHTML='';
  state.tracks.forEach((t,idx)=>{
    const card=document.createElement('div');card.className='track'+(t.id===state.selId?' sel':'')+(t.mute?' muted':'');card.style.setProperty('--tc',t.color);
    const base=state.bar*16;let cells='';
    for(let i=0;i<16;i++){const ev=t.steps[base+i],active=!!ev;let nh=42;
      if(active&&t.type!=='drums'){const ns=Array.isArray(ev.n)?ev.n:[ev.n];nh=clamp(22+(Math.max(...ns)-36)/40*66,20,86);}
      cells+='<div class="cell'+(i%4===0?' beat':'')+(active?' active':'')+'" data-i="'+i+'" style="--nh:'+nh+'%"></div>';}
    const ins=instById(t.instId);
    card.innerHTML='<div class="tr-top"><span class="tr-dot"></span><span class="tr-name">'+esc(t.name)+'</span>'+
      '<span class="tr-tag">'+(t.type==='audio'?'录音':esc(ins.name))+'</span><div class="tr-ctrl">'+
      '<button class="tc-btn'+(t.mute?' on':'')+'" data-a="mute">M</button><button class="tc-btn'+(t.solo?' on':'')+'" data-a="solo">S</button>'+
      '<button class="tc-btn" data-a="up">↑</button><button class="tc-btn del" data-a="del">×</button></div></div>'+
      '<div class="steps">'+cells+'</div>'+
      '<div class="tr-foot"><div class="vol-mini"><svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5z"/></svg><input type="range" class="tvol" min="0" max="100" value="'+t.vol+'"></div>'+
      (t.type==='audio'?'<button class="mini-btn gold" data-a="smp" style="padding:4px 8px;font-size:10px">转采样</button>':'')+
      '<button class="mini-btn" data-a="roll" style="padding:4px 8px;font-size:10px">卷帘编辑</button></div>';
    card.onclick=e=>{if(e.target.closest('button')||e.target.closest('.tvol'))return;
      state.selId=t.id;
      if(t.type!=='drums'&&(t.instId==='bass'||t.instId==='sub'))state.noteOct=1;
      else if(t.type!=='drums'&&state.noteOct<2)state.noteOct=2;
      renderTracks();renderNoteBar();renderInstTarget();drawRoll();};
    card.querySelector('[data-a="mute"]').onclick=()=>{t.mute=!t.mute;syncNodes();renderTracks();markDirty();};
    card.querySelector('[data-a="solo"]').onclick=()=>{t.solo=!t.solo;syncNodes();renderTracks();markDirty();};
    card.querySelector('[data-a="up"]').onclick=()=>{if(idx===0){toast('已在最上方');return;}const a=state.tracks[idx-1];state.tracks[idx-1]=t;state.tracks[idx]=a;renderAll();markDirty();};
    card.querySelector('[data-a="del"]').onclick=()=>{if(state.tracks.length<=1){toast('至少保留一条轨道');return;}
      pushUndo();state.tracks=state.tracks.filter(x=>x.id!==t.id);if(state.selId===t.id)state.selId=state.tracks[0].id;
      delete graph?.nodes[t.id];delete audioTrackBuffers[t.id];syncNodes();renderAll();markDirty();toast('已删除轨道');};
    card.querySelector('[data-a="roll"]').onclick=()=>{state.selId=t.id;setView('roll');};
    const smpBtn=card.querySelector('[data-a="smp"]');if(smpBtn)smpBtn.onclick=()=>{state.selId=t.id;makeSamplerFromAudio(t);};
    card.querySelector('.tvol').oninput=e=>{t.vol=+e.target.value;syncNodes();markDirty();};
    $$('.cell',card).forEach(c=>c.onclick=()=>{
      const gi=base+(+c.dataset.i);state.selId=t.id;state.cursorStep=gi;pushUndo();
      const val=t.type==='drums'?state.drum:state.note,ev=t.steps[gi];
      if(state.chordMode&&ev&&t.type!=='drums'){
        const ns=(Array.isArray(ev.n)?ev.n:[ev.n]).slice();
        const at=ns.indexOf(val);
        if(at>=0){ns.splice(at,1);if(ns.length)t.steps[gi]=Object.assign({},ev,{n:ns.length===1?ns[0]:ns});else t.steps[gi]=null;}
        else{ns.push(val);ns.sort((a,b)=>a-b);t.steps[gi]=Object.assign({},ev,{n:ns});}
      }else if(ev&&(Array.isArray(ev.n)?ev.n[0]:ev.n)===val)t.steps[gi]=null;
      else t.steps[gi]={n:val,v:state.vel,l:2};
      buzz(10);ensureAudio();if(t.steps[gi])triggerStep(t,gi,ctx.currentTime+.01,graph);
      renderTracks();renderNoteBar();renderInstTarget();drawRoll();markDirty();});
    el.appendChild(card);});
  renderTrackHeads();}

/* ==================== Piano Roll (Canvas) ==================== */
function rollLayout(){
  const cv=$('#rollCanvas'),rect=cv.getBoundingClientRect(),w=rect.width||360,h=rect.height||320;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);}
  const x=cv.getContext('2d');x.setTransform(dpr,0,0,dpr,0,0);
  const keyW=42,rulerH=22,velH=38,t=selTrack(),rows=t&&t.type==='drums'?12:24;
  const rowH=(h-rulerH-velH)/rows,stepW=(w-keyW)/16;
  return {cv,x,w,h,keyW,rulerH,velH,rows,rowH,stepW};
}
function rollBase(){const t=selTrack();return t&&t.type==='drums'?0:state.rollOct*12;}
function rollPitchForRow(L,row){const base=rollBase();return L.rows===12?row:(base+L.rows-1-row);}
function rollRowForPitch(L,m){const base=rollBase();return L.rows===12?m:(base+L.rows-1-m);}
function drawRoll(){
  if(state.view!=='roll')return;
  const L=rollLayout(),{x,w,h,keyW,rulerH,velH,rows,rowH,stepW}=L,t=selTrack();x.clearRect(0,0,w,h);
  x.fillStyle='#0c0e15';x.fillRect(0,0,w,h);
  const base=state.bar*16;
  // row backgrounds + keys
  for(let r=0;r<rows;r++){
    const y=rulerH+r*rowH,m=rollPitchForRow(L,r),isBlack=L.rows===12?false:[1,3,6,8,10].includes(((m%12)+12)%12);
    x.fillStyle=isBlack?'rgba(0,0,0,.28)':(r%2?'rgba(255,255,255,.028)':'rgba(255,255,255,.045)');x.fillRect(keyW,y,w-keyW,rowH);
    x.fillStyle=isBlack?'#171a24':'#e7e4dc';x.fillRect(0,y,keyW,rowH-1);
    x.fillStyle=isBlack?'#9aa0b2':'#5b5b60';x.font='9px sans-serif';x.textAlign='right';
    x.fillText(L.rows===12?DATA.drums[m].name:noteName(m),keyW-5,y+rowH*.68);
  }
  // grid
  x.strokeStyle='rgba(255,255,255,.06)';x.lineWidth=1;
  for(let s=0;s<=16;s++){const gx=keyW+s*stepW;x.beginPath();x.moveTo(gx,rulerH);x.lineTo(gx,h-velH);x.stroke();}
  x.strokeStyle='rgba(255,255,255,.12)';
  for(let r=0;r<=rows;r++){const gy=rulerH+r*rowH;x.beginPath();x.moveTo(keyW,gy);x.lineTo(w,gy);x.stroke();}
  // ruler
  x.fillStyle='#141822';x.fillRect(keyW,0,w-keyW,rulerH);x.fillStyle='#171a24';x.fillRect(0,0,keyW,rulerH);
  x.fillStyle='#a8aec0';x.font='10px sans-serif';x.textAlign='left';
  for(let s=0;s<16;s+=4)x.fillText((s/4+1),keyW+s*stepW+4,14);
  // velocity lane
  x.fillStyle='#0a0c12';x.fillRect(0,h-velH,w,velH);x.fillStyle='#8d93a6';x.font='9px sans-serif';x.fillText('力度',6,h-velH/2+3);
  for(let s=0;s<16;s++){const ev=t&&t.steps[base+s];if(!ev)continue;
    const vh=(ev.v||.8)*(velH-10);x.fillStyle=t.color;x.globalAlpha=.75;x.fillRect(keyW+s*stepW+3,h-velH+velH-vh-3,stepW-6,vh);x.globalAlpha=1;}
  // notes
  if(t){const c=t.color;
    for(let s=0;s<16;s++){const ev=t.steps[base+s];if(!ev)continue;
      const ns=Array.isArray(ev.n)?ev.n:[ev.n];
      ns.forEach(m=>{const r=rollRowForPitch(L,m);if(r<0||r>=rows)return;
        const nx=keyW+s*stepW+2,ny=rulerH+r*rowH+1,nw=Math.max(6,(ev.l||2)*stepW-4),nh=rowH-2;
        const sel=state.rollSel&&state.rollSel.step===s&&state.rollSel.pitch===m;
        x.fillStyle=c;x.globalAlpha=.5+(ev.v||.8)*.5;x.beginPath();rrect(x,nx,ny,nw,nh,3);x.fill();x.globalAlpha=1;
        if(sel){x.strokeStyle='#fff';x.lineWidth=1.5;x.beginPath();rrect(x,nx+.5,ny+.5,nw-1,nh-1,3);x.stroke();}
      });}
  }
  // playhead
  if(state.playing&&Math.floor(state.playhead/16)===state.bar){
    const px=keyW+(state.playhead%16)*stepW;x.strokeStyle='#f7dcab';x.lineWidth=1.5;x.beginPath();x.moveTo(px,rulerH);x.lineTo(px,h-velH);x.stroke();}
}
let rollDrag=null;
function rollPointerDown(e){
  if(!ensureAudio())return;const L=rollLayout(),t=selTrack();if(!t||t.type==='audio'){toast('录音轨请用「编排」或裁剪功能');return;}
  const r=L.cv.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top,base=state.bar*16;
  if(px<L.keyW){const row=Math.floor((py-L.rulerH)/L.rowH);if(row>=0&&row<L.rows){const m=rollPitchForRow(L,row);triggerEv(graph.master,t,{n:m,v:state.vel,l:1},ctx.currentTime+.005,.28,graph.noise);}return;}
  if(py<L.rulerH){const s=clamp(Math.floor((px-L.keyW)/L.stepW),0,15);state.cursorStep=base+s;renderTrackHeads();return;}
  if(py>L.h-L.velH)return;
  const rawStep=clamp(Math.floor((px-L.keyW)/L.stepW),0,15),row=clamp(Math.floor((py-L.rulerH)/L.rowH),0,L.rows-1),m=rollPitchForRow(L,row);
  const ev=t.steps[base+rawStep];let hit=null,hitPitch=null,resize=false;
  if(ev){const ns=Array.isArray(ev.n)?ev.n:[ev.n];
    for(const n of ns){if(rollRowForPitch(L,n)===row){hit=ev;hitPitch=n;break;}}
    if(hit){const nx=L.keyW+rawStep*L.stepW+2,right=nx+Math.max(6,(hit.l||2)*L.stepW-4);
      resize=px>right-7&&px<right+4;
      if(!resize&&ns.length>1){
        pushUndo();
        const rest=ns.filter((_,i)=>i!==ns.indexOf(hitPitch));
        hit.n=rest.length===1?rest[0]:rest;
        state.rollSel=null;rollDrag=null;
        renderTracks();drawRoll();renderRollFoot();
        return;
      }}
  }
  pushUndo();
  if(!hit){
    const snap=Math.round(rawStep/state.rollSnap)*state.rollSnap,step=clamp(snap,0,15);
    const pitch=t.type==='drums'?state.drum:clamp(m,24,96);
    const ex=t.steps[base+step];
    if(state.chordMode&&ex&&t.type!=='drums'){
      const ns=(Array.isArray(ex.n)?ex.n:[ex.n]).slice();
      ns.push(pitch);ns.sort((a,b)=>a-b);
      t.steps[base+step]=Object.assign({},ex,{n:ns});
      state.rollSel={step,pitch};rollDrag=null;
      triggerStep(t,base+step,ctx.currentTime+.005,graph);
    }else{
      t.steps[base+step]={n:pitch,v:state.vel,l:state.rollLen};state.rollSel={step,pitch};
      rollDrag={mode:'move',startStep:rawStep,startRow:row,origStep:step,origPitch:pitch,origLen:state.rollLen,
        origNs:[pitch],origPitch0:pitch};
      triggerStep(t,base+step,ctx.currentTime+.005,graph);
    }
  }else{
    const ns=Array.isArray(hit.n)?hit.n:[hit.n];
    state.rollSel={step:rawStep,pitch:hitPitch};
    rollDrag={mode:resize?'resize':'move',startStep:rawStep,startRow:row,origStep:rawStep,origPitch:hitPitch,
      origLen:hit.l||2,origNs:ns.slice(),origPitch0:hitPitch};
  }
  renderTracks();drawRoll();renderRollFoot();
}
function rollPointerMove(e){
  if(!rollDrag)return;const L=rollLayout(),t=selTrack(),r=L.cv.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top,base=state.bar*16;
  const dStep=Math.round((px-L.keyW)/L.stepW)-rollDrag.startStep,dRow=Math.floor((py-L.rulerH)/L.rowH)-rollDrag.startRow;
  const ev=t.steps[base+rollDrag.origStep];if(!ev)return;
  const ns=Array.isArray(ev.n)?ev.n:[ev.n];
  if(ns.join(',')!==rollDrag.origNs.join(','))return;
  if(rollDrag.mode==='resize'){
    ev.l=clamp(Math.round((px-L.keyW)/L.stepW)-rollDrag.origStep,1,16-base-rollDrag.origStep);
  }else{
    const nStep=clamp(rollDrag.origStep+dStep,0,15);
    const nPitch=t.type==='drums'?rollDrag.origPitch0:
      clamp(rollPitchForRow(L,clamp(rollRowForPitch(L,rollDrag.origPitch)+dRow,0,L.rows-1)),24,96);
    if(nStep!==rollDrag.origStep||nPitch!==rollDrag.origPitch){
      delete t.steps[base+rollDrag.origStep];
      const dst=t.steps[base+nStep];
      if(dst){ // 目标格已有音符：交换，不静默覆盖
        t.steps[base+rollDrag.origStep]=dst;
        const dns=Array.isArray(dst.n)?dst.n:[dst.n];
        rollDrag.origNs=dns.slice();rollDrag.origPitch0=dns[0];
      }
      const deltaMidi=nPitch-rollDrag.origPitch;
      t.steps[base+nStep]=Object.assign({},ev,{n:t.type==='drums'?nPitch:(ns.length>1?ns.map(p=>clamp(p+deltaMidi,24,96)):nPitch)});
      rollDrag.origStep=nStep;rollDrag.origPitch=nPitch;state.rollSel={step:nStep,pitch:nPitch};rollDrag.moved=true;
    }
  }
  renderTracks();drawRoll();markDirty();
}
function rollPointerUp(){if(rollDrag){rollDrag=null;renderRollFoot();}}
function renderRollTools(){
  const el=$('#rollTools');
  el.innerHTML='<button class="pill" id="rUndo">↶ 撤销</button><button class="pill" id="rRedo">↷ 重做</button>'+
    '<button class="pill" id="rOctDn">八度 −</button><button class="pill" id="rOctUp">八度 +</button>'+
    '<button class="pill" id="rQuant">量化 1/'+(16/state.rollSnap)+'</button>'+
    '<button class="pill" id="rLen">时值 1/'+(16/state.rollLen)+'</button>'+
    '<button class="pill'+(state.chordMode?' on':'')+'" id="rChord">和弦：'+(state.chordMode?'开':'关')+'</button>'+
    '<button class="pill" id="rCopy">复制小节</button><button class="pill" id="rClear">清空本小节</button>';
  $('#rUndo').onclick=undo;$('#rRedo').onclick=redo;
  $('#rChord').onclick=()=>{state.chordMode=!state.chordMode;renderNoteBar();renderRollTools();toast(state.chordMode?'和弦叠加已开启':'和弦叠加已关闭');};
  $('#rOctDn').onclick=()=>{state.rollOct=clamp(state.rollOct-1,1,5);renderRollTools();drawRoll();};
  $('#rOctUp').onclick=()=>{state.rollOct=clamp(state.rollOct+1,1,5);renderRollTools();drawRoll();};
  $('#rQuant').onclick=()=>{state.rollSnap=state.rollSnap===1?2:(state.rollSnap===2?4:1);toast('吸附网格 1/'+(16/state.rollSnap));renderRollTools();};
  $('#rLen').onclick=()=>{state.rollLen=state.rollLen===1?2:(state.rollLen===2?4:(state.rollLen===4?8:1));renderRollTools();};
  $('#rCopy').onclick=()=>{pushUndo();const t=selTrack(),base=state.bar*16;const snap=clone(t.steps.slice(base,base+16));
    for(let b=0;b<state.bars;b++){if(b===state.bar)continue;for(let s=0;s<16;s++)t.steps[b*16+s]=clone(snap[s]);}
    renderTracks();drawRoll();markDirty();toast('已复制到全部小节');};
  $('#rClear').onclick=()=>{pushUndo();const t=selTrack(),base=state.bar*16;for(let i=0;i<16;i++)t.steps[base+i]=null;
    renderTracks();drawRoll();renderRollFoot();markDirty();toast('已清空本小节');};
}
function renderRollFoot(){
  const el=$('#rollFoot'),t=selTrack(),sel=state.rollSel,note=sel?t.steps[state.bar*16+sel.step]:null;
  $('#rollTrackName').textContent=t?t.name:'—';
  $('#rollRange').textContent=t&&t.type==='drums'?'12 鼓件':noteName(rollBase())+'–'+noteName(rollBase()+23);
  if(!sel||!note){el.innerHTML='<span style="font-size:11px;color:var(--muted)">点网格加音符，已有音符可拖动移动或拉长</span>';return;}
  const label=t.type==='drums'?(DATA.drums[sel.pitch]?DATA.drums[sel.pitch].name:'鼓'):noteName(sel.pitch);
  el.innerHTML='<span style="font-size:11px;font-weight:650;color:'+t.color+'">'+label+' · 第 '+(sel.step+1)+' 格 · 时值 '+(note.l||2)+'/16</span>'+
    '<label style="font-size:10px;color:var(--muted)">力度</label><input type="range" id="rVel" style="flex:1;min-width:70px" min="20" max="100" value="'+Math.round((note.v||.8)*100)+'">'+
    '<button class="mini-btn" id="rDel">删除音符</button>';
  $('#rVel').oninput=e=>{note.v=+e.target.value/100;drawRoll();markDirty();};
  $('#rDel').onclick=()=>{pushUndo();if(Array.isArray(note.n)&&note.n.length>1){note.n=note.n.filter(x=>x!==sel.pitch);if(note.n.length===1)note.n=note.n[0];}else t.steps[state.bar*16+sel.step]=null;
    state.rollSel=null;renderTracks();drawRoll();renderRollFoot();markDirty();};
}

/* ==================== Render: Timeline (PR-style) ==================== */
let tlDrag=null,tlSnap=4;
function tlLayout(){
  const cv=$('#tlCanvas'),rect=cv.getBoundingClientRect(),w=rect.width||360;
  const dpr=Math.min(window.devicePixelRatio||1,2),laneH=44,h=20+state.tracks.length*laneH;
  if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);cv.style.height=h+'px';}
  const x=cv.getContext('2d');x.setTransform(dpr,0,0,dpr,0,0);
  return {cv,x,w,h,laneH,rulerH:20,laneL:34,pxStep:(w-34)/totalSteps()};
}
function tlClips(t){
  if(t.type==='audio'){ensureAudioClips(t);return (t.clips||[]).map(c=>({virt:false,trackId:t.id,ref:c,startStep:c.startStep,durSteps:c.durSteps,id:c.id}));}
  const out=[];
  for(let b=0;b<state.bars;b++){const base=b*16;let any=false;
    for(let i=0;i<16;i++)if(t.steps[base+i]){any=true;break;}
    if(any)out.push({virt:true,trackId:t.id,bar:b,startStep:base,durSteps:16,id:t.id+':'+b});}
  return out;
}
function drawTimeline(){
  if(state.view!=='timeline'||!$('#tlCanvas'))return;
  const L=tlLayout(),{x,w,h,laneH,rulerH,laneL,pxStep}=L;
  x.clearRect(0,0,w,h);x.fillStyle='#0c0e15';x.fillRect(0,0,w,h);
  x.fillStyle='#141822';x.fillRect(0,0,w,rulerH);
  x.fillStyle='#a8aec0';x.font='10px sans-serif';x.textAlign='left';
  for(let b=0;b<state.bars;b++)x.fillText(b+1,laneL+b*16*pxStep+3,13);
  state.tracks.forEach((t,ti)=>{
    const y=rulerH+ti*laneH;
    x.fillStyle=ti%2?'rgba(255,255,255,.02)':'rgba(255,255,255,.05)';x.fillRect(0,y,w,laneH-2);
    x.fillStyle='#171a24';x.fillRect(0,y,laneL,laneH-2);
    x.fillStyle=t.color;x.font='9px sans-serif';x.fillText(t.name.slice(0,5),3,y+laneH/2+3);
    x.strokeStyle='rgba(255,255,255,.06)';x.strokeRect(.5,y+.5,w,laneH-2);
    x.strokeStyle='rgba(255,255,255,.09)';
    for(let s=0;s<=totalSteps();s+=4){x.beginPath();x.moveTo(laneL+s*pxStep,y);x.lineTo(laneL+s*pxStep,y+laneH-2);x.stroke();}
    tlClips(t).forEach(c=>{
      const cx=laneL+c.startStep*pxStep,cw=Math.max(6,c.durSteps*pxStep);
      const sel=state.tlSel&&state.tlSel.trackId===t.id&&state.tlSel.key===c.id;
      x.fillStyle=t.color;x.globalAlpha=sel?.95:.6;
      x.beginPath();rrect(x,cx+1,y+3,cw-2,laneH-9,4);x.fill();x.globalAlpha=1;
      if(sel){x.strokeStyle='#fff';x.lineWidth=1.5;x.strokeRect(cx+1,y+3,cw-2,laneH-9);x.lineWidth=1;}
      if(t.type==='audio'&&clipPeaks[c.ref.bufId||c.ref.id]){
        x.fillStyle='rgba(255,255,255,.75)';const pk=clipPeaks[c.ref.bufId||c.ref.id];
        for(let i=0;i<pk.length;i++){const ph=Math.max(1,pk[i]*(laneH-16)/2);
          x.fillRect(cx+3+i*(cw-6)/pk.length,y+(laneH-6)/2-ph,Math.max(1,(cw-6)/pk.length-1),ph*2);}
      }else{
        x.fillStyle='rgba(255,255,255,.8)';
        for(let s=0;s<16;s++){const ev=t.steps[c.startStep+s];if(!ev)continue;
          const ns=Array.isArray(ev.n)?ev.n:[ev.n];
          ns.forEach(m=>{const rel=t.type==='drums'?m/12:(clamp(m,36,84)-36)/48;
            x.fillRect(cx+3+s*(cw-6)/16,y+7+(1-clamp(rel,0,1))*(laneH-20),Math.max(2,(cw-6)/16-1.5),2.5);});}
      }
    });
  });
  const px=laneL+(state.playhead%totalSteps())*pxStep;
  x.strokeStyle='#f7dcab';x.lineWidth=1.5;x.beginPath();x.moveTo(px,rulerH);x.lineTo(px,h);x.stroke();x.lineWidth=1;
}
function tlHit(L,px,py){
  const ti=Math.floor((py-L.rulerH)/L.laneH);
  if(ti<0||ti>=state.tracks.length)return null;
  const t=state.tracks[ti],step=clamp(Math.round((px-L.laneL)/L.pxStep),0,totalSteps()-1);
  for(const c of tlClips(t)){
    const cx=L.laneL+c.startStep*L.pxStep,cw=Math.max(6,c.durSteps*L.pxStep);
    if(px>=cx-3&&px<=cx+cw+3)return {t,c,edge:px<cx+9?'L':(px>cx+cw-9?'R':'M')};
  }
  return null;
}
function tlSelLabel(){
  if(!state.tlSel)return '未选中片段';
  const t=state.tracks.find(x=>x.id===state.tlSel.trackId);if(!t)return '未选中片段';
  const c=tlClips(t).find(x=>x.id===state.tlSel.key);if(!c)return '未选中片段';
  return t.name+' · 第 '+(c.startStep+1)+' 格起 · '+c.durSteps+' 格';
}
function renderTlTools(){
  $('#tlSelInfo').textContent=tlSelLabel();
  const el=$('#tlTools');if(!el)return;
  el.innerHTML='<button class="pill" id="tUndo">↶ 撤销</button><button class="pill" id="tRedo">↷ 重做</button>'+
    '<button class="pill" id="tSplit">✂ 分割</button><button class="pill" id="tCopy">⧉ 复制</button>'+
    '<button class="pill" id="tDel">删除</button><button class="pill" id="tSnap">吸附 1/'+(16/tlSnap)+'</button>'+
    '<button class="pill" id="tRec">+录音轨</button>';
  $('#tUndo').onclick=undo;$('#tRedo').onclick=redo;
  $('#tSplit').onclick=tlSplit;$('#tCopy').onclick=tlCopyClip;$('#tDel').onclick=tlDelete;$('#tRec').onclick=addTrackSheet;
  $('#tSnap').onclick=()=>{tlSnap=tlSnap===4?1:4;renderTlTools();};
}
function findTlSel(){
  if(!state.tlSel)return null;
  const t=state.tracks.find(x=>x.id===state.tlSel.trackId);if(!t)return null;
  const c=tlClips(t).find(x=>x.id===state.tlSel.key);if(!c)return null;
  return {t,c};
}
function tlSplit(){
  const s=findTlSel();if(!s){toast('先选中一个音频块');return;}
  if(s.t.type!=='audio'){toast('乐句块请用删除/拖动编辑');return;}
  const c=s.c.ref,cut=state.cursorStep%totalSteps();
  if(cut<=c.startStep||cut>=c.startStep+c.durSteps){toast('把播放头移到音频块内部再分割');return;}
  pushUndo();
  const left={id:uid(),bufId:c.bufId,startStep:c.startStep,durSteps:cut-c.startStep,offSteps:c.offSteps||0,audioData:c.audioData};
  const right={id:uid(),bufId:c.bufId,startStep:cut,durSteps:c.startStep+c.durSteps-cut,offSteps:(c.offSteps||0)+(cut-c.startStep),audioData:c.audioData};
  t_replaceClip(s.t,c,[left,right]);state.tlSel={trackId:s.t.id,key:left.id};
  renderAll();markDirty();toast('已分割为两块');
}
function t_replaceClip(t,old,list){t.clips=t.clips.filter(x=>x!==old);t.clips.push(...list);t.clips.sort((a,b)=>a.startStep-b.startStep);}
function tlCopyClip(){
  const s=findTlSel();if(!s){toast('先选中一个片段');return;}
  if(s.t.type==='audio'){
    const c=s.c.ref,right=c.startStep+c.durSteps,left=c.startStep-c.durSteps;
    const overlaps=(a,d)=>s.t.clips.some(x=>x!==c&&a<x.startStep+x.durSteps&&a+d>x.startStep);
    let at=right;
    if(at+c.durSteps>totalSteps()){
      at=left>=0&&!overlaps(left,c.durSteps)?left:-1;
      if(at<0){toast('时间线空间不足，无法复制');return;}
    }
    pushUndo();
    const nc={id:uid(),bufId:c.bufId,startStep:at,durSteps:c.durSteps,offSteps:c.offSteps||0,audioData:c.audioData};
    s.t.clips.push(nc);state.tlSel={trackId:s.t.id,key:nc.id};
  }else{
    pushUndo();
    const from=s.c.bar,to=(from+1)%state.bars;
    for(let i=0;i<16;i++)s.t.steps[to*16+i]=s.t.steps[from*16+i]?clone(s.t.steps[from*16+i]):null;
    state.tlSel={trackId:s.t.id,key:s.t.id+':'+to};
  }
  renderAll();markDirty();toast('已复制');
}
function tlDelete(){
  const s=findTlSel();if(!s){toast('先选中一个片段');return;}
  pushUndo();
  if(s.t.type==='audio')s.t.clips=s.t.clips.filter(x=>x!==s.c.ref);
  else for(let i=0;i<16;i++)s.t.steps[s.c.startStep+i]=null;
  state.tlSel=null;renderAll();markDirty();toast('已删除');
}
function tlPointerDown(e){
  const L=tlLayout(),r=L.cv.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top;
  const hit=tlHit(L,px,py);
  if(!hit){
    if(py<L.rulerH){ // 点标尺定位分割播放头
      state.cursorStep=clamp(Math.round((px-L.laneL)/L.pxStep),0,totalSteps()-1);
      toast('分割播放头 → 第 '+(state.cursorStep+1)+' 格');
    }else state.tlSel=null;
    renderTlTools();drawTimeline();return;
  }
  state.tlSel={trackId:hit.t.id,key:hit.c.id};buzz(10);pushUndo();
  if(hit.t.type==='audio'&&hit.edge!=='M')tlDrag={mode:hit.edge==='L'?'trimL':'trimR',t:hit.t,c:hit.c,real:hit.c.ref,px0:px,
    origStart:hit.c.startStep,origDur:hit.c.durSteps,origOff:hit.c.offSteps||0};
  else if(hit.t.type==='audio')tlDrag={mode:'move',t:hit.t,c:hit.c,real:hit.c.ref,px0:px,origStart:hit.c.startStep,origDur:hit.c.durSteps};
  else tlDrag={mode:'moveBar',t:hit.t,c:hit.c,px0:px,origBar:hit.c.bar,targetBar:hit.c.bar};
  renderTlTools();drawTimeline();
}
function tlPointerMove(e){
  if(!tlDrag)return;
  const L=tlLayout(),r=L.cv.getBoundingClientRect(),px=e.clientX-r.left;
  const dStep=Math.round((px-L.laneL)/L.pxStep)-Math.round((tlDrag.px0-L.laneL)/L.pxStep);
  const snap=v=>tlSnap>1?Math.round(v/tlSnap)*tlSnap:v;
  if(tlDrag.mode==='move'){
    tlDrag.real.startStep=clamp(snap(tlDrag.origStart+dStep),0,totalSteps()-tlDrag.real.durSteps);
  }else if(tlDrag.mode==='trimR'){
    tlDrag.real.durSteps=clamp(snap(tlDrag.origDur+dStep),1,totalSteps()-tlDrag.real.startStep);
  }else if(tlDrag.mode==='trimL'){
    const ns=clamp(snap(tlDrag.origStart+dStep),0,tlDrag.origStart+tlDrag.origDur-1);
    const delta=ns-tlDrag.origStart;
    tlDrag.real.startStep=ns;tlDrag.real.offSteps=clamp((tlDrag.origOff||0)+delta,0,tlDrag.origDur-1);
    tlDrag.real.durSteps=tlDrag.origDur-delta;
  }else{
    tlDrag.targetBar=clamp(tlDrag.origBar+Math.round(dStep/16),0,state.bars-1);
  }
  drawTimeline();$('#tlSelInfo').textContent=tlSelLabel();
}
function tlPointerUp(){
  if(!tlDrag)return;
  if(tlDrag.mode==='moveBar'&&tlDrag.targetBar!==tlDrag.origBar){
    const t=tlDrag.t,from=tlDrag.origBar,to=tlDrag.targetBar;
    for(let i=0;i<16;i++){const a=t.steps[from*16+i];t.steps[from*16+i]=t.steps[to*16+i];t.steps[to*16+i]=a;}
    state.tlSel={trackId:t.id,key:t.id+':'+to};
    toast('乐句已换到小节 '+(to+1));
  }
  tlDrag=null;renderTracks();renderTlTools();drawTimeline();markDirty();
}

/* ==================== Render: Instruments ==================== */
function renderInstTarget(){const t=selTrack();$('#instTarget').textContent=t?'→ '+t.name:'→ 未选中轨道';}
function renderInstUI(){
  const cats=['全部','键盘','吉他','贝斯','弦乐','合成','鼓组','采样'];
  const ic=$('#instCats');ic.innerHTML='';
  if(!state.instCat)state.instCat='全部';
  cats.forEach(c=>{const b=document.createElement('button');b.className='pill'+(state.instCat===c?' on':'');b.textContent=c;
    b.onclick=()=>{state.instCat=c;if(c!=='全部'&&instById(state.inst).cat!==c){const first=DATA.instruments.find(i=>i.cat===c);if(first)state.inst=first.id;}renderInstUI();};ic.appendChild(b);});
  const ig=$('#instGrid');ig.innerHTML='';
  DATA.instruments.filter(i=>state.instCat==='全部'||i.cat===state.instCat).forEach(i=>{
    const b=document.createElement('button');b.className='inst-card'+(state.inst===i.id?' on':'');
    b.innerHTML='<b>'+i.name+'</b><small>'+i.cat+' · '+(i.engine==='drums'?'鼓':isSampleInst(i.id)?'采样':'合成')+'</small>';
    b.onclick=()=>{state.inst=i.id;renderInstUI();};ig.appendChild(b);});
  const ins=instById(state.inst),drum=ins.engine==='drums',ctl=$('#instCtlCard');
  ctl.innerHTML='<div class="card-title">当前音色 · '+esc(ins.name)+'</div>'+
    (drum?'<div style="font-size:11px;color:var(--muted);line-height:1.6">12 件鼓音色，点击下方打击垫演奏；可到「编排」或「卷帘」写鼓点。</div>':
     '<div style="display:flex;align-items:center;gap:7px"><span style="font-size:10px;color:var(--muted)">八度</span>'+
     '<button class="tc-btn" id="octDn">−</button><span class="tnum" style="min-width:32px;text-align:center;font-weight:700">C'+state.octave+'</span>'+
     '<button class="tc-btn" id="octUp">+</button><span style="flex:1"></span>'+
     '<button class="mini-btn'+(state.sustain?' gold':'')+'" id="susBtn">延音 '+(state.sustain?'开':'关')+'</button>'+
     '<button class="mini-btn" id="applyInstBtn">设为所选轨音色</button></div>');
  if(!drum){$('#octDn').onclick=()=>{state.octave=clamp(state.octave-1,1,6);renderInstUI();};
    $('#octUp').onclick=()=>{state.octave=clamp(state.octave+1,1,6);renderInstUI();};
    $('#susBtn').onclick=()=>{state.sustain=!state.sustain;renderInstUI();};
    $('#applyInstBtn').onclick=()=>{const t=selTrack();if(!t){toast('先选一条轨道');return;}
      t.instId=state.inst;t.type='inst';syncNodes();renderAll();markDirty();toast('已把「'+ins.name+'」设置到 '+t.name);};}
  renderPlaySurface();
}
function liveNote(midi,pid){
  ensureAudio();if(!ctx)return;window.__notes=(window.__notes||0)+1;const ins=instById(state.inst);
  const st=selTrack();
  if(st&&st.type==='sampler'){playSampler(nodeFor(st).g,st,midi,ctx.currentTime+.005,state.vel,state.sustain?1:.4);}
  else if(ins.engine==='sampler'){
    const smp=state.tracks.find(x=>x.type==='sampler');
    if(smp)playSampler(graph.master,smp,midi,ctx.currentTime+.005,state.vel,state.sustain?1:.4);
    else toast('先录音并在录音轨上点「转采样」，再弹奏变调');
  }
  else if(ins.engine==='drums'){playDrum(graph.master,midi,ctx.currentTime+.005,state.vel,graph.noise,ins.id);}
  else{playSampleOrSynth(graph.master,ins.id,midi,ctx.currentTime+.005,state.vel,state.sustain?1.1:.32);}
  if(state.writeMode&&st&&st.type!=='audio'&&st.type!=='sampler'&&(st.type!=='drums'||ins.engine==='drums')){
    const gi=state.cursorStep%totalSteps();
    pushUndo();st.steps[gi]={n:midi,v:state.vel,l:2};state.cursorStep=(gi+1)%totalSteps();renderTracks();drawRoll();markDirty();
  }
}
function playSampleOrSynth(dest,instId,midi,time,vel,dur){const ins=instById(instId);
  if(isSampleInst(instId))playSample(dest,instId,midi,time,vel,dur);else playSynth(dest,midi,time,vel,dur,ins.preset||'pluck');}
function renderPlaySurface(){
  const el=$('#playCard'),ins=instById(state.inst);
  if(ins.engine==='drums'){
    el.innerHTML='<div class="card-title">打击垫 · 12 件鼓 · 支持滑动连奏</div><div class="pads" id="pads"></div>';
    const pd=$('#pads');DATA.drums.forEach((d,i)=>{const b=document.createElement('button');b.className='pad';b.dataset.p=i;
      b.innerHTML='<span class="pnum">0'+(i+1)+'</span><b>'+d.name+'</b><small>'+d.en+'</small>';
      b.addEventListener('pointerdown',e=>{e.preventDefault();ensureAudio();b.classList.add('down');buzz(12);
        padPointers.set(e.pointerId,i);liveNote(i,e.pointerId);setTimeout(()=>b.classList.remove('down'),130);});pd.appendChild(b);});
    pd.addEventListener('pointermove',e=>{
      if(!padPointers.has(e.pointerId))return;
      const el=document.elementFromPoint(e.clientX,e.clientY),p=el&&el.closest('[data-p]');
      if(!p||+p.dataset.p===padPointers.get(e.pointerId))return;
      padPointers.set(e.pointerId,+p.dataset.p);buzz(12);liveNote(+p.dataset.p,e.pointerId);
    });
    return;
  }
  const base=12*(state.octave+1),wOff=[0,2,4,5,7,9,11],whites=[],blacks=[];
  for(let k=0;k<24;k++){const m=base+k,pc=m%12;if(wOff.includes(pc))whites.push(m);else blacks.push({m,k});}
  el.innerHTML='<div class="card-title">触控键盘 · 多指和弦 · 滑动连奏</div><div class="piano" id="piano"><div class="white-keys" id="wk"></div></div>';
  const wk=$('#wk'),piano=$('#piano');whites.forEach(m=>{const k=document.createElement('div');k.className='wkey';k.dataset.m=m;
    k.textContent=m%12===0?noteName(m):'';wk.appendChild(k);});
  blacks.forEach(b=>{const k=document.createElement('div');k.className='bkey';k.dataset.m=b.m;
    const wb=Math.floor(b.k/12)*7+wOff.filter(x=>x<b.k%12).length;
    k.style.left='calc('+(wb/14*100).toFixed(3)+'% - 2.95%)';k.textContent=NOTE[b.m%12];piano.appendChild(k);});
  piano.addEventListener('pointerdown',e=>{const key=e.target.closest('[data-m]');if(!key)return;e.preventDefault();
    key.classList.add('down');buzz(8);const m=+key.dataset.m;slidePointers.set(e.pointerId,m);liveNote(m,e.pointerId);
    try{piano.setPointerCapture(e.pointerId);}catch(err){}});
  piano.addEventListener('pointermove',e=>{
    if(!slidePointers.has(e.pointerId))return;
    const el=document.elementFromPoint(e.clientX,e.clientY),key=el&&el.closest('[data-m]');
    if(!key||+key.dataset.m===slidePointers.get(e.pointerId))return;
    const m=+key.dataset.m;slidePointers.set(e.pointerId,m);buzz(8);liveNote(m,e.pointerId);
    $$('.wkey.down,.bkey.down').forEach(k=>k.classList.remove('down'));key.classList.add('down');
  });
}
const slidePointers=new Map(),padPointers=new Map();

/* ==================== Live Loops / Smart Drums / Loop Library ==================== */
function renderLiveGrid(){
  const el=$('#liveGrid');el.innerHTML='';liveBars=null;
  state.liveCells.forEach((c,i)=>{
    const loop=c?DATA.loops.find(l=>l.id===c.loopId):null,col=loop?loop.color:'#5d6375';
    const b=document.createElement('button');b.className='live-cell'+(c&&c.on?' on':'');b.style.setProperty('--lc',col);
    b.innerHTML='<div class="lc-n">'+(loop?esc(loop.name):'空槽 '+(i+1))+'</div><div class="lc-s">'+(loop?(c.on?'播放中':loop.cat):'点此选中')+'</div><div class="lc-bar"><i></i></div>';
    b.onclick=()=>{
      if(!loop){state.slot=i;toast('已选空格 '+(i+1)+'，去下方乐段库点 +');renderLoopList();return;}
      ensureAudio();pushUndo();c.on=!c.on;state.slot=null;buzz(15);renderLiveGrid();markDirty();
    };el.appendChild(b);});
  updateLiveProgress();
}
function updateLiveProgress(){if(state.view!=='live')return;
  if(!liveBars||liveBars.length!==state.liveCells.length)liveBars=$$('#liveGrid .live-cell .lc-bar i');
  const p=(state.playhead%16)/16;
  liveBars.forEach((bar,i)=>{const c=state.liveCells[i];bar.style.width=(c&&c.on)?(p*100)+'%':'0%';});}
function renderSmart(){
  const el=$('#smartCard');el.innerHTML='<div class="pill-row" id="smartStyles" style="margin-bottom:10px"></div>'+
    '<div style="display:flex;align-items:center;gap:9px;margin-bottom:10px"><span style="font-size:10px;color:var(--muted)">密度</span>'+
    '<input type="range" id="smartDen" min="30" max="100" value="'+state.smartDensity+'"><span class="tnum" style="font-size:11px;width:34px;text-align:right">'+state.smartDensity+'%</span></div>'+
    '<button class="mini-btn gold" id="smartGen" style="width:100%;justify-content:center;padding:10px">生成鼓轨并选中</button>';
  const sr=$('#smartStyles');DATA.smartStyles.forEach(s=>{const b=document.createElement('button');b.className='pill'+(state.smartStyle===s.id?' on':'');b.textContent=s.name;
    b.onclick=()=>{state.smartStyle=s.id;state.bpm=s.bpm;$('#bpmChip').textContent=s.bpm+' BPM';renderSmart();markDirty();};sr.appendChild(b);});
  $('#smartDen').oninput=e=>{state.smartDensity=+e.target.value;$('#smartDen').nextElementSibling.textContent=state.smartDensity+'%';};
  $('#smartGen').onclick=()=>{
    const s=DATA.smartStyles.find(x=>x.id===state.smartStyle)||DATA.smartStyles[0],d=state.smartDensity/100,instId=(s.id==='rock'||s.id==='lofi')?'drumAcoustic':'drum808';
    const t=makeTrack(instId,s.name+' 鼓组');t.color=instById(instId).color;
    ensureSteps(t);
    for(let b=0;b<state.bars;b++)for(let i=0;i<16;i++){
      const add=(arr,val,dExtra)=>{if(arr.includes(i)||(Math.random()<d*dExtra&&i%2===0))t.steps[b*16+i]={n:val,v:.72+Math.random()*.22,l:1};};
      add(s.kick,0,.18);add(s.snare,s.id==='trap'?2:1,.12);add(s.hat,4,.45);
      if(i%4===2&&Math.random()<d*.5)t.steps[b*16+i]={n:11,v:.32,l:1};
      if(b===state.bars-1&&i>12&&Math.random()<d*.6)t.steps[b*16+i]={n:7+Math.floor(Math.random()*3),v:.7,l:1};
    }
    pushUndo();state.tracks.push(t);state.selId=t.id;syncNodes();renderAll();markDirty();toast('已生成「'+t.name+'」 · '+s.bpm+' BPM');
  };
}
function renderLoopCats(){const el=$('#loopCats');el.innerHTML='';
  ['全部','鼓组','贝斯','和弦','吉他','旋律'].forEach(c=>{const b=document.createElement('button');b.className='pill'+(state.loopCat===c?' on':'');b.textContent=c;
    b.onclick=()=>{state.loopCat=c;renderLoopCats();renderLoopList();};el.appendChild(b);});}
function drawMiniWave(cv,seed,color){const x=cv.getContext('2d'),w=cv.width,h=cv.height;x.clearRect(0,0,w,h);
  x.fillStyle=color;let s=seed;for(let i=0;i<56;i++){s=(s*9301+49297)%233280;const r=s/233280,bh=3+r*(h-5);
    x.globalAlpha=.4+r*.6;x.beginPath();rrect(x,i*(w/56),(h-bh)/2,Math.max(1.5,w/56-1.3),bh,1);x.fill();}x.globalAlpha=1;}
function previewLoop(l){ensureAudio();if(!ctx)return;clearInterval(previewTimer);let n=0;
  const play=()=>{const time=ctx.currentTime+.02;l.pattern.forEach(p=>{if(p[0]===n%16){
    if(isDrumInst(l.instId))playDrum(graph.liveBus,p[1],time,p[2]||.8,graph.noise,l.instId);
    else{const ins=instById(l.instId),ns=Array.isArray(p[1])?p[1]:[p[1]];ns.forEach(m=>isSampleInst(l.instId)?playSample(graph.liveBus,l.instId,m,time,p[2]||.75,stepDur*2):playSynth(graph.liveBus,m,time,p[2]||.75,stepDur*2,ins.preset||'pluck'));}
  }});};
  play();previewTimer=setInterval(()=>{play();if(++n>=32)clearInterval(previewTimer);},stepDur*1000);
}
function renderLoopList(){const el=$('#loopList');el.innerHTML='';
  $('#slotHint').textContent=state.slot!=null?'已选空格 '+(state.slot+1)+' · 点 + 放入':'先点上方空格再选乐段';
  DATA.loops.filter(l=>state.loopCat==='全部'||l.cat===state.loopCat).forEach(l=>{
    const card=document.createElement('div');card.className='loop-card';
    card.innerHTML='<div class="loop-wave"><b style="color:'+l.color+'">'+esc(l.name)+'</b><small>'+l.cat+' · '+l.bpm+' BPM · '+l.key+'</small>'+
      '<canvas class="loop-canvas" width="440" height="40"></canvas></div>'+
      '<button class="lp-btn" title="试听"><svg viewBox="0 0 24 24"><path d="M6 4l14 8-14 8z"/></svg></button>'+
      '<button class="lp-btn add" title="放入空格或新增轨道">+</button>';
    drawMiniWave(card.querySelector('canvas'),l.seed,l.color);
    card.querySelector('.lp-btn:not(.add)').onclick=()=>previewLoop(l);
    card.querySelector('.lp-btn.add').onclick=()=>{
      ensureAudio();pushUndo();
      if(state.slot!=null){state.liveCells[state.slot]={loopId:l.id,on:true};state.slot=null;renderLiveGrid();renderLoopList();toast('已加入现场循环：'+l.name);markDirty();return;}
      const t=makeTrack(l.instId,l.name);t.color=l.color;
      ensureSteps(t);const off=state.bar*16;l.pattern.forEach(p=>{if(off+p[0]<t.steps.length)t.steps[off+p[0]]={n:p[1],v:p[2]||.8,l:2};});
      state.tracks.push(t);state.selId=t.id;syncNodes();renderAll();markDirty();toast('已添加轨道：'+l.name);
    };el.appendChild(card);});}
function freezeLive(){
  const active=state.liveCells.map((c,i)=>({c,i})).filter(x=>x.c&&x.c.on);
  if(!active.length){toast('先点亮几个现场循环');return;}
  pushUndo();active.forEach(({c})=>{const l=DATA.loops.find(x=>x.id===c.loopId);if(!l)return;
    const t=makeTrack(l.instId,l.name);t.color=l.color;ensureSteps(t);
    for(let b=0;b<state.bars;b++)l.pattern.forEach(p=>{const gi=b*16+p[0];if(gi<t.steps.length)t.steps[gi]=clone({n:p[1],v:p[2]||.8,l:2});});
    state.tracks.push(t);});
  state.liveCells=new Array(16).fill(null);syncNodes();renderAll();markDirty();toast('已固化为 '+active.length+' 条轨道');
}

/* ==================== Render: Mixer ==================== */
function dial(v){const ang=clamp((v+100)/200*270,0,270),rot=-135+(v+100)/200*270;return '--ang:'+ang+'deg;--rot:'+rot+'deg';}
const FXK=[['eqLow','低EQ'],['eqMid','中EQ'],['eqHigh','高EQ'],['comp','压缩'],['drive','失真'],['delay','延迟'],['reverb','混响']];
function renderMix(){
  $('#masterVol').value=state.masterVol;const el=$('#mixList');el.innerHTML='';
  state.tracks.forEach(t=>{
    const fx=fxDef(t.fx),row=document.createElement('div');row.className='mix-strip';row.style.setProperty('--tc',t.color);
    row.innerHTML='<div class="mix-head"><span class="tr-dot" style="--tc:'+t.color+'"></span><b style="color:'+t.color+'">'+esc(t.name)+'</b>'+
      '<div class="tr-ctrl"><button class="tc-btn'+(t.mute?' on':'')+'" data-a="mute">M</button><button class="tc-btn'+(t.solo?' on':'')+'" data-a="solo">S</button>'+
      '<button class="tc-btn'+(fx.bypass?' on':'')+'" data-a="fx">FX</button></div></div>'+
      '<div class="fader-row" style="display:flex;align-items:center;gap:8px"><label style="font-size:9px;color:var(--dim);width:28px">音量</label><input type="range" class="mv" min="0" max="100" value="'+t.vol+'"><span class="tnum" style="font-size:10px;width:30px;text-align:right;color:var(--muted)">'+t.vol+'%</span></div>'+
      '<div class="fader-row" style="display:flex;align-items:center;gap:8px;margin-top:5px"><label style="font-size:9px;color:var(--dim);width:28px">声像</label><input type="range" class="mp" min="-100" max="100" value="'+(t.pan||0)+'"><span class="tnum" style="font-size:10px;width:30px;text-align:right;color:var(--muted)">'+(t.pan||0)+'</span></div>'+
      '<div class="knobs">'+FXK.map(([k,label])=>'<div class="knob"><div class="knob-dial" data-k="'+k+'" style="'+dial(fx[k])+'"></div><small>'+label+'</small></div>').join('')+'</div>';
    row.querySelector('[data-a="mute"]').onclick=()=>{t.mute=!t.mute;syncNodes();renderMix();renderTracks();markDirty();};
    row.querySelector('[data-a="solo"]').onclick=()=>{t.solo=!t.solo;syncNodes();renderMix();renderTracks();markDirty();};
    row.querySelector('[data-a="fx"]').onclick=()=>{t.fx=fxDef(t.fx);t.fx.bypass=!t.fx.bypass;syncNodes();renderMix();markDirty();toast(t.fx.bypass?'效果器已旁通':'效果器已启用');};
    row.querySelector('.mv').oninput=e=>{t.vol=+e.target.value;syncNodes();row.querySelector('.tnum').textContent=t.vol+'%';markDirty();};
    row.querySelector('.mp').oninput=e=>{t.pan=+e.target.value;e.target.nextElementSibling.textContent=t.pan;markDirty();};
    $$('.knob-dial',row).forEach(k=>{const key=k.dataset.k;k.onclick=()=>{
      buzz(12);t.fx=fxDef(t.fx);const step=key.startsWith('eq')?20:15;
      if(key.startsWith('eq')){let v=t.fx[key]+step;if(v>100)v=-100;t.fx[key]=v;}
      else{t.fx[key]=t.fx[key]>=90?0:t.fx[key]+step;}
      k.setAttribute('style',dial(t.fx[key]));syncNodes();markDirty();toast(key+' '+t.fx[key]);};});
    el.appendChild(row);});
}

/* ==================== Sheets: Menu / Settings / Help / Templates ==================== */
function openSheet(html){$('#sheet').innerHTML=html;$('#mask').classList.add('on');}
function closeSheet(){$('#mask').classList.remove('on');}
const IC={set:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  exp:'<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>',add:'<path d="M12 5v14M5 12h14"/>',
  bpm:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',new:'<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  save:'<path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/>'};
function applyOrientation(mode,silent){
  state.orientation=['auto','portrait','landscape'].includes(mode)?mode:'auto';
  $('#app').classList.toggle('orient-landscape',state.orientation==='landscape');
  try{localStorage.setItem('kagura_settings_v1',JSON.stringify({orientation:state.orientation}));}catch(e){}
  if(window.NativeAudio&&window.NativeAudio.setOrientation){try{window.NativeAudio.setOrientation(state.orientation);}catch(e){}}
  if(!silent)toast({auto:'屏幕方向：跟随系统',portrait:'屏幕方向：竖屏',landscape:'屏幕方向：横屏'}[state.orientation]);
}
function settingsSheet(){
  const opts=[{v:'auto',t:'跟随系统',d:'根据手机当前握持方向自动旋转'},
    {v:'portrait',t:'固定竖屏',d:'始终竖屏，适合单手操作'},
    {v:'landscape',t:'固定横屏',d:'宽屏双列编排，适合桌面摆放'}];
  openSheet('<div class="sheet-h"><b>设置</b><button class="icon-btn" id="shClose">×</button></div>'+
    '<div class="card-title">屏幕方向</div>'+opts.map(o=>'<button class="opt'+(state.orientation===o.v?' sel':'')+'" data-o="'+o.v+'">'+
      '<svg viewBox="0 0 24 24">'+(o.v==='portrait'?'<rect x="6" y="2" width="12" height="20" rx="2"/>':o.v==='landscape'?'<rect x="2" y="6" width="20" height="12" rx="2"/>':'<path d="M4 9V4h5M20 15v5h-5M20 9V4h-5M4 15v5h5"/>')+'</svg>'+
      '<div>'+o.t+'<small>'+o.d+'</small></div><span class="ck">✓</span></button>').join('')+
    '<div style="font-size:10px;color:var(--dim);text-align:center;margin-top:10px;line-height:1.6">设置自动保存，下次打开仍然生效</div>');
  $('#shClose').onclick=closeSheet;$$('#sheet .opt[data-o]').forEach(b=>b.onclick=()=>{applyOrientation(b.dataset.o);settingsSheet();});
}
function helpSheet(){
  openSheet('<div class="sheet-h"><b>怎么用 · 3 分钟上手</b><button class="icon-btn" id="shClose">×</button></div>'+
    [['播放与节拍','金色键播放；循环键控制 4 小节循环；节拍器键开节拍声；点 BPM 改速度/摇摆。'],
     ['编排','每个轨道下面 16 个格子=1 小节 16 分音符。点格子写音符，点轨道名选中，M 静音 / S 独奏 / ↑ 上移 / × 删除；音高条用 −/+ 切八度（覆盖 C1–B6 全半音），开「和弦」可写多声部和弦。'],
     ['钢琴卷帘','选中轨道进「卷帘」：点空格加音符，按住拖动改小节位置和音高（拖到有音符的格会自动交换），拖音符右缘改时值；开「和弦」后点同格不同音高叠加和弦；下方力度条调强弱，顶部可撤销/量化/复制小节。'],
     ['乐器与滑奏','15 种音色，键盘支持多指和弦和滑动连奏（按住不松手在琴键上滑）；开「演奏录入」后弹奏直接写进所选轨道。'],
     ['人声采样变调','录音轨录完后点「转采样」，App 自动截取最响片段并检测音高；到「乐器→采样→人声采样」弹键盘，每个键都是你的人声变调。'],
     ['时间线剪辑','「时间线」页像视频剪辑软件：点顶部标尺定位分割播放头，音频块拖动移动、拖边缘修剪、✂ 分割、复制、删除；乐句块拖到其他小节自动换位。'],
     ['现场与智能鼓机','「现场」16 格可点亮循环实时叠加，下方乐段库给空格分配乐段，「固化到轨道」变成普通轨；智能鼓机按风格一键生成鼓轨。'],
     ['录音与效果器','「混音」页每轨有 7 个效果旋钮（EQ/压缩/失真/延迟/混响），FX 键旁通；红键录音写入时间线。'],
     ['导出与设置','菜单可新建模板、导出/导入工程文本、导出 WAV、改横竖屏。工程自动保存在本机。']]
     .map(x=>'<div class="wstep"><i>?</i><div><b>'+x[0]+'</b><small>'+x[1]+'</small></div></div>').join('')+
    '<button class="opt" id="hGuide" style="margin-top:12px;justify-content:center">重开新手引导 · 一步步做第一首歌</button>'+
    '<button class="opt" id="hSet" style="justify-content:center">打开屏幕方向设置</button>');
  $('#shClose').onclick=closeSheet;$('#hSet').onclick=settingsSheet;
  $('#hGuide').onclick=()=>{closeSheet();if(typeof startOnboarding==='function')startOnboarding(true);};
}
function templateSheet(){
  openSheet('<div class="sheet-h"><b>新建工程 · 选模板</b><button class="icon-btn" id="shClose">×</button></div>'+
    DATA.templates.map(t=>'<button class="opt" data-t="'+t.id+'"><svg viewBox="0 0 24 24">'+IC.new+'</svg><div>'+t.name+' · '+t.bpm+' BPM<small>'+t.desc+'</small></div></button>').join(''));
  $('#shClose').onclick=closeSheet;
  $$('#sheet .opt[data-t]').forEach(b=>b.onclick=()=>{const tpl=DATA.templates.find(x=>x.id===b.dataset.t);
    if(!confirm('新建「'+tpl.name+'」会替换当前工程，确定吗？'))return;
    stopPlay(true);state.name=tpl.name;state.bpm=tpl.bpm;state.tracks=clone(tpl.tracks);state.selId=state.tracks[0].id;
    state.liveCells=new Array(16).fill(null);state.bar=0;state.cursorStep=0;state.rollSel=null;undoStack.length=0;redoStack.length=0;
    rebuildNodes();renderAll();save();closeSheet();toast('已新建「'+tpl.name+'」');});
}
function menu(){
  openSheet('<div class="sheet-h"><b>工程与设置</b><button class="icon-btn" id="shClose">×</button></div>'+
    '<button class="opt" id="mSettings"><svg viewBox="0 0 24 24">'+IC.set+'</svg><div>设置 · 屏幕方向<small>当前：'+({auto:'跟随系统',portrait:'固定竖屏',landscape:'固定横屏'}[state.orientation])+'</small></div></button>'+
    '<button class="opt" id="mNew"><svg viewBox="0 0 24 24">'+IC.new+'</svg><div>新建工程<small>空白 / 流行乐队 / 电子舞曲 / 人声弹唱</small></div></button>'+
    '<button class="opt" id="mExport"><svg viewBox="0 0 24 24">'+IC.exp+'</svg><div>导出 WAV 混音<small>离线渲染全部轨道与现场循环</small></div></button>'+
    '<button class="opt" id="mProj"><svg viewBox="0 0 24 24">'+IC.save+'</svg><div>导出 / 导入工程文本<small>把工程复制成文本分享，或粘贴导入</small></div></button>'+
    '<button class="opt" id="mAdd"><svg viewBox="0 0 24 24">'+IC.add+'</svg><div>添加轨道<small>14 种音色 + 人声录音轨</small></div></button>'+
    '<button class="opt" id="mBpm"><svg viewBox="0 0 24 24">'+IC.bpm+'</svg><div>速度与摇摆<small>当前 '+state.bpm+' BPM · 摇摆 '+Math.round(state.swing*100)+'%</small></div></button>'+
    '<button class="opt" id="mRename"><svg viewBox="0 0 24 24">'+IC.save+'</svg><div>重命名工程<small>当前：'+esc(state.name)+'</small></div></button>'+
    '<button class="opt" id="mDemo"><svg viewBox="0 0 24 24">'+IC.new+'</svg><div>恢复演示曲 Midnight Neon<small>载入 5 轨示例工程</small></div></button>'+
    '<button class="opt" id="mGuide"><svg viewBox="0 0 24 24">'+IC.bpm+'</svg><div>新手引导 · 一步步做第一首歌<small>7 步实操，从空白工程到导出 WAV</small></div></button>'+
    '<div style="font-size:10px;color:var(--dim);text-align:center;margin-top:10px;line-height:1.6">KAGURA STUDIO v3.1 · 全离线 Web Audio<br>数据仅存本机，不联网、不上传</div>');
  $('#shClose').onclick=closeSheet;$('#mSettings').onclick=settingsSheet;$('#mNew').onclick=templateSheet;
  $('#mGuide').onclick=()=>{closeSheet();if(typeof startOnboarding==='function')startOnboarding(true);};
  $('#mExport').onclick=()=>{closeSheet();exportWav();};$('#mProj').onclick=projectSheet;$('#mAdd').onclick=addTrackSheet;
  $('#mBpm').onclick=bpmSheet;$('#mRename').onclick=renameSheet;
  $('#mDemo').onclick=()=>{if(!confirm('恢复演示曲会覆盖当前工程，确定吗？'))return;
    stopPlay(true);state.name=DATA.demo.name;state.bpm=DATA.demo.bpm;state.tracks=clone(DATA.demo.tracks);state.selId=state.tracks[0].id;
    state.liveCells=new Array(16).fill(null);state.bar=0;state.cursorStep=0;rebuildNodes();renderAll();save();closeSheet();toast('已载入演示曲');};
}
function addTrackSheet(){
  const opts=DATA.instruments.map(i=>({id:i.id,name:i.name,cat:i.cat,color:i.color}));
  opts.push({id:'audio',name:'人声/乐器录音轨',cat:'录音',color:'#5ea0ff'});
  openSheet('<div class="sheet-h"><b>选择新轨道</b><button class="icon-btn" id="shClose">×</button></div>'+
    opts.map((o,i)=>'<button class="opt" data-i="'+i+'"><svg viewBox="0 0 24 24" style="stroke:'+o.color+'">'+IC.add+'</svg><div>'+o.name+'<small>'+o.cat+'</small></div></button>').join(''));
  $('#shClose').onclick=closeSheet;
  $$('#sheet .opt[data-i]').forEach(b=>b.onclick=()=>{const o=opts[+b.dataset.i];pushUndo();
    const t=o.id==='audio'?{id:uid(),name:'录音轨',type:'audio',instId:'audio',color:'#5ea0ff',vol:95,pan:0,mute:false,solo:false,
      fx:fxDef({reverb:10,comp:20}),steps:new Array(totalSteps()).fill(null),startStep:0,durationSteps:0,audioData:null}:makeTrack(o.id);
    state.tracks.push(t);state.selId=t.id;syncNodes();renderAll();markDirty();closeSheet();toast('已添加 '+o.name);});
}
function projectSheet(){
  ensureStepsAll();ensureAudioClipsAll();
  const json=JSON.stringify(projectJSON());
  openSheet('<div class="sheet-h"><b>导出 / 导入工程</b><button class="icon-btn" id="shClose">×</button></div>'+
    '<div class="card-title">导出：全选复制下面的文本即可分享</div>'+
    '<textarea id="pexp" readonly style="width:100%;height:110px;font-size:10px;font-family:ui-monospace,monospace;padding:9px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid var(--line2);user-select:text;-webkit-user-select:text">'+esc(json)+'</textarea>'+
    '<button class="opt" id="pCopy" style="margin-top:8px;justify-content:center">复制到剪贴板</button>'+
    '<div class="card-title" style="margin-top:14px">导入：粘贴工程文本后点导入</div>'+
    '<textarea id="pimp" style="width:100%;height:90px;font-size:10px;font-family:ui-monospace,monospace;padding:9px;border-radius:10px;background:rgba(255,255,255,.05);border:1px solid var(--line2);user-select:text;-webkit-user-select:text" placeholder="粘贴这里"></textarea>'+
    '<button class="opt" id="pImp" style="margin-top:8px;justify-content:center">导入并替换当前工程</button>');
  $('#shClose').onclick=closeSheet;
  $('#pCopy').onclick=()=>{$('#pexp').select();let ok=false;
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(json).then(()=>toast('已复制'),()=>{});
    try{ok=document.execCommand('copy');}catch(e){}
    if(ok)toast('已复制');};
  $('#pImp').onclick=()=>{
    try{const p=JSON.parse($('#pimp').value);
      if(!p||!Array.isArray(p.tracks)||!p.tracks.length){toast('格式不对：需要含 tracks 的工程 JSON');return;}
      if(!confirm('导入会替换当前工程，确定吗？'))return;
      stopPlay(true);state.name=p.name||'导入工程';state.bpm=p.bpm||92;state.bars=p.bars||4;
      state.masterVol=p.masterVol??85;state.swing=p.swing||0;state.tracks=p.tracks;
      state.liveCells=Array.isArray(p.liveCells)&&p.liveCells.length===16?p.liveCells:new Array(16).fill(null);
      state.arrangement=Array.isArray(p.arrangement)&&p.arrangement.length?p.arrangement:new Array(state.bars).fill(1);
      if(typeof p.sidechain==='boolean')state.sidechain=p.sidechain;
      if(typeof p.humanize==='number')state.humanize=p.humanize;
      if(typeof p.width==='number')state.width=p.width;
      if(p.masterEQ)state.masterEQ=Object.assign({low:-3,mid:2,high:4},p.masterEQ);
      if(typeof p.masterTrim==='number')state.masterTrim=clamp(p.masterTrim,.22,2);
      state.polished=!!p.polished;
      state.selId=state.tracks[0].id;state.bar=0;state.cursorStep=0;state.rollSel=null;
      state.tracks.forEach(t=>{if(!t.instId)t.instId=t.type==='drums'?'drum808':'rhodes';t.fx=fxDef(t.fx);ensureAudioClips(t);});
      rebuildNodes();renderAll();save();closeSheet();toast('导入成功 · '+state.tracks.length+' 轨');
    }catch(e){toast('JSON 解析失败');}
  };
}
function ensureStepsAll(){state.tracks.forEach(ensureSteps);}
function ensureAudioClipsAll(){state.tracks.forEach(ensureAudioClips);}
function bpmSheet(){
  openSheet('<div class="sheet-h"><b>速度与摇摆</b><button class="icon-btn" id="shClose">×</button></div>'+
    '<div style="display:flex;justify-content:space-between;padding:6px 0"><span>速度</span><span class="chip gold tnum" id="bpmVal">'+state.bpm+' BPM</span></div>'+
    '<input type="range" id="bpmRange" min="50" max="180" value="'+state.bpm+'" style="margin-bottom:14px">'+
    '<div style="display:flex;justify-content:space-between;padding:6px 0"><span>摇摆 Swing</span><span class="chip gold tnum" id="swVal">'+Math.round(state.swing*100)+'%</span></div>'+
    '<input type="range" id="swRange" min="0" max="45" value="'+Math.round(state.swing*100)+'">');
  $('#shClose').onclick=closeSheet;
  $('#bpmRange').oninput=e=>{state.bpm=+e.target.value;$('#bpmVal').textContent=state.bpm+' BPM';$('#bpmChip').textContent=state.bpm+' BPM';
    if(graph)graph.delay.delayTime.value=clamp((60/state.bpm)*.75,.08,1.2);
    if(state.playing){const s=Math.floor(state.playhead);stopPlay(false);state.cursorStep=s;startPlay();}markDirty();};
  $('#swRange').oninput=e=>{state.swing=+e.target.value/100;$('#swVal').textContent=Math.round(state.swing*100)+'%';markDirty();};
}
function renameSheet(){
  openSheet('<div class="sheet-h"><b>重命名工程</b><button class="icon-btn" id="shClose">×</button></div>'+
    '<input id="rname" value="'+esc(state.name)+'" style="width:100%;padding:12px;border-radius:11px;background:rgba(255,255,255,.05);border:1px solid var(--line2);font-size:14px">'+
    '<button class="opt" id="rOk" style="margin-top:12px;justify-content:center">保存名称</button>');
  $('#shClose').onclick=closeSheet;
  $('#rOk').onclick=()=>{const v=$('#rname').value.trim();if(v){state.name=v.slice(0,40);$('#projTitle').textContent=state.name;save();}closeSheet();};
}

/* ==================== Recording & Export ==================== */
function toggleRecord(){
  if(state.recording){stopRecording();return;}
  ensureAudio();if(!ctx)return;
  const t=selTrack();
  if(t&&t.type!=='audio'){toast('请先在菜单添加「人声/乐器录音轨」并选中');return;}
  if(!state.playing)startPlay();
  const started=()=>{state.recording=true;state.recStartStep=Math.floor(state.playhead);$('#recBtn').classList.add('on');toast('录音中 · 再次点击停止');};
  if(window.NativeAudio&&window.NativeAudio.startRecord){try{if(window.NativeAudio.startRecord()){started();return;}}catch(e){}}
  if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia&&window.MediaRecorder){
    navigator.mediaDevices.getUserMedia({audio:true}).then(stream=>{const chunks=[],mr=new MediaRecorder(stream);
      window.__recStream=stream;window.__mr=mr;mr.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      mr.onstop=()=>{stream.getTracks().forEach(x=>x.stop());finishRecording(new Blob(chunks,{type:mr.mimeType||'audio/webm'}));};
      mr.start();started();}).catch(()=>toast('无法访问麦克风，请授予权限'));
  }else toast('当前环境不支持录音');
}
function stopRecording(){
  state.recording=false;$('#recBtn').classList.remove('on');
  if(window.NativeAudio&&window.NativeAudio.stopRecord){try{const b=window.NativeAudio.stopRecord();if(b){decodeAndAttach('data:audio/mp4;base64,'+b);return;}}catch(e){}}
  if(window.__mr&&window.__mr.state!=='inactive')window.__mr.stop();
}
function finishRecording(blob){const r=new FileReader();r.onload=()=>decodeAndAttach(r.result);r.readAsDataURL(blob);}
function decodeAndAttach(dataUrl){
  if(!ctx)return;fetch(dataUrl).then(r=>r.arrayBuffer()).then(ab=>ctx.decodeAudioData(ab)).then(buf=>{
    const t=selTrack(),st=clamp(state.recStartStep,0,totalSteps()-1);
    const durSteps=clamp(Math.ceil(buf.duration/stepDur),1,totalSteps()-st);
    ensureAudioClips(t);
    const clipId=uid();
    const clip={id:clipId,bufId:clipId,startStep:st,durSteps,offSteps:0,audioData:null};
    try{const bytes=atob(dataUrl.split(',')[1]||'');clip.audioData=bytes.length<450000?dataUrl:null;}catch(e){clip.audioData=null;}
    audioTrackBuffers[clip.bufId]=buf;computePeaks(clip.bufId,buf);
    t.clips.push(clip);
    renderAll();markDirty();toast('录音已写入时间线 · 第 '+(st+1)+' 格起 · '+durSteps+' 格长');
  }).catch(()=>toast('录音解码失败，请重试'));
}
function encodeWav(buf){const ch=buf.numberOfChannels,len=buf.length,sr=buf.sampleRate,bytes=44+len*ch*2,ab=new ArrayBuffer(bytes),v=new DataView(ab);
  const wr=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  wr(0,'RIFF');v.setUint32(4,bytes-8,true);wr(8,'WAVE');wr(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);
  v.setUint16(22,ch,true);v.setUint32(24,sr,true);v.setUint32(28,sr*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);
  wr(36,'data');v.setUint32(40,len*ch*2,true);const cs=[];for(let c=0;c<ch;c++)cs.push(buf.getChannelData(c));
  let o=44;for(let i=0;i<len;i++)for(let c=0;c<ch;c++){const s=clamp(cs[c][i],-1,1);v.setInt16(o,s<0?s*0x8000:s*0x7fff,true);o+=2;}return new Uint8Array(ab);}
function toBase64(u8){let s='';for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s);}
function normalizeProj(proj){
  return {tracks:clone(proj.tracks||state.tracks).map(t=>{t.fx=fxDef(t.fx);return t;}),
    bpm:proj.bpm||state.bpm,bars:proj.bars||state.bars,swing:proj.swing||0,
    masterVol:proj.masterVol??state.masterVol,
    liveCells:Array.isArray(proj.liveCells)?clone(proj.liveCells):new Array(16).fill(null),
    arrangement:Array.isArray(proj.arrangement)&&proj.arrangement.length?clone(proj.arrangement):new Array(proj.bars||state.bars).fill(1),
    sidechain:typeof proj.sidechain==='boolean'?proj.sidechain:state.sidechain,
    humanize:typeof proj.humanize==='number'?proj.humanize:state.humanize,
    width:typeof proj.width==='number'?proj.width:state.width,
    masterEQ:proj.masterEQ||state.masterEQ,
    masterTrim:typeof proj.masterTrim==='number'?proj.masterTrim:(state.masterTrim||mixTrim(state)),
    loop:typeof proj.loop==='boolean'?proj.loop:state.loop};
}
function bufRmsDb(buf){
  const L=buf.getChannelData(0),R=buf.numberOfChannels>1?buf.getChannelData(1):L;
  let s=0,c=0;for(let i=0;i<L.length;i+=4){const m=(L[i]+R[i])*.5;s+=m*m;c++;}
  return 20*Math.log10(Math.max(1e-9,Math.sqrt(s/Math.max(1,c))));
}
async function renderOffline(proj,opts){
  if(!window.OfflineAudioContext&&!window.webkitOfflineAudioContext)throw new Error('不支持离线渲染');
  const job=renderChain.then(()=>renderOfflineOne(proj,opts));
  renderChain=job.catch(()=>{});
  return job;
}
async function renderOfflineOne(proj,opts){
  ensureAudio();
  const opts2=opts||{},prevRX=RX;
  RX=normalizeProj(proj||projectJSON());
  try{
    const P=S(),sr=opts2.rate||44100,loops=opts2.loops??(P.loop?2:1);
    const OAC=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    const pass=async()=>{
      rngState=20261229; // 固定种子：相同工程每次渲染完全可复现，便于追溯与 A/B 对比
      stepDur=60/P.bpm/4;
      const dur=totalSteps()*stepDur*loops+.35,off=new OAC(2,Math.ceil(sr*dur),sr),og=createGraph(off,true);
      P.tracks.forEach(ensureSteps);syncNodes(og);
      for(let r=0;r<loops;r++)for(let s=0;s<totalSteps();s++){
        const at=.02+(r*totalSteps()+s)*stepDur+(P.swing&&s%2?stepDur*P.swing:0);
        scheduleStep(s,at,og); // 与实时播放共用调度；节拍器只做演奏辅助
      }
      return await off.startRendering();
    };
    let buf=await pass(),want=RX.masterTrim||1;
    if(!opts2.raw){
      const target=opts2.targetRms??-12.5,maxPass=(sr>=44100?3:2);
      for(let i=0;i<maxPass;i++){
        const rms=bufRmsDb(buf);
        if(rms<=-60||Math.abs(rms-target)<.7)break;
        // 压缩器会在减输入时自行松压，按经验斜率 0.65 过补偿以加速收敛
        want=clamp(want*Math.pow(10,((target-rms)/20)/.65),.1,2.5);
        RX.masterTrim=want;buf=await pass();
      }
      lastOfflineTrim=want;
      if(!proj)state.masterTrim=want;
    }else lastOfflineTrim=want;
    return buf;
  }finally{RX=prevRX;stepDur=60/state.bpm/4;}
}
async function exportWav(){
  if(!window.OfflineAudioContext&&!window.webkitOfflineAudioContext){toast('当前环境不支持离线导出');return;}
  toast('正在渲染音频…');
  try{
    ensureStepsAll();
    const wav=encodeWav(await renderOffline(null,{rate:44100})),b64=toBase64(wav);
    const blob=new Blob([wav],{type:'audio/wav'}),url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=(state.name||'KaguraStudio')+'.wav';document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
    if(window.NativeAudio&&window.NativeAudio.saveWav)window.NativeAudio.saveWav(b64,(state.name||'KaguraStudio')+'.wav');
    toast('导出成功 · '+(wav.length/1048576).toFixed(2)+' MB');
  }catch(e){toast('导出失败：'+e.message);}
}

/* ==================== Wiring ==================== */
function setView(v){state.view=v;$$('.view').forEach(x=>x.classList.toggle('on',x.id==='v-'+v));
  $$('#tabs .tab,#bnav button').forEach(x=>x.classList.toggle('on',x.dataset.v===v));
  if(v==='roll'){drawRoll();renderRollTools();renderRollFoot();}
  if(v==='live'){renderLiveGrid();renderSmart();renderLoopCats();renderLoopList();}
  if(v==='timeline'){renderTlTools();drawTimeline();}
  if(v==='mix')drawScope();if(v==='inst')renderInstUI();}
function updatePlayBtn(){const b=$('#playBtn');b.classList.toggle('playing',state.playing);
  b.innerHTML=state.playing?'<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>':'<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>';}
function renderAll(){$('#projTitle').textContent=state.name;$('#bpmChip').textContent=state.bpm+' BPM';
  renderBars();renderNoteBar();renderTracks();renderInstTarget();renderInstUI();renderMix();renderLiveGrid();renderSmart();renderLoopCats();renderLoopList();
  renderRollTools();renderRollFoot();drawRoll();renderTlTools();drawTimeline();updateTimeDisp(state.playhead);}
function migrateV1(){try{const s=localStorage.getItem('kagura_project_v1');if(!s)return null;const p=JSON.parse(s);
  if(!p||!Array.isArray(p.tracks))return null;
  const map={epiano:'rhodes',pad:'pad',pluck:'pluck',bass:'bass',lead:'lead',bell:'bell'};
  p.tracks.forEach(t=>{t.instId=t.type==='drums'?'drum808':(map[t.preset]||'rhodes');t.fx=fxDef({reverb:t.rev||0,delay:t.del||0});});
  return p;}catch(e){return null;}}
function boot(){
  let loaded=null;try{const s=localStorage.getItem('kagura_project_v2');if(s)loaded=JSON.parse(s);}catch(e){}
  if(!loaded||!Array.isArray(loaded.tracks)||!loaded.tracks.length)loaded=migrateV1();
  if(loaded&&Array.isArray(loaded.tracks)&&loaded.tracks.length){
    state.name=loaded.name||state.name;state.bpm=loaded.bpm||92;state.bars=loaded.bars||4;state.masterVol=loaded.masterVol??85;
    state.swing=loaded.swing||0;state.tracks=loaded.tracks;state.selId=loaded.tracks[0].id;
    if(Array.isArray(loaded.liveCells)&&loaded.liveCells.length===16)state.liveCells=loaded.liveCells;
    state.arrangement=Array.isArray(loaded.arrangement)&&loaded.arrangement.length?loaded.arrangement:new Array(state.bars).fill(1);
    if(typeof loaded.sidechain==='boolean')state.sidechain=loaded.sidechain;
    if(typeof loaded.humanize==='number')state.humanize=loaded.humanize;
    if(typeof loaded.width==='number')state.width=loaded.width;
    if(loaded.masterEQ)state.masterEQ=Object.assign({low:-3,mid:2,high:4},loaded.masterEQ);
    if(typeof loaded.masterTrim==='number')state.masterTrim=clamp(loaded.masterTrim,.22,2);
    state.polished=!!loaded.polished;
  }
  state.tracks.forEach(t=>{if(!t.instId)t.instId=t.type==='drums'?'drum808':'rhodes';t.fx=fxDef(t.fx);ensureAudioClips(t);});
  try{const st=localStorage.getItem('kagura_settings_v1');if(st){const o=JSON.parse(st);if(o&&o.orientation)state.orientation=o.orientation;}}catch(e){}
  applyOrientation(state.orientation,true);state.tracks.forEach(ensureSteps);
  $('#playBtn').onclick=()=>{buzz(state.playing?20:35);state.playing?stopPlay(false):startPlay();};
  $('#loopBtn').onclick=()=>{state.loop=!state.loop;$('#loopBtn').classList.toggle('on',state.loop);toast(state.loop?'循环已开启':'循环已关闭');};
  $('#metroBtn').onclick=()=>{state.metro=!state.metro;$('#metroBtn').classList.toggle('on',state.metro);toast(state.metro?'节拍器已开启':'节拍器已关闭');};
  $('#recBtn').onclick=toggleRecord;$('#menuBtn').onclick=menu;$('#helpBtn').onclick=helpSheet;$('#bpmChip').onclick=bpmSheet;
  $('#addTrackBtn').onclick=addTrackSheet;$('#projBox').onclick=renameSheet;$('#freezeBtn').onclick=freezeLive;
  $('#writeBtn').onclick=()=>{state.writeMode=!state.writeMode;$('#writeBtn').textContent=state.writeMode?'录入中':'关闭';
    $('#writeBtn').classList.toggle('gold',state.writeMode);toast(state.writeMode?'演奏将写入所选轨道':'已关闭录入');};
  $('#masterVol').oninput=e=>{state.masterVol=+e.target.value;if(graph)graph.master.gain.setTargetAtTime(state.masterVol/100*0.82*(state.masterTrim||mixTrim(state)),ctx.currentTime,.02);markDirty();};
  $$('#tabs .tab,#bnav button').forEach(b=>b.onclick=()=>setView(b.dataset.v));
  const cv=$('#rollCanvas');cv.addEventListener('pointerdown',rollPointerDown);cv.addEventListener('pointermove',rollPointerMove);
  window.addEventListener('pointerup',rollPointerUp);window.addEventListener('pointercancel',rollPointerUp);
  const tcv=$('#tlCanvas');tcv.addEventListener('pointerdown',tlPointerDown);tcv.addEventListener('pointermove',tlPointerMove);
  window.addEventListener('pointerup',tlPointerUp);window.addEventListener('pointercancel',tlPointerUp);
  window.addEventListener('pointerup',e=>{slidePointers.delete(e.pointerId);padPointers.delete(e.pointerId);$$('.wkey.down,.bkey.down').forEach(k=>k.classList.remove('down'));});
  window.addEventListener('pointercancel',e=>{slidePointers.delete(e.pointerId);padPointers.delete(e.pointerId);});
  $('#mask').onclick=e=>{if(e.target===$('#mask'))closeSheet();};
  window.addEventListener('keydown',e=>{if(e.code==='Space'&&!e.repeat){e.preventDefault();state.playing?stopPlay(false):startPlay();}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}});
  window.addEventListener('resize',()=>drawRoll());
  try{if(!localStorage.getItem('kagura_seen_v2')){$('#welcome').classList.add('on');localStorage.setItem('kagura_seen_v2','1');}}catch(e){}
  $('#wStart').onclick=()=>$('#welcome').classList.remove('on');
  renderAll();drawScope();
  if(typeof initStudio==='function')initStudio();
  window.__KAGURA__={state,startPlay,stopPlay,exportWav,renderOffline,projectJSON,mixTrim,getLastOfflineTrim:()=>lastOfflineTrim,setView,menu,settingsSheet,helpSheet,templateSheet,applyOrientation,undo,redo,renderAll,renderBars,renderNoteBar,renderTracks,renderRollTools,renderRollFoot,drawRoll,renderInstUI,renderMix,renderLiveGrid,renderLoopList,renderTlTools,drawTimeline,pushUndo,markDirty,syncNodes,rebuildNodes,getGraph:()=>graph,getBuffers:()=>audioTrackBuffers,
    test:{makeSamplerFromAudio,tlSplit,tlDelete,tlCopyClip,ensureAudioClips}};
}
