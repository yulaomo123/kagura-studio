(function(){
'use strict';
const DATA=__DATA_JSON__;
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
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
const fxDef=o=>Object.assign({eqLow:0,eqMid:0,eqHigh:0,comp:0,drive:0,delay:0,reverb:0,bypass:false},o||{});

const state={
  name:DATA.demo.name,bpm:DATA.demo.bpm,bars:DATA.demo.bars,swing:0,masterVol:DATA.demo.masterVol,
  loop:true,metro:false,playing:false,tracks:clone(DATA.demo.tracks),selId:DATA.demo.tracks[0].id,
  bar:0,note:60,drum:0,vel:.85,orientation:'auto',view:'tracks',inst:'piano',octave:3,sustain:false,writeMode:false,
  loopCat:'全部',smartStyle:'pop',smartDensity:70,slot:null,liveCells:new Array(16).fill(null),
  rollOct:3,rollLen:2,rollSnap:1,rollSel:null,rollPitchBase:48,
  cursorStep:0,playhead:0,recording:false,recStartStep:0,lastVisStep:-1,lastBar:-1,dirty:false
};
let graph=null,ctx=null,schedTimer=null,rafId=null,saveTimer=null,toastTimer=null,previewTimer=null;
let stepDur=60/state.bpm/4,audioTrackBuffers={},sampleCache={};
const undoStack=[],redoStack=[];
let vuBars=null,scopeCanvas=null,freqData=null,liveBars=null,frameCount=0;
const buzz=ms=>{try{if(navigator.vibrate)navigator.vibrate(ms);}catch(e){}};

/* ==================== Utils ==================== */
function toast(msg){const t=$('#toast');t.textContent=msg;t.classList.add('on');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('on'),1900);}
function totalSteps(){return state.bars*16;}
function selTrack(){return state.tracks.find(t=>t.id===state.selId)||state.tracks[0];}
function anySolo(){return state.tracks.some(t=>t.solo);}
function isAudible(t){return !t.mute&&(!anySolo()||t.solo);}
function ensureSteps(t){if(!Array.isArray(t.steps)||t.steps.length!==totalSteps()){const n=new Array(totalSteps()).fill(null);if(Array.isArray(t.steps))for(let i=0;i<Math.min(n.length,t.steps.length);i++)n[i]=t.steps[i];t.steps=n;}}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function projectJSON(){return {name:state.name,bpm:state.bpm,bars:state.bars,swing:state.swing,masterVol:state.masterVol,tracks:state.tracks,liveCells:state.liveCells};}
function markDirty(){state.dirty=true;$('#saveState').textContent='未保存';clearTimeout(saveTimer);saveTimer=setTimeout(save,700);}
function save(){try{localStorage.setItem('kagura_project_v2',JSON.stringify(projectJSON()));state.dirty=false;$('#saveState').textContent='已自动保存';}catch(e){$('#saveState').textContent='存储已满';}}
function pushUndo(){undoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));if(undoStack.length>30)undoStack.shift();redoStack.length=0;}
function undo(){if(!undoStack.length){toast('没有可撤销的操作');return;}redoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));const s=JSON.parse(undoStack.pop());state.tracks=s.tracks;state.liveCells=s.liveCells;rebuildNodes();renderAll();markDirty();toast('已撤销');}
function redo(){if(!redoStack.length){toast('没有可重做的操作');return;}undoStack.push(JSON.stringify({tracks:state.tracks,liveCells:state.liveCells}));const s=JSON.parse(redoStack.pop());state.tracks=s.tracks;state.liveCells=s.liveCells;rebuildNodes();renderAll();markDirty();toast('已重做');}
function makeTrack(instId,name){const ins=instById(instId);return {id:uid(),name:name||ins.name,type:ins.engine==='drums'?'drums':'inst',
  instId,color:ins.color,vol:78,pan:0,mute:false,solo:false,fx:fxDef({reverb:ins.engine==='drums'?4:16}),steps:new Array(totalSteps()).fill(null)};}

/* ==================== Audio Graph ==================== */
function makeNoise(ac,sec){const len=Math.floor(ac.sampleRate*sec),b=ac.createBuffer(1,len,ac.sampleRate),d=b.getChannelData(0);for(let i=0;i<len;i++)d[i]=Math.random()*2-1;return b;}
function makeIR(ac,sec,decay){const len=Math.floor(ac.sampleRate*sec),b=ac.createBuffer(2,len,ac.sampleRate);
  for(let c=0;c<2;c++){const d=b.getChannelData(c);for(let i=0;i<len;i++){const t=i/len;d[i]=(Math.random()*2-1)*Math.pow(1-t,decay);}}return b;}
function driveCurve(amount){const n=1024,c=new Float32Array(n),k=1+amount/100*18;for(let i=0;i<n;i++){const x=i*2/n-1;c[i]=Math.tanh(x*k)/Math.tanh(k);}return c;}
function createGraph(ac,offline){
  const master=ac.createGain();master.gain.value=state.masterVol/100*0.82;
  const meqL=ac.createBiquadFilter();meqL.type='lowshelf';meqL.frequency.value=120;
  const meqM=ac.createBiquadFilter();meqM.type='peaking';meqM.frequency.value=1100;meqM.Q.value=.8;
  const meqH=ac.createBiquadFilter();meqH.type='highshelf';meqH.frequency.value=6000;
  const comp=ac.createDynamicsCompressor();comp.threshold.value=0;comp.ratio.value=1.4;comp.attack.value=.005;comp.release.value=.16;
  const limiter=ac.createDynamicsCompressor();limiter.threshold.value=-3;limiter.ratio.value=20;limiter.attack.value=.0005;limiter.release.value=.1;
  const soft=ac.createWaveShaper(),sc=new Float32Array(2048);
  for(let i=0;i<2048;i++){const x=i*2/2047-1;sc[i]=Math.tanh(x*1.15)/Math.tanh(1.15)*.92;}soft.curve=sc;
  const analyser=ac.createAnalyser();analyser.fftSize=512;analyser.smoothingTimeConstant=.78;
  master.connect(meqL);meqL.connect(meqM);meqM.connect(meqH);meqH.connect(comp);comp.connect(limiter);limiter.connect(soft);soft.connect(analyser);
  if(!offline)analyser.connect(ac.destination);else soft.connect(ac.destination);
  const conv=ac.createConvolver();conv.buffer=makeIR(ac,1.9,2.6);const revRet=ac.createGain();revRet.gain.value=.48;conv.connect(revRet);revRet.connect(master);
  const delay=ac.createDelay(1.5);delay.delayTime.value=clamp((60/state.bpm)*.75,.08,1.2);
  const fb=ac.createGain();fb.gain.value=.26;const delRet=ac.createGain();delRet.gain.value=.34;
  delay.connect(fb);fb.connect(delay);delay.connect(delRet);delRet.connect(master);
  const liveBus=ac.createGain();liveBus.gain.value=.8;liveBus.connect(master);
  return {ac,master,meqL,meqM,meqH,comp,analyser,conv,delay,liveBus,noise:makeNoise(ac,2),nodes:{}};
}
function nodeFor(t,gr){
  const G=gr||graph;if(!G)return null;
  if(!G.nodes[t.id]){
    const ac=G.ac,fx=t.fx||fxDef();
    const drive=ac.createWaveShaper();drive.oversample='2x';
    const eqL=ac.createBiquadFilter();eqL.type='lowshelf';eqL.frequency.value=120;
    const eqM=ac.createBiquadFilter();eqM.type='peaking';eqM.frequency.value=1100;eqM.Q.value=.9;
    const eqH=ac.createBiquadFilter();eqH.type='highshelf';eqH.frequency.value=6000;
    const comp=ac.createDynamicsCompressor();comp.attack.value=.006;comp.release.value=.14;comp.threshold.value=-18;comp.ratio.value=1.5;
    const pan=ac.createStereoPanner?ac.createStereoPanner():null;
    const g=ac.createGain(),rev=ac.createGain(),del=ac.createGain();
    drive.connect(eqL);eqL.connect(eqM);eqM.connect(eqH);eqH.connect(comp);
    if(pan){comp.connect(pan);pan.connect(g);}else comp.connect(g);
    g.connect(G.master);g.connect(rev);rev.connect(G.conv);g.connect(del);del.connect(G.delay);
    G.nodes[t.id]={drive,eqL,eqM,eqH,comp,pan,g,rev,del,lastDrive:-1};
  }
  const n=G.nodes[t.id],now=G.ac.currentTime,fx=fxDef(t.fx),active=!fx.bypass;
  n.g.gain.setTargetAtTime(isAudible(t)?t.vol/100:0,now,.015);
  if(n.pan)n.pan.pan.setTargetAtTime((t.pan||0)/100,now,.02);
  if(fx.drive!==n.lastDrive){n.drive.curve=fx.drive>0?driveCurve(fx.drive):null;n.lastDrive=fx.drive;}
  n.eqL.gain.setTargetAtTime(active?fx.eqLow*.12:0,now,.02);
  n.eqM.gain.setTargetAtTime(active?fx.eqMid*.12:0,now,.02);
  n.eqH.gain.setTargetAtTime(active?fx.eqHigh*.12:0,now,.02);
  n.comp.threshold.setTargetAtTime(active?(-18+fx.comp*.14):-18,now,.02);
  n.comp.ratio.setTargetAtTime(1+(active?fx.comp/100*6:0),now,.02);
  n.rev.gain.setTargetAtTime(active?fx.reverb/100:0,now,.02);
  n.del.gain.setTargetAtTime(active?fx.delay/100:0,now,.02);
  return n;
}
function syncNodes(gr){state.tracks.forEach(t=>nodeFor(t,gr));}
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
  const len=Math.floor(sr*dur),buf=ac.createBuffer(1,len,sr),d=buf.getChannelData(0);
  const amp=(.8+velLayer*.25)*(instId==='rhodes'?.28:(instId==='piano'?.55:1));
  if(instId==='piano'){
    const B=.00016*(1+(midi-60)/45),tau=2.1*Math.exp(-(midi-48)/26);
    for(let k=1;k<=9;k++){
      const fk=f*k*Math.sqrt(1+B*k*k);if(fk>sr*.46)break;
      const w=2*Math.PI*fk/sr,pk=Math.pow(k,-1.38)*(k%2?.9:1),dec=tau/(1+.28*k);
      let ph=Math.random()*.1;
      for(let i=0;i<len;i++){d[i]+=amp*pk*Math.sin(ph)*Math.exp(-i/sr/dec);ph+=w;}
    }
    const hn=Math.floor(sr*.009);for(let i=0;i<hn;i++)d[i]+=(Math.random()*2-1)*amp*.12*(1-i/hn);
  }else if(instId==='rhodes'){
    const tau=1.9*Math.exp(-(midi-48)/36);
    for(let i=0;i<len;i++){const t=i/sr;
      const body=Math.sin(2*Math.PI*f*t)*Math.exp(-t/tau);
      const tine=Math.sin(2*Math.PI*f*4*t)*Math.exp(-t/.085)*.22;
      const bell=Math.sin(2*Math.PI*f*2.003*t)*Math.exp(-t/.5)*.12;
      d[i]=amp*(body+tine+bell)*(1+.06*Math.sin(2*Math.PI*4.8*t));
    }
  }else if(instId==='guitar'||instId==='electrics'||instId==='bass'){
    const L=Math.max(8,Math.round(sr/f)),ring=new Float32Array(L);
    const bright=instId==='bass'?.35:(instId==='electrics'?.75:.62);
    let lp=0;for(let i=0;i<L;i++){const n=(Math.random()*2-1);lp=lp*(1-bright)+n*bright;ring[i]=lp;}
    const damp=instId==='bass'?.9968:(instId==='electrics'?.9986:.9974);
    for(let i=0;i<len;i++){const j=i%L,prev=ring[(j+1)%L];const v=(ring[j]+prev)*.5*damp;ring[j]=v;d[i]=v*amp;}
    if(instId==='bass'){for(let i=0;i<len;i++)d[i]=d[i]*.65+Math.sin(2*Math.PI*f*i/sr)*Math.exp(-i/sr/1.1)*amp*.35;}
  }else if(instId==='strings'){
    const det=[-.006,0,.006],atk=Math.min(.16,dur*.2);
    for(let v=0;v<3;v++){const fv=f*(1+det[v]);let ph=Math.random()*6.28;
      for(let i=0;i<len;i++){const t=i/sr,env=Math.min(1,t/atk)*Math.exp(-Math.max(0,t-atk)/2.2);
        const vib=1+.004*Math.sin(2*Math.PI*5.2*t+v);
        let s=0;for(let k=1;k<=7;k++)s+=Math.sin(ph*k)/k;ph+=2*Math.PI*fv*vib/sr;
        d[i]+=amp*s*.14*env;
      }
    }
  }
  const keys=Object.keys(sampleCache);if(keys.length>140)delete sampleCache[keys[0]];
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
  out.gain.setValueAtTime(.0001,time);out.gain.linearRampToValueAtTime(vel*.95,aEnd);
  out.gain.exponentialRampToValueAtTime(Math.max(.0002,vel*.95*P.s),dEnd);
  out.gain.setValueAtTime(Math.max(.0002,vel*.95*P.s),sEnd);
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
  if(idx===0){ // 底鼓
    const o=ac.createOscillator(),eg=ac.createGain();o.type='sine';
    o.frequency.setValueAtTime(acoustic?135:165,time);o.frequency.exponentialRampToValueAtTime(acoustic?48:42,time+.11);
    eg.gain.setValueAtTime(1,time);eg.gain.exponentialRampToValueAtTime(.001,time+(acoustic?.3:.42));
    o.connect(eg);eg.connect(out);o.start(time);o.stop(time+.45);
    const c=ac.createOscillator(),cg=ac.createGain();c.type='triangle';c.frequency.setValueAtTime(900,time);c.frequency.exponentialRampToValueAtTime(90,time+.02);
    cg.gain.setValueAtTime(.2,time);cg.gain.exponentialRampToValueAtTime(.001,time+.03);c.connect(cg);cg.connect(out);c.start(time);c.stop(time+.04);
  }else if(idx===1){ // 军鼓
    const s=nSrc(),hp=ac.createBiquadFilter(),ng=ac.createGain();hp.type='highpass';hp.frequency.value=acoustic?1900:1300;
    ng.gain.setValueAtTime(.8,time);ng.gain.exponentialRampToValueAtTime(.001,time+.19);
    s.connect(hp);hp.connect(ng);ng.connect(out);s.start(time);s.stop(time+.21);
    const o=ac.createOscillator(),og=ac.createGain();o.type='triangle';o.frequency.setValueAtTime(210,time);o.frequency.exponentialRampToValueAtTime(125,time+.08);
    og.gain.setValueAtTime(.55,time);og.gain.exponentialRampToValueAtTime(.001,time+.12);o.connect(og);og.connect(out);o.start(time);o.stop(time+.14);
  }else if(idx===2||idx===3){ // 闭镲 / 开镲
    const open=idx===3,s=nSrc(),hp=ac.createBiquadFilter(),eg=ac.createGain();hp.type='highpass';hp.frequency.value=open?6400:8300;
    eg.gain.setValueAtTime(open?.55:.4,time);eg.gain.exponentialRampToValueAtTime(.001,time+(open?.34:.055));
    s.connect(hp);hp.connect(eg);eg.connect(out);s.start(time);s.stop(time+(open?.36:.07));
  }else if(idx===4){ // 拍手
    [0,.012,.025].forEach((d,k)=>{const s=nSrc(),bp=ac.createBiquadFilter(),eg=ac.createGain();bp.type='bandpass';bp.frequency.value=1550;bp.Q.value=1.2;
      eg.gain.setValueAtTime(.5-k*.08,time+d);eg.gain.exponentialRampToValueAtTime(.001,time+d+.035);s.connect(bp);bp.connect(eg);eg.connect(out);s.start(time+d);s.stop(time+d+.04);});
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
  if(t.type==='drums'){notes.forEach(k=>playDrum(dest,k,time,vel,noise,t.instId));return;}
  if(isSampleInst(t.instId))notes.forEach(m=>playSample(dest,t.instId,m,time,vel,dur));
  else notes.forEach(m=>playSynth(dest,m,time,vel,dur,ins.preset||'pluck'));
}
function triggerStep(t,step,time,gr){
  const ev=t.steps[step];if(!ev)return;
  const G=gr||graph;if(!G)return;
  const n=nodeFor(t,G);if(!n)return;
  if(t.type==='audio'){if(step===t.startStep&&audioTrackBuffers[t.id]){const s=G.ac.createBufferSource();s.buffer=audioTrackBuffers[t.id];s.connect(n.g);s.start(time);}return;}
  triggerEv(n.g,t,ev,time,(ev.l||2)*stepDur,G.noise);
}
function triggerLive(step,time){
  if(!graph)return;
  const bar=Math.floor(state.cursorStep/16),local=step%16;
  state.liveCells.forEach((c,i)=>{
    if(!c||!c.on)return;
    const loop=DATA.loops.find(l=>l.id===c.loopId);if(!loop)return;
    const dest=graph.liveBus;
    loop.pattern.forEach(p=>{if(p[0]===local){
      if(loop.instId&&isDrumInst(loop.instId))playDrum(dest,p[1],time,p[2]||.8,graph.noise,loop.instId);
      else{const fake={instId:loop.instId,type:'inst'};triggerEv(dest,fake,{n:p[1],v:p[2]||.8,l:2},time,stepDur*2,graph.noise);}
    }});
  });
}
function playMetro(time,beat){if(!graph)return;const o=graph.ac.createOscillator(),g=graph.ac.createGain();o.type='sine';o.frequency.value=beat?1320:880;g.gain.setValueAtTime(.16,time);g.gain.exponentialRampToValueAtTime(.001,time+.045);o.connect(g);g.connect(graph.master);o.start(time);o.stop(time+.05);}
function scheduleStep(step,time){
  state.tracks.forEach(t=>triggerStep(t,step,time,null));
  triggerLive(step,time);
  if(state.metro&&step%4===0)playMetro(time,(step/4)%4===0);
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
  let opts;
  if(t.type==='drums')opts=DATA.drums.map((d,i)=>({v:i,label:d.name}));
  else{opts=[];for(let m=36;m<=72;m++)if([0,2,3,5,7,9,10].includes(m%12))opts.push({v:m,label:noteName(m)});}
  const cur=t.type==='drums'?state.drum:state.note;
  el.innerHTML='<label>'+(t.type==='drums'?'鼓件':'音高')+'</label><div class="pill-row" id="pillRow"></div><label>力度</label><input type="range" id="velRange" style="width:74px;flex:0 0 74px" min="20" max="100" value="'+Math.round(state.vel*100)+'">';
  const pr=$('#pillRow');opts.forEach(o=>{const b=document.createElement('button');b.className='pill'+(cur===o.v?' on':'');b.textContent=o.label;
    b.onclick=()=>{if(t.type==='drums')state.drum=o.v;else state.note=o.v;renderNoteBar();};pr.appendChild(b);});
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
      '<button class="mini-btn" data-a="roll" style="padding:4px 8px;font-size:10px">卷帘编辑</button></div>';
    card.onclick=e=>{if(e.target.closest('button')||e.target.closest('.tvol'))return;state.selId=t.id;renderTracks();renderNoteBar();renderInstTarget();drawRoll();};
    card.querySelector('[data-a="mute"]').onclick=()=>{t.mute=!t.mute;syncNodes();renderTracks();markDirty();};
    card.querySelector('[data-a="solo"]').onclick=()=>{t.solo=!t.solo;syncNodes();renderTracks();markDirty();};
    card.querySelector('[data-a="up"]').onclick=()=>{if(idx===0){toast('已在最上方');return;}const a=state.tracks[idx-1];state.tracks[idx-1]=t;state.tracks[idx]=a;renderAll();markDirty();};
    card.querySelector('[data-a="del"]').onclick=()=>{if(state.tracks.length<=1){toast('至少保留一条轨道');return;}
      pushUndo();state.tracks=state.tracks.filter(x=>x.id!==t.id);if(state.selId===t.id)state.selId=state.tracks[0].id;
      delete graph?.nodes[t.id];delete audioTrackBuffers[t.id];syncNodes();renderAll();markDirty();toast('已删除轨道');};
    card.querySelector('[data-a="roll"]').onclick=()=>{state.selId=t.id;setView('roll');};
    card.querySelector('.tvol').oninput=e=>{t.vol=+e.target.value;syncNodes();markDirty();};
    $$('.cell',card).forEach(c=>c.onclick=()=>{
      const gi=base+(+c.dataset.i);state.selId=t.id;state.cursorStep=gi;pushUndo();
      const val=t.type==='drums'?state.drum:state.note,ev=t.steps[gi];
      if(ev&&(Array.isArray(ev.n)?ev.n[0]:ev.n)===val)t.steps[gi]=null;else t.steps[gi]={n:val,v:state.vel,l:2};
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
      if(!resize&&ns.length>1){const idx=ns.indexOf(hitPitch);hit.n=ns.filter((_,i)=>i!==idx);if(hit.n.length===1)hit.n=hit.n[0];hit=null;}}
  }
  pushUndo();
  if(!hit){
    const snap=Math.round(rawStep/state.rollSnap)*state.rollSnap,step=clamp(snap,0,15);
    const pitch=t.type==='drums'?state.drum:clamp(m,36,84);
    t.steps[base+step]={n:pitch,v:state.vel,l:state.rollLen};state.rollSel={step,pitch};
    rollDrag={mode:'move',startStep:rawStep,startRow:row,origStep:step,origPitch:pitch,origLen:state.rollLen};
    triggerStep(t,base+step,ctx.currentTime+.005,graph);
  }else{
    state.rollSel={step:rawStep,pitch:hitPitch};
    rollDrag={mode:resize?'resize':'move',startStep:rawStep,startRow:row,origStep:rawStep,origPitch:hitPitch,origLen:hit.l||2};
  }
  renderTracks();drawRoll();renderRollFoot();
}
function rollPointerMove(e){
  if(!rollDrag)return;const L=rollLayout(),t=selTrack(),r=L.cv.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top,base=state.bar*16;
  const dStep=Math.round((px-L.keyW)/L.stepW)-rollDrag.startStep,dRow=Math.floor((py-L.rulerH)/L.rowH)-rollDrag.startRow;
  const ev=t.steps[base+rollDrag.origStep];if(!ev)return;
  if(rollDrag.mode==='resize'){
    const ns=Array.isArray(ev.n)?ev.n:[ev.n];if(ns[0]!==rollDrag.origPitch)return;
    ev.l=clamp(Math.round((px-L.keyW)/L.stepW)-rollDrag.origStep,1,16-base-rollDrag.origStep);
  }else{
    const ns=Array.isArray(ev.n)?ev.n:[ev.n];if(ns.length>1||ns[0]!==rollDrag.origPitch)return;
    const nStep=clamp(rollDrag.origStep+dStep,0,15);
    const nPitch=t.type==='drums'?rollDrag.origPitch:clamp(rollPitchForRow(L,clamp(rollRowForPitch(L,rollDrag.origPitch)+dRow,0,L.rows-1)),36,84);
    if(nStep!==rollDrag.origStep||nPitch!==rollDrag.origPitch){
      delete t.steps[base+rollDrag.origStep];t.steps[base+nStep]={n:nPitch,v:ev.v,l:ev.l};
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
    '<button class="pill" id="rCopy">复制小节</button><button class="pill" id="rClear">清空本小节</button>';
  $('#rUndo').onclick=undo;$('#rRedo').onclick=redo;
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

/* ==================== Render: Instruments ==================== */
function renderInstTarget(){const t=selTrack();$('#instTarget').textContent=t?'→ '+t.name:'→ 未选中轨道';}
function renderInstUI(){
  const cats=['全部','键盘','吉他','贝斯','弦乐','合成','鼓组'];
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
  ensureAudio();if(!ctx)return;const ins=instById(state.inst);
  if(ins.engine==='drums'){playDrum(graph.master,midi,ctx.currentTime+.005,state.vel,graph.noise,ins.id);}
  else{playSampleOrSynth(graph.master,ins.id,midi,ctx.currentTime+.005,state.vel,state.sustain?1.1:.32);}
  const t=selTrack();
  if(state.writeMode&&t&&t.type!=='audio'&&(t.type!=='drums'||ins.engine==='drums')){
    const gi=state.cursorStep%totalSteps(),v=t.type==='drums'?midi:midi;
    pushUndo();t.steps[gi]={n:v,v:state.vel,l:2};state.cursorStep=(gi+1)%totalSteps();renderTracks();drawRoll();markDirty();
  }
}
function playSampleOrSynth(dest,instId,midi,time,vel,dur){const ins=instById(instId);
  if(isSampleInst(instId))playSample(dest,instId,midi,time,vel,dur);else playSynth(dest,midi,time,vel,dur,ins.preset||'pluck');}
function renderPlaySurface(){
  const el=$('#playCard'),ins=instById(state.inst);
  if(ins.engine==='drums'){
    el.innerHTML='<div class="card-title">打击垫 · 12 件鼓</div><div class="pads" id="pads"></div>';
    const pd=$('#pads');DATA.drums.forEach((d,i)=>{const b=document.createElement('button');b.className='pad';
      b.innerHTML='<span class="pnum">0'+(i+1)+'</span><b>'+d.name+'</b><small>'+d.en+'</small>';
      b.addEventListener('pointerdown',e=>{e.preventDefault();ensureAudio();b.classList.add('down');buzz(12);
        liveNote(i,e.pointerId);setTimeout(()=>b.classList.remove('down'),130);});pd.appendChild(b);});return;
  }
  const base=12*(state.octave+1),wOff=[0,2,4,5,7,9,11],whites=[],blacks=[];
  for(let k=0;k<24;k++){const m=base+k,pc=m%12;if(wOff.includes(pc))whites.push(m);else blacks.push({m,k});}
  el.innerHTML='<div class="card-title">触控键盘 · 多指和弦</div><div class="piano" id="piano"><div class="white-keys" id="wk"></div></div>';
  const wk=$('#wk'),piano=$('#piano');whites.forEach(m=>{const k=document.createElement('div');k.className='wkey';k.dataset.m=m;
    k.textContent=m%12===0?noteName(m):'';wk.appendChild(k);});
  blacks.forEach(b=>{const k=document.createElement('div');k.className='bkey';k.dataset.m=b.m;
    const wb=Math.floor(b.k/12)*7+wOff.filter(x=>x<b.k%12).length;
    k.style.left='calc('+(wb/14*100).toFixed(3)+'% - 2.95%)';k.textContent=NOTE[b.m%12];piano.appendChild(k);});
  piano.addEventListener('pointerdown',e=>{const key=e.target.closest('[data-m]');if(!key)return;e.preventDefault();
    key.classList.add('down');buzz(8);liveNote(+key.dataset.m,e.pointerId);});
}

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
     ['编排','每个轨道下面 16 个格子=1 小节 16 分音符。点格子写音符，点轨道名选中，M 静音 / S 独奏 / ↑ 上移 / × 删除。'],
     ['钢琴卷帘','选中轨道进「卷帘」：点空格加音符，按住拖动改小节位置和音高，拖音符右缘改时值；下方力度条调强弱，顶部可撤销/量化/复制小节。'],
     ['14 种乐器','「乐器」页选分类和音色，键盘支持多指和弦；开「演奏录入」后弹奏会直接写进所选轨道；「设为所选轨音色」可换整轨声音。'],
     ['现场与智能鼓机','「现场」16 格可点亮循环实时叠加，下方乐段库给空格分配乐段，「固化到轨道」变成普通轨；智能鼓机按风格一键生成鼓轨。'],
     ['录音与效果器','「混音」页每轨有 7 个效果旋钮（EQ/压缩/失真/延迟/混响），FX 键旁通；红键录音自动生成音频轨。'],
     ['导出与设置','右上角菜单可新建工程模板、导出 WAV、改设置（横竖屏）。工程自动保存在本机。']]
     .map(x=>'<div class="wstep"><i>?</i><div><b>'+x[0]+'</b><small>'+x[1]+'</small></div></div>').join('')+
    '<button class="opt" id="hSet" style="margin-top:12px;justify-content:center">打开屏幕方向设置</button>');
  $('#shClose').onclick=closeSheet;$('#hSet').onclick=settingsSheet;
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
    '<button class="opt" id="mAdd"><svg viewBox="0 0 24 24">'+IC.add+'</svg><div>添加轨道<small>14 种音色 + 人声录音轨</small></div></button>'+
    '<button class="opt" id="mBpm"><svg viewBox="0 0 24 24">'+IC.bpm+'</svg><div>速度与摇摆<small>当前 '+state.bpm+' BPM · 摇摆 '+Math.round(state.swing*100)+'%</small></div></button>'+
    '<button class="opt" id="mRename"><svg viewBox="0 0 24 24">'+IC.save+'</svg><div>重命名工程<small>当前：'+esc(state.name)+'</small></div></button>'+
    '<button class="opt" id="mDemo"><svg viewBox="0 0 24 24">'+IC.new+'</svg><div>恢复演示曲 Midnight Neon<small>载入 5 轨示例工程</small></div></button>'+
    '<div style="font-size:10px;color:var(--dim);text-align:center;margin-top:10px;line-height:1.6">KAGURA STUDIO v2.1 · 全离线 Web Audio<br>数据仅存本机，不联网、不上传</div>');
  $('#shClose').onclick=closeSheet;$('#mSettings').onclick=settingsSheet;$('#mNew').onclick=templateSheet;
  $('#mExport').onclick=()=>{closeSheet();exportWav();};$('#mAdd').onclick=addTrackSheet;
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
    const t=selTrack(),st=state.recStartStep,durSteps=Math.min(totalSteps()-st,Math.max(1,Math.ceil(buf.duration/stepDur)));
    audioTrackBuffers[t.id]=buf;t.startStep=st;t.durationSteps=durSteps;t.name='录音 '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
    try{const bytes=atob(dataUrl.split(',')[1]||'');t.audioData=bytes.length<450000?dataUrl:null;}catch(e){t.audioData=null;}
    renderAll();markDirty();toast('录音已写入「'+t.name+'」');
  }).catch(()=>toast('录音解码失败，请重试'));
}
function encodeWav(buf){const ch=buf.numberOfChannels,len=buf.length,sr=buf.sampleRate,bytes=44+len*ch*2,ab=new ArrayBuffer(bytes),v=new DataView(ab);
  const wr=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  wr(0,'RIFF');v.setUint32(4,bytes-8,true);wr(8,'WAVE');wr(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);
  v.setUint16(22,ch,true);v.setUint32(24,sr,true);v.setUint32(28,sr*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);
  wr(36,'data');v.setUint32(40,len*ch*2,true);const cs=[];for(let c=0;c<ch;c++)cs.push(buf.getChannelData(c));
  let o=44;for(let i=0;i<len;i++)for(let c=0;c<ch;c++){const s=clamp(cs[c][i],-1,1);v.setInt16(o,s<0?s*0x8000:s*0x7fff,true);o+=2;}return new Uint8Array(ab);}
function toBase64(u8){let s='';for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s);}
async function exportWav(){
  if(!window.OfflineAudioContext&&!window.webkitOfflineAudioContext){toast('当前环境不支持离线导出');return;}
  ensureAudio();state.tracks.forEach(ensureSteps);toast('正在渲染音频…');
  try{
    stepDur=60/state.bpm/4;const sr=44100,loops=state.loop?2:1,dur=totalSteps()*stepDur*loops+1.5;
    const OAC=window.OfflineAudioContext||window.webkitOfflineAudioContext,off=new OAC(2,Math.ceil(sr*dur),sr),og=createGraph(off,true);
    syncNodes(og);
    for(let r=0;r<loops;r++)for(let s=0;s<totalSteps();s++){
      const at=.02+(r*totalSteps()+s)*stepDur+(state.swing&&s%2?stepDur*state.swing:0);
      state.tracks.forEach(t=>triggerStep(t,s,at,og));
      const bar=Math.floor(s/16),local=s%16;
      state.liveCells.forEach(c=>{if(!c||!c.on)return;const l=DATA.loops.find(x=>x.id===c.loopId);if(!l)return;
        l.pattern.forEach(p=>{if(p[0]===local){const fake={instId:l.instId,type:isDrumInst(l.instId)?'drums':'inst'};
          if(isDrumInst(l.instId))playDrum(og.liveBus,p[1],at,p[2]||.8,og.noise,l.instId);
          else{const ns=Array.isArray(p[1])?p[1]:[p[1]],ins=instById(l.instId);
            ns.forEach(m=>isSampleInst(l.instId)?playSample(og.liveBus,l.instId,m,at,p[2]||.75,stepDur*2):playSynth(og.liveBus,m,at,p[2]||.75,stepDur*2,ins.preset||'pluck'));}
        }});});
      if(state.metro&&s%4===0){const o=off.createOscillator(),g=off.createGain();o.type='sine';o.frequency.value=s%16===0?1320:880;
        g.gain.setValueAtTime(.15,at);g.gain.exponentialRampToValueAtTime(.001,at+.045);o.connect(g);g.connect(og.master);o.start(at);o.stop(at+.05);}
    }
    const wav=encodeWav(await off.startRendering()),b64=toBase64(wav),blob=new Blob([wav],{type:'audio/wav'}),url=URL.createObjectURL(blob);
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
  if(v==='mix')drawScope();if(v==='inst')renderInstUI();}
function updatePlayBtn(){const b=$('#playBtn');b.classList.toggle('playing',state.playing);
  b.innerHTML=state.playing?'<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>':'<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>';}
function renderAll(){$('#projTitle').textContent=state.name;$('#bpmChip').textContent=state.bpm+' BPM';
  renderBars();renderNoteBar();renderTracks();renderInstTarget();renderInstUI();renderMix();renderLiveGrid();renderSmart();renderLoopCats();renderLoopList();
  renderRollTools();renderRollFoot();drawRoll();updateTimeDisp(state.playhead);}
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
  }
  state.tracks.forEach(t=>{if(!t.instId)t.instId=t.type==='drums'?'drum808':'rhodes';t.fx=fxDef(t.fx);});
  try{const st=localStorage.getItem('kagura_settings_v1');if(st){const o=JSON.parse(st);if(o&&o.orientation)state.orientation=o.orientation;}}catch(e){}
  applyOrientation(state.orientation,true);state.tracks.forEach(ensureSteps);
  $('#playBtn').onclick=()=>{buzz(state.playing?20:35);state.playing?stopPlay(false):startPlay();};
  $('#loopBtn').onclick=()=>{state.loop=!state.loop;$('#loopBtn').classList.toggle('on',state.loop);toast(state.loop?'循环已开启':'循环已关闭');};
  $('#metroBtn').onclick=()=>{state.metro=!state.metro;$('#metroBtn').classList.toggle('on',state.metro);toast(state.metro?'节拍器已开启':'节拍器已关闭');};
  $('#recBtn').onclick=toggleRecord;$('#menuBtn').onclick=menu;$('#helpBtn').onclick=helpSheet;$('#bpmChip').onclick=bpmSheet;
  $('#addTrackBtn').onclick=addTrackSheet;$('#projBox').onclick=renameSheet;$('#freezeBtn').onclick=freezeLive;
  $('#writeBtn').onclick=()=>{state.writeMode=!state.writeMode;$('#writeBtn').textContent=state.writeMode?'录入中':'关闭';
    $('#writeBtn').classList.toggle('gold',state.writeMode);toast(state.writeMode?'演奏将写入所选轨道':'已关闭录入');};
  $('#masterVol').oninput=e=>{state.masterVol=+e.target.value;if(graph)graph.master.gain.setTargetAtTime(state.masterVol/100*0.82,ctx.currentTime,.02);markDirty();};
  $$('#tabs .tab,#bnav button').forEach(b=>b.onclick=()=>setView(b.dataset.v));
  const cv=$('#rollCanvas');cv.addEventListener('pointerdown',rollPointerDown);cv.addEventListener('pointermove',rollPointerMove);
  window.addEventListener('pointerup',rollPointerUp);window.addEventListener('pointercancel',rollPointerUp);
  window.addEventListener('pointerup',e=>{$$('.wkey.down,.bkey.down').forEach(k=>k.classList.remove('down'));});
  $('#mask').onclick=e=>{if(e.target===$('#mask'))closeSheet();};
  window.addEventListener('keydown',e=>{if(e.code==='Space'&&!e.repeat){e.preventDefault();state.playing?stopPlay(false):startPlay();}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();}});
  window.addEventListener('resize',()=>drawRoll());
  try{if(!localStorage.getItem('kagura_seen_v2')){$('#welcome').classList.add('on');localStorage.setItem('kagura_seen_v2','1');}}catch(e){}
  $('#wStart').onclick=()=>$('#welcome').classList.remove('on');
  $('#wNew').onclick=()=>{$('#welcome').classList.remove('on');templateSheet();};
  renderAll();drawScope();
  window.__KAGURA__={state,startPlay,stopPlay,exportWav,setView,menu,settingsSheet,helpSheet,templateSheet,applyOrientation,undo,redo,renderAll,renderInstUI,renderLiveGrid,renderLoopList,getGraph:()=>graph};
}
boot();
})();
