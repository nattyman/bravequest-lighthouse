/* =====================================================================
   audio.js — synthesized ambience and sound effects, plus adaptive music
   built on Heath's "Bravequest Theme" (Suno). The recording plays as three
   sample-aligned looping stem groups (audio/bq-core|rhythm|power.mp3) plus a
   calm intro excerpt for the title (audio/bq-title.mp3), and their gains
   follow the game state. Generative synth layers are retuned to the theme
   (6/8, D minor, his chord chart and leitmotif). They play accents on the
   recording's beat grid, and they are the full fallback score if the files
   can't be fetched or decoded.
   In the cave, Heath's "Bravequest Dungeon Theme" (a Suno cover of the same
   theme) takes over: audio/bq-cave-core|rhythm|power.mp3, fetched lazily on the
   first cave visit (or once the core loop starts), time-warped onto the
   island's bar grid so both recordings loop together, phase-locked.
   Every boss fight (Gloaming, Undertow, Tithe-Keeper, Crane) plays Heath's
   "Bravequest Boss Battle Theme" (audio/bq-boss.mp3, its own tempo): it starts
   from the top each fight, then loops its middle, while the theme fades away.
   It only listens: events from the other modules plus a light poll of
   player / monster state.
   ===================================================================== */
(function(){
'use strict';
const G=window.G, THREE=G.THREE, U=G.U;
const AC=window.AudioContext||window.webkitAudioContext;
if(!AC){ G.audio={ready:false}; return; }

/* ---------- settings (remembered per viewer) ---------- */
const settings={volume:.8,music:.65,muted:false};
try{ const s=JSON.parse(localStorage.getItem('bq-audio')||'null'); if(s)Object.assign(settings,s); }catch(_){}
const save=()=>{ try{localStorage.setItem('bq-audio',JSON.stringify(settings));}catch(_){} };

let ctx=null, master, duck, masterLP, comp, sfxBus, ambBus, musicBus, synthBus, reverb, revSend, noiseBuf, brownBuf, mSend, aSend, revBase=.22;
const layers={};
const LAYER_NAMES=['title','explore','forest','tower','combat','boss','cave','caveDark','caveBoss'];

/* ---------- graph ---------- */
function build(){
  ctx=new AC();
  comp=ctx.createDynamicsCompressor(); comp.threshold.value=-14; comp.knee.value=12; comp.ratio.value=3.5; comp.attack.value=.004; comp.release.value=.25;
  masterLP=ctx.createBiquadFilter(); masterLP.type='lowpass'; masterLP.frequency.value=20000; masterLP.Q.value=.5;
  duck=ctx.createGain(); master=ctx.createGain();
  master.connect(duck); duck.connect(masterLP); masterLP.connect(comp); comp.connect(ctx.destination);
  sfxBus=ctx.createGain(); ambBus=ctx.createGain(); musicBus=ctx.createGain();
  sfxBus.connect(master); ambBus.connect(master); musicBus.connect(master);
  // reverb: generated impulse, a soft stone hall
  reverb=ctx.createConvolver(); reverb.buffer=impulse(2.6,2.4); revSend=ctx.createGain(); revSend.gain.value=.22;
  revSend.connect(reverb); reverb.connect(master);
  // synth music gets the stone-hall reverb; the recording (already mixed) goes to musicBus dry
  synthBus=ctx.createGain(); synthBus.connect(musicBus);
  mSend=ctx.createGain(); mSend.gain.value=.55; synthBus.connect(mSend); mSend.connect(reverb);
  aSend=ctx.createGain(); aSend.gain.value=.15; ambBus.connect(aSend); aSend.connect(reverb);
  sfxBus.connect(revSend);
  // noise buffers
  const n=ctx.sampleRate*2; noiseBuf=ctx.createBuffer(1,n,ctx.sampleRate); brownBuf=ctx.createBuffer(1,n,ctx.sampleRate);
  const w=noiseBuf.getChannelData(0), b=brownBuf.getChannelData(0); let last=0;
  for(let i=0;i<n;i++){ w[i]=Math.random()*2-1; last=(last+.02*w[i])/1.02; b[i]=last*3.5; }
  for(const k of LAYER_NAMES){ const g=ctx.createGain(); g.gain.value=0; g.connect(synthBus); layers[k]={gain:g,w:0}; }
  buildAmbience();
  buildCave();
  buildUndercroft();
  buildRecording();
  applyVolume();
}
function impulse(sec,decay){
  const len=Math.floor(ctx.sampleRate*sec), buf=ctx.createBuffer(2,len,ctx.sampleRate);
  for(let c=0;c<2;c++){ const d=buf.getChannelData(c); for(let i=0;i<len;i++){ d[i]=(Math.random()*2-1)*Math.pow(1-i/len,decay); } }
  return buf;
}
function applyVolume(){
  if(!ctx)return;
  const t=ctx.currentTime, v=settings.muted?0:settings.volume;
  master.gain.setTargetAtTime(v*.9,t,.05);
  musicBus.gain.setTargetAtTime(settings.music*.8,t,.05);
  sfxBus.gain.setTargetAtTime(1,t,.05); ambBus.gain.setTargetAtTime(.9,t,.05);
}
let unlockedAt=0;
function unlock(){
  if(!ctx){ try{build(); unlockedAt=ctx.currentTime; decodeAllSfx();}catch(e){console.warn('audio init failed',e);return;} }
  if(ctx.state==='suspended')ctx.resume();
}
addEventListener('pointerdown',unlock,true);
addEventListener('keydown',e=>{ unlock(); if(e.code==='KeyN'&&!e.repeat){ settings.muted=!settings.muted; save(); applyVolume(); syncUI(); if(G.ui&&G.ui.toast)G.ui.toast(settings.muted?'Sound off':'Sound on'); } },true);

/* ---------- small helpers ---------- */
const midi=m=>440*Math.pow(2,(m-69)/12);
function envGain(dest,t,a,peak,hold,rel){
  const g=ctx.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(peak,t+a);
  if(hold>0)g.gain.setValueAtTime(peak,t+a+hold);
  g.gain.exponentialRampToValueAtTime(.0001,t+a+hold+rel); g.connect(dest); return g;
}
function osc(type,f,t,stop,dest){ const o=ctx.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(dest)o.connect(dest); o.start(t); o.stop(stop); return o; }
function noise(t,dur,dest,brown){ const s=ctx.createBufferSource(); s.buffer=brown?brownBuf:noiseBuf; s.connect(dest); s.start(t,Math.random()*1.5,dur+.05); return s; }
function filt(type,f,Q,dest){ const b=ctx.createBiquadFilter(); b.type=type; b.frequency.value=f; b.Q.value=Q||.7; b.connect(dest); return b; }
/** positional output for a world point; returns a node to connect sources to */
function at(pos,ref=4){
  if(!pos)return sfxBus;
  const p=ctx.createPanner(); p.panningModel='equalpower'; p.distanceModel='inverse'; p.refDistance=ref; p.maxDistance=80; p.rolloffFactor=1.3;
  if(p.positionX){p.positionX.value=pos.x;p.positionY.value=pos.y;p.positionZ.value=pos.z;} else p.setPosition(pos.x,pos.y,pos.z);
  p.connect(sfxBus); return p;
}
function setListener(){
  const c=G.camera, L=ctx.listener; c.updateMatrixWorld();
  const e=c.matrixWorld.elements, fx=-e[8],fy=-e[9],fz=-e[10], ux=e[4],uy=e[5],uz=e[6], p=c.position;
  if(L.positionX){ const t=ctx.currentTime;
    L.positionX.setTargetAtTime(p.x,t,.02);L.positionY.setTargetAtTime(p.y,t,.02);L.positionZ.setTargetAtTime(p.z,t,.02);
    L.forwardX.setTargetAtTime(fx,t,.02);L.forwardY.setTargetAtTime(fy,t,.02);L.forwardZ.setTargetAtTime(fz,t,.02);
    L.upX.setTargetAtTime(ux,t,.02);L.upY.setTargetAtTime(uy,t,.02);L.upZ.setTargetAtTime(uz,t,.02);
  }else{ L.setPosition(p.x,p.y,p.z); L.setOrientation(fx,fy,fz,ux,uy,uz); }
}

/* ---------- sound effect palette ---------- */
const S={
  whoosh(t,o={}){ const dur=o.dur||.28, out=o.dest||sfxBus;
    const g=envGain(out,t,dur*.35,o.g||.35,0,dur*.8); const b=filt('bandpass',o.f0||600,o.Q||1.4,g);
    b.frequency.setValueAtTime(o.f0||600,t); b.frequency.exponentialRampToValueAtTime(o.f1||2400,t+dur*.4); b.frequency.exponentialRampToValueAtTime((o.f1||2400)*.5,t+dur);
    noise(t,dur*1.3,b); },
  thud(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||.28;
    const g=envGain(out,t,.004,o.g||.6,0,dur); const s=osc('sine',o.f0||130,t,t+dur+.05,g); s.frequency.exponentialRampToValueAtTime(o.f1||45,t+dur*.8);
    const g2=envGain(out,t,.002,(o.g||.6)*(o.click==null?.35:o.click),0,.07); noise(t,.08,filt('lowpass',o.nf||1800,.7,g2)); },
  chime(t,notes,o={}){ const out=o.dest||sfxBus; notes.forEach((m,i)=>{ const tt=t+i*(o.step||.09);
    const g=envGain(out,tt,.004,(o.g||.18),0,o.decay||1.6); osc('sine',midi(m),tt,tt+(o.decay||1.6)+.1,g);
    const g2=envGain(out,tt,.004,(o.g||.18)*.25,0,(o.decay||1.6)*.5); osc('sine',midi(m)*2.76,tt,tt+(o.decay||1.6),g2); }); },
  bell(t,m,o={}){ const out=o.dest||sfxBus, f=midi(m), d=o.decay||3.5;
    [[1,1,d],[2.76,.4,d*.6],[5.4,.2,d*.35],[.5,.25,d*.8]].forEach(([r,a,dd])=>{const g=envGain(out,t,.006,(o.g||.25)*a,0,dd);osc('sine',f*r,t,t+dd+.1,g);}); },
  sparkle(t,o={}){ for(let i=0;i<7;i++){ const tt=t+i*.045+Math.random()*.02; const g=envGain(o.dest||sfxBus,tt,.002,(o.g||.08),0,.35); osc('sine',2000+Math.random()*3500,tt,tt+.4,g);} },
  clank(t,o={}){ const out=o.dest||sfxBus; [1,1.48,2.3,3.1].forEach((r,i)=>{const g=envGain(out,t,.001,(o.g||.12)/(i+1),0,.35-i*.05);osc('square',(o.f||520)*r,t,t+.4,filt('bandpass',(o.f||520)*r,6,g));}); S.thud(t,{g:(o.g||.12)*1.4,f0:240,f1:120,dur:.08,dest:out}); },
  rumble(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||1.6; const g=envGain(out,t,o.a||.25,o.g||.5,dur*.3,dur*.7);
    const s=osc('sawtooth',o.f0||48,t,t+dur*1.1,filt('lowpass',o.lp||260,1,g)); s.frequency.exponentialRampToValueAtTime(o.f1||32,t+dur);
    noise(t,dur,filt('lowpass',180,.7,g),true); },
  growl(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||.7; const g=envGain(out,t,.08,o.g||.25,dur*.4,dur*.5);
    const lp=filt('lowpass',o.lp||520,2,g); const s=osc('sawtooth',o.f||72,t,t+dur+.1,lp);
    const am=ctx.createGain(); am.gain.value=(o.f||72)*.18; osc('sine',o.trem||23,t,t+dur+.1,am); am.connect(s.frequency);
    noise(t,dur,filt('bandpass',o.nf||700,2,envGain(out,t,.05,(o.g||.25)*.5,dur*.4,dur*.5))); },
  hiss(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||.7; const g=envGain(out,t,dur*.7,o.g||.22,0,.25);
    const b=filt('bandpass',o.f0||500,o.Q||3,g); b.frequency.setValueAtTime(o.f0||500,t); b.frequency.exponentialRampToValueAtTime(o.f1||3200,t+dur); noise(t,dur+.3,b); },
  moan(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||1.6; const g=envGain(out,t,.4,o.g||.14,dur*.3,dur*.5);
    const b1=filt('bandpass',650,7,g), b2=filt('bandpass',1050,9,g);
    const s=ctx.createOscillator(); s.type='sawtooth'; s.frequency.setValueAtTime(o.f||180,t); s.frequency.linearRampToValueAtTime((o.f||180)*.78,t+dur);
    s.connect(b1); s.connect(b2); s.start(t); s.stop(t+dur+.2); },
  howl(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||1.5; const g=envGain(out,t,.25,o.g||.12,dur*.5,dur*.4);
    const s=ctx.createOscillator(); s.type='triangle'; s.frequency.setValueAtTime(380,t); s.frequency.linearRampToValueAtTime(620,t+dur*.35); s.frequency.linearRampToValueAtTime(470,t+dur);
    const v=ctx.createGain(); v.gain.value=9; osc('sine',6,t,t+dur+.2,v); v.connect(s.frequency); s.connect(filt('lowpass',1400,1,g)); s.start(t); s.stop(t+dur+.2); },
  shriek(t,o={}){ const out=o.dest||sfxBus; const g=envGain(out,t,.01,o.g||.14,.05,.25);
    const s=osc('sawtooth',o.f||900,t,t+.4,filt('bandpass',1800,3,g)); s.frequency.exponentialRampToValueAtTime((o.f||900)*.55,t+.3); noise(t,.3,filt('highpass',2500,.7,envGain(out,t,.01,(o.g||.14)*.6,0,.25))); },
  dissolve(t,o={}){ const out=o.dest||sfxBus, dur=o.dur||1.3; S.hiss(t,{dest:out,dur,f0:3500,f1:280,g:o.g||.22,Q:1.2});
    for(let i=0;i<6;i++){const tt=t+i*dur/7; const g=envGain(out,tt,.003,.05,0,.3); osc('sine',1400-i*160,tt,tt+.35,g);} },
  voice(t,syll,o={}){ // gravelly "speech" babble for Halloran
    const out=o.dest||sfxBus; let tt=t;
    for(let i=0;i<syll;i++){ const d=.09+Math.random()*.1, f=(o.f||96)*(.85+Math.random()*.35);
      const g=envGain(out,tt,.015,(o.g||.09),d*.4,d*.5); const s=osc('sawtooth',f,tt,tt+d+.05,null);
      const f1=filt('bandpass',400+Math.random()*500,5,g), f2=filt('bandpass',1000+Math.random()*900,7,g); s.connect(f1); s.connect(f2);
      noise(tt,d,filt('bandpass',2600,1.5,envGain(out,tt,.01,(o.g||.09)*.35,0,d)));
      tt+=d+.03+(Math.random()<.18?.12:0); } },
  step(t,surf,g){ const out=sfxBus, k=g||.12;
    if(surf==='stone'){ noise(t,.05,filt('bandpass',2600,1.2,envGain(out,t,.001,k*1.1,0,.06))); S.thud(t,{g:k*.6,f0:180,f1:90,dur:.06,click:0}); }
    else if(surf==='leaves'){ // forest floor: a soft muffled footfall, then a short spread of dry crunch grains and a little rustle
      const R=Math.random;
      noise(t,.1,filt('lowpass',420+R()*160,.8,envGain(out,t,.006,k*.75,0,.11)),true);
      const n=4+(R()*3|0); for(let i=0;i<n;i++){ const tt=t+.008+R()*.075*(i/n+.3), d=.012+R()*.02;
        noise(tt,d,filt('bandpass',1300+R()*2600,1.6+R()*1.6,envGain(out,tt,.001,k*(.16+R()*.2),0,d))); }
      noise(t+.02,.14,filt('bandpass',2600+R()*900,.9,envGain(out,t+.02,.03,k*.09,0,.12))); }
    else if(surf==='wetstone'){ // stone click, a thin wet slap, and a slap-back echo off the cave wall
      noise(t,.05,filt('bandpass',2400,1.2,envGain(out,t,.001,k*1.05,0,.06))); S.thud(t,{g:k*.55,f0:170,f1:85,dur:.06,click:0});
      noise(t+.008,.04,filt('bandpass',3800,2.2,envGain(out,t+.008,.002,k*.45,0,.04)));
      const e=t+.17+Math.random()*.07; noise(e,.05,filt('bandpass',1700,1.4,envGain(out,e,.002,k*.28,0,.07))); }
    else if(surf==='wade'){ const b=filt('bandpass',500,1.1,envGain(out,t,.015,k*1.3,.03,.22)); b.frequency.setValueAtTime(380,t); b.frequency.exponentialRampToValueAtTime(1300,t+.18); noise(t,.3,b,true);
      noise(t+.03,.16,filt('highpass',3000,.7,envGain(out,t+.03,.01,k*.4,0,.15))); }
    else if(surf==='sand'){ noise(t,.14,filt('lowpass',1100,.7,envGain(out,t,.01,k*.9,0,.14))); }
    else { noise(t,.11,filt('bandpass',1400,.9,envGain(out,t,.006,k*.8,0,.1))); noise(t,.06,filt('lowpass',400,.7,envGain(out,t,.002,k*.5,0,.07))); } }
};

/* ---------- ambience (continuous nodes, levels follow the world) ---------- */
const amb={};
function loopNoise(dest,brown){ const s=ctx.createBufferSource(); s.buffer=brown?brownBuf:noiseBuf; s.loop=true; s.connect(dest); s.start(); return s; }
function buildAmbience(){
  // wind: two decorrelated noise beds (L/R, independent gust envelopes) into a
  // location-level gain, plus a whistling band that only shows on big gusts
  amb.windG=ctx.createGain(); amb.windG.gain.value=0; amb.windG.connect(ambBus);
  const windSide=(pan,off)=>{
    const p=ctx.createStereoPanner?ctx.createStereoPanner():null, g=ctx.createGain(); g.gain.value=0;
    if(p){ p.pan.value=pan; g.connect(p); p.connect(amb.windG); } else g.connect(amb.windG);
    const f=filt('bandpass',300,1.2,g), s=ctx.createBufferSource(); s.buffer=noiseBuf; s.loop=true; s.connect(f); s.start(ctx.currentTime,off);
    return {g,f,p};
  };
  const wl=windSide(-.5,0), wr=windSide(.5,.93);
  amb.windL=wl.g; amb.windFL=wl.f; amb.windPL=wl.p; amb.windR=wr.g; amb.windFR=wr.f; amb.windPR=wr.p;
  amb.windF=amb.windFL;
  amb.level=()=>amb.windG.gain.value*Math.hypot(amb.windL.gain.value,amb.windR.gain.value);
  amb.whistleG=ctx.createGain(); amb.whistleG.gain.value=0; amb.whistleG.connect(ambBus);
  amb.whistleF=filt('bandpass',1300,9,amb.whistleG); loopNoise(amb.whistleF);
  // surf: brown noise, low-passed, swelling
  amb.surfG=ctx.createGain(); amb.surfG.gain.value=0; amb.surfG.connect(ambBus);
  amb.surfF=filt('lowpass',650,.6,amb.surfG); loopNoise(amb.surfF,true);
  // dark-tower drone
  amb.droneG=ctx.createGain(); amb.droneG.gain.value=0; amb.droneG.connect(ambBus);
  const dl=filt('lowpass',230,1.2,amb.droneG);
  [36.7,36.95,55.1].forEach(f=>{const o=ctx.createOscillator(); o.type='sawtooth'; o.frequency.value=f; o.connect(dl); o.start();});
  // corruption hum near black patches
  amb.humG=ctx.createGain(); amb.humG.gain.value=0; amb.humG.connect(ambBus);
  const hl=filt('lowpass',160,2,amb.humG);
  [49,51.3].forEach(f=>{const o=ctx.createOscillator(); o.type='triangle'; o.frequency.value=f; o.connect(hl); o.start();});
  loopNoise(filt('bandpass',90,3,hl),true);
  // moth flutter: bright noise amplitude-modulated at wingbeat rate
  amb.mothG=ctx.createGain(); amb.mothG.gain.value=0; amb.mothG.connect(ambBus);
  const mAM=ctx.createGain(); mAM.gain.value=.5; mAM.connect(amb.mothG);
  const lfo=ctx.createOscillator(); lfo.frequency.value=24; const lfoG=ctx.createGain(); lfoG.gain.value=.5; lfo.connect(lfoG); lfoG.connect(mAM.gain); lfo.start();
  amb.mothLfo=lfo;
  loopNoise(filt('bandpass',3200,1.1,mAM));
  // glide wind rush (separate so it can be loud)
  amb.rushG=ctx.createGain(); amb.rushG.gain.value=0; amb.rushG.connect(ambBus);
  loopNoise(filt('lowpass',900,.7,amb.rushG));
  // charge hum for the staff
  amb.chargeG=ctx.createGain(); amb.chargeG.gain.value=0; amb.chargeG.connect(sfxBus);
  amb.chargeO=ctx.createOscillator(); amb.chargeO.type='triangle'; amb.chargeO.frequency.value=220; amb.chargeO.connect(filt('lowpass',1800,2,amb.chargeG)); amb.chargeO.start();
  const c2=ctx.createOscillator(); c2.type='sine'; c2.frequency.value=443; c2.connect(amb.chargeG); c2.start(); amb.chargeO2=c2;
}
const tgt=(param,v,tc=.4)=>param.setTargetAtTime(v,ctx.currentTime,tc);

/* ---------- coastal wind envelope ----------
   Runs on audio time so it keeps real-world pacing whatever the frame rate.
   env = (slow swell + gust events + small per-side puffs) x lull, all scalars
   and preallocated slots: nothing is allocated per frame. */
const rnd=(a,b)=>a+Math.random()*(b-a);
const sstep=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
function gustSlot(){ return {t0:-1e9,a:1,h:0,r:1,s:0}; }
function gustVal(g,T){ const x=T-g.t0; if(x<=0)return 0;
  if(x<g.a)return g.s*sstep(x/g.a); if(x<g.a+g.h)return g.s;
  const y=(x-g.a-g.h)/g.r; return y>=1?0:g.s*(1-sstep(y)); }
// generator = current + previous slot (so a new gust can rise through the tail of the last one)
function gustGen(){ return {cur:gustSlot(),prev:gustSlot(),next:0}; }
function genVal(G2,T){ const a=gustVal(G2.cur,T), b=gustVal(G2.prev,T); return a>b?a:b; }
function genFire(G2,T,s,a,h,r){ const p=G2.prev; G2.prev=G2.cur; G2.cur=p; p.t0=T; p.s=s; p.a=a; p.h=h; p.r=r; }
const wnd={init:false, mainL:gustGen(), mainR:gustGen(), puffL:gustGen(), puffR:gustGen(),
  rLag:.4, lullT0:-1e9, lullDur:0, lullNext:0, ph1:Math.random()*6.3, ph2:Math.random()*6.3, ph3:Math.random()*6.3,
  envL:0, envR:0, gustNow:0, peakFired:true, rustleAt:0};
function lullMul(T){ // 1 normally, ~0.04 inside a lull (eases in 1.5 s, out 2 s)
  const x=T-wnd.lullT0; if(x<0||x>wnd.lullDur)return 1;
  const k=Math.min(sstep(x/1.5),sstep((wnd.lullDur-x)/2)); return 1-.96*k; }
function windEnv(T){
  const W=wnd;
  if(!W.init){ W.init=true; W.mainL.next=T+rnd(1,3); W.puffL.next=T+rnd(.5,2); W.puffR.next=T+rnd(.5,2); W.lullNext=T+rnd(14,26); }
  // lulls: every ~15-35 s the wind falls away almost to nothing for 3-7 s
  if(T>=W.lullNext){ W.lullT0=T; W.lullDur=rnd(3.5,7.5); W.lullNext=T+W.lullDur+rnd(12,30);
    if(W.mainL.next<T+W.lullDur)W.mainL.next=T+W.lullDur+rnd(.3,1.5); }
  // main gust events: build 1-3 s, hold briefly, die away 2-5 s; ~10% are big ones
  if(T>=W.mainL.next){
    const big=Math.random()<.1, s=big?rnd(.85,1.1):rnd(.25,.7), a=rnd(1,3), h=rnd(.2,big?1.6:.9), r=rnd(2,5);
    genFire(W.mainL,T,s*rnd(.85,1.1),a,h,r);
    W.rLag=rnd(-.6,.6); genFire(W.mainR,T+W.rLag,s*rnd(.85,1.1),a*rnd(.8,1.2),h,r*rnd(.8,1.2));
    W.mainL.next=T+a+h+rnd(.5,big?4:6); W.peakFired=false; W.rustleAt=T+Math.max(a,a+W.rLag)+h*.4;
  }
  // independent small puffs per side keep the stereo image moving
  if(T>=W.puffL.next){ const a=rnd(.6,1.6); genFire(W.puffL,T,rnd(.1,.35),a,rnd(0,.4),rnd(1,2.5)); W.puffL.next=T+a+rnd(1,4); }
  if(T>=W.puffR.next){ const a=rnd(.6,1.6); genFire(W.puffR,T,rnd(.1,.35),a,rnd(0,.4),rnd(1,2.5)); W.puffR.next=T+a+rnd(1,4); }
  // slow swell, periods ~9-20 s
  const sw=.5+.5*(.5*Math.sin(T*.36+W.ph1)+.3*Math.sin(T*.62+W.ph2)+.2*Math.sin(T*.47+W.ph3));
  const base=.08+.5*sw, lm=lullMul(T);
  const gL=genVal(W.mainL,T), gR=genVal(W.mainR,T);
  // soft ceiling so the rare big gusts swell without jumping out of the mix
  W.envL=1.2*Math.tanh((base+gL+.6*genVal(W.puffL,T))*lm/1.2);
  W.envR=1.2*Math.tanh((base+gR+.6*genVal(W.puffR,T))*lm/1.2);
  W.gustNow=(gL>gR?gL:gR)*lm;
}
function rustle(T,gain){ // grass / cloth flutter as a strong gust peaks
  const n=3+(Math.random()*4|0);
  for(let i=0;i<n;i++){ const tt=T+i*rnd(.06,.16), d=rnd(.08,.22), pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
    const g=envGain(pan||ambBus,tt,d*.4,gain*rnd(.5,1),0,d); if(pan){pan.pan.value=rnd(-.8,.8); pan.connect(ambBus);}
    noise(tt,d+.05,filt('bandpass',rnd(2600,5200),rnd(.9,2),g)); }
}

let surfLevel=0, surfT=0, nearMoths=0, mothT=0, cricketT=0, owlT=6, creakT=10, humLevel=0;
function sampleSurf(p){
  let wet=0,n=0;
  for(const r of [16,34,60]) for(let i=0;i<12;i++){ const a=i/12*Math.PI*2; n++; if(G.world.height(p.x+Math.cos(a)*r,p.z+Math.sin(a)*r)<.4)wet+=r===16?1.6:r===34?1:.6; }
  return U.clamp(wet/n,0,1);
}
function updateAmbience(dt,ref,mode){
  const P=G.player, lh=G.world.lighthouse;
  const inside=mode!=='title'&&lh&&lh.inside?lh.inside(P.pos):false;
  const inBody=mode!=='title'&&lh&&lh.inBody?lh.inBody(P.pos):false;
  const forest=G.world.inForest?G.world.inForest(ref.x):ref.x<-70;
  const cured=G.atmo.cured||0, ck=Math.max(cv.k,uc.k,tp.k), out=1-ck;   // ck: 0 on the island, 1 deep in the cave (or the Undercroft)
  surfT-=dt; if(surfT<=0){surfT=.5; surfLevel=sampleSurf(ref);}
  const alt=U.smooth(14,44,ref.y), T=ctx.currentTime;
  windEnv(T);
  // location level (about half the old bed on the headland); gusts ride on top via the side gains
  let wind=.16+alt*.16; if(forest)wind*=.45; if(inBody)wind*=.08; else if(inside)wind*=.5;
  tgt(amb.windG.gain,wind*(1-cured*.25)*out*out,.8);
  const eL=wnd.envL, eR=wnd.envR, k=Math.SQRT1_2;
  tgt(amb.windL.gain,eL*k,.25); tgt(amb.windR.gain,eR*k,.25);
  // gusts brighter and broader (whooshy), lulls low, narrow and soft
  tgt(amb.windFL.frequency,210+Math.min(eL,1.6)*560+alt*120,.35); tgt(amb.windFL.Q,1.5-.95*Math.min(eL,1),.4);
  tgt(amb.windFR.frequency,230+Math.min(eR,1.6)*540+alt*120,.35); tgt(amb.windFR.Q,1.5-.95*Math.min(eR,1),.4);
  if(amb.windPL){ tgt(amb.windPL.pan,-.45-.3*Math.sin(T*.11+wnd.ph2),.5); tgt(amb.windPR.pan,.45+.3*Math.sin(T*.083+wnd.ph3),.5); }
  // whistle only on the strongest gusts, and quietly
  const gs=wnd.gustNow, wh=gs>.85?sstep((gs-.85)/.4):0;
  tgt(amb.whistleG.gain,(alt*wh*.012)*(inBody?0:1)*(forest?.3:1)*(inside?.5:1)*out,.6);
  tgt(amb.whistleF.frequency,950+gs*700,1.2);
  // rustle burst as a strong gust peaks (outdoors only)
  if(!wnd.peakFired&&T>=wnd.rustleAt){ wnd.peakFired=true;
    if(gs>.7&&!inside&&ck<.2&&mode!=='paused')rustle(T,.035*(.4+.6*alt)*(forest?.6:1)*(1-cured*.25)); }
  const swell=.55+.45*Math.sin(G.time*.75)*Math.sin(G.time*.31+1.3);
  // in the cave the sea is heard through rock: steady, low and booming (cv.surge swells it after each boom)
  const caveSurf=(.16+.12*swell+.12*cv.hiW+cv.surge*.25);
  tgt(amb.surfG.gain,surfLevel*(.3+.35*swell)*(inBody?.1:1)*out+caveSurf*cv.k,.5);   // (the Undercroft is under a field: no sea down there)
  tgt(amb.surfF.frequency,Math.max(80,(380+swell*620)*out+(130+swell*90+cv.surge*160)*cv.k),.5);
  tgt(amb.droneG.gain,inBody?(.16*(1-cured*.85)):0,1.2);
  // corruption hum: nearest black patch
  let dmin=1e9; for(const q of (G.world.landmarks.patches||[])){const d=Math.hypot(q.x-ref.x,q.z-ref.z); if(d<dmin)dmin=d;}
  humLevel=U.damp(humLevel,mode==='title'?0:U.clamp(1-dmin/13,0,1),2,dt);
  tgt(amb.humG.gain,humLevel*.22,.3);
  // moths
  mothT-=dt; if(mothT<=0){ mothT=.25; nearMoths=(G.creatures&&G.creatures.swarmAt)?G.creatures.swarmAt(ref,6):0; }
  tgt(amb.mothG.gain,U.clamp(nearMoths/60,0,1)*.11,.3); amb.mothLfo.frequency.setTargetAtTime(20+Math.random()*10,ctx.currentTime,.1);
  // glide rush
  tgt(amb.rushG.gain,(mode==='play'&&P.gliding)?.12+U.clamp(Math.abs(P.vel?P.vel.y:0)/10,0,.1):0,.15);
  // night creatures, outdoors
  const t=ctx.currentTime;
  if(!inside&&ck<.3&&mode!=='paused'){
    cricketT-=dt;
    if(cricketT<=0&&!forest&&ref.y<44){ cricketT=.25+Math.random()*1.1;
      const pos=new THREE.Vector3(ref.x+(Math.random()-.5)*24,ref.y,ref.z+(Math.random()-.5)*24), out=at(pos,6), n=2+(Math.random()*3|0), f=4200+Math.random()*700;
      for(let i=0;i<n;i++){const tt=t+i*.06; osc('sine',f,tt,tt+.05,envGain(out,tt,.004,.03*(1-cured*.3),0,.04));} }
    // the old wood: three hoots (sfx/owl_hoot) and a trunk creaking (sfx/tree_creak), each placed at random around him; synth without the files
    if(forest){ owlT-=dt; if(owlT<=0){ owlT=9+Math.random()*12; const pos=new THREE.Vector3(ref.x+(Math.random()-.5)*50,ref.y+8,ref.z+(Math.random()-.5)*50);
        if(!playSfx('owl_hoot',{pos,ref:10,gain:1,vary:.04})){ const out=at(pos,10);
          [[0,.42],[.55,.25],[.85,.55]].forEach(([d,len])=>{const tt=t+d; const s=osc('sine',390,tt,tt+len+.1,envGain(out,tt,.06,.07,len*.4,len*.5)); s.frequency.setValueAtTime(410,tt); s.frequency.linearRampToValueAtTime(360,tt+len);}); } }
      creakT-=dt; if(creakT<=0){ creakT=7+Math.random()*10; const pos=new THREE.Vector3(ref.x+(Math.random()-.5)*30,ref.y+4,ref.z+(Math.random()-.5)*30);
        if(!playSfx('tree_creak',{pos,ref:8,gain:1,vary:.06})){ const out=at(pos,8);
          const s=osc('sawtooth',70,t,t+1.4,filt('bandpass',420,4,envGain(out,t,.3,.05,.5,.5))); s.frequency.linearRampToValueAtTime(95,t+1.1); } } }
  }
}

/* ---------- adaptive music: Heath's "Bravequest Theme" ----------
   Measured from the Suno stems (see the music agent's report):
   6/8 at 147.7 pulses/min (dotted-quarter = 73.8), bar = 2.4374 s, D minor.
   The game loop is song bars 9–40 (32 bars, 23.271–101.267 s of the song):
     verse  Dm | Am | Bb C | F | Gm | Dm | Bb | A   (x2, the 2nd ends Gm | Dm/C | C | Dm)
     lift   Bb | C | Dm | Dm | Bb | C | F | C/E
     chorus Bb | C | Am | Dm C | Gm | Gm | A | A   (half cadence back to the verse)
   Leitmotif (woodwind+brass theme, bars 9–10): D – E – F – E – C
     (dotted-quarter, eighth, quarter | quarter, dotted-half), answered by D – C – A.
   Chorus hook (vocals) restates it an octave up: D E~ C E F E C D~.            */
const PULSE=77.99630/32/6, BAR=PULSE*6, BEAT=PULSE*3;            // BEAT = dotted quarter
const REC={ files:['core','rhythm','power','title'], loopStart:.5, loopEnd:78.49630, titleLoopStart:.5, titleLoopEnd:22.55837, rawLen:78.99630 };
const CH={ Dm:{r:38,n:[62,65,69]}, Am:{r:45,n:[60,64,69]}, Bb:{r:34,n:[62,65,70]}, C:{r:36,n:[60,64,67]}, F:{r:41,n:[60,65,69]},
  Gm:{r:43,n:[62,67,70]}, A:{r:45,n:[61,64,69]}, CE:{r:40,n:[60,64,67]}, Dc:{r:36,n:[62,65,69]},
  D:{r:38,n:[62,66,69]}, G:{r:43,n:[62,67,71]}, Bm:{r:47,n:[62,66,71]}, Eb:{r:39,n:[63,67,70]}, Cs:{r:37,n:[61,64,67]} };
// one entry per bar; a pair = two chords, half a bar each
const CHART=['Dm','Am',['Bb','C'],'F','Gm','Dm','Bb','A',  'Dm','Am',['Bb','C'],'F','Gm','Dc','C','Dm',
             'Bb','C','Dm','Dm','Bb','C','F','CE',          'Bb','C','Am',['Dm','C'],'Gm','Gm','A','A'];
const CURED_MAP={Dm:'D',Am:'A',Bb:'G',C:'A',F:'D',Gm:'G',A:'A',CE:'A',Dc:'D'};
const BOSS_CHART=['Dm','Eb','Dm','Cs'];
/* The cave recording: "Bravequest Dungeon Theme" (Suno cover, D minor, 6/8, ~148–150 pulses/min with
   Suno's drift and phrase-end ritards). Song: intro 0–23 s (keys, guitar, light percussion) | verse with a
   wordless hummed lead 24–68 | build 69–100 (hum swells 84–96) | instrumental verse 101–121 (synth-led)
   | verse 2 122–142 (strings, hum, choir from 132) | choir chorus 142–181 | breakdown 181–196 |
   instrumental 197–220 | outro. Drums are near-silent throughout; percussion is light.
   The loop is song 103.85–181.23 s: 32 bars (instrumental verse, verse 2, choir chorus), warped bar by
   bar onto the island grid (BAR above), so it shares loopStart/loopEnd with the island files and
   plays in lock-step with them. Groups: core = strings, bass, keys, woodwinds, choir (lead + backing
   "vocals" are a wordless hum/choir: no consonants); rhythm = percussion, drums, guitar; power = synth, other. */
const CAVE_FILES={ccore:'cave-core',crhythm:'cave-rhythm',cpower:'cave-power'}, CAVE_KEYS=Object.keys(CAVE_FILES);
const CAVE_CHART=['Dm','Am','Bb','F','Gm','Dm','Bb','A',  'Dm','Am','Bb','F','Gm','Dm','C','C',
                  'F','C','Dm','Am','Bb','F','Gm','C',    'F','C','Dm','Am','Bb','F','C','C'];
const chordAt=(i,half,cured)=>{ let c=CHART[((i%32)+32)%32]; if(Array.isArray(c))c=c[half?1:0]; return CH[cured?CURED_MAP[c]:c]; };
const toMajor=m=>{ const pc=((m%12)+12)%12; return m+(pc===5||pc===0||pc===10?1:0); };  // F→F#, C→C#, Bb→B (D major)
// [midi, pulse offset, length in pulses]
const MOTIF=[[62,0,3],[64,3,1],[65,4,2],[64,6,2],[60,8,4]];
const MOTIF_ANSWER=[[62,12,3],[60,15,1],[57,18,6]];
const MOTIF_CURED=[[62,0,3],[64,3,1],[66,4,2],[64,6,2],[69,8,4]];   // brightened: D E F# E A
const THEME=MOTIF.concat(MOTIF_ANSWER);                                 // loop bars 0–3 (and 8–11)
const HOOK=[[74,4,2],[76,6,6],[72,12,2],[76,14,2],[72,16,2],[77,18,2],[76,20,2],[72,23,1],[74,24,12]]; // from loop bar 24, pulse-relative
const SCALE_MIN=[74,76,77,79,81,82,84,86], SCALE_MAJ=[74,76,78,79,81,83,85,86];
const I={
  musicBox(dest,t,m,g){ const f=midi(m), p=ctx.createStereoPanner?ctx.createStereoPanner():null; let out=dest; if(p){p.pan.value=(Math.random()-.5)*.6;p.connect(dest);out=p;}
    osc('sine',f,t,t+2.2,envGain(out,t,.004,g,0,1.9)); osc('sine',f*3,t,t+.9,envGain(out,t,.002,g*.18,0,.7)); osc('triangle',f*2,t,t+1.2,envGain(out,t,.003,g*.12,0,1)); },
  harp(dest,t,m,g){ const f=midi(m); const lp=filt('lowpass',5000,1,envGain(dest,t,.004,g,0,1.6)); lp.frequency.setValueAtTime(5200,t); lp.frequency.exponentialRampToValueAtTime(700,t+.5); osc('triangle',f,t,t+1.8,lp); osc('sine',f*2,t,t+.8,envGain(dest,t,.003,g*.2,0,.5)); },
  pad(dest,t,notes,dur,g,cut){ const lp=filt('lowpass',cut||900,.8,envGain(dest,t,Math.min(1.1,dur*.4),g,Math.max(0,dur-1.1),1.6));
    for(const m of notes){ osc('sawtooth',midi(m),t,t+dur+1.8,lp); osc('sawtooth',midi(m)*1.0045,t,t+dur+1.8,lp); } },
  bass(dest,t,m,dur,g){ const lp=filt('lowpass',300,1,envGain(dest,t,.3,g,dur*.6,dur*.5)); osc('triangle',midi(m),t,t+dur+.2,lp); osc('sine',midi(m)/2,t,t+dur+.2,lp); },
  cello(dest,t,m,dur,g){ const lp=filt('lowpass',950,1.2,envGain(dest,t,.07,g,Math.max(0,dur-.15),.22)); const s=osc('sawtooth',midi(m),t,t+dur+.4,lp);
    const v=ctx.createGain(); v.gain.value=midi(m)*.006; osc('sine',5.4,t,t+dur+.4,v); v.connect(s.frequency); },
  horn(dest,t,m,dur,g){ const lp=filt('lowpass',1400,.9,envGain(dest,t,.06,g,Math.max(0,dur-.1),.35)); lp.frequency.setValueAtTime(500,t); lp.frequency.linearRampToValueAtTime(1500,t+.12);
    osc('sawtooth',midi(m),t,t+dur+.5,lp); osc('sawtooth',midi(m)*1.004,t,t+dur+.5,lp); osc('triangle',midi(m)/2,t,t+dur+.5,lp); },
  drum(dest,t,g,f0){ const s=osc('sine',f0||105,t,t+.5,envGain(dest,t,.002,g,0,.42)); s.frequency.exponentialRampToValueAtTime((f0||105)*.38,t+.22);
    noise(t,.06,filt('lowpass',900,.7,envGain(dest,t,.001,g*.35,0,.06))); },
  subBass(dest,t,m,dur,g){ const f=midi(m), lp=filt('lowpass',700,2.5,envGain(dest,t,.01,g,dur*.5,dur*.6+.15));
    lp.frequency.setValueAtTime(700,t); lp.frequency.exponentialRampToValueAtTime(150,t+dur);
    osc('sawtooth',f,t,t+dur+.4,lp); osc('square',f*.5,t,t+dur+.4,filt('lowpass',160,1,envGain(dest,t,.01,g*.6,dur*.5,dur*.6+.15))); },
  tap(dest,t,g){ noise(t,.05,filt('bandpass',3200,1.5,envGain(dest,t,.001,g,0,.05))); },
  choir(dest,t,notes,dur,g){ const out=envGain(dest,t,1.4,g,Math.max(0,dur-1.4),1.8);
    for(const m of notes){ const s=osc('sawtooth',midi(m),t,t+dur+2,null); s.connect(filt('bandpass',780,6,out)); s.connect(filt('bandpass',1150,8,out));
      const v=ctx.createGain(); v.gain.value=midi(m)*.004; osc('sine',4.6+Math.random(),t,t+dur+2,v); v.connect(s.frequency); } }
};
/** play a phrase [[midi,pulse,len]…] on an instrument, `unit` seconds per pulse */
function phrase(inst,dest,t,notes,o={}){ const u=o.unit||PULSE, tr=o.tr||0, g=o.g||.12;
  for(const [m,p,len] of notes){ const mm=(o.major?toMajor(m):m)+tr, tt=t+p*u;
    if(inst==='cello'||inst==='horn')I[inst](dest,tt,mm,len*u*.92,g); else I[inst](dest,tt,mm,g); } }

/* ---- the recording: synced looping stem groups ---- */
const rec={ fetched:{}, bufs:{}, nodes:{}, w:{}, loaded:false, failed:false, playing:false, start:0, titleStart:0, override:null, state:'', error:null, offset:0 };
for(const k of REC.files)rec.w[k]=0;
// fetch as soon as the page loads; decoding waits for the AudioContext (first click/key)
const recFetch={};
for(const k of REC.files){
  try{ recFetch[k]=fetch('audio/bq-'+k+'.mp3').then(r=>{ if(!r.ok)throw new Error('HTTP '+r.status); return r.arrayBuffer(); }); }
  catch(e){ recFetch[k]=Promise.reject(e); }
  recFetch[k].catch(()=>{});
}
// the cave recording: fetched only on the first cave visit (or once the core loop is on), so the title/island load isn't slowed
const caveRec={ requested:false, fetch:{}, decoding:false, loaded:false, failed:false, error:null, offset:0, playing:false };
for(const k of CAVE_KEYS)rec.w[k]=0;
function requestCave(){
  if(caveRec.requested)return; caveRec.requested=true;
  for(const k of CAVE_KEYS){
    try{ caveRec.fetch[k]=fetch('audio/bq-'+CAVE_FILES[k]+'.mp3').then(r=>{ if(!r.ok)throw new Error('HTTP '+r.status); return r.arrayBuffer(); }); }
    catch(e){ caveRec.fetch[k]=Promise.reject(e); }
    caveRec.fetch[k].catch(()=>{});
  }
}
function decodeCave(){
  if(caveRec.decoding||!ctx||!caveRec.requested)return; caveRec.decoding=true;
  Promise.all(CAVE_KEYS.map(k=>caveRec.fetch[k].then(decode).then(b=>{rec.bufs[k]=b;})))
    .then(()=>{ caveRec.loaded=true; const extra=rec.bufs.ccore.duration-REC.rawLen; caveRec.offset=(extra>0&&extra<.08)?extra:0;
      if(rec.playing)startCave(ctx.currentTime+.1); })
    .catch(e=>{ caveRec.failed=true; caveRec.error=String(e&&e.message||e); console.warn('cave music unavailable, using the island stems:',caveRec.error); });
}
/** start the cave groups phase-locked to the island groups (same loop length and bar grid) */
function startCave(when){
  if(!caveRec.loaded||!rec.playing)return;
  const len=REC.loopEnd-REC.loopStart, pos=(((when-rec.start)%len)+len)%len;
  for(const k of CAVE_KEYS){ const n=rec.nodes[k]; if(n.src){ try{n.src.stop(when);}catch(_){} }
    n.src=newSrc(k,REC.loopStart,REC.loopEnd,caveRec.offset); n.src.start(when,REC.loopStart+pos+caveRec.offset); }
  caveRec.playing=true;
}
const caveLive=()=>caveRec.playing;
/* The boss recording: "Bravequest Boss Battle Theme" (Suno, 9 stems summed; ~152 bpm, its own grid).
   One file: the fight opens at 0 s (its opening hit), then loops 64.69–147.54 s (208 beats); the seam
   has a 0.18 s crossfade baked in. Fetched once the island stems are decoded, so it never slows the title. */
const BOSS={loopStart:64.69079, loopEnd:147.53959, rawLen:147.93958, gain:1.4, fadeOut:3.5};
const bossRec={ requested:false, fetch:null, decoding:false, buf:null, failed:false, error:null, offset:0, src:null, w:0, stopAt:0, starts:0 };
const BOSS_STATES={boss:1,caveBoss:1};
function requestBoss(){
  if(bossRec.requested)return; bossRec.requested=true;
  try{ bossRec.fetch=fetch('audio/bq-boss.mp3').then(r=>{ if(!r.ok)throw new Error('HTTP '+r.status); return r.arrayBuffer(); }); }
  catch(e){ bossRec.fetch=Promise.reject(e); }
  bossRec.fetch.catch(()=>{});
}
function decodeBoss(){
  if(bossRec.decoding||!ctx||!bossRec.requested)return; bossRec.decoding=true;
  bossRec.fetch.then(decode).then(b=>{ bossRec.buf=b; const extra=b.duration-BOSS.rawLen; bossRec.offset=(extra>0&&extra<.08)?extra:0; })
    .catch(e=>{ bossRec.failed=true; bossRec.error=String(e&&e.message||e); console.warn('boss music unavailable, using the theme:',bossRec.error); });
}
const bossReady=()=>!!bossRec.buf;
/** the boss song is (or is fading) in: its own clock, so the theme and synth accents stand aside */
const bossLive=()=>!!bossRec.src;
function startBoss(when){
  if(!bossRec.buf||bossRec.src)return;
  const s=ctx.createBufferSource(); s.buffer=bossRec.buf; s.loop=true; s.loopStart=BOSS.loopStart+bossRec.offset; s.loopEnd=BOSS.loopEnd+bossRec.offset;
  s.connect(rec.nodes.boss.gain); s.start(when,bossRec.offset); bossRec.src=s; bossRec.stopAt=0; bossRec.starts++;
}
function stopBoss(){ if(!bossRec.src)return; try{bossRec.src.stop();}catch(_){} try{bossRec.src.disconnect();}catch(_){} bossRec.src=null; bossRec.stopAt=0; }
let recBus, coreLP, coreWarm, recCaveLP, caveCoreLP;
function decode(ab){ return new Promise((res,rej)=>{ try{ const p=ctx.decodeAudioData(ab,res,rej); if(p&&p.then)p.then(res,rej); }catch(e){rej(e);} }); }
function buildRecording(){
  recBus=ctx.createGain(); recBus.gain.value=.85;
  // cave: everything recorded passes a gentle low-pass (open on the island), and the core also feeds the cave reverb
  recCaveLP=ctx.createBiquadFilter(); recCaveLP.type='lowpass'; recCaveLP.frequency.value=20000; recCaveLP.Q.value=.5; recBus.connect(recCaveLP); recCaveLP.connect(musicBus);
  coreWarm=ctx.createBiquadFilter(); coreWarm.type='lowshelf'; coreWarm.frequency.value=260; coreWarm.gain.value=0; coreWarm.connect(recBus);
  if(caveCoreSend)coreWarm.connect(caveCoreSend);
  coreLP=ctx.createBiquadFilter(); coreLP.type='lowpass'; coreLP.frequency.value=20000; coreLP.Q.value=.6; coreLP.connect(coreWarm);
  for(const k of REC.files){ const g=ctx.createGain(); g.gain.value=0; g.connect(k==='core'?coreLP:recBus); rec.nodes[k]={gain:g,src:null}; }
  // cave groups: the cave core has its own low-pass and feeds the cave reverb; rhythm and power go straight to the bus
  caveCoreLP=ctx.createBiquadFilter(); caveCoreLP.type='lowpass'; caveCoreLP.frequency.value=2600; caveCoreLP.Q.value=.5; caveCoreLP.connect(recBus);
  if(caveCoreSend)caveCoreLP.connect(caveCoreSend);
  for(const k of CAVE_KEYS){ const g=ctx.createGain(); g.gain.value=0; g.connect(k==='ccore'?caveCoreLP:recBus); rec.nodes[k]={gain:g,src:null}; }
  { const g=ctx.createGain(); g.gain.value=0; g.connect(recBus); rec.nodes.boss={gain:g,src:null}; }
  const want=['core','rhythm','power'];
  Promise.all(want.map(k=>recFetch[k].then(decode).then(b=>{rec.bufs[k]=b;})))
    .then(()=>{ rec.loaded=true;
      // Some decoders keep the mp3 encoder delay: the extra length is all lead-in, so shift the grid by it.
      const extra=rec.bufs.core.duration-REC.rawLen; rec.offset=(extra>0&&extra<.08)?extra:0;
      startStems(ctx.currentTime+.08); requestBoss(); })
    .catch(e=>{ rec.failed=true; rec.error=String(e&&e.message||e); console.warn('music stems unavailable, using generative score:',rec.error); });
  recFetch.title.then(decode).then(b=>{ rec.bufs.title=b; startTitle(ctx.currentTime+.05); }).catch(()=>{});
}
function newSrc(k,ls,le,off){ const o=off==null?rec.offset:off, s=ctx.createBufferSource(); s.buffer=rec.bufs[k]; s.loop=true; s.loopStart=ls+o; s.loopEnd=le+o; s.connect(rec.nodes[k].gain); return s; }
/** (re)start the three groups together, from the loop start (song bar 9 = verse downbeat) at time `when` */
function startStems(when){
  for(const k of ['core','rhythm','power']){ const n=rec.nodes[k]; if(n.src){ try{n.src.stop(when);}catch(_){} }
    n.src=newSrc(k,REC.loopStart,REC.loopEnd); n.src.start(when,REC.loopStart+rec.offset); }
  rec.start=when; rec.playing=true; aligned=false;
  if(caveRec.loaded)startCave(when);
}
function startTitle(when){ const n=rec.nodes.title; if(n.src)return; n.src=newSrc('title',REC.titleLoopStart,REC.titleLoopEnd); n.src.start(when,REC.titleLoopStart+rec.offset); rec.titleStart=when; }
/** time of the next grid point (unit = PULSE, BEAT or BAR) on the recording's beat grid */
function nextGrid(t,unit){ const z=rec.playing?rec.start:0, n=Math.ceil((t-z-.01)/unit); return z+n*unit; }
const onGrid=(t,unit)=>rec.playing?nextGrid(t+.03,unit||PULSE):t;
/** brief dip of the recording under a big stinger */
function recDip(t,depth,hold){ if(!recBus)return; const g=recBus.gain; g.cancelScheduledValues(t); g.setValueAtTime(g.value,t); g.linearRampToValueAtTime(.85*depth,t+.6); g.setValueAtTime(.85*depth,t+.6+hold); g.linearRampToValueAtTime(.85,t+.6+hold+2.5); }

/* ---- game state → music state ---- */
const STATES=['title','explore','forest','tower','combat','boss','cured','ending','dead','silent','caveDark','caveLit','caveCombat','caveBoss','caveResolve','caveHold','wistful'];
// (playtest 2026-11-09: in the Vigil the rooms are stacked, so a hound on the floor below kept the battle music on;
//  only count what's on your own level)
function threatNear(P){ if(G.monsters&&G.monsters.list) for(const m of G.monsters.list){
    if(!m.alive||m.dying||m.state==='dying'||m.state==='idle'||m.state==='return')continue;
    if(Math.abs(m.pos.y-P.pos.y)>4)continue;
    if(Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z)<30)return 1; } return 0; }
function musicState(mode){
  if(rec.override)return {s:rec.override,base:rec.override};
  if(mode==='title')return {s:'title'}; if(mode==='ending')return {s:'ending'}; if(mode==='dead')return {s:'dead'};
  const P=G.player, lh=G.world.lighthouse;
  // the Undercroft: the dungeon recording like the cave (dark / lit / combat); the Tithe-Keeper fight sets the 'boss' override
  if(uc.inside&&!cv.inside){ const base=uc.lit?'caveLit':'caveDark'; return {s:threatNear(P)?'caveCombat':base,base}; }
  // the Vigil: the same dungeon recording (dark / lit / combat); the Answer sets the 'boss' override
  if(tp.inside&&!cv.inside&&!uc.inside){ const base=tp.lit?'caveLit':'caveDark'; return {s:threatNear(P)?'caveCombat':base,base}; }
  // the cave: near-silence in the dark, a music box where it's lit, the full theme only for the Undertow
  if(cv.inside){ const T=ctx.currentTime;
    if(cv.boss)return {s:'caveBoss'};
    if(T<cv.resolveUntil)return {s:'caveResolve'};
    if(T<cv.holdUntil)return {s:'caveHold'};
    const base=cv.lit?'caveLit':'caveDark';
    return {s:threatNear(P)?'caveCombat':base,base}; }
  const inBody=lh&&lh.inBody?lh.inBody(P.pos):false;
  const forest=G.world.inForest?G.world.inForest(P.pos.x):P.pos.x<-70;
  const boss=G.monsters&&G.monsters.boss;
  if(boss&&boss.alive!==false&&boss.state!=='dying')return {s:'boss'};
  let threat=0;
  if(G.monsters&&G.monsters.list) for(const m of G.monsters.list){
    if(!m.alive||m.state==='dying'||m.state==='idle'||m.state==='return')continue;
    if(Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z)<30)threat=1; }
  const base=(inBody&&!curedFlag)?'tower':forest?'forest':curedFlag?'cured':'explore';
  return {s:threat?'combat':base,base};
}
// recording mix per state: group gains, core low-pass (Hz), core warmth (dB low shelf)
const MIX={
  title:  {title:.95, core:0,   rhythm:0,   power:0,   lp:20000, warm:0},
  // the opening cut scene (onboarding.js, override 'wistful'): the title's calm excerpt alone, a little under its title level
  wistful:{title:.6,  core:0,   rhythm:0,   power:0,   lp:20000, warm:0},
  explore:{title:0,   core:.85, rhythm:0,   power:.28, lp:20000, warm:0},
  cured:  {title:0,   core:1,   rhythm:.4,  power:.55, lp:20000, warm:3.5},
  forest: {title:0,   core:.62, rhythm:0,   power:0,   lp:950,   warm:0},
  tower:  {title:0,   core:.22, rhythm:0,   power:0,   lp:420,   warm:0},
  combat: {title:0,   core:1,   rhythm:1.6, power:.9,  lp:20000, warm:0},
  boss:   {title:0,   core:1,   rhythm:2.3, power:1.25,lp:20000, warm:1.5},
  ending: {title:0,   core:1,   rhythm:.5,  power:.7,  lp:20000, warm:3.5},
  dead:   {title:0,   core:0,   rhythm:0,   power:0,   lp:20000, warm:0},
  // cave (the whole recording also passes recCaveLP, and the core feeds the cave reverb)
  caveDark:   {title:0, core:.05, rhythm:0,   power:0,   lp:240,   warm:0},
  caveLit:    {title:0, core:.26, rhythm:0,   power:0,   lp:520,   warm:2},
  caveCombat: {title:0, core:.42, rhythm:.55, power:0,   lp:1300,  warm:0},
  caveBoss:   {title:0, core:1,   rhythm:2.2, power:1.3, lp:20000, warm:1.5},
  caveResolve:{title:0, core:.3,  rhythm:0,   power:.2,  lp:2400,  warm:3.5},
  caveHold:   {title:0, core:.06, rhythm:0,   power:0,   lp:300,   warm:0},
  silent: {title:0,   core:0,   rhythm:0,   power:0,   lp:20000, warm:0}
};
// once the dungeon recording plays, the everyday cave states use it instead of the island stems
// (clp = cave-core low-pass, Hz). The Undertow fight, its D-major resolution and the Wound hold stay on the
// island stems: the dungeon song has no real drums, and the island theme returning in full is the payoff.
const CAVE_MIX={
  caveDark:   {title:0, core:0, rhythm:0, power:0, lp:20000, warm:0, ccore:.13, crhythm:0,   cpower:0,   clp:300},
  caveLit:    {title:0, core:0, rhythm:0, power:0, lp:20000, warm:0, ccore:.42, crhythm:0,   cpower:.25, clp:2600},
  caveCombat: {title:0, core:0, rhythm:0, power:0, lp:20000, warm:0, ccore:.6,  crhythm:2.4, cpower:.9,  clp:9000}
};
function mixFor(s){ return (caveLive()&&CAVE_MIX[s])||MIX[s]||MIX.explore; }
// generative layers: full score when there is no recording, accents on top of it otherwise
function synthWeights(st,mode){
  const W={title:0,explore:0,forest:0,tower:0,combat:0,boss:0,cave:0,caveDark:0,caveBoss:0}, live=rec.playing, s=st.s, base=st.base||s;
  if(s==='dead'||s==='silent')return W;
  // stems still decoding (normally < 1 s): hold the fallback score back so it doesn't start then vanish
  if(!live&&!rec.failed&&ctx.currentTime-unlockedAt<6&&s!=='tower')return W;
  if(BOSS_STATES[s]&&bossReady())return W;          // the boss song carries the whole fight
  if(s==='caveBoss'){ W.caveBoss=1; W.boss=live?.35:1; return W; }
  if(s==='caveResolve'||s==='caveHold')return W;
  if(s==='caveLit'){ W.cave=1; return W; }
  if(s==='caveDark'){ W.caveDark=1; return W; }
  // (the dungeon song's own percussion is light and drops out under its choir, so the synth frame drum carries more of it)
  if(s==='caveCombat'){ W.combat=live?(caveLive()?.5:.3):.8; if(base==='caveLit')W.cave=.5; else W.caveDark=.6; return W; }
  if(s==='title'||s==='wistful'){ W.title=(live||rec.bufs.title)?0:(s==='wistful'?.7:1); return W; }
  if(s==='ending'){ W.title=live?0:.9; return W; }
  if(s==='boss'){ W.boss=live?.55:1; W.explore=live?0:.25; return W; }
  const L={tower:1,forest:live?.55:1,explore:live?.5:1,cured:live?.5:1};
  if(base==='tower')W.tower=L.tower; else if(base==='forest')W.forest=L.forest; else W.explore=L[base]||L.explore;
  if(s==='combat'){ W.combat=live?.45:1; W.explore*=.5; W.forest*=.5; W.tower*=.4; }
  return W;
}

let bar=0, nextBar=0, musicStarted=false, curedFlag=false, aligned=false, motifCount=0;
function scheduleBar(t){
  const w=k=>layers[k].w>0.02, d=k=>layers[k].gain, live=rec.playing;
  const i=((bar%32)+32)%32, caveSong=caveLive()&&!!CAVE_MIX[rec.state];   // accents follow the dungeon song's chords while it plays
  const c=caveSong?CH[CAVE_CHART[i]]:chordAt(i,0,curedFlag&&!live), c2=caveSong?c:chordAt(i,1,curedFlag&&!live), split=c!==c2;
  const maj=curedFlag&&!live, scale=maj?SCALE_MAJ:SCALE_MIN, motif=maj?MOTIF_CURED:MOTIF;
  const chordTone=k=>c.n[k%3]+12*((k/3)|0);
  // title (fallback only): the theme on music box over a gentle pad
  if(w('title')){ I.pad(d('title'),t,c.n,BAR,.05,700);
    if(i%8<4){ if(i%8===0)phrase('musicBox',d('title'),t,THEME,{tr:12,g:.15,major:maj}); }
    else for(let k=0;k<3;k++)I.musicBox(d('title'),t+k*2*PULSE,scale[(Math.random()*scale.length)|0],.08); }
  // explore
  if(w('explore')){
    if(!live){ I.pad(d('explore'),t,split?c.n:c.n,split?BAR/2:BAR,.045,850); if(split)I.pad(d('explore'),t+BAR/2,c2.n,BAR/2,.045,850);
      I.bass(d('explore'),t,c.r+12,split?BAR/2:BAR,.08); if(split)I.bass(d('explore'),t+BAR/2,c2.r+12,BAR/2,.08);
      if(i===0||i===8) phrase('musicBox',d('explore'),t,THEME,{tr:12,g:.14,major:maj});
      else if(i===24) phrase('musicBox',d('explore'),t,HOOK,{g:.12,major:maj});
      else if(i<24&&!(i>0&&i<4)&&!(i>8&&i<12)) for(let k=0;k<6;k++) if(Math.random()<.3) I.musicBox(d('explore'),t+k*PULSE,(maj?toMajor(scale[(Math.random()*6)|0]):scale[(Math.random()*6)|0]),.07+Math.random()*.04); }
    else{ // accents on Heath's grid: the leitmotif echoed an octave up where the melody rests, plus chord-tone glints
      if(i===5||i===13) phrase('musicBox',d('explore'),t,MOTIF,{tr:12,g:.075});
      else if(i>=16&&i<24) for(let k=0;k<6;k++) if(Math.random()<.16) I.musicBox(d('explore'),t+k*PULSE,chordTone(3+(Math.random()*3|0))+12,.045); }
  }
  // forest: darker, low harp; motif an octave down
  if(w('forest')){
    if(!live){ I.pad(d('forest'),t,c.n.map(m=>m-12),BAR,.05,520); I.bass(d('forest'),t,c.r,BAR,.09); }
    I.harp(d('forest'),t,c.r+12,live?.06:.12); I.harp(d('forest'),t+3*PULSE,(split?c2:c).n[0]-12,live?.05:.09);
    if(i%8===(live?5:2)) phrase('harp',d('forest'),t,MOTIF,{tr:-12+(live?12:0),g:live?.07:.12,major:maj});
    else if(Math.random()<.4) I.harp(d('forest'),t+((Math.random()*6)|0)*PULSE,c.n[(Math.random()*3)|0],.06); }
  // tower: heartbeat on the dotted-quarter beat, the motif as a far-off glimmer
  if(w('tower')){ for(const b of [0,3]){ I.drum(d('tower'),t+b*PULSE,.22,62); I.drum(d('tower'),t+b*PULSE+.24,.15,56); }
    if(i%8===4) phrase('musicBox',d('tower'),t,MOTIF.slice(0,3),{tr:24,g:.04});
    else if(Math.random()<.4) I.musicBox(d('tower'),t+((Math.random()*6)|0)*PULSE,[86,89,93][(Math.random()*3)|0],.045); }
  // combat: 6/8 frame-drum pattern (+ cello ostinato on the chart's roots when there is no recording)
  if(w('combat')){
    [[0,.34],[2,.18],[3,.3],[4,.14],[5,.2]].forEach(([p,g])=>I.drum(d('combat'),t+p*PULSE,g,95));
    for(let k=0;k<12;k++)I.tap(d('combat'),t+k*PULSE/2,k%2?.04:.07);
    if(!live) for(let k=0;k<6;k++){ const cc=k<3?c:c2; I.cello(d('combat'),t+k*PULSE,(k===5?cc.r+19:cc.r+12),PULSE*.9,.07); } }
  // boss: heavy drums; in the fallback also choir, dark chart and the motif on low horns
  if(w('boss')){ const b=CH[BOSS_CHART[bar%4]];
    for(let k=0;k<2;k++){ I.drum(d('boss'),t+k*BEAT,.42,72); I.drum(d('boss'),t+k*BEAT+2*PULSE,.24,88); }
    for(let k=0;k<12;k++)I.tap(d('boss'),t+k*PULSE/2,(k%3===0)?.07:.035);
    if(!live){ I.choir(d('boss'),t,b.n.map(m=>m-12),BAR,.05);
      for(let k=0;k<6;k++)I.cello(d('boss'),t+k*PULSE,[b.r+12,b.r+13,b.r+12,b.r+11,b.r+12,b.r+13][k],PULSE*.9,.08);
      if(bar%8===0)phrase('horn',d('boss'),t,MOTIF,{tr:-12,g:.06}); } }
  // cave, lit room: sparse music-box leitmotif where the recording's melody rests, a stray chord tone otherwise
  if(w('cave')){ const g=live?.06:.09;
    if(!live&&i%4===0)I.pad(d('cave'),t,c.n.map(m=>m-12),BAR*4,.025,520);
    // dungeon song: the motif over its instrumental verse (bar 5) and the answer as verse 2 opens (bar 8);
    // under the choir (bars 12–31) only a stray chord tone now and then
    if(caveSong){ if(i===5) phrase('musicBox',d('cave'),t,MOTIF,{tr:12,g});
      else if(i===8) phrase('musicBox',d('cave'),t,MOTIF_ANSWER.map(([m,p,l])=>[m,p-12,l]),{tr:12,g:g*.8});
      else if(Math.random()<(i>=12?.14:.22)) I.musicBox(d('cave'),t+((Math.random()*6)|0)*PULSE,chordTone(3+(Math.random()*3|0))+12,g*.55); }
    else if(i%8===5) phrase('musicBox',d('cave'),t,MOTIF,{tr:12,g});
    else if(i%16===13) phrase('musicBox',d('cave'),t,MOTIF_ANSWER.map(([m,p,l])=>[m,p-12,l]),{tr:12,g:g*.8});
    else if(Math.random()<.22) I.musicBox(d('cave'),t+((Math.random()*6)|0)*PULSE,chordTone(3+(Math.random()*3|0))+12,g*.55); }
  // cave, dark room: a slow heartbeat on the dotted-quarter beat and almost nothing else
  if(w('caveDark')){ for(const b of [0,3]){ I.drum(d('caveDark'),t+b*PULSE,.2,52); I.drum(d('caveDark'),t+b*PULSE+.26,.12,47); }
    if(Math.random()<.08) I.musicBox(d('caveDark'),t+((Math.random()*6)|0)*PULSE,[86,89,93][(Math.random()*3)|0],.018); }
  // the Undertow: a deep D-minor bass ostinato on the chart roots (dark boss chart without the recording)
  if(w('caveBoss')){ const c1=live?c:CH[BOSS_CHART[bar%4]], cB=live?c2:c1;
    for(const [p,iv,l] of [[0,0,1.7],[2,0,.8],[3,7,.8],[4,0,.8],[5,12,.6]]) I.subBass(d('caveBoss'),t+p*PULSE,(p<3?c1:cB).r+iv,l*PULSE,.2); }
  bar++;
}
let lastMusicT=0;
function updateMusic(_dt,mode){
  const t=ctx.currentTime, dt=U.clamp(t-(lastMusicT||t),0,1); lastMusicT=t;   // fades follow the audio clock, not frame rate
  const st=musicState(mode), W=synthWeights(st,mode), paused=mode==='paused';
  rec.state=st.s;
  for(const k of LAYER_NAMES){ const L=layers[k]; const tw=W[k]*(paused?.5:1), up=tw>L.w;
    L.w=U.damp(L.w,tw,up?(k==='combat'||k==='boss'||k==='caveBoss'?3:.7):.6,dt);
    L.gain.gain.setTargetAtTime(L.w,t,.1); }
  // recording group gains
  // the dungeon recording: fetch on the first cave visit or once the core loop is on; decode once the island stems play
  if(!caveRec.requested&&(cv.inside||(G.loop&&G.loop.active)))requestCave();
  if(caveRec.requested&&!caveRec.decoding&&rec.loaded)decodeCave();
  if(bossRec.requested&&!bossRec.decoding&&rec.loaded)decodeBoss();
  // the boss song: from the top each fight; on leaving, it fades and stops, so the next fight starts fresh
  const inBoss=!!BOSS_STATES[st.s]&&bossReady();
  if(rec.nodes.boss){
    if(inBoss&&!bossRec.src)startBoss(t+.05);
    const tw=inBoss?BOSS.gain*(paused?.5:1):0;
    bossRec.w=U.damp(bossRec.w,tw,tw>bossRec.w?3:(st.s==='dead'?2:1.2),dt);
    rec.nodes.boss.gain.gain.setTargetAtTime(bossRec.w,t,.06);
    if(!inBoss&&bossRec.src){ if(!bossRec.stopAt)bossRec.stopAt=t+BOSS.fadeOut; else if(t>=bossRec.stopAt&&bossRec.w<.06)stopBoss(); }
    else bossRec.stopAt=0; }
  if(recBus){ const M=mixFor(st.s), have=rec.playing;
    for(const k of REC.files.concat(CAVE_KEYS)){ const n=rec.nodes[k]; if(!n)continue;
      let tw=(k==='title'?(rec.bufs.title?M.title:0):(have?(M[k]||0):0));
      if(k==='title'&&!rec.bufs.title)tw=0;
      if(st.s==='title'&&k==='core'&&!rec.bufs.title&&have)tw=.6;   // no title excerpt: gentle core instead
      if(paused)tw*=.5;
      if(inBoss)tw=0;
      const up=tw>rec.w[k], fast=st.s==='combat'||st.s==='boss'||st.s==='caveBoss'||st.s==='caveCombat';
      rec.w[k]=U.damp(rec.w[k],tw,up?(fast?2.2:.6):(inBoss?2.4:st.s==='dead'?1.2:st.s==='caveResolve'?1:.45),dt);
      n.gain.gain.setTargetAtTime(rec.w[k],t,.08); }
    coreLP.frequency.setTargetAtTime(M.lp,t,.8); coreWarm.gain.setTargetAtTime(M.warm,t,1.5);
    if(M.clp)caveCoreLP.frequency.setTargetAtTime(M.clp,t,.8); }
  // generative clock: locked to the recording's bar grid when it plays
  if(rec.playing&&!aligned){ const n=Math.ceil((t+.05-rec.start)/BAR); nextBar=rec.start+n*BAR; bar=n; aligned=true; musicStarted=true; }
  if(!musicStarted||nextBar<t-BAR){ musicStarted=true; if(rec.playing){aligned=false;return;} nextBar=t+.15; } // also recovers after the tab was hidden
  while(nextBar<t+.35){ scheduleBar(nextBar); nextBar+=BAR; }
}
function setOverride(name){ rec.override=(name&&STATES.indexOf(name)>=0)?name:null; return rec.override; }


/* ---------- recorded sound effects (sfx/*.mp3, made by Heath in Suno) ----------
   SFX_LIST holds file stems. Variants named <name>-2, <name>-3 … are grouped with <name>
   and picked at random. `peak` (s) = loudest moment, used to land cues on the beat they warn of.
   Every recorded sound has a synthesized fallback, so a missing file never goes silent.
   Loading is lazy, by area (SFX_PACKS, below the list): the `core` pack (Rowan, the lantern and lighthouse, the companions,
   the island's own creatures, the stings: anything that can play anywhere) is fetched at startup and never freed; each other
   pack (the Stag, the cave, the brinelings, the Undercroft, the temple, the north island, the finale) is fetched and decoded
   when the player is in or near its area (sfxWants(), polled twice a second from the audio system's update) and freed about
   90 s after it stops being wanted. Until a pack has loaded, its sounds play their synth fallback. `?sfx=all` loads every
   pack at startup and keeps it (the suites that assert on recordings use it).
   Adding a recording: add its stem here, and if its name doesn't already match a rule in SFX_PACKS, add the name or its
   prefix to the pack of the area where it plays (core when it can play anywhere). With ?debug a stem that matches no
   rule is reported once at startup (console.warn) and loads with core. */
const SFX_LIST={
  hollow_whispers_loop:{loop:true},
  hollow_notice:{peak:1.07},
  hollow_windup:{peak:1.79},
  hollow_claw:{peak:.6},
  'hollow_lunge-1':{peak:.6}, 'hollow_lunge-2':{peak:.53},   // grouped as hollow_lunge
  'hollow_hurt-1':{peak:.16}, 'hollow_hurt-2':{peak:.23},     // grouped as hollow_hurt
  // Shade Hound (cut from Heath's wolf takes, 2026-11-07): two of each where the pair would otherwise sound like copies
  'hound_notice-1':{peak:1.215}, 'hound_notice-2':{peak:1.905},   // howls
  'hound_growl-1':{peak:0.665}, 'hound_growl-2':{peak:0.175},       // circling back in
  'hound_windup-1':{peak:0.385}, 'hound_windup-2':{peak:0.575},   // crouch before the dash
  'hound_bite-1':{peak:0.275}, 'hound_bite-2':{peak:0.165},           // lunging snarl
  'hound_hurt-1':{peak:0.06}, 'hound_hurt-2':{peak:0.065},
  // the Hollow Stag (cut from Heath's boss takes, 2026-11-07)
  'stag_intro-1':{peak:1.825}, 'stag_intro-2':{peak:2.765},   // bellow as it rises from the ink
  'stag_summon':{peak:2.615},   // calling its hounds
  'stag_windup-1':{peak:0.455}, 'stag_windup-2':{peak:0.5}, 'stag_windup-3':{peak:0.335},   // snort before a charge, sweep or stomp
  'stag_hurt-1':{peak:0.37}, 'stag_hurt-2':{peak:0.39},   // grunt when struck
  'stag_sweep-1':{peak:0.205}, 'stag_sweep-2':{peak:0.085},   // antler sweep
  'stag_impact-1':{peak:0.365}, 'stag_impact-2':{peak:0.33}, 'stag_impact-3':{peak:0.38}, 'stag_impact-4':{peak:0.03},   // stomp landing / charge crash
  'stag_charge-1':{peak:0.57}, 'stag_charge-2':{peak:1.61},   // the charge
  'stag_death-1':{peak:0.765}, 'stag_death-2':{peak:1.52},   // death
  // magical reveal (the reward moment, a freed negative, the chest) and victory (bosses, a new heart)
  'reward_sting-1':{peak:0.04}, 'reward_sting-2':{peak:0.495}, 'reward_sting-3':{peak:0.275}, 'reward_sting-4':{peak:0.12},   // sparkling reveal
  'victory-1':{peak:1.085}, 'victory-2':{peak:2.105}, 'victory-3':{peak:2.175},   // orchestral victory
  hound_flee:{peak:0.195}, hound_death:{peak:0.525},
  // the Drowned (leveled from Heath's ElevenLabs take, 2026-12-04)
  drowned_windup:{peak:0.175},   // groan over the grab / lurch wind-up
  // Brinelings (ElevenLabs takes, cut and leveled 2026-12-04; played by caveMonster below)
  'brineling_chitter-1':{peak:0.095}, 'brineling_chitter-2':{peak:0.035}, 'brineling_chitter-3':{peak:0.035}, 'brineling_chitter-4':{peak:0.225},   // claws raised and rattling (wind-up), and now and then while it roams
  'brineling_scuttle-1':{peak:0.015}, 'brineling_scuttle-2':{peak:0.015}, 'brineling_scuttle-3':{peak:0.025}, 'brineling_scuttle-4':{peak:0.015},   // one leg tick per stretch of ground covered
  'brineling_snap-1':{peak:0.025}, 'brineling_snap-2':{peak:0.015},   // the claw snap
  'brineling_hurt-1':{peak:0.205}, 'brineling_hurt-2':{peak:0.255},   // squeal when struck
  'brineling_death-1':{peak:0.545}, 'brineling_death-2':{peak:0.195},   // crushed shell
  // the Nameless (ElevenLabs takes, 2026-12-04; namelessSnd)
  'nameless_murmur-1':{peak:0.175}, 'nameless_murmur-2':{peak:1.265},   // wordless murmur while one is near
  'nameless_grab-1':{peak:0.445}, 'nameless_grab-2':{peak:0.265},   // moan over the grab wind-up
  'nameless_hurt-1':{peak:0.085}, 'nameless_hurt-2':{peak:0.095},   // thump into cloth and paper
  'nameless_death-1':{peak:0.375}, 'nameless_death-2':{peak:0.555},   // a sigh as it goes
  // the Vigilants (ElevenLabs takes, 2026-12-04; vigilantSnd, and temple_boss.js for the burn)
  'vigilant_glance-1':{peak:0.025}, 'vigilant_glance-2':{peak:0.015},   // a blow skidding off the ink skin
  'vigilant_windup-1':{peak:0.125}, 'vigilant_windup-2':{peak:0.095},   // sleeves rising before the sweep
  'vigilant_hiss-1':{peak:0.275}, 'vigilant_hiss-2':{peak:0.325},   // it turns toward your light
  'vigilant_burn-1':{peak:0.695}, 'vigilant_burn-2':{peak:0.205},   // the ink skin charring away
  'vigilant_hurt-1':{peak:0.025}, 'vigilant_hurt-2':{peak:0.035},   // grunt when struck
  'vigilant_death-1':{peak:0.825}, 'vigilant_death-2':{peak:0.595},   // breath dissolving into fog
  // the Undertow (cave boss; ElevenLabs takes, cut and leveled 2026-12-04; cfx / undertowFx)
  'undertow_creak-1':{peak:0.925}, 'undertow_creak-2':{peak:1.035},   // its ropes straining, every second or two
  'undertow_death-1':{peak:2.675}, 'undertow_death-2':{peak:2.375},   // coming apart
  'undertow_grab-1':{peak:0.065}, 'undertow_grab-2':{peak:0.215},   // dragged under
  'undertow_hiss-1':{peak:0.385}, 'undertow_hiss-2':{peak:0.265},   // breath drawn before a strike
  'undertow_hurt-1':{peak:0.405}, 'undertow_hurt-2':{peak:0.395},   // struck
  'undertow_lash-1':{peak:0.035}, 'undertow_lash-2':{peak:0.015},   // the lash landing
  'undertow_surge-1':{peak:0.455}, 'undertow_surge-2':{peak:0.705},   // the water rising with it
  // the Tithe-Keeper (ElevenLabs takes; ufx)
  'crane_death-1':{peak:1.615}, 'crane_death-2':{peak:2.065},   // the pages settling
  'crane_pages-1':{peak:0.285}, 'crane_pages-2':{peak:0.275},   // the page storm
  'crane_quill-1':{peak:0.355}, 'crane_quill-2':{peak:0.015},   // the quill strike
  'crane_recite-1':{peak:0.235}, 'crane_recite-2':{peak:1.515},   // reciting names
  'crane_split-1':{peak:1.455}, 'crane_split-2':{peak:1.345},   // coming apart into the Borrowed
  // the Answer (ElevenLabs takes; tfx)
  'answer_glare-1':{peak:0.025}, 'answer_glare-2':{peak:0.095},   // the glare
  'answer_hands-1':{peak:0.145}, 'answer_hands-2':{peak:0.195},   // a hand of ink pushing up, or slamming
  'answer_rise-1':{peak:2.065}, 'answer_rise-2':{peak:1.665},   // it rises through the seam
  'seam_close-1':{peak:2.255}, 'seam_close-2':{peak:2.355},   // the seam grinding shut
  // the Gloaming (ElevenLabs takes; played from finale_boss.js)
  'gloaming_call-1':{peak:1.045}, 'gloaming_call-2':{peak:0.785},   // its call
  'gloaming_cut-1':{peak:0.525}, 'gloaming_cut-2':{peak:0.445},   // a tendril severed
  'gloaming_death-1':{peak:0.755}, 'gloaming_death-2':{peak:0.845},   // dissolving
  'gloaming_gutter-1':{peak:1.265}, 'gloaming_gutter-2':{peak:1.155},   // the lamp gutters
  'gloaming_hurt-1':{peak:0.075}, 'gloaming_hurt-2':{peak:0.015},   // struck while solid
  'gloaming_rise-1':{peak:0.925}, 'gloaming_rise-2':{peak:1.005},   // dragging itself up the cliff
  'gloaming_slam-1':{peak:0.015}, 'gloaming_slam-2':{peak:0.015},   // an arm coming down
  'gloaming_solid-1':{peak:0.305}, 'gloaming_solid-2':{peak:0.195},   // the beam makes it solid
  'gloaming_tendril-1':{peak:0.675}, 'gloaming_tendril-2':{peak:0.635},   // the tendrils reach for the tower
  'gloaming_whff-1':{peak:0.025}, 'gloaming_whff-2':{peak:0.035},   // a blow passing through fog
  'gloaming_wind-1':{peak:0.715}, 'gloaming_wind-2':{peak:0.715},   // the wind-up before a slam or sweep
  // the Wreck Giant (ElevenLabs takes; played from northfire.js)
  'giant_chain-1':{peak:0.135}, 'giant_chain-2':{peak:0.205},   // a cistern chain pulled
  'giant_crack-1':{peak:0.025}, 'giant_crack-2':{peak:0.025},   // the crust cracking as it goes down
  'giant_douse-1':{peak:0.025}, 'giant_douse-2':{peak:0.135},   // water on the fire
  'giant_roar-1':{peak:0.215}, 'giant_roar-2':{peak:0.075},   // its roar
  'giant_slam-1':{peak:0.045}, 'giant_slam-2':{peak:0.035},   // fist or thrown wreckage landing
  'giant_step-1':{peak:0.035}, 'giant_step-2':{peak:0.085},   // a footfall
  'giant_whoosh-1':{peak:0.025}, 'giant_whoosh-2':{peak:0.035},   // the sweep
  // the rest of the Drowned (ElevenLabs takes; played from northisle_foes.js, with drowned_windup above)
  'drowned_death-1':{peak:0.105}, 'drowned_death-2':{peak:0.095},   // folding into sand and weed
  'drowned_groan-1':{peak:0.315}, 'drowned_groan-2':{peak:0.175},   // now and then as one walks
  'drowned_hurt-1':{peak:0.055}, 'drowned_hurt-2':{peak:0.035},   // struck
  'drowned_lunge-1':{peak:0.035}, 'drowned_lunge-2':{peak:0.035},   // throwing itself forward
  'drowned_rise-1':{peak:1.015}, 'drowned_rise-2':{peak:2.105},   // the field coming up out of the sand
  'drowned_sink-1':{peak:1.595}, 'drowned_sink-2':{peak:1.395},   // going back under
  // Rowan (ElevenLabs takes, cut and leveled 2026-12-04; wire() and updatePlayerSounds)
  'staff_swing-1':{peak:0.045}, 'staff_swing-2':{peak:0.015},   // first and second swing
  'staff_heavy-1':{peak:0.075}, 'staff_heavy-2':{peak:0.055},   // the third swing
  'staff_spin-2':{peak:0.435},   // the spin
  'staff_bolt-1':{peak:0.015}, 'staff_bolt-2':{peak:0.025},   // casting the bolt (its chime stays synth)
  'staff_shove-1':{peak:0.015}, 'staff_shove-2':{peak:0.015},   // the shove
  'staff_hit-1':{peak:0.015}, 'staff_hit-2':{peak:0.015},   // a blow landing
  'bolt_hit-1':{peak:0.025}, 'bolt_hit-2':{peak:0.045},   // the bolt landing
  'rowan_hurt-1':{peak:0.025}, 'rowan_hurt-2':{peak:0.035},   // taking a hit
  'rowan_roll-1':{peak:0.045}, 'rowan_roll-2':{peak:0.045},   // the roll
  'rowan_jump-1':{peak:0.065}, 'rowan_jump-2':{peak:0.025},   // jumping
  'rowan_glide-1':{peak:0.105}, 'rowan_glide-2':{peak:0.155},   // the cloak opening
  'rowan_land-1':{peak:0.095}, 'rowan_land-2':{peak:0.175},   // landing from a fall
  // his footsteps, by surface (surfaceAt)
  'step_grass-1':{peak:0.105}, 'step_grass-2':{peak:0.115}, 'step_grass-3':{peak:0.055}, 'step_grass-4':{peak:0.115},   // footsteps
  'step_stone-1':{peak:0.025}, 'step_stone-2':{peak:0.025}, 'step_stone-3':{peak:0.025}, 'step_stone-4':{peak:0.025},
  'step_leaves-1':{peak:0.115}, 'step_leaves-2':{peak:0.195}, 'step_leaves-3':{peak:0.325}, 'step_leaves-4':{peak:0.085},
  'step_sand-1':{peak:0.035}, 'step_sand-2':{peak:0.045}, 'step_sand-3':{peak:0.025}, 'step_sand-4':{peak:0.045},
  'step_wetstone-1':{peak:0.025}, 'step_wetstone-2':{peak:0.015}, 'step_wetstone-3':{peak:0.015},
  'step_wade-1':{peak:0.115}, 'step_wade-2':{peak:0.045}, 'step_wade-3':{peak:0.095}, 'step_wade-4':{peak:0.035},
  // the Hollow's death, and the dungeons' one-shots (cfx / ufx / tfx)
  'hollow_death-1':{peak:0.585}, 'hollow_death-2':{peak:0.425},   // a Hollow dying
  'cave_drip-1':{peak:0.035}, 'cave_drip-2':{peak:0.045},   // drips
  'cave_boom-1':{peak:0.035}, 'cave_boom-2':{peak:0.075},   // a wave breaking far off in the cave
  'cave_raft_creak-1':{peak:0.755}, 'cave_raft_creak-2':{peak:0.785},   // the raft
  'cave_raft_knock-1':{peak:0.225}, 'cave_raft_knock-2':{peak:0.015},
  'cave_crate_knock-1':{peak:0.015}, 'cave_crate_knock-2':{peak:0.015},   // a floating crate bumping
  'cave_gust_warn-1':{peak:1.315}, 'cave_gust_warn-2':{peak:0.775},   // the blowhole building (started with peakAt = the lead)
  'cave_gust_burst-1':{peak:0.085}, 'cave_gust_burst-2':{peak:0.255},   // the blowhole bursting
  'cave_seal_open-1':{peak:1.875}, 'cave_seal_open-2':{peak:0.305},   // an ink seal boiling off
  'cave_jar_capture-1':{peak:0.635}, 'cave_jar_capture-2':{peak:0.365},   // moths into the jar
  'cave_jar_release-1':{peak:0.375},   // moths out of the jar
  'cave_enter-1':{peak:0.785}, 'cave_enter-2':{peak:1.115},   // into the cave
  'cave_exit-1':{peak:0.585}, 'cave_exit-2':{peak:0.865},   // out of it
  'uc_drip-1':{peak:0.035}, 'uc_drip-2':{peak:0.025},   // Undercroft drips
  'uc_enter-1':{peak:0.095}, 'uc_enter-2':{peak:0.105},   // the trapdoor
  'uc_hit-1':{peak:0.045}, 'uc_hit-2':{peak:0.035},   // a blow on the Tithe-Keeper
  'tp_drip-1':{peak:0.025}, 'tp_drip-2':{peak:0.025},   // temple drips
  'tp_hit-1':{peak:0.015}, 'tp_hit-2':{peak:0.055},   // a blow on the Answer
  // the companions (companions.js), potions (potions.js), the boat (boat.js) and the wreckers' stair (northcave.js)
  'ember_bark-1':{peak:0.075}, 'ember_bark-2':{peak:0.075},   // Ember's yip (heel)
  'ember_nip-1':{peak:0.045}, 'ember_nip-2':{peak:0.055},   // she nips a heel
  'ember_sniff-1':{peak:0.495}, 'ember_sniff-2':{peak:0.565},   // she sniffs at a gap
  'ember_scrabble-1':{peak:0.675}, 'ember_scrabble-2':{peak:0.815},   // she rummages inside it
  'corvin_caw-1':{peak:0.155}, 'corvin_caw-2':{peak:0.175},   // Corvin's caw
  'corvin_snip-1':{peak:0.025}, 'corvin_snip-2':{peak:0.025},   // he pecks through the twine
  'bundle_drop-1':{peak:0.035}, 'bundle_drop-2':{peak:0.045},   // the bundle lands
  'seachest_open-1':{peak:0.515}, 'seachest_open-2':{peak:0.445},   // Hesper's sea-chest
  'potion_uncork-1':{peak:0.085}, 'potion_uncork-2':{peak:0.075},   // the cork
  'potion_gulp-1':{peak:0.325}, 'potion_gulp-2':{peak:0.485},   // the swallows
  'potion_refuse-1':{peak:0.015}, 'potion_refuse-2':{peak:0.015},   // nothing to drink, or no need
  'boat_part-1':{peak:0.215}, 'boat_part-2':{peak:0.205},   // a part for the boat picked up
  'boat_patch-1':{peak:1.835}, 'boat_patch-2':{peak:1.315},   // the night of patching (one file for the whole of it)
  'nc_sluice_wheel-1':{peak:0.335}, 'nc_sluice_wheel-2':{peak:1.155},   // the sluice wheel and the gate under the quay
  'nc_trap_shut-1':{peak:0.035}, 'nc_trap_shut-2':{peak:0.015},   // the trapdoor bangs shut
  'nc_trap_open-1':{peak:0.025}, 'nc_trap_open-2':{peak:0.025},   // the bar burns through and it opens
  // the lantern and the lighthouse, and Rowan's techniques (combat.js)
  'rowan_interact-1':{peak:0.155}, 'rowan_interact-2':{peak:0.155},   // the small swish on every interact
  'lantern_pickup-1':{peak:0.055}, 'lantern_pickup-2':{peak:0.205},   // lifting the lantern
  'lantern_drop-1':{peak:0.225}, 'lantern_drop-2':{peak:0.215},   // setting it down
  'lantern_shutter_close-1':{peak:0.045},   // the shutter
  'lantern_shutter_open-1':{peak:0.025}, 'lantern_shutter_open-2':{peak:0.025},
  'tower_door_dark-1':{peak:0.145}, 'tower_door_dark-2':{peak:0.125},   // the dark pushes him back from the lighthouse door
  'tower_enter-1':{peak:0.035}, 'tower_enter-2':{peak:0.015},   // over the threshold
  'lamp_placed-1':{peak:0.905}, 'lamp_placed-2':{peak:0.525},   // the lantern into the cradle and the moths pouring up
  'rowan_doublejump-1':{peak:0.135}, 'rowan_doublejump-2':{peak:0.175},   // the second jump
  'staff_lunge-1':{peak:0.025}, 'staff_lunge-2':{peak:0.015},   // Rolling Lunge
  'staff_sweep-1':{peak:0.145}, 'staff_sweep-2':{peak:0.565},   // Dashing Sweep
  'staff_whirl-1':{peak:0.545}, 'staff_whirl-2':{peak:0.475},   // Moth-Wing Spin
  'staff_slam-1':{peak:0.015}, 'staff_slam-2':{peak:0.015},   // Skyfall Slam lands
  'staff_plunge-1':{peak:0.275}, 'staff_plunge-2':{peak:0.275},   // Starfall Plunge lands
  // keeper's oils and foraging (ofx), island and dungeon ambience
  'oil_apply-1':{peak:0.335}, 'oil_apply-2':{peak:0.215},   // oiling the staff
  'oil_catch-1':{peak:0.175}, 'oil_catch-2':{peak:0.425},   // the coat catches
  'oil_end-1':{peak:0.195}, 'oil_end-2':{peak:0.115},   // the coat runs out
  'oil_ignite-1':{peak:0.015}, 'oil_ignite-2':{peak:0.015}, 'oil_ignite-3':{peak:0.015},   // a monster catches fire
  'oil_burn-1':{peak:0.125}, 'oil_burn-2':{peak:0.205}, 'oil_burn-3':{peak:0.285}, 'oil_burn-4':{peak:0.195},   // and keeps sizzling
  'forage_pick-1':{peak:0.055}, 'forage_pick-2':{peak:0.105},   // a sprig of gorse
  'kiln_scrape-1':{peak:0.895}, 'kiln_scrape-2':{peak:0.415},   // pitch scraped from the kiln
  'owl_hoot-1':{peak:0.805}, 'owl_hoot-2':{peak:0.125},   // an owl in the old wood
  'tree_creak-1':{peak:1.065}, 'tree_creak-2':{peak:1.455},   // a trunk creaking
  'cave_lap-1':{peak:0.115}, 'cave_lap-2':{peak:0.305}, 'cave_lap-3':{peak:0.125},   // water lapping the cave rock
  'uc_creak-1':{peak:0.855}, 'uc_creak-2':{peak:0.675},   // an Undercroft beam
  'cave_vein_dry-1':{peak:0.655}, 'cave_vein_dry-2':{peak:0.765},   // a dry vein refuses
  'cave_seal_seen-1':{peak:0.205}, 'cave_seal_seen-2':{peak:0.365},   // first sight of an ink seal
  'brineling_splash-1':{peak:0.015}, 'brineling_splash-2':{peak:0.015},   // a crab knocked off the raft
  'cave_page-1':{peak:0.245}, 'cave_page-2':{peak:0.505},   // a page of Hesper's log
  // wind-ups (started with peakAt = the lead; where a take is loudest early its peak is listed at its end, so it finishes on the strike)
  'nameless_lunge-1':{peak:0.085}, 'nameless_lunge-2':{peak:0.185},   // a Nameless lunges
  'vigilant_sweep-1':{peak:0.025}, 'vigilant_sweep-2':{peak:0.035},   // a Vigilant sweeps
  'crane_quill_wind-1':{peak:1.165}, 'crane_quill_wind-2':{peak:1.215},   // the quill drawn back
  'crane_pages_wind-1':{peak:0.905}, 'crane_pages_wind-2':{peak:1.007},   // the pages gathering
  'answer_sweep_wind-1':{peak:0.965}, 'answer_sweep_wind-2':{peak:1.055},   // the Answer winds up a sweep
  'answer_grasp_wind-1':{peak:0.897}, 'answer_grasp_wind-2':{peak:0.817},   // ink gathering under the floor
  'answer_pulse_wind-1':{peak:0.655}, 'answer_pulse_wind-2':{peak:0.825},   // a pulse gathering
  // story one-shots
  'tobias_hook-1':{peak:0.135}, 'tobias_hook-2':{peak:0.285},   // Tobias takes the boathook down
  'tobias_hook_throw-1':{peak:0.035}, 'tobias_hook_throw-2':{peak:0.065},   // and hurls it
  'tobias_wall-1':{peak:0.025}, 'tobias_wall-2':{peak:0.025},   // he hits the wall
  'giant_deluge-1':{peak:0.125}, 'giant_deluge-2':{peak:0.015},   // the cistern comes down
  'tower_door_barred-1':{peak:0.015}, 'tower_door_barred-2':{peak:0.135},   // the barred tower door
  'cairn_stone_pick-1':{peak:0.065}, 'cairn_stone_pick-2':{peak:0.255},   // a beach stone lifted
  'cairn_stone_set-1':{peak:0.025}, 'cairn_stone_set-2':{peak:0.015},   // set on the cairn
  'tp_mirror_turn-1':{peak:0.445}, 'tp_mirror_turn-2':{peak:0.565},   // a temple mirror swings
  'temper_strike-1':{peak:0.025},   // a hammer strike at the bench
  'negative_dissolve-1':{peak:0.265}, 'negative_dissolve-2':{peak:0.025},   // a freed negative's ink evaporating
  'halloran_murmur-1':{peak:0.395}, 'halloran_murmur-2':{peak:0.565}, 'halloran_murmur-3':{peak:0.245}   // Halloran's wordless speech
};
/* Packs: which recordings load together, by the area they play in. Each entry is a group name (the stem without -N), or a
   prefix when it ends in '_'; the longest match wins (cave_jar_ beats cave_), and a stem that matches nothing goes to core.
   Checked against where each sound is really played (2026-12-05):
   - core: Rowan and his techniques (audio.js, combat.js), the lantern, the lighthouse door and the lamp (lamp:placed is the
     cure in the lamp room, not the finale), the companions, potions, oils and foraging, the island's Hollows and Shade Hounds
     (they also come up in the dungeons, the fog and the finale), the stings, the boat parts and the patching (on the main
     island), and the moth jar (cave_jar_*: a cave reward, but carried and used anywhere).
   - brineling: its own pack because the crabs live both in the sea cave and on the north island (northisle_foes.js). */
const SFX_PACKS={
  core:['staff_','bolt_hit','rowan_','step_','potion_','oil_','forage_pick','kiln_scrape','temper_strike',
    'lantern_','tower_door_dark','tower_enter','lamp_placed','ember_','corvin_','bundle_drop','seachest_open',
    'hollow_','hound_','owl_hoot','tree_creak','halloran_murmur','negative_dissolve','reward_sting','victory','boat_','cave_jar_'],
  stag:['stag_'],                                              // the Hollow Stag's arena (monsters.js startStag)
  cave:['cave_','undertow_'],                                  // the Drowned Keepers' Cave and its boss
  brineling:['brineling_'],                                    // the cave's channel and the north island's beaches
  undercroft:['uc_','nameless_','crane_'],                     // the Hamlet Undercroft, the Nameless, the Tithe-Keeper
  temple:['tp_','vigilant_','answer_','seam_close'],           // the Vigil temple, the Vigilants, the Answer
  north:['drowned_','giant_','nc_','tobias_','cairn_','tower_door_barred'],   // the north island, its cave and its fire tower
  finale:['gloaming_']                                         // the Gloaming at the lighthouse
};
const PACK_NAMES=Object.keys(SFX_PACKS);
const sfxBase=s=>String(s).replace(/-\d+$/,'');
function packRule(name){ const b=sfxBase(name); let best=null, len=-1;
  for(const p of PACK_NAMES)for(const r of SFX_PACKS[p]){ const hit=r.endsWith('_')?b.startsWith(r):b===r; if(hit&&r.length>len){ best=p; len=r.length; } }
  return best; }
const packOf=name=>packRule(name)||'core';
const sfxBuf={}, sfxGroups={};
for(const stem in SFX_LIST){ const base=stem.replace(/-\d+$/,''); (sfxGroups[base]=sfxGroups[base]||[]).push(stem); }
const packs={};   // name -> {stems, wanted (clock of the last poll that wanted it), pinned, state, gen, loads, frees, why}
for(const p of PACK_NAMES)packs[p]={stems:[],wanted:-1e9,pinned:p==='core',state:'idle',loads:0,frees:0,why:''};
{ const stray=[];
  for(const stem in SFX_LIST){ const p=packRule(stem); if(!p)stray.push(stem); packs[p||'core'].stems.push(stem); }
  if(stray.length&&G.debug)console.warn('audio: recordings that match no rule in SFX_PACKS (loaded with core; add them to their area\'s pack):',stray); }
const SFX_EAGER=/[?&]sfx=all(&|$)/.test(location.search);   // tests and tools: every pack at startup, never freed
let sfxGrace=90;   // s a pack stays loaded after it stops being wanted (test hook: G.audio.sfx.grace)
/** fetch (and, with a context, decode) one stem; -> a promise that settles when it is ready or has failed; never rejects */
function loadStem(stem){
  let e=sfxBuf[stem];
  if(e&&e.failed){ delete sfxBuf[stem]; e=null; }   // a later load retries a failed file
  if(!e){
    e=sfxBuf[stem]={loading:true};
    e.fp=fetch('sfx/'+stem+'.mp3').then(r=>r.ok?r.arrayBuffer():Promise.reject(r.status))
      .then(ab=>{ if(sfxBuf[stem]!==e)return; e.loading=false; e.raw=ab; e.bytes=ab.byteLength; if(ctx)return decodeSfx(stem); })
      .catch(()=>{ e.loading=false; e.failed=true; });
    return e.fp;
  }
  if(e.loading)return e.fp;
  if(e.pending)return e.dp;
  if(e.raw&&ctx)return decodeSfx(stem);
  return Promise.resolve();
}
function decodeSfx(stem){
  const e=sfxBuf[stem]; if(!e||e.buf||!e.raw)return Promise.resolve(); if(e.pending)return e.dp; e.pending=true;
  let raw; try{ raw=e.raw.slice(0); }catch(_){ e.pending=false; e.failed=true; return Promise.resolve(); }
  return e.dp=ctx.decodeAudioData(raw).then(b=>{
    e.buf=b; e.pending=false; e.raw=null;
    // skip any encoder padding at either end so loops are seamless
    const d=b.getChannelData(0); let a=0,z=d.length-1; while(a<d.length&&Math.abs(d[a])<1e-4)a++; while(z>a&&Math.abs(d[z])<1e-4)z--;
    e.start=a/b.sampleRate; e.end=(z+1)/b.sampleRate;
  }).catch(()=>{ e.pending=false; e.failed=true; });
}
function decodeAllSfx(){ for(const stem in sfxBuf)decodeSfx(stem); }
/** fetch + decode a pack (or 'all'); counts as wanted now, so it stays at least the grace period. -> promise (never rejects) */
function loadPack(name){
  if(name==='all')return Promise.all(PACK_NAMES.map(loadPack)).then(()=>{});
  const P=packs[name]; if(!P)return Promise.resolve();
  P.wanted=Math.max(P.wanted,packClock);
  if(P.state!=='loading'){ P.state='loading'; P.loads++; }
  const gen=P.gen=(P.gen||0)+1;
  return P.promise=Promise.all(P.stems.map(loadStem)).then(()=>{ if(P.gen===gen&&P.state==='loading')P.state=P.stems.some(s=>sfxBuf[s]&&sfxBuf[s].failed)?'partial':'loaded'; });
}
/** drop a pack's decoded buffers and bytes (a source already playing keeps its own reference and finishes) */
function freePack(name){
  const P=packs[name]; if(!P||P.pinned)return false;
  for(const s of P.stems)delete sfxBuf[s];
  P.state='idle'; P.gen=(P.gen||0)+1; P.frees++; P.promise=null; return true;
}
/* --- which packs the game wants now: its real state for being inside an area, plus an approach distance to the entrance
   the game already has, so the files are ready before the first sound. Read twice a second (pollPacks). --- */
const PACK_NEAR={cave:40,undercroft:30,temple:35,boat:35,stag:60,lighthouse:150,foe:60};
const MON_PACK={stag:'stag',undertow:'cave',brineling:'brineling',nameless:'undercroft',vigilant:'temple',drowned:'north'};
function sfxWants(){
  const want={}, add=(p,why)=>{ if(!want[p])want[p]=why; };
  const P=G.player&&G.player.pos; if(!P||!G.state||G.state.mode==='title')return want;
  const hd=(q)=>q&&isFinite(q.x)&&isFinite(q.z)?Math.hypot(q.x-P.x,q.z-P.z):1e9;
  const T=(f)=>{ try{ return f(); }catch(_){ return false; } };
  // the cave (cave.js: G.cave.inside; G.cave.mouth = landmarks.caveMouth)
  if(T(()=>G.cave.inside))add('cave','inside');
  else if(T(()=>hd(G.cave.mouth)<PACK_NEAR.cave))add('cave','near the mouth');
  // the Undercroft (undercroft.js: G.undercroft.inside; G.undercroft.door = the trapdoor in the hamlet)
  if(T(()=>G.undercroft.inside))add('undercroft','inside');
  else if(T(()=>hd(G.undercroft.door)<PACK_NEAR.undercroft))add('undercroft','near the trapdoor');
  // the temple (temple.js: G.temple.inside; G.temple.door = the door in the wood)
  if(T(()=>G.temple.inside))add('temple','inside');
  else if(T(()=>hd(G.temple.door)<PACK_NEAR.temple))add('temple','near the door');
  // the north island (northisle.js: G.northIsle.inside covers the island, its cave and its fire tower; .crossing = the boat
  // under way), and on approach the patched boat at its home mooring (boat.js: G.boat.built, G.boat.mesh)
  if(T(()=>G.northIsle.inside))add('north','inside');
  else if(T(()=>G.northIsle.crossing))add('north','crossing');
  else if(T(()=>G.boat.built&&G.boat.mesh&&hd(G.boat.mesh.position)<PACK_NEAR.boat))add('north','near the boat');
  // the Stag (monsters.js): its arena while it can still wake (flow.js updateForest: lantern not found, Stag not beaten; it
  // wakes within 30 m of the lantern)
  if(T(()=>!G.items.lantern.found&&!G.flag('stagDead')&&G.monsters.stagArena&&hd(G.monsters.stagArena())<PACK_NEAR.stag))add('stag','near the arena');
  // the finale (finale_boss.js / flow.js): the fight (or its respawn), and the lighthouse from the lamp going into the cradle
  // until the fight starts (quest steps cure, staff after the cure, descend)
  if(T(()=>G.finaleBoss.active||G.finaleBoss.debug.B.respawnT>0||G.quest.step==='finale'))add('finale','the fight');
  else if(T(()=>{ const s=G.quest.step, armed=s==='cure'||s==='descend'||(s==='staff'&&G.atmo&&G.atmo.cured>0);
    const L=G.world.landmarks&&G.world.landmarks.lighthouse; return armed&&hd(L)<PACK_NEAR.lighthouse; }))add('finale','at the lighthouse');
  // any monster whose voice is in a pack, near (covers a Test tools spawn, the north island's crabs, a boss anywhere)
  T(()=>{ for(const m of G.monsters.list){ const p=MON_PACK[m.kind]; if(p&&!want[p]&&(m.alive||m.dying)&&hd(m.pos)<PACK_NEAR.foe)add(p,m.kind+' near'); } return true; });
  // the brinelings' voices go wherever they live
  if(want.cave)add('brineling','with the cave'); if(want.north)add('brineling','with the north island');
  return want;
}
let packClock=0, packWall=0, packAcc=0;
/** poll the wants: load what is newly wanted, free what hasn't been wanted for the grace period. Never throws. */
function pollPacks(){
  let want={}; try{ want=sfxWants(); }catch(e){ console.warn('audio packs',e); }
  for(const n of PACK_NAMES){ const P=packs[n];
    if(want[n]||P.pinned){ P.wanted=packClock; P.why=want[n]||(P.pinned?'pinned':''); if(P.state==='idle')loadPack(n); }
    else { P.why=''; if(P.state!=='idle'&&packClock-P.wanted>sfxGrace)freePack(n); } }
}
/** from the audio system's update (every frame, before anything that needs the context): the pack clock follows the game's
    dt or the wall clock, whichever ran further (a stepped test moves it by its steps; a paused game still frees) */
function tickPacks(dt){
  const w=performance.now()/1000, dw=packWall?Math.max(0,w-packWall):0; packWall=w;
  const d=Math.max(dt>0&&isFinite(dt)?Math.min(dt,1):0,Math.min(dw,600)); packClock+=d; packAcc+=d;
  if(packAcc>=.5){ packAcc=0; pollPacks(); }
}
function packInfo(){ const o={};
  for(const n of PACK_NAMES){ const P=packs[n]; let fetched=0,decoded=0,failed=0,bytes=0;
    for(const s of P.stems){ const e=sfxBuf[s]; if(!e)continue; if(e.failed)failed++; else if(e.buf||e.raw||e.pending){ fetched++; bytes+=e.bytes||0; } if(e.buf)decoded++; }
    o[n]={wanted:!!P.why,why:P.why,pinned:P.pinned,state:P.state,stems:P.stems.length,fetched,decoded,failed,bytes,loads:P.loads,frees:P.frees,
      idleFor:P.pinned||P.why?0:+Math.max(0,packClock-P.wanted).toFixed(2)}; }
  return o; }
function initSfx(){
  if(SFX_EAGER)for(const n of PACK_NAMES)packs[n].pinned=true;
  for(const n of PACK_NAMES)if(packs[n].pinned)loadPack(n);
}
function pickSfx(name){ const g=(sfxGroups[name]||[]).filter(st=>sfxBuf[st]&&sfxBuf[st].buf); return g.length?g[(Math.random()*g.length)|0]:null; }
const hasSfx=name=>!!pickSfx(name);
/** play a recorded sound. o: {pos, ref, gain, offset (s into the file), peakAt, rate, vary, dest, when (ctx time), duck (music level 0..1 while it plays)} -> {src,gain,stem} or null
    peakAt (s): start far enough in that this variant's own `peak` lands peakAt seconds from now (overrides offset) */
const sfxLog=[];   // last recordings played (test hook: G.audio.sfx.log)
function playSfx(name,o={}){
  const stem=(o.stem&&(sfxGroups[name]||[]).indexOf(o.stem)>=0&&sfxBuf[o.stem]&&sfxBuf[o.stem].buf)?o.stem:pickSfx(name); if(!ctx||!stem)return null; const e=sfxBuf[stem];
  const t=Math.max(ctx.currentTime,o.when||0), src=ctx.createBufferSource(), g=ctx.createGain();
  src.buffer=e.buf; src.playbackRate.value=(o.rate||1)*(1+(Math.random()-.5)*(o.vary==null?.08:o.vary));
  const offset=o.peakAt!=null?Math.max(0,((SFX_LIST[stem]||{}).peak||0)-o.peakAt):(o.offset||0);
  const off=U.clamp(offset+e.start,0,Math.max(0,e.buf.duration-.05)), peak=o.gain==null?1:o.gain;
  g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(peak,t+(offset>0?.04:.006));
  src.connect(g); g.connect(o.dest||at(o.pos,o.ref||4)); src.start(t,off);
  if(o.duck)recDip(t,o.duck,Math.max(.5,e.buf.duration-off-1.2));
  sfxLog.push(stem); if(sfxLog.length>40)sfxLog.shift();
  return {src,gain:g,stem,offset};
}
/** a wind-up recording whose own peak lands `lead` s from now, whichever variant plays: one whose peak comes later than the lead
    starts partway in (peakAt), one whose peak comes sooner starts late (when). -> handle, or null when there is no recording */
function windSfx(name,lead,o){ const stem=pickSfx(name); if(!ctx||!stem)return null; const pk=(SFX_LIST[stem]||{}).peak||0;
  return playSfx(name,Object.assign({vary:.03},o,{stem,peakAt:lead,when:ctx.currentTime+Math.max(0,lead-pk)})); }
function fadeSfx(h,at,tau){ if(!h||!ctx)return; const t=Math.max(ctx.currentTime,at); try{ h.gain.gain.cancelScheduledValues(t); h.gain.gain.setTargetAtTime(0,t,tau); h.src.stop(t+tau*6); }catch(_){} }
initSfx();

/* whisper loops that follow each nearby hollow (the three closest), fading with distance and state */
const loops=new Map(); // monster -> {src,gain,pan}
function setPos(p,x,y,z){ if(p.positionX){const t=ctx.currentTime;p.positionX.setTargetAtTime(x,t,.05);p.positionY.setTargetAtTime(y,t,.05);p.positionZ.setTargetAtTime(z,t,.05);} else p.setPosition(x,y,z); }
function stopLoop(m,fade){ const L=loops.get(m); if(!L)return; const t=ctx.currentTime; L.gain.gain.cancelScheduledValues(t); L.gain.gain.setTargetAtTime(0,t,fade||.4); try{L.src.stop(t+(fade||.4)*5);}catch(_){} loops.delete(m); }
function updateCreatureLoops(mode){
  const P=G.player, want=new Set();
  if(mode==='play'&&G.monsters&&G.monsters.list&&hasSfx('hollow_whispers_loop')){
    const near=G.monsters.list.filter(m=>m.kind==='hollow'&&m.alive&&!m.dying&&!m.boss)
      .map(m=>({m,d:Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z)})).filter(o=>o.d<34).sort((a,b)=>a.d-b.d).slice(0,3);
    for(const {m} of near){
      want.add(m); let L=loops.get(m);
      if(!L){
        const stem=pickSfx('hollow_whispers_loop'), e=sfxBuf[stem];
        const pan=ctx.createPanner(); pan.panningModel='equalpower'; pan.distanceModel='inverse'; pan.refDistance=3; pan.maxDistance=40; pan.rolloffFactor=1.5; pan.connect(sfxBus);
        const gain=ctx.createGain(); gain.gain.value=0; gain.connect(pan);
        const src=ctx.createBufferSource(); src.buffer=e.buf; src.loop=true; src.loopStart=e.start; src.loopEnd=e.end; src.playbackRate.value=.9+Math.random()*.16;
        src.connect(gain); src.start(ctx.currentTime,e.start+Math.random()*(e.end-e.start-1)); // each hollow starts at a different point
        L={src,gain,pan}; loops.set(m,L);
      }
      setPos(L.pan,m.pos.x,m.pos.y+1.8,m.pos.z);
      const aggro=m.state!=='idle'&&m.state!=='return';
      L.gain.gain.setTargetAtTime(aggro?.85:.55,ctx.currentTime,.6);
    }
  }
  for(const m of [...loops.keys()]) if(!want.has(m)) stopLoop(m,m.dying||!m.alive?.25:.8);
}

/* ---------- player & monster state polling ---------- */
/* Rowan's own sounds: the recording `name` if one is loaded, else the synth noise in fb(). He is the listener, so they go straight
   to the sfx bus (the hits, played at the hit, are in the 'strike' handler). Footsteps: sfx/step_<surface>, gain from the synth's
   level (g .12 = .5: Heath found them too loud at 1 and asked for half), a wider pitch spread so repeats differ. */
const INTERACT_GAIN=.4;
const rfx=(name,fb,o)=>{ if(!playSfx(name,Object.assign({dest:sfxBus},o)))fb(); };
/* per-surface trim on top of that. The step files are all cut to the same peak, so the long rustling ones carry far more
   sound than the short stone clicks: Heath found stone right and grass (which is also the road off the plateau) still too
   loud after the first halving, and asked for half again; then the same for forest leaves and wading, and a little off
   sand, which "wasn't as bad as the others". */
const STEP_TRIM={grass:.5,leaves:.5,wade:.5,sand:.75};
const footstep=(t,surf,g)=>rfx('step_'+surf,()=>S.step(t,surf,g),{gain:U.clamp(g/.24,.2,1.25)*(STEP_TRIM[surf]||1),vary:.14});
let lastState='idle', wasGround=true, fallV=0, stepDist=0, lastPos=null, charging=false, footEvents=false;
function surfaceAt(p){
  if(cv.inside) return (p.y-cv.oy)<cv.water+.3?'wade':'wetstone';
  const lh=G.world.lighthouse;
  if(lh&&lh.inside&&lh.inside(p))return 'stone';
  if(G.world.onPlateau&&G.world.onPlateau(p.x,p.z)&&G.world.pathDist&&G.world.pathDist(p.x,p.z)<2.5)return 'stone';
  if(lh&&Math.hypot(p.x-lh.x,p.z-lh.z)<9.5&&p.y>lh.baseY-.5)return 'stone';
  if(G.world.inForest?G.world.inForest(p.x):p.x<-70)return 'leaves';
  if(G.world.height(p.x,p.z)<1.6)return 'sand';
  return 'grass';
}
function updatePlayerSounds(dt){
  const P=G.player; if(!P||!P.pos)return; const t=ctx.currentTime;
  const st=P.state||'idle';
  if(st!==lastState){
    if(st==='roll')rfx('rowan_roll',()=>S.whoosh(t,{f0:300,f1:1200,dur:.32,g:.22}));
    if(st==='jump')rfx('rowan_jump',()=>S.whoosh(t,{f0:500,f1:1500,dur:.18,g:.1}));
    if(st==='glide')rfx('rowan_glide',()=>{ S.whoosh(t,{f0:200,f1:900,dur:.35,g:.3}); S.thud(t,{g:.12,f0:160,f1:80,dur:.08}); });
    if(st==='interact')rfx('rowan_interact',()=>S.whoosh(t,{f0:800,f1:1600,dur:.15,g:.05}),{gain:INTERACT_GAIN,vary:.08});   // quiet: under the clank or the voice it goes with
    lastState=st;
  }
  // landing
  if(!P.grounded){ fallV=Math.min(fallV,P.vel?P.vel.y:0); }
  if(P.grounded&&!wasGround&&lastPos){ const k=U.clamp(-fallV/14,0,1); if(k>.15){ rfx('rowan_land',()=>S.thud(t,{g:.15+k*.45,f0:120,f1:40,dur:.25}),{gain:(.15+k*.45)/.6}); footstep(t,surfaceAt(P.pos),.18+k*.2); } fallV=0; }
  wasGround=P.grounded;
  // footsteps: player.js emits 'player:footstep' on each heel strike of the walk/run cycle, so sound and feet stay in step.
  // Fallback (no events seen, e.g. an old player module): by distance, using the same stride the animation uses.
  if(!footEvents&&lastPos&&P.grounded&&st!=='roll'&&st!=='dead'){
    const d=Math.hypot(P.pos.x-lastPos.x,P.pos.z-lastPos.z); const spd=d/Math.max(dt,1e-3);
    if(spd>.6&&d<2){ stepDist+=d; const perM=3.4+(1.3-3.4)*U.clamp((spd-1)/7.2,0,1), stride=Math.PI/perM;
      if(stepDist>stride){ stepDist=0; footstep(t,surfaceAt(P.pos),U.clamp(.06+spd*.012,.06,.15)); } }
  }
  lastPos=lastPos||new THREE.Vector3(); lastPos.copy(P.pos);
  // staff charge hum
  const ch=st==='charge';
  if(ch!==charging){ charging=ch; if(ch){ amb.chargeO.frequency.setValueAtTime(180,t); amb.chargeO.frequency.linearRampToValueAtTime(520,t+1.6); amb.chargeO2.frequency.setValueAtTime(361,t); amb.chargeO2.frequency.linearRampToValueAtTime(1046,t+1.6);} }
  tgt(amb.chargeG.gain,ch?.07:0,.08);
}
const mStates=new WeakMap();
/* hollow hurt: recorded shriek+splash, random variant, rate-limited per hollow so combos don't pile up
   (>=0.18 s apart, at most 2 overlapping — a third steals the oldest). Swarm ticks: much quieter, <=1 per second. */
const HURT_GAP=.18, HURT_GAP_SWARM=1, hurtSt=new WeakMap(), lungeSnd=new WeakMap();
function hollowHurt(m,swarm){
  if(!ctx||!m||m.kind!=='hollow'||m.boss)return;
  const t=ctx.currentTime; let H=hurtSt.get(m); if(!H){H={last:-9,lastSwarm:-9,live:[]};hurtSt.set(m,H);}
  if(t-H.last<HURT_GAP||swarm&&t-H.lastSwarm<HURT_GAP_SWARM)return;
  if(Math.hypot(m.pos.x-G.player.pos.x,m.pos.z-G.player.pos.z)>45)return;
  H.last=t; if(swarm)H.lastSwarm=t;
  fadeSfx(lungeSnd.get(m),t,.05); lungeSnd.delete(m);           // a hit cuts the lunge roar short
  H.live=H.live.filter(h=>h.end>t); if(H.live.length>=2)fadeSfx(H.live.shift().h,t,.04);
  const hp=new THREE.Vector3(m.pos.x,m.pos.y+1.6,m.pos.z);
  const h=playSfx('hollow_hurt',{pos:hp,ref:swarm?3:5,gain:swarm?.3:1,vary:.12,rate:swarm?.92:1});
  if(h){ H.live.push({h,end:t+h.src.buffer.duration}); return; }
  if(!swarm)S.shriek(t,{dest:at(hp,4),f:1000,g:.12});              // synth fallback
}
let lastHurtSeen=new WeakMap();
/* The Hollow Stag: recordings, with the old synth calls as fallback. Its attacks wind up in
   chargeWind / sweepWind / stompWind (monsters.js), so each gets a snort; the stomp lands on entering
   'stomp', a charge ends in a crash ('recover' after a hit, 'staggered' after the wall). */
const stagT={charge:null,hurt:0};
function stagSound(m,s,prev,t,out){
  const hp=new THREE.Vector3(m.pos.x,m.pos.y+2.6,m.pos.z), o=(g,x)=>Object.assign({pos:hp,ref:12,gain:g,vary:.04},x||{});
  if(s==='intro'){ if(!playSfx('stag_intro',o(1))){ S.rumble(t,{dest:out,g:.7,dur:2.6,f0:60,f1:28,lp:340}); S.moan(t+.2,{dest:out,f:95,dur:2.2,g:.25}); } }
  else if(s==='chargeWind'||s==='sweepWind'||s==='stompWind'){
    if(!playSfx('stag_windup',o(s==='sweepWind'?.8:1)))S.growl(t,{dest:out,f:s==='chargeWind'?46:52,dur:.8,g:.32,lp:400});
    if(s==='chargeWind')for(let i=0;i<3;i++)S.thud(t+.15+i*.26,{dest:out,g:.35,f0:90,f1:40,dur:.2});   // hooves pawing the ground
  }
  else if(s==='charge'){ const h=playSfx('stag_charge',o(1)); if(h)stagT.charge=h; else S.whoosh(t,{dest:out,f0:150,f1:600,dur:.9,g:.4}); }
  else if(s==='sweep'){ if(!playSfx('stag_sweep',o(1,{vary:.08})))S.whoosh(t,{dest:out,f0:300,f1:1600,dur:.5,g:.45}); }
  else if(s==='stomp'){ if(!playSfx('stag_impact',o(1.1,{peakAt:.02,vary:.06}))){ S.rumble(t,{dest:out,g:.85,dur:1.1,f0:70,f1:30,a:.02}); S.thud(t,{dest:out,g:.9,f0:110,f1:30,dur:.5}); } }
  else if((s==='recover'||s==='staggered')&&prev==='charge'){
    if(stagT.charge){ fadeSfx(stagT.charge,t,.12); stagT.charge=null; }
    if(!playSfx('stag_impact',o(s==='staggered'?1.2:.9,{peakAt:.02,vary:.06})))S.thud(t,{dest:out,g:.7,f0:90,f1:35,dur:.4}); }
  else if(s==='summon'){ if(!playSfx('stag_summon',o(1))){ S.howl(t,{dest:out,g:.16,dur:2}); S.hiss(t,{dest:out,dur:1.4,f0:200,f1:2000,g:.25}); } }
  else if(s==='hurt')stagHurt(m);
}
function stagHurt(m){ const t=ctx.currentTime; if(t-stagT.hurt<1.1)return; stagT.hurt=t;
  if(!playSfx('stag_hurt',{pos:new THREE.Vector3(m.pos.x,m.pos.y+2.6,m.pos.z),ref:10,gain:.9,vary:.08}))S.shriek(t,{dest:at(m.pos,10),f:420,g:.18}); }
/* Shade Hound: recordings, with the old synth calls as the fallback if a file is missing.
   Hounds come in pairs, so a howl just after another is skipped (one howl per pair), and the
   growl as one circles back in is occasional, so a fight isn't wall-to-wall snarling. */
const houndT={howl:0,grow:new WeakMap()};
function houndSound(m,s,prev,t,out){
  const hp=new THREE.Vector3(m.pos.x,m.pos.y+.8,m.pos.z), PR=(G.monsters.params||{}).hound||{};
  if(s==='chase'&&(prev==='idle'||prev==='return')){
    if(t-houndT.howl<1.5)return; houndT.howl=t;
    if(!playSfx('hound_notice',{pos:hp,ref:9,gain:.85,vary:.08}))S.howl(t,{dest:out,g:.11}); }
  else if(s==='chase'&&prev==='recover'){
    if(t-(houndT.grow.get(m)||0)<5||Math.random()<.4)return; houndT.grow.set(m,t);
    playSfx('hound_growl',{pos:hp,ref:4,gain:.7,vary:.1}); }
  else if(s==='windup'){
    const stem=pickSfx('hound_windup'), W=PR.dashWind||.5;   // its peak lands as the dash begins
    if(!stem||!playSfx('hound_windup',{pos:hp,ref:5,gain:1,vary:.05,offset:Math.max(0,(SFX_LIST[stem]||{}).peak-W-.04)}))S.growl(t,{dest:out,f:78,dur:.5,g:.22}); }
  else if(s==='attack'){ if(!playSfx('hound_bite',{pos:hp,ref:5,gain:1,vary:.06,peakAt:.15})){ S.whoosh(t,{dest:out,f0:400,f1:1400,dur:.2,g:.2}); S.clank(t+.12,{dest:out,f:180,g:.05}); } }
  else if(s==='hurt'){ if(!playSfx('hound_hurt',{pos:hp,ref:5,gain:.9,vary:.1}))S.shriek(t,{dest:out,f:1300,g:.1}); }
  else if(s==='flee'){ if(!playSfx('hound_flee',{pos:hp,ref:5,gain:.85,vary:.06}))S.shriek(t,{dest:out,f:1500,g:.08}); }
  else if(s==='dying'){ playSfx('hound_death',{pos:hp,ref:6,gain:.9,vary:.04}); }
}
/* The Drowned (north island graveyard): every sound of theirs (sfx/drowned_*.mp3, synth fallback) is played by northisle_foes.js,
   which owns them; updateMonsterSounds skips them so nothing plays twice. */
const LUNGE_HIT=.2; // s after entering 'attack' that a lunge strikes (monsters.js: v=lungeDist/.26)
function updateMonsterSounds(){
  if(!G.monsters||!G.monsters.list){ if(extraMon.length)for(const m of extraMon)caveMonster(m); return; } const t=ctx.currentTime, P=G.player;
  const L=extraMon.length?G.monsters.list.concat(extraMon):G.monsters.list;
  for(const m of L){
    if(m.kind==='brineling'||m.kind==='undertow'){ caveMonster(m); continue; }
    if(m.kind==='nameless'){ namelessSnd(m); continue; }
    if(m.kind==='vigilant'){ vigilantSnd(m); continue; }
    if(m.kind==='drowned')continue;   // northisle_foes.js voices them
    // player hits arrive via the 'strike' event (which records lastHit); any other hit is the moth swarm (creatures.js calls hb.hit directly)
    if(m.kind==='hollow'&&m.lastHit!=null&&lastHurtSeen.get(m)!==m.lastHit){ lastHurtSeen.set(m,m.lastHit); if(!m.dying)hollowHurt(m,true); }
    const prev=mStates.get(m); const s=m.state; if(prev===s)continue; mStates.set(m,s); if(prev===undefined&&!(m.boss&&s==='intro'))continue;   // a boss is born in 'intro': its entrance must still sound
    const d=Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z); if(d>45)continue;
    const out=at(new THREE.Vector3(m.pos.x,m.pos.y+1.2,m.pos.z),m.boss?10:4);
    if(m.boss){ stagSound(m,s,prev,t,out); continue; }
    if(m.kind==='hollow'){
      const hp=new THREE.Vector3(m.pos.x,m.pos.y+1.8,m.pos.z), PR=(G.monsters.params||{}).hollow||{};
      if(s==='chase'&&(prev==='idle'||prev==='return')){ if(!playSfx('hollow_notice',{pos:hp,ref:6,gain:.9}))S.moan(t,{dest:out,f:170+Math.random()*40,dur:1.6,g:.14}); }
      else if(s==='windup'){
        // start partway in so the gasp peaks exactly when the strike lands
        const W=m.atk==='claw'?(PR.clawWind||.65):(PR.lungeWind||.8);
        if(!playSfx('hollow_windup',{pos:hp,ref:7,gain:1.15,vary:.03,offset:Math.max(0,SFX_LIST.hollow_windup.peak-W-.04)}))S.hiss(t,{dest:out,dur:.6,f0:450,f1:2800,g:.22});
      }
      else if(s==='attack'){
        if(m.atk==='claw'){ if(!playSfx('hollow_claw',{pos:hp,ref:5,gain:1,offset:.42}))S.whoosh(t,{dest:out,f0:500,f1:2200,dur:.25,g:.3}); }
        else {
          // the dash covers lungeDist in .26 s; against a target 3.2-6.5 m off it typically connects ~.2 s in — land the roar's peak there.
          // the recordings sustain for 2-3 s, so let the tail go after ~1 s (the hollow is already recovering)
          const h=playSfx('hollow_lunge',{pos:hp,ref:6,gain:1,vary:.05,peakAt:LUNGE_HIT});
          if(h){ lungeSnd.set(m,h); fadeSfx(h,t+1.0,.35); } else S.whoosh(t,{dest:out,f0:300,f1:1600,dur:.4,g:.3});
        }
      }
      else if(s==='hurt')hollowHurt(m,false);
    }else if(m.kind==='hound'){ houndSound(m,s,prev,t,out); }
  }
}

/* ---------- event sounds ---------- */
let lastObjective='', hollowDeathT=-9, halMurmur=null;
function wire(){
  G.on('player:attack',e=>{ if(!ctx)return; const t=ctx.currentTime;
    if(e&&e.shove){ rfx('staff_shove',()=>S.whoosh(t,{f0:300,f1:800,dur:.18,g:.12})); return; }
    if(e&&e.bolt){ S.chime(t,[81,88,93],{g:.1,step:.03,decay:.6}); rfx('staff_bolt',()=>S.whoosh(t,{f0:900,f1:4000,dur:.35,g:.18})); return; }
    if(e&&e.spin){ rfx('staff_spin',()=>S.whoosh(t,{f0:300,f1:2600,dur:.6,g:.38})); S.chime(t+.1,[74,81,86],{g:.07,step:.06,decay:.8}); return; }
    const c=(e&&e.combo)||1; rfx(c===3?'staff_heavy':'staff_swing',()=>S.whoosh(t,{f0:c===3?280:420,f1:c===3?1800:2600,dur:c===3?.36:.24,g:c===3?.36:.28})); });
  G.on('strike',e=>{ if(!ctx||!e||e.team!=='player')return; const t=ctx.currentTime;
    for(const h of e.hits||[]){ const m=h.monster; if(m&&m.kind==='hollow'&&!m.dying){ lastHurtSeen.set(m,m.lastHit); hollowHurt(m,e.kind==='swarm'); }
      else if(m&&m.boss&&m.kind==='stag'&&!m.dying)stagHurt(m); }
    const hb=e.hits&&e.hits[0], hp=hb?new THREE.Vector3(hb.pos.x,hb.pos.y+1,hb.pos.z):null, out=at(hp,5);
    if(e.kind==='swarm'){ S.hiss(t,{dest:out,dur:.25,f0:2000,f1:4500,g:.06}); return; }
    if(!playSfx(e.kind==='bolt'?'bolt_hit':'staff_hit',{pos:hp,ref:5})){ S.thud(t,{dest:out,g:.5,f0:150,f1:55,dur:.22,nf:2600}); S.hiss(t,{dest:out,dur:.12,f0:1800,f1:900,g:.12,Q:1}); }
    if(e.kind==='bolt')S.chime(t,[86,93],{dest:out,g:.08,step:.02,decay:.5}); });
  G.on('player:hurt',e=>{ if(!ctx)return; const t=ctx.currentTime; rfx('rowan_hurt',()=>{ S.thud(t,{g:.6,f0:110,f1:40,dur:.3}); S.whoosh(t,{f0:900,f1:300,dur:.25,g:.12}); });
    if(G.player.hp<=2&&G.player.hp>0){ for(let i=0;i<3;i++)S.chime(t+.25+i*.32,[86],{g:.06,decay:.25}); } });
  // death: the motif falls apart, slowly (F E C … A) — the recording fades out via MIX.dead
  G.on('player:footstep',e=>{ footEvents=true; if(!ctx)return; const P=G.player; if(!P||!P.grounded||P.state==='roll'||P.state==='dead')return;
    const spd=e&&e.spd||3; footstep(ctx.currentTime,surfaceAt(P.pos),U.clamp(.06+spd*.012,.06,.15)); });
  G.on('player:dead',()=>{ if(!ctx)return; const t=ctx.currentTime; S.rumble(t,{g:.5,dur:3,f0:55,f1:30}); S.chime(t+.4,[65,64,60,57],{g:.09,step:.5,decay:2.4,dest:synthBus}); });
  // respawn: the leitmotif's head D–E–F rising to A, on the beat grid
  G.on('player:respawn',()=>{ if(!ctx)return; const t=onGrid(ctx.currentTime,PULSE); S.chime(t,[62,64,65,69,74],{g:.08,step:PULSE*.5,decay:1.6,dest:synthBus}); });
  // the lantern: recordings (sfx/lantern_*) for the handle and the shutter, at the lantern where it has a place; the pickup's chime stays synth
  const lanternAt=(e,dy)=>{ const p=V3(e&&e.pos); if(p)p.y+=dy; return p; };
  G.on('lantern:pickup',e=>{ if(!ctx)return; const t=ctx.currentTime, p=lanternAt(e,1);
    if(!playSfx('lantern_pickup',{pos:p,dest:p?null:sfxBus,ref:4,gain:1,vary:.06}))S.clank(t,{f:620,g:.1}); S.chime(t+.08,[74,81,86],{g:.07,step:.07}); });
  G.on('lantern:drop',e=>{ if(!ctx)return; const p=lanternAt(e,.4); if(!playSfx('lantern_drop',{pos:p,dest:p?null:sfxBus,ref:4,gain:1,vary:.06}))S.clank(ctx.currentTime,{f:420,g:.12}); });
  G.on('lantern:shutter',e=>{ if(!ctx)return; const t=ctx.currentTime, shut=!!(e&&e.shut); rfx(shut?'lantern_shutter_close':'lantern_shutter_open',()=>S.clank(t,{f:shut?360:500,g:.1}),{gain:1,vary:.06}); });
  // the dark in the tower door pushing him back (lighthouse.js: at most once a second)
  G.on('door:blocked',()=>{ if(!ctx)return; const t=ctx.currentTime; rfx('tower_door_dark',()=>{ S.rumble(t,{g:.28,dur:1.1,f0:50,f1:36,lp:200}); S.hiss(t,{dur:.8,f0:1600,f1:300,g:.08}); },{gain:1,vary:.04}); });
  G.on('tower:enter',()=>{ if(!ctx)return; revBase=.55; revSend.gain.setTargetAtTime(.55,ctx.currentTime,.3); const t=ctx.currentTime; rfx('tower_enter',()=>S.thud(t,{g:.25,f0:90,f1:50,dur:.3}),{gain:1,vary:.05}); });
  G.on('tower:exit',()=>{ if(!ctx)return; revBase=.22; revSend.gain.setTargetAtTime(.22,ctx.currentTime,.5); });
  // staff: the full leitmotif D E F E C on bells, quick, then sparkle — lands on the next pulse
  G.on('staff:pickup',()=>{ if(!ctx)return; const t=onGrid(ctx.currentTime,PULSE);
    phrase('musicBox',synthBus,t,MOTIF,{tr:12,g:.15,unit:PULSE*.5}); S.chime(t+PULSE*3,[69,74,81],{g:.06,step:.05,decay:2,dest:synthBus}); S.sparkle(t+PULSE*2.5,{g:.06}); });
  // the lantern into the lamp's cradle and the moths pouring up: one recording (sfx/lamp_placed) for the clank and the rush
  G.on('lamp:placed',()=>{ if(!ctx)return; const t=ctx.currentTime; rfx('lamp_placed',()=>{ S.clank(t,{f:700,g:.1}); S.hiss(t+.3,{dur:4,f0:600,f1:4000,g:.08}); },{gain:1,vary:.03}); });
  // lamp cured: D-major choir + bells, then the leitmotif in D major (D E F# E A), broad, on the bar grid;
  // the recording dips under it and comes back fuller and warmer (MIX.cured)
  G.on('lamp:cured',()=>{ if(!ctx)return; const t=onGrid(ctx.currentTime,BEAT); curedFlag=true; recDip(t,.35,4);
    I.choir(synthBus,t,[62,66,69,74],6,.07); S.bell(t,62,{g:.3,decay:6,dest:synthBus}); S.bell(t+BEAT,69,{g:.18,decay:5,dest:synthBus}); S.bell(t+2*BEAT,74,{g:.15,decay:5,dest:synthBus});
    phrase('musicBox',synthBus,t+4*BEAT,MOTIF_CURED,{tr:12,g:.16}); phrase('horn',synthBus,t+4*BEAT,MOTIF_CURED,{g:.045}); });
  G.on('finale:start',()=>{ if(!ctx)return; const t=ctx.currentTime;
    S.rumble(t,{g:.7,dur:3.5,f0:45,f1:28,lp:300});
    const g=envGain(synthBus,t+.3,.6,.1,1.6,1.4); [38,45,50].forEach(m=>osc('sawtooth',midi(m),t+.3,t+4.2,filt('lowpass',600,1.5,g)));
    // the motif as a low brass call over the rumble (D minor)
    phrase('horn',synthBus,t+1.2,MOTIF,{tr:-12,g:.09,unit:PULSE*1.2}); });
  G.on('monster:killed',e=>{ if(!ctx||!e)return; const t=ctx.currentTime; const out=at(new THREE.Vector3(e.pos.x,e.pos.y+1,e.pos.z),e.boss?12:5);
    if(e.boss&&e.kind==='stag'&&playSfx('stag_death',{pos:new THREE.Vector3(e.pos.x,e.pos.y+2.6,e.pos.z),ref:14,gain:1,vary:0})){ S.dissolve(t,{dest:out,dur:3,g:.2}); return; }
    // a Hollow: its recording instead of the generic dissolve, one at a time (a boss taking its brood with it kills several at once)
    if(!e.boss&&e.kind==='hollow'&&t-hollowDeathT>.3&&playSfx('hollow_death',{pos:new THREE.Vector3(e.pos.x,e.pos.y+1.6,e.pos.z),ref:6,gain:.9,vary:.04})){ hollowDeathT=t; return; }
    S.dissolve(t,{dest:out,dur:e.boss?3:1.2,g:e.boss?.4:.22}); if(e.boss){ S.rumble(t,{dest:out,g:.8,dur:4,f0:60,f1:25}); } });
  // victory: bells + choir in D major, the hook (D E~ C# E F# E C# D~) brightened on music box
  G.on('boss:dead',()=>{ if(!ctx)return; const t=onGrid(ctx.currentTime+1.5,BEAT);
    if(playSfx('victory',{dest:sfxBus,gain:1,vary:0,when:t,duck:.3}))return;   // Heath's orchestral victory; the synth bells below are the fallback
    recDip(t,.5,5); S.bell(t,62,{g:.3,decay:7,dest:synthBus}); I.choir(synthBus,t,[62,66,69,74,78],7,.06);
    phrase('musicBox',synthBus,t+BEAT,HOOK.map(([m,p,l])=>[m,p-4,l]),{g:.13,major:true}); });
  G.on('negative:freed',e=>{ if(!ctx)return; const t=ctx.currentTime; const out=e&&e.pos?at(new THREE.Vector3(e.pos.x,e.pos.y+1,e.pos.z),6):sfxBus;
    // its ink evaporating (sfx/negative_dissolve), then the reward sting
    if(!playSfx('negative_dissolve',{pos:e&&e.pos?new THREE.Vector3(e.pos.x,e.pos.y+1,e.pos.z):null,dest:e&&e.pos?null:sfxBus,ref:6,gain:1,vary:.04}))S.dissolve(t,{dest:out,dur:1,g:.15});
    if(!playSfx('reward_sting',{pos:e&&e.pos?new THREE.Vector3(e.pos.x,e.pos.y+1,e.pos.z):null,dest:e&&e.pos?null:sfxBus,ref:6,gain:.75,when:t+.5}))S.chime(t+.6,[74,78,81],{dest:out,g:.08,step:.1}); });
  G.on('chest:open',e=>{ if(!ctx)return; playSfx('reward_sting',{pos:e&&e.pos?new THREE.Vector3(e.pos.x,e.pos.y+.6,e.pos.z):null,dest:e&&e.pos?null:sfxBus,ref:5,gain:.8}); });
  G.on('pickup',e=>{ if(!ctx)return; const t=ctx.currentTime; if(e&&e.kind==='mushroom'){S.chime(t,[69,74,78],{g:.07,step:.05,decay:1});} else { S.chime(t,[81,86],{g:.09,step:.05,decay:.8}); S.sparkle(t,{g:.05}); } });
  // Halloran's wordless babble for each line (sfx/halloran_murmur, ~2 s takes): a new line cuts the last one's murmur short, and a
  // short line fades its murmur out about when the synth babble for that line would end (n syllables x ~.19 s)
  G.on('talk',e=>{ if(!ctx)return; const h=G.creatures&&G.creatures.halloran; const p=h&&(h.pos||(h.g&&h.g.position)), hp=p?new THREE.Vector3(p.x,p.y+1.6,p.z):null;
    const n=Math.min(14,Math.max(4,Math.round(((e&&e.line)||'').length/9))), t=ctx.currentTime;
    if(halMurmur){ fadeSfx(halMurmur,t,.06); halMurmur=null; }
    const hm=playSfx('halloran_murmur',{pos:hp,dest:hp?null:sfxBus,ref:5,gain:1,vary:.06,when:t+.05});
    if(hm){ halMurmur=hm; const len=n*.19+.15, rest=hm.src.buffer.duration-hm.offset; if(len<rest-.2)fadeSfx(hm,t+.05+len,.12); return; }
    S.voice(t+.05,n,{dest:hp?at(hp,5):sfxBus,f:92,g:.1}); });
  G.on('mode',e=>{ if(!ctx)return; const t=ctx.currentTime;
    const paused=e.mode==='paused';
    duck.gain.setTargetAtTime(paused?.45:1,t,.15); masterLP.frequency.setTargetAtTime(paused?900:20000,t,.15);
    if(e.mode==='play'&&e.prev==='title'){ S.chime(onGrid(t,PULSE),[62,64,65],{g:.08,step:PULSE,decay:2,dest:synthBus}); } });
  // gentle UI cues, wrapping whatever hud.js installed
  const ui=G.ui, toast=ui.toast, objective=ui.objective;
  ui.toast=function(a,b){ if(ctx&&a&&!/^Sound (on|off)$/.test(a))S.chime(ctx.currentTime,[74,79,83],{g:.06,step:.07,decay:1.2}); return toast.apply(this,arguments); };
  ui.objective=function(a,b){ if(ctx&&a&&a!==lastObjective&&lastObjective)S.chime(ctx.currentTime,[81,86],{g:.045,step:.09,decay:.9}); lastObjective=a||lastObjective; return objective.apply(this,arguments); };
}

/* =====================================================================
   THE DROWNED KEEPERS' CAVE — acoustics, ambience, puzzle / monster / boss SFX.
   Driven by G.cave (cave.js) and the cave:* events in CAVE.md; everything is
   guarded so it is inert until cave.js exists. All positions come from
   G.cave (origin / waterWorld / rooms[].anchors) or event payloads.
   Recorded files: every cave sound below first tries a recorded SFX under the
   name in CAVE_SFX (add the stem to SFX_LIST once sfx/<name>.mp3 exists) and
   falls back to the synth version.
   ===================================================================== */
const CAVE_SFX=['cave_enter','cave_exit','cave_drip','cave_boom','cave_vein_light','cave_seal_crackle','cave_seal_open',
  'cave_raft_creak','cave_raft_knock','cave_crate_knock','cave_gust_warn','cave_gust_burst','cave_jar_capture','cave_jar_release',
  'cave_page','cave_wound','cave_lap','cave_vein_dry','cave_seal_seen','brineling_splash','brineling_chitter','brineling_scuttle','brineling_snap','brineling_hurt','brineling_death',
  'undertow_creak','undertow_hiss','undertow_lash','undertow_surge','undertow_grab','undertow_hurt','undertow_death'];
// cave_gust_warn: put its {peak} at the burst moment; it is started with peakAt = the gust's lead time
let caveVerb, caveSend, caveAmbSend, caveMusSend, caveCoreSend, caveBus;
const cbed={};
const cv={k:0, inside:false, evtInside:false, evtRoom:null, room:null, lit:false, oy:60, water:0, lastW:null, rate:0, hiW:0, near:0, surge:0,
  boss:false, bossT:0, resolveUntil:0, holdUntil:0, wound:false, woundT:3,
  raft:{drift:false,pos:null,creakT:0,knockT:1}, feeds:new Map(), dripT:1, boomT:7, lapT:.6, bubT:.3, crateT:2.5, log:[]};
const extraMon=[];          // test hook: fake monsters run through caveMonster()
const V3=p=>p&&p.x!=null?new THREE.Vector3(p.x,p.y,p.z):null;
function pNear(dy){ const P=G.player.pos; return new THREE.Vector3(P.x,P.y+(dy==null?1:dy),P.z); }
function anchor(room,name){ try{ const r=G.cave&&G.cave.rooms&&G.cave.rooms[room]; return (r&&r.anchors&&r.anchors[name])||null; }catch(_){ return null; } }
function caveImpulse(sec){
  // a big, dark sea cave: 22 ms pre-delay, discrete early reflections off near rock, then a diffuse tail
  // (RT60 ~ sec) that darkens as it decays (one-pole low-pass closing over time)
  const sr=ctx.sampleRate, len=Math.floor(sr*sec), buf=ctx.createBuffer(2,len,sr), pre=Math.floor(sr*.022);
  const taps=[[.007,.6],[.013,.45],[.021,.52],[.034,.38],[.047,.4],[.061,.28],[.078,.26],[.097,.2],[.121,.16],[.149,.12]];
  for(let c=0;c<2;c++){ const d=buf.getChannelData(c); let y=0;
    for(let i=pre;i<len;i++){ const x=(i-pre)/(len-pre), n=Math.random()*2-1, a=.62-.56*x;
      y+=a*(n-y); const rise=Math.min(1,(i-pre)/(sr*.07));
      d[i]=y*Math.exp(-6.9*x)*rise*(1.6-.6*a); }
    for(const [tt,amp] of taps){ const j=pre+Math.floor((tt+(c?.0023:0)*Math.random())*sr); if(j<len)d[j]+=amp*(Math.random()<.5?-1:1); } }
  return buf;
}
function buildCave(){
  caveVerb=ctx.createConvolver(); caveVerb.buffer=caveImpulse(4.6);
  const vOut=ctx.createGain(); vOut.gain.value=.95; caveVerb.connect(vOut); vOut.connect(master);
  const send=src=>{ const g=ctx.createGain(); g.gain.value=0; if(src)src.connect(g); g.connect(caveVerb); return g; };
  caveSend=send(sfxBus); caveAmbSend=send(ambBus); caveMusSend=send(synthBus); caveCoreSend=send(null);
  caveBus=ctx.createGain(); caveBus.gain.value=0; caveBus.connect(ambBus);
  // low drone (D, A), darker in unlit rooms; a soft warm fifth that opens up in lit ones
  cbed.droneG=ctx.createGain(); cbed.droneG.gain.value=0; cbed.droneG.connect(caveBus);
  cbed.droneF=filt('lowpass',200,1.1,cbed.droneG);
  [36.71,36.93,55.0,73.6].forEach(f=>{ const o=ctx.createOscillator(); o.type='sawtooth'; o.frequency.value=f; o.connect(cbed.droneF); o.start(); });
  cbed.litG=ctx.createGain(); cbed.litG.gain.value=0; cbed.litG.connect(caveBus);
  [146.83,220,293.66].forEach(f=>{ const o=ctx.createOscillator(); o.type='sine'; o.frequency.value=f*(1+(Math.random()-.5)*.003); o.connect(cbed.litG); o.start(); });
  // water lapping bed (slaps are scheduled on top)
  cbed.lapG=ctx.createGain(); cbed.lapG.gain.value=0; cbed.lapG.connect(caveBus);
  cbed.lapF=filt('bandpass',420,.9,cbed.lapG); loopNoise(cbed.lapF,true);
  // the tide moving: a rushing band and a low roaring flow
  cbed.rushG=ctx.createGain(); cbed.rushG.gain.value=0; cbed.rushG.connect(caveBus);
  cbed.rushF=filt('bandpass',850,.7,cbed.rushG); loopNoise(cbed.rushF);
  cbed.flowG=ctx.createGain(); cbed.flowG.gain.value=0; cbed.flowG.connect(caveBus);
  loopNoise(filt('lowpass',260,.8,cbed.flowG),true);
  // high water: a low semitone rub (D / Eb) swells underneath — the cave is filling
  cbed.omenG=ctx.createGain(); cbed.omenG.gain.value=0; cbed.omenG.connect(caveBus);
  const of=filt('lowpass',150,1.4,cbed.omenG);
  [36.71,38.89].forEach(f=>{ const o=ctx.createOscillator(); o.type='sawtooth'; o.frequency.value=f; o.connect(of); o.start(); });
}
/* -- synth placeholders: (t, out, o) -- */
const CS={
  drip(t,out,o={}){ const f=o.f||rnd(900,2700), g=o.g||rnd(.04,.09);
    const s=osc('sine',f,t,t+.28,envGain(out,t,.001,g,0,.17)); s.frequency.setValueAtTime(f*.7,t); s.frequency.exponentialRampToValueAtTime(f*1.55,t+.035);
    noise(t,.006,filt('highpass',5000,.7,envGain(out,t,.0005,g*.35,0,.008))); },
  boom(t,out,o={}){ const g=o.g||.4, dur=o.dur||rnd(2.4,3.8);
    noise(t,dur+.5,filt('lowpass',130,.9,envGain(out,t,.35,g,dur*.25,dur*.75)),true);
    const s=osc('sine',40,t,t+dur+.3,envGain(out,t,.25,g*.6,dur*.2,dur*.7)); s.frequency.exponentialRampToValueAtTime(29,t+dur);
    noise(t+.2,dur,filt('lowpass',420,.7,envGain(out,t+.2,.6,g*.15,0,dur)),true); },
  slap(t,out,g){ const b=filt('bandpass',300,1.6,envGain(out,t,.02,g,0,.17)); b.frequency.setValueAtTime(280,t); b.frequency.exponentialRampToValueAtTime(rnd(800,1200),t+.11); noise(t,.22,b); },
  bubble(t,out,g,f){ f=f||rnd(180,520); const s=osc('sine',f,t,t+.09,envGain(out,t,.003,g,0,.06)); s.frequency.exponentialRampToValueAtTime(f*2.3,t+.05); },
  creak(t,out,o={}){ const dur=o.dur||rnd(.5,1.1), f=o.f||rnd(70,110), g=o.g||.06;
    const e=envGain(out,t,dur*.3,g,dur*.3,dur*.4), am=ctx.createGain(); am.gain.value=.5; am.connect(e);
    const lfo=ctx.createGain(); lfo.gain.value=.5; osc('square',o.rate||rnd(16,38),t,t+dur+.1,lfo); lfo.connect(am.gain);
    const s=osc('sawtooth',f,t,t+dur+.1,filt('bandpass',o.bp||rnd(350,620),5,am)); s.frequency.linearRampToValueAtTime(f*1.3,t+dur); },
  knock(t,out,o={}){ const g=o.g||.12;
    const s=osc('sine',o.f||210,t,t+.2,envGain(out,t,.002,g,0,.14)); s.frequency.exponentialRampToValueAtTime((o.f||210)*.68,t+.12);
    noise(t,.05,filt('bandpass',800,3,envGain(out,t,.001,g*.6,0,.04)));
    if(o.water!==false)CS.bubble(t+.03,out,g*.35,140); },
  crackle(t,out,g){ noise(t,.007,filt('highpass',rnd(3000,7000),.8,envGain(out,t,.0005,g,0,.008))); },
  enter(t,out,o={}){ // water-echo swell: a breaking wash through a sweeping low-pass, a boom under it, drips after
    const g=o.g||.3, b=filt('lowpass',200,1.2,envGain(out,t,.9,g,.4,1.8)); b.frequency.setValueAtTime(o.exit?1400:200,t); b.frequency.exponentialRampToValueAtTime(o.exit?260:1500,t+1.1); b.frequency.exponentialRampToValueAtTime(o.exit?180:300,t+3);
    noise(t,3.2,b,true); noise(t+.3,2.4,filt('bandpass',900,.8,envGain(out,t+.3,.8,g*.25,0,1.6)));
    S.thud(t+.15,{dest:out,g:g*.8,f0:70,f1:32,dur:.9,click:0});
    if(!o.exit) for(let i=0;i<4;i++)CS.drip(t+1+i*rnd(.25,.6),out,{g:.05}); },
  vein(t,out){ // crystalline rising chime + warm bloom
    S.chime(t,[74,81,86,89,93,98],{dest:out,g:.08,step:.075,decay:2.4}); S.sparkle(t+.35,{dest:out,g:.05});
    const e=envGain(out,t+.15,1.3,.06,1.2,2.8), lp=filt('lowpass',260,.9,e); lp.frequency.setValueAtTime(260,t+.15); lp.frequency.exponentialRampToValueAtTime(2000,t+1.6); lp.frequency.exponentialRampToValueAtTime(700,t+4.5);
    for(const m of [50,57,62,66,69]){ osc('sawtooth',midi(m),t+.15,t+5.6,lp); osc('sawtooth',midi(m)*1.004,t+.15,t+5.6,lp); }
    S.thud(t,{dest:out,g:.2,f0:120,f1:60,dur:.4,click:0}); },
  sealOpen(t,out){ // ink boils off, then an airy release
    for(let i=0;i<30;i++)CS.bubble(t+Math.random()*1.6,out,rnd(.03,.08),rnd(120,460));
    const b=filt('lowpass',300,1.3,envGain(out,t,.4,.22,.8,.7)); b.frequency.setValueAtTime(300,t); b.frequency.exponentialRampToValueAtTime(1000,t+1.5); noise(t,2,b,true);
    S.hiss(t+.2,{dest:out,dur:1.2,f0:300,f1:1400,g:.08,Q:1});
    S.whoosh(t+1.4,{dest:out,f0:700,f1:5200,dur:1.5,g:.22,Q:.9}); S.chime(t+1.6,[74,78,81,86],{dest:out,g:.06,step:.09,decay:2}); },
  gustWarn(t,out,lead){ // rising hiss + spray build, peaking on the burst
    const g=envGain(out,t,lead*.92,.2,0,.12), b=filt('bandpass',300,2,g); b.frequency.setValueAtTime(300,t); b.frequency.exponentialRampToValueAtTime(2800,t+lead); noise(t,lead+.2,b);
    noise(t+lead*.4,lead*.6+.1,filt('highpass',4200,.7,envGain(out,t+lead*.4,lead*.55,.09,0,.1)));
    S.rumble(t+lead*.5,{dest:out,g:.18,dur:lead*.6,f0:50,f1:70,lp:200,a:lead*.4}); },
  gustBurst(t,out){ const b=filt('lowpass',3200,.7,envGain(out,t,.015,.5,.15,1.1)); b.frequency.setValueAtTime(3200,t); b.frequency.exponentialRampToValueAtTime(500,t+1.2); noise(t,1.4,b);
    S.thud(t,{dest:out,g:.5,f0:90,f1:40,dur:.4,click:.2}); noise(t+.05,1.2,filt('highpass',3500,.7,envGain(out,t+.05,.01,.12,.1,.9))); },
  jarCapture(t,out){ // glassy swirl in
    const b=filt('bandpass',4200,2.5,envGain(out,t,.15,.14,.25,.35)), am=ctx.createGain(); am.gain.value=.6; b.frequency.setValueAtTime(4200,t); b.frequency.exponentialRampToValueAtTime(700,t+.75);
    const l=ctx.createGain(); l.gain.value=.4; osc('sine',22,t,t+.9,l); l.connect(am.gain); am.connect(b); noise(t,.85,am);
    [2093,2637,3136,4186].forEach((f,i)=>{ const tt=t+.1+i*.11; osc('sine',f*1.003,tt,tt+1.5,envGain(out,tt,.004,.05,0,1.3)); });
    S.chime(t+.78,[93,100],{dest:out,g:.08,step:.03,decay:1.2}); S.clank(t+.78,{dest:out,f:1600,g:.03}); },
  jarRelease(t,out){ // papery whoosh out
    S.clank(t,{dest:out,f:1500,g:.03}); const am=ctx.createGain(); am.gain.value=.55; const l=ctx.createGain(); l.gain.value=.45; osc('sine',24,t,t+1,l); l.connect(am.gain);
    const b=filt('bandpass',500,1.2,envGain(out,t,.18,.25,.15,.5)); b.frequency.setValueAtTime(500,t); b.frequency.exponentialRampToValueAtTime(3200,t+.6); am.connect(b); noise(t,1,am);
    S.sparkle(t+.25,{dest:out,g:.04}); },
  page(t,out){ for(let i=0;i<6;i++){ const tt=t+i*rnd(.04,.11); noise(tt,.03,filt('highpass',rnd(3000,6000),.8,envGain(out,tt,.002,rnd(.05,.1),0,.03))); }
    noise(t+.1,.4,filt('bandpass',1500,.8,envGain(out,t+.1,.12,.05,0,.25))); },
  wound(t,out){ // sub rumble + a low dissonant cluster swelling and fading + distant choir dissonance
    S.rumble(t,{dest:out,g:.6,dur:7,f0:40,f1:26,lp:160,a:1.5});
    const e=envGain(out,t,4,.09,3,6), lp=filt('lowpass',240,1.2,e);
    for(const m of [26,27,33,32]){ osc('sawtooth',midi(m),t,t+13.5,lp); osc('sawtooth',midi(m)*1.006,t,t+13.5,lp); }
    I.choir(out,t+1.5,[62,63,68,69],7,.03); },
  // brinelings
  chitter(t,out,g){ const n=4+(Math.random()*4|0); for(let i=0;i<n;i++){ const tt=t+i*rnd(.03,.06); noise(tt,.01,filt('bandpass',rnd(3500,6000),6,envGain(out,tt,.001,g,0,.01))); }
    const tt=t+n*.045, s=osc('sine',2600,tt,tt+.08,envGain(out,tt,.004,g*.3,0,.06)); s.frequency.linearRampToValueAtTime(3400,tt+.06); },
  scuttle(t,out,g){ for(let i=0;i<2;i++){ const tt=t+i*.013; noise(tt,.008,filt('bandpass',4200+i*900,3,envGain(out,tt,.0005,g,0,.008))); } },
  snap(t,out){ noise(t,.014,filt('highpass',2500,.8,envGain(out,t,.0005,.24,0,.015))); const s=osc('sine',1100,t,t+.06,envGain(out,t,.001,.12,0,.04)); s.frequency.exponentialRampToValueAtTime(480,t+.04);
    S.thud(t,{dest:out,g:.08,f0:300,f1:150,dur:.04,click:0}); },
  squeal(t,out){ const e=envGain(out,t,.01,.07,.08,.18), s=osc('sine',1700,t,t+.32,e); s.frequency.linearRampToValueAtTime(2700,t+.06); s.frequency.linearRampToValueAtTime(1500,t+.28);
    const v=ctx.createGain(); v.gain.value=120; osc('sine',30,t,t+.32,v); v.connect(s.frequency);
    osc('sawtooth',2200,t,t+.25,filt('bandpass',2400,4,envGain(out,t,.01,.03,.05,.15))); },
  brineDeath(t,out){ for(let i=0;i<4;i++){ const tt=t+i*.03; noise(tt,.03,filt('bandpass',rnd(900,1700),1,envGain(out,tt,.001,.2,0,.03))); }
    S.thud(t,{dest:out,g:.3,f0:200,f1:70,dur:.12});
    const b=filt('lowpass',900,1,envGain(out,t+.08,.02,.25,.1,.8)); b.frequency.setValueAtTime(900,t+.08); b.frequency.exponentialRampToValueAtTime(200,t+1); noise(t+.08,1,b,true);
    for(let i=0;i<8;i++)CS.bubble(t+.1+Math.random()*.8,out,.04,rnd(150,400)); },
  // a vein run dry, a seal first seen, a brineling knocked off the raft (each the fallback for its recording)
  veinDry(t,out){ S.thud(t,{dest:out,g:.12,f0:140,f1:80,dur:.12}); S.hiss(t+.05,{dest:out,dur:.35,f0:1800,f1:400,g:.05,Q:1.2}); },
  sealSeen(t,out){ S.rumble(t,{dest:out,g:.15,dur:1.6,f0:44,f1:38,lp:160}); S.hiss(t+.3,{dest:out,dur:.9,f0:300,f1:700,g:.04}); },
  splash(t,out){ CS.slap(t,out,.2); for(let i=0;i<6;i++)CS.bubble(t+.05+i*.05,out,.05,rnd(140,380)); },
  nibble(t,out){ for(let i=0;i<3;i++){ const tt=t+i*.035; noise(tt,.012,filt('bandpass',rnd(1800,3200),2,envGain(out,tt,.001,.06,0,.012))); } },
  // the Undertow
  rope(t,out,g){ CS.creak(t,out,{f:rnd(42,62),bp:rnd(260,380),dur:rnd(1.1,2),g:g||.1,rate:rnd(9,18)}); },
  uHiss(t,out){ S.hiss(t,{dest:out,dur:1.1,f0:140,f1:1100,g:.3,Q:1.5}); S.growl(t,{dest:out,f:38,dur:1.1,g:.25,lp:300}); },
  lash(t,out){ S.whoosh(t,{dest:out,f0:300,f1:3000,dur:.3,g:.5}); noise(t+.22,.03,filt('highpass',1500,.7,envGain(out,t+.22,.001,.4,0,.04))); S.thud(t+.22,{dest:out,g:.5,f0:120,f1:40,dur:.3}); },
  surge(t,out){ const b=filt('lowpass',200,1,envGain(out,t,.5,.6,.9,1.2)); b.frequency.setValueAtTime(200,t); b.frequency.exponentialRampToValueAtTime(950,t+1); b.frequency.exponentialRampToValueAtTime(300,t+2.4); noise(t,2.6,b,true);
    S.rumble(t,{dest:out,g:.55,dur:2.4,f0:55,f1:30}); noise(t+.5,1.8,filt('highpass',3000,.7,envGain(out,t+.5,.4,.08,.4,.9))); },
  grab(t,out){ for(let i=0;i<14;i++)CS.bubble(t+Math.random()*.9,out,.08,rnd(110,300));
    const b=filt('lowpass',1200,1.5,envGain(out,t,.1,.22,.4,.5)); b.frequency.setValueAtTime(1200,t); b.frequency.exponentialRampToValueAtTime(150,t+.9); noise(t,1,b,true); },
  uHurt(t,out){ S.moan(t,{dest:out,f:65,dur:1.6,g:.3}); CS.rope(t+.1,out,.12); },
  uDeath(t,out){ let tt=t; for(let i=0;i<10;i++){ CS.creak(tt,out,{f:rnd(50,90),dur:.35,g:.1,bp:420}); noise(tt+.3,.02,filt('highpass',1800,.7,envGain(out,tt+.3,.001,.2,0,.03))); tt+=.5*Math.pow(.82,i); }
    S.dissolve(t+.5,{dest:out,dur:3.5,g:.35}); S.rumble(t,{dest:out,g:.6,dur:4,f0:50,f1:24}); }
};
/** play a cave sound: the recorded file `name` if loaded, else the synth fallback CS[synth] */
function cfx(name,pos,synth,o={}){
  if(!ctx)return null; cv.log.push(name); if(cv.log.length>60)cv.log.shift();
  if(hasSfx(name)){ const po=Object.assign({pos,ref:o.ref||4},o.sfx||{});
    if(o.delay>0){ setTimeout(()=>playSfx(name,po),o.delay*1000); return true; }
    const h=playSfx(name,po); if(h)return h; }
  const out=o.dest||(pos?at(pos,o.ref||4):sfxBus); CS[synth](ctx.currentTime+(o.delay||0),out,o.arg); return true;
}
/* -- per-frame state & beds -- */
function caveRead(){
  const C=G.cave; if(!C){ cv.inside=false; return; }
  cv.inside=C.inside!==undefined?!!C.inside:cv.evtInside;
  if(!cv.inside)return;
  cv.oy=C.origin?C.origin.y:60;
  try{ cv.room=(C.room?C.room(G.player.pos):null)||cv.evtRoom; }catch(_){ cv.room=cv.evtRoom; }
  try{ cv.lit=!!(cv.room&&C.isLit&&C.isLit(cv.room)); }catch(_){ cv.lit=false; }
  try{ cv.water=C.water?C.water():0; }catch(_){ cv.water=0; }
}
let caveLastT=0;
function updateCave(_dt,mode){
  caveRead();
  const dt=U.clamp(ctx.currentTime-(caveLastT||ctx.currentTime),0,1); caveLastT=ctx.currentTime;   // audio clock: real-world pacing
  const t=ctx.currentTime, play=mode==='play', k0=cv.k;
  cv.k=U.damp(cv.k,cv.inside?1:0,cv.inside?1.6:2.2,dt); if(cv.k<.001&&!cv.inside)cv.k=0;
  const k=cv.k;
  if(k===0&&k0===0)return;   // island: nothing to do (sends already parked at 0)
  // tide speed (m/s of cave water) and how close the water is to the player's feet
  if(cv.lastW!=null&&dt>0)cv.rate=U.damp(cv.rate,(cv.water-cv.lastW)/dt,1.5,dt); cv.lastW=cv.water;
  const rushK=U.clamp(Math.abs(cv.rate)/.03,0,1), pY=G.player.pos.y-cv.oy;
  cv.near=U.clamp(1-(pY-cv.water)/4,0,1); cv.hiW=sstep((cv.water-.6)/.9); cv.surge=U.damp(cv.surge,0,.5,dt);
  // acoustics: island hall reverb → long dark cave reverb
  tgt(revSend.gain,revBase*(1-k)+.03*k,.3); tgt(mSend.gain,.55*(1-k*.85),.3); tgt(aSend.gain,.15*(1-k),.3);
  tgt(caveSend.gain,.62*k,.3); tgt(caveAmbSend.gain,.5*k,.3); tgt(caveMusSend.gain,.95*k,.3);
  const st=rec.state, boss=st==='caveBoss';
  tgt(caveCoreSend.gain,k*(boss?.22:.75),.6);
  // the island stems are muffled by rock; the dungeon recording (own low-pass on its core) is the cave's own music, left open
  if(recCaveLP)tgt(recCaveLP.frequency,k>.5&&!boss&&st!=='caveResolve'&&!(caveLive()&&CAVE_MIX[st])?(st==='caveCombat'?2400:900):20000,.8);
  // beds
  tgt(caveBus.gain,k*(mode==='paused'?.6:1),.3);
  tgt(cbed.droneG.gain,cv.lit?.03:.085,1.5); tgt(cbed.droneF.frequency,cv.lit?320:185,1.5); tgt(cbed.litG.gain,cv.lit?.012:0,2);
  tgt(cbed.lapG.gain,.03+.09*cv.near,.6); tgt(cbed.lapF.frequency,300+cv.near*260+Math.sin(t*.7)*60,.4);
  tgt(cbed.rushG.gain,.07*rushK*(1+cv.hiW*.6),.8); tgt(cbed.rushF.frequency,650+rushK*500+Math.sin(t*1.3)*120,.3);
  tgt(cbed.flowG.gain,.12*rushK,.8);
  tgt(cbed.omenG.gain,cv.hiW*(cv.rate>0?.07:.035),2);
  if(!play||!cv.inside)return;
  // one-shots around the player
  const P=G.player.pos;
  if((cv.dripT-=dt)<=0){ cv.dripT=rnd(.25,1.5); const a=Math.random()*6.283, r=rnd(2,12);
    const pos=new THREE.Vector3(P.x+Math.cos(a)*r,P.y+rnd(1.5,5),P.z+Math.sin(a)*r);
    cfx('cave_drip',pos,'drip',{ref:3}); if(Math.random()<.2)cfx('cave_drip',pos,'drip',{ref:3,delay:rnd(.15,.4)}); }
  if((cv.boomT-=dt)<=0){ cv.boomT=rnd(8,15); const a=Math.random()*6.283;
    cfx('cave_boom',new THREE.Vector3(P.x+Math.cos(a)*30,P.y-3,P.z+Math.sin(a)*30),'boom',{ref:14}); cv.surge=1; }
  if((cv.lapT-=dt)<=0){ cv.lapT=rnd(.5,1.6)/(.5+cv.near); const a=Math.random()*6.283, wy=G.cave.waterWorld?G.cave.waterWorld():cv.oy+cv.water;
    const lg=.015+.05*cv.near; cfx('cave_lap',new THREE.Vector3(P.x+Math.cos(a)*rnd(2,6),wy,P.z+Math.sin(a)*rnd(2,6)),'slap',{ref:3,arg:lg,sfx:{gain:lg/.065,vary:.08}}); }   // level as the synth's: full at the waterline
  if(rushK>.1&&(cv.bubT-=dt)<=0){ cv.bubT=rnd(.08,.5)/rushK; CS.bubble(t,at(new THREE.Vector3(P.x+rnd(-6,6),P.y-1,P.z+rnd(-6,6)),3),.02+.03*rushK*(1+cv.hiW)); }
  // floating crates in the stair room knock softly against each other
  if(cv.room==='stair'&&(cv.crateT-=dt)<=0){ cv.crateT=rnd(1.8,4.5); let c=anchor('stair','crates'); if(Array.isArray(c))c=c[(Math.random()*c.length)|0];
    const pos=V3(c)||pNear(0); cfx('cave_crate_knock',pos,'knock',{ref:4,arg:{g:.07,f:rnd(170,240)}}); }
  // raft drifting: creak loop + water knocks, following the raft
  const R=cv.raft;
  if(R.drift){ const rp=raftPos(); if((R.creakT-=dt)<=0){ R.creakT=rnd(.9,2.2); cfx('cave_raft_creak',rp,'creak',{ref:5,arg:{g:.07}}); }
    if((R.knockT-=dt)<=0){ R.knockT=rnd(1.6,3.4); cfx('cave_raft_knock',rp,'knock',{ref:5,arg:{g:.1,f:150}}); } }
  // seals being fed: moth crackle on ink
  for(const [id,F] of cv.feeds){ if(t>F.until){ cv.feeds.delete(id); continue; }
    const out=at(F.pos,4); for(let n=(t<F.thin?9:28)*dt;n>0;n-=1)if(Math.random()<Math.min(1,n))CS.crackle(t+Math.random()*dt,out,rnd(.02,.06));
    if(Math.random()<dt*1.2)S.hiss(t,{dest:out,dur:rnd(.2,.4),f0:2500,f1:5000,g:.03,Q:1}); }
  // after the reveal the Wound throbs, slow and low, while you're in the arena
  if(cv.wound&&cv.room==='arena'&&(cv.woundT-=dt)<=0){ cv.woundT=3.2; const wp=V3(anchor('arena','wound'))||pNear(-6);
    const o=at(wp,12), s=osc('sine',34,t,t+1.6,envGain(o,t,.25,.22,.2,1.1)); s.frequency.exponentialRampToValueAtTime(27,t+1.4); }
}
function raftPos(){ const R=cv.raft, C=G.cave, pz=G.cavePuzzles;
  const cand=(pz&&pz.raft&&(pz.raft.pos||(pz.raft.mesh&&pz.raft.mesh.position)||(pz.raft.g&&pz.raft.g.position)))||(C&&C.raft&&C.raft.pos)||R.pos||anchor('channel','raftStart');
  return V3(cand)||pNear(0); }
function veinPos(room){ const vs=G.cavePuzzles&&G.cavePuzzles.veins; if(!vs||!vs.length)return null; const P=G.player.pos; let best=null,bd=1e9;
  for(const v of vs){ const p=v&&(v.pos||(v.mesh&&v.mesh.position)); if(!p||(room&&v.room&&v.room!==room))continue; const d=Math.hypot(p.x-P.x,p.z-P.z); if(d<bd){bd=d;best=p;} }
  return V3(best); }
function sealPos(e){ const id=e&&(e.id||e.room)||''; const r=String(id).split('.')[0];
  const ps=G.cavePuzzles&&G.cavePuzzles.seals&&G.cavePuzzles.seals[id];
  return V3(e&&e.pos)||V3(ps&&ps.pos)||V3(anchor(r,'seal'))||(r==='arena'?V3(anchor('arena','door')):null)||pNear(1); }
/* -- cave monsters (brineling, undertow): called from updateMonsterSounds for m.kind in {brineling, undertow} -- */
const cmon=new WeakMap();
function caveMonster(m){
  const t=ctx.currentTime, P=G.player.pos; let M=cmon.get(m);
  if(!M){ M={state:m.state,last:V3(m.pos),acc:0,chit:rnd(.5,3),creak:rnd(.5,2),nib:0,hit:m.lastHit,dead:false,lt:t}; cmon.set(m,M); return; }
  const dt=Math.min(.2,t-M.lt); M.lt=t;
  const d=Math.hypot(m.pos.x-P.x,m.pos.z-P.z), s=m.state||'', prev=M.state; M.state=s;
  const bpos=()=>new THREE.Vector3(m.pos.x,m.pos.y+(m.kind==='undertow'?3:.4),m.pos.z);
  const dying=!m.alive||m.dying||/dying|dead|dissolve|unravel/.test(s);
  if(m.kind==='brineling'){
    if(dying){ if(!M.dead&&d<45){ M.dead=true; cfx('brineling_death',bpos(),'brineDeath',{ref:4}); } return; }
    if(d>28){ M.last.copy(m.pos); return; }
    // hits (player or swarm) show up as lastHit changes
    if(m.lastHit!=null&&m.lastHit!==M.hit){ M.hit=m.lastHit; cfx('brineling_hurt',bpos(),'squeal',{ref:4}); }
    else if(s!==prev&&s==='hurt')cfx('brineling_hurt',bpos(),'squeal',{ref:4});
    if(s!==prev&&s==='windup')cfx('brineling_chitter',bpos(),'chitter',{ref:4,arg:.09});           // claws raised, rattling
    if(s!==prev&&/attack|snap|pinch|bite|strike/.test(s))cfx('brineling_snap',bpos(),'snap',{ref:4});
    // scuttle clicks by distance travelled
    const mv=Math.hypot(m.pos.x-M.last.x,m.pos.z-M.last.z); M.last.copy(m.pos);
    if(mv<2){ M.acc+=mv; if(M.acc>.22){ M.acc=0; const sg=rnd(.025,.05); cfx('brineling_scuttle',bpos(),'scuttle',{ref:3,arg:sg,sfx:{gain:sg/.05}}); } }
    if(/eat|feed|nibble/.test(s)&&(M.nib-=dt)<=0){ M.nib=rnd(.2,.32); CS.nibble(t,at(bpos(),3)); }
    if((M.chit-=dt)<=0){ const hunting=s&&s!=='idle'; M.chit=hunting?rnd(.8,2):rnd(1.8,4.5); if(d<20)cfx('brineling_chitter',bpos(),'chitter',{ref:3,arg:hunting?.06:.04,sfx:{gain:hunting?.7:.45}}); }   // quieter than the wind-up rattle, as the synth is
    return;
  }
  // the Undertow
  if(dying){ if(!M.dead){ M.dead=true; undertowFx('death',bpos()); } return; }
  if(m.lastHit!=null&&m.lastHit!==M.hit){ M.hit=m.lastHit; undertowFx('hurt',bpos()); }
  if(s!==prev)undertowFx(s,bpos());
  if((M.creak-=dt)<=0){ M.creak=rnd(1,2.5); if(d<45)cfx('undertow_creak',bpos(),'rope',{ref:9}); }
}
/** the Undertow's voice by action/state name (also callable directly: G.audio.cave.undertow(action,pos)) */
function undertowFx(a,pos){ if(!ctx)return false; pos=V3(pos)||pNear(2); const o={ref:10};
  if(/wind|coil|tele|prep|charge|aim/.test(a))return cfx('undertow_hiss',pos,'uHiss',o);
  if(/lash|strike|whip|attack|slam/.test(a))return cfx('undertow_lash',pos,'lash',o);
  if(/surge|sweep|rise|intro|emerge/.test(a))return cfx('undertow_surge',pos,'surge',o);
  if(/grab|drag|pull|drown/.test(a))return cfx('undertow_grab',pos,'grab',o);
  if(/hurt|stagger|stun/.test(a))return cfx('undertow_hurt',pos,'uHurt',o);
  if(/death|dying|dead|dissolve|unravel/.test(a))return cfx('undertow_death',pos,'uDeath',{ref:14});
  if(/creak/.test(a))return cfx('undertow_creak',pos,'rope',o);
  return false; }
/* -- events -- */
function wireCave(){
  const now=()=>ctx.currentTime;
  G.on('loop:start',()=>requestCave());
  G.on('cave:enter',e=>{ requestCave(); cv.evtInside=true; cv.evtRoom=(e&&e.room)||cv.evtRoom||'mouth'; cv.lastW=null; if(!ctx)return; cfx('cave_enter',null,'enter',{dest:caveVerbIn(),arg:{g:.3}}); });
  G.on('cave:exit',()=>{ cv.evtInside=false; cv.raft.drift=false; cv.feeds.clear(); if(!ctx)return; cfx('cave_exit',null,'enter',{dest:caveVerbIn(),arg:{g:.26,exit:true}}); });
  G.on('cave:room',e=>{ if(e&&e.id)cv.evtRoom=e.id; });
  // veins: cave_puzzles emits cave:lit {room, restored} (restored = loaded from a save: silent) and cave:veinDry {room}
  G.on('cave:lit',e=>{ if(!ctx||(e&&e.restored))return; cfx('cave_vein_light',V3(e&&e.pos)||veinPos(e&&e.room)||pNear(1.4),'vein',{ref:7}); });
  G.on('cave:veinDry',e=>{ if(!ctx)return; cfx('cave_vein_dry',veinPos(e&&e.room)||pNear(1.4),'veinDry',{ref:4}); });
  // seals: cave:seal {id, state:'feed'|'stall'|'stop'|'seen'}; feed repeats while moths are feeding
  G.on('cave:seal',e=>{ if(!ctx)return; const id=(e&&(e.id||e.room))||'seal', st=e&&e.state, F=cv.feeds.get(id);
    if(st==='stop'){ cv.feeds.delete(id); return; }
    if(st==='seen'){ cfx('cave_seal_seen',sealPos(e),'sealSeen',{ref:6}); return; }
    // 'feed' fires once when feeding starts and lasts until 'stop' / cave:sealOpen (60 s safety); 'stall' thins it for a few s
    if(st==='stall'){ if(F)F.thin=now()+3; return; }
    const dur=(e&&e.dur)||60; if(F)F.until=Math.max(F.until,now()+dur); else { cv.feeds.set(id,{pos:sealPos(e),until:now()+dur,thin:0}); cv.log.push('cave_seal_crackle'); } });
  G.on('cave:sealOpen',e=>{ const id=(e&&(e.id||e.room))||'seal'; const F=cv.feeds.get(id); cv.feeds.delete(id); if(!ctx||(e&&e.restored))return; cfx('cave_seal_open',F?F.pos:sealPos(e),'sealOpen',{ref:6}); });
  // raft: loaded | drifting | slack | pushed | taken | arrived | done, plus {bump:true}
  G.on('cave:raft',e=>{ if(!ctx)return; const st=String((e&&e.state)||''); if(e&&e.pos)cv.raft.pos=V3(e.pos);
    if(!(e&&e.bump)){ if(/^drift/.test(st)){ cv.raft.drift=true; cv.raft.creakT=0; } else if(/slack|stop|still|idle|arriv|done|taken|end|dock/.test(st))cv.raft.drift=false; }
    if(st==='loaded')S.clank(now(),{dest:at(raftPos(),4),f:420,g:.07});
    cfx('cave_raft_knock',raftPos(),'knock',{ref:5,arg:{g:e&&e.bump?.08:.12,f:160}}); });
  G.on('brineling:board',e=>{ if(!ctx)return; const p=V3(e&&e.pos)||raftPos(), o=at(p,4), t=now(); for(let i=0;i<4;i++)CS.scuttle(t+i*.05,o,.05); CS.knock(t+.12,o,{g:.07,f:190}); });
  // raft raiders: claws on the edge (a slap of water, chitter, the planks knock), knocked off (a heavy splash), a moth dragged under (a bubble)
  G.on('brineling:grip',e=>{ if(!ctx)return; const p=V3(e&&e.pos)||raftPos(), o=at(p,4), t=now(); CS.slap(t,o,.12); CS.chitter(t+.15,o,.07); CS.knock(t+.3,o,{g:.06,f:170}); CS.chitter(t+.8,o,.06); CS.slap(t+.9,o,.06); });
  G.on('brineling:splash',e=>{ if(!ctx)return; cfx('brineling_splash',V3(e&&e.pos)||raftPos(),'splash',{ref:4}); });
  G.on('moths:lost',e=>{ if(!ctx||!(e&&e.snatch))return; const p=V3(e.pos)||raftPos(), o=at(p,4); CS.bubble(now()+.3,o,.05,rnd(300,600)); });
  // gusts: cave:gust {pos, phase:'telegraph', lead} then {phase:'burst'} per vent; no phase = both, burst after lead
  G.on('cave:gust',e=>{ if(!ctx)return; const pos=V3(e&&e.pos)||pNear(0), ph=(e&&e.phase)||'';
    if(Math.hypot(pos.x-G.player.pos.x,pos.z-G.player.pos.z)>35)return;
    const L=(e&&e.lead!=null)?Math.max(0,+e.lead):1.2, warn=ph==='telegraph'||ph==='warn'||!ph, burst=ph==='burst'||!ph;
    if(warn&&L>.05){ const h=hasSfx('cave_gust_warn')?playSfx('cave_gust_warn',{pos,ref:6,peakAt:L}):null; cv.log.push('cave_gust_warn'); if(!h)CS.gustWarn(now(),at(pos,6),L); }
    if(burst)cfx('cave_gust_burst',pos,'gustBurst',{ref:6,delay:ph?0:L}); });
  // the jar: cave:jar {action:'give'|'capture'|'release', count}
  G.on('cave:jar',e=>{ if(!ctx)return; const a=String((e&&e.action)||'');
    if(a==='give'){ const t=onGrid(now(),PULSE); S.chime(t,[74,81,86,93],{g:.08,step:.08,decay:2}); S.clank(t,{f:1500,g:.03}); return; }
    const rel=/rel|out|open/.test(a); cfx(rel?'cave_jar_release':'cave_jar_capture',pNear(1.2),rel?'jarRelease':'jarCapture',{ref:3}); });
  G.on('cave:page',()=>{ if(!ctx)return; cfx('cave_page',null,'page'); });
  G.on('cave:bossStart',()=>{ cv.boss=true; cv.bossT=ctx?now():0; cv.resolveUntil=0; if(!ctx)return; const t=onGrid(now(),BEAT);
    S.rumble(t,{g:.55,dur:3,f0:48,f1:28,lp:260}); phrase('horn',synthBus,t+.4,MOTIF,{tr:-12,g:.08,unit:PULSE*1.15}); });
  // the fight stood down unfinished (left the arena or the cave, or died): the boss song fades back to the cave
  G.on('cave:bossEnd',()=>{ cv.boss=false; });
  // phase change: the motif on low horn, on the bar grid
  G.on('cave:bossPhase',e=>{ if(!ctx)return; const t=onGrid(now(),BAR), n=(e&&e.n)||0;
    phrase('horn',synthBus,t,n>=2?MOTIF.concat(MOTIF_ANSWER):MOTIF,{tr:-12,g:.09}); S.rumble(t,{g:.3,dur:2,f0:50,f1:30,lp:220}); });
  // defeat: a long D-major resolution (choir + bells, the motif in major), then the uneasy hold
  G.on('cave:bossDead',()=>{ cv.boss=false; if(!ctx)return; const t=onGrid(now()+1,BEAT); cv.resolveUntil=t+17; recDip(t,.3,9);
    I.choir(synthBus,t,[50,57,62,66,69],11,.07);
    [[0,62,.3,8],[1,66,.18,6],[2,69,.16,6],[3,74,.14,7]].forEach(([b,m,g,dd])=>S.bell(t+b*BEAT,m,{g,decay:dd,dest:synthBus}));
    phrase('musicBox',synthBus,t+4*BEAT,MOTIF_CURED,{tr:12,g:.14,unit:PULSE*1.3}); phrase('horn',synthBus,t+4*BEAT,MOTIF_CURED,{g:.05,unit:PULSE*1.3});
    I.pad(synthBus,t+9*BEAT,[50,57,62,66],7,.035,1100); S.bell(t+12*BEAT,62,{g:.12,decay:8,dest:synthBus}); });
  G.on('cave:wound',e=>{ if(!ctx)return; const t=now(); cv.wound=true; cv.woundT=6; cv.holdUntil=Math.max(t,cv.resolveUntil)+22;
    cfx('cave_wound',V3(e&&e.pos)||V3(anchor('arena','wound'))||null,'wound',{ref:14}); });
}
let cvIn=null;
function caveVerbIn(){ if(!cvIn){ cvIn=ctx.createGain(); cvIn.gain.value=1; cvIn.connect(sfxBus); const s=ctx.createGain(); s.gain.value=.8; cvIn.connect(s); s.connect(caveVerb); } return cvIn; }
const caveAPI={ get active(){return cv.inside;}, get mix(){return +cv.k.toFixed(3);},
  get reverbMix(){return caveSend?+caveSend.gain.value.toFixed(3):0;}, get islandReverb(){return revSend?+revSend.gain.value.toFixed(3):0;},
  get room(){return cv.room;}, get lit(){return cv.lit;}, get water(){return cv.water;}, get tideRate(){return +cv.rate.toFixed(4);},
  get highWater(){return +cv.hiW.toFixed(3);}, get music(){return rec.state;}, get boss(){return cv.boss;}, get wound(){return cv.wound;},
  get drifting(){return cv.raft.drift;}, get feeding(){return cv.feeds.size;}, get log(){return cv.log.slice();},
  levels(){ if(!ctx)return null; const v=g=>+g.gain.value.toFixed(4);
    return {bus:v(caveBus),drone:v(cbed.droneG),lit:v(cbed.litG),lap:v(cbed.lapG),rush:v(cbed.rushG),flow:v(cbed.flowG),omen:v(cbed.omenG),wind:v(amb.windG),surf:v(amb.surfG),surfHz:Math.round(amb.surfF.frequency.value),recLP:recCaveLP?Math.round(recCaveLP.frequency.value):null}; },
  sfxNames:CAVE_SFX, synth:CS,
  /** play any cave sound by its reserved name (recorded if present, synth otherwise) */
  play(name,pos){ const map={cave_enter:'enter',cave_drip:'drip',cave_boom:'boom',cave_vein_light:'vein',cave_seal_open:'sealOpen',cave_raft_creak:'creak',cave_raft_knock:'knock',cave_crate_knock:'knock',
      cave_gust_burst:'gustBurst',cave_jar_capture:'jarCapture',cave_jar_release:'jarRelease',cave_page:'page',cave_wound:'wound',cave_lap:'slap',cave_vein_dry:'veinDry',cave_seal_seen:'sealSeen',brineling_splash:'splash',brineling_chitter:'chitter',brineling_scuttle:'scuttle',
      brineling_snap:'snap',brineling_hurt:'squeal',brineling_death:'brineDeath',undertow_creak:'rope',undertow_hiss:'uHiss',undertow_lash:'lash',undertow_surge:'surge',undertow_grab:'grab',undertow_hurt:'uHurt',undertow_death:'uDeath'};
    return map[name]?!!cfx(name,V3(pos),map[name]):false; },
  /** moth crackle on a seal for `dur` s (same as emitting cave:seal) */
  feed(id,pos,dur){ G.emit('cave:seal',{id,pos,dur}); },
  undertow:undertowFx, testMonsters:extraMon };


/* =====================================================================
   THE HAMLET UNDERCROFT — ambience (dripping brick, a low choir hum, the mill-race), the Nameless, Aldous Crane.
   Inert until the player is inside (G.undercroft.inside, or by position at O = (0, 60, −800) before undercroft.js lands).
   Recorded files: each sound first tries a recorded SFX under its reserved name (add the stem to SFX_LIST once
   sfx/<name>.mp3 exists — reserved Suno names: crane_recite, crane_quill, crane_pages, crane_split, crane_death,
   nameless_grab, glass_raise) and falls back to the synth version below.
   ===================================================================== */
const UC_SFX=['crane_recite','crane_quill','crane_pages','crane_split','crane_death','nameless_grab','glass_raise',
  'uc_drip','uc_enter','uc_ledger','uc_hit','uc_resolve','nameless_murmur','nameless_hurt','nameless_death','uc_creak','nameless_lunge',
  'crane_quill_wind','crane_pages_wind'];
const uc={k:0,inside:false,evtInside:false,room:null,lit:false,boss:false,dripT:1,creakT:6,murT:0,log:[]};
const ubed={};
const MILL_NEAR=.16, MILL_FAR=.012, MILL_SHIMMER=.1;   // the mill-race: level beside the wheel, level everywhere else, shimmer depth (each of two slow LFOs)
const UC_O=new THREE.Vector3(0,60,-800);
function ucW(x,y,z){ const u=G.undercroft; if(u&&u.toWorld){ try{ const v=u.toWorld(x,y,z); if(v)return new THREE.Vector3(v.x,v.y,v.z); }catch(_){} } const o=(u&&u.origin)||UC_O; return new THREE.Vector3(o.x+x,o.y+y,o.z+z); }
function buildUndercroft(){
  ubed.bus=ctx.createGain(); ubed.bus.gain.value=0; ubed.bus.connect(ambBus);
  // a low choir hum: three wordless voices on D–F–A, very slow vibrato, behind the brick
  ubed.choirG=ctx.createGain(); ubed.choirG.gain.value=0; ubed.choirG.connect(ubed.bus);
  const f1=filt('bandpass',560,5,ubed.choirG), f2=filt('bandpass',920,7,ubed.choirG), lp=filt('lowpass',900,.7,f1); void lp;
  [[50,0],[53,.31],[57,.67],[38,.13]].forEach(([m,ph])=>{ const s=ctx.createOscillator(); s.type='sawtooth'; s.frequency.value=midi(m)*(1+(Math.random()-.5)*.004);
    const v=ctx.createGain(); v.gain.value=midi(m)*.006; const l=ctx.createOscillator(); l.frequency.value=.18+ph*.2; l.connect(v); v.connect(s.frequency); l.start();
    const g=ctx.createGain(); g.gain.value=m<40?.5:1; s.connect(g); g.connect(f1); g.connect(f2); s.start(); });
  ubed.choirLfo=ctx.createGain(); ubed.choirLfo.gain.value=.012; const cl=ctx.createOscillator(); cl.frequency.value=.07; cl.connect(ubed.choirLfo); ubed.choirLfo.connect(ubed.choirG.gain); cl.start();
  // the mill-race: running water in a stone channel (bright chatter + low body), louder near the mill
  // (millG is the level by distance; millT rides after it and only ever scales it: a slow, uneven shimmer of ±MILL_SHIMMER×2
  // at most, so the water is as quiet away from the mill as millG says. An LFO added straight onto millG's gain swamps it.)
  ubed.millT=ctx.createGain(); ubed.millT.gain.value=1; ubed.millT.connect(ubed.bus);
  ubed.millG=ctx.createGain(); ubed.millG.gain.value=0; ubed.millG.connect(ubed.millT);
  ubed.millF=filt('bandpass',900,.9,ubed.millG); loopNoise(ubed.millF);
  loopNoise(filt('lowpass',320,.8,ubed.millG),true);
  [.31,.73].forEach(f=>{ const d=ctx.createGain(); d.gain.value=MILL_SHIMMER; const l=ctx.createOscillator(); l.frequency.value=f; l.connect(d); d.connect(ubed.millT.gain); l.start(); });
  // a dry, close room tone (packed earth and brick)
  ubed.roomG=ctx.createGain(); ubed.roomG.gain.value=0; ubed.roomG.connect(ubed.bus); loopNoise(filt('lowpass',140,.7,ubed.roomG),true);
}
/* -- synth placeholders: (t, out, o) -- */
const US={
  drip(t,out,o={}){ const f=o.f||rnd(1400,2600), g=o.g||rnd(.03,.07);  // brick: a short, dry tick and a tiny slap back off the vault
    const s=osc('sine',f,t,t+.12,envGain(out,t,.001,g,0,.08)); s.frequency.exponentialRampToValueAtTime(f*1.4,t+.025);
    noise(t,.01,filt('highpass',4000,.7,envGain(out,t,.0005,g*.5,0,.01)));
    const s2=osc('sine',f*1.1,t+.07,t+.16,envGain(out,t+.07,.001,g*.25,0,.06)); void s2; },
  creak(t,out){ const s=osc('sawtooth',rnd(60,90),t,t+1.2,filt('bandpass',rnd(300,520),5,envGain(out,t,.3,.035,.3,.5))); s.frequency.linearRampToValueAtTime(rnd(90,120),t+1); },
  enter(t,out,o={}){ CS.creak(t,out,{f:80,bp:420,dur:.9,g:.08,rate:22}); S.thud(t+.85,{dest:out,g:.35,f0:110,f1:50,dur:.35}); if(!o.exit)for(let i=0;i<3;i++)US.drip(t+1.3+i*rnd(.3,.6),out); },
  recite(t,out){ S.voice(t,10+(Math.random()*6|0),{dest:out,f:88,g:.07}); I.choir(out,t+.2,[50,57],2.6,.012); },
  quill(t,out){ for(let i=0;i<9;i++){ const tt=t+i*.028; noise(tt,.02,filt('bandpass',rnd(3000,5200),4,envGain(out,tt,.001,.12,0,.02))); }   // a scratch of nib on vellum…
    for(let i=0;i<6;i++)S.thud(t+.08+i*.04,{dest:out,g:.16,f0:150,f1:60,dur:.1,click:.5}); S.whoosh(t,{dest:out,f0:400,f1:2600,dur:.3,g:.18}); },          // …then the ink stabs
  pages(t,out){ for(let i=0;i<22;i++){ const tt=t+Math.random()*.45; noise(tt,.025,filt('bandpass',rnd(1500,4500),1.5,envGain(out,tt,.002,rnd(.04,.1),0,.03))); }
    S.whoosh(t,{dest:out,f0:500,f1:3000,dur:.5,g:.2,Q:.8}); },
  split(t,out){ US.pages(t,out); I.choir(out,t,[50,53,56,61],2.8,.05); S.rumble(t,{dest:out,g:.25,dur:1.6,f0:60,f1:40}); },
  death(t,out){ I.choir(out,t,[62,57,53,50],4.5,.06); S.dissolve(t+.4,{dest:out,dur:3.2,g:.2}); for(let i=0;i<5;i++)US.pages(t+i*.5,out); S.bell(t+3.6,50,{dest:out,g:.12,decay:4}); },
  grab(t,out){ S.moan(t,{dest:out,f:150,dur:1.1,g:.11}); const b=filt('bandpass',700,1.2,envGain(out,t,.6,.06,.2,.3)); noise(t,1.2,b); },   // a breathy rising moan + cloth
  nLunge(t,out){ S.whoosh(t,{dest:out,f0:300,f1:1400,dur:.35,g:.18}); },
  // the Tithe-Keeper's wind-ups (the fallback for crane_quill_wind / crane_pages_wind): o.lead = s until the strike
  qWind(t,out,o){ S.hiss(t,{dest:out,dur:o.lead||1,f0:1200,f1:4200,g:.08,Q:3}); },
  pWind(t,out,o){ const L=o.lead||1; for(let i=0;i<10;i++){ const tt=t+L*i/10; noise(tt,.03,filt('bandpass',rnd(1800,4000),1.5,envGain(out,tt,.002,.03+.06*i/10,0,.03))); } },
  murmur(t,out){ S.voice(t,3+(Math.random()*3|0),{dest:out,f:120,g:.035}); },
  nHurt(t,out){ for(let i=0;i<3;i++){ const tt=t+i*.03; noise(tt,.04,filt('bandpass',rnd(1200,2600),2,envGain(out,tt,.002,.12,0,.05))); } S.moan(t+.05,{dest:out,f:200,dur:.5,g:.07}); },
  nDeath(t,out){ S.dissolve(t,{dest:out,dur:1.4,g:.16}); S.moan(t,{dest:out,f:170,dur:1.6,g:.08}); },
  glass(t,out,o={}){ if(o.on===false){ S.chime(t,[86,81],{dest:out,g:.035,step:.05,decay:.6}); return; }
    S.chime(t,[81,86,88,93],{dest:out,g:.045,step:.06,decay:1.6}); S.whoosh(t,{dest:out,f0:1800,f1:5200,dur:.5,g:.06,Q:2}); },
  ledger(t,out){ I.choir(out,t,[38,45,50,51],3,.05); S.hiss(t,{dest:out,dur:2.4,f0:900,f1:2400,g:.05,Q:2}); },
  hit(t,out){ noise(t,.06,filt('bandpass',2200,1.2,envGain(out,t,.002,.14,0,.07))); S.thud(t,{dest:out,g:.22,f0:140,f1:60,dur:.18,click:.2}); },
  resolve(t,out){ S.chime(t,[62,66,69,74,78],{dest:out,g:.06,step:.12,decay:2.6}); I.choir(out,t+.3,[50,54,57,62],5,.04); }
};
const UC_SYN={crane_recite:'recite',crane_quill:'quill',crane_pages:'pages',crane_split:'split',crane_death:'death',nameless_grab:'grab',glass_raise:'glass',
  uc_drip:'drip',uc_enter:'enter',uc_ledger:'ledger',uc_hit:'hit',uc_resolve:'resolve',nameless_murmur:'murmur',nameless_hurt:'nHurt',nameless_death:'nDeath',
  uc_creak:'creak',nameless_lunge:'nLunge',crane_quill_wind:'qWind',crane_pages_wind:'pWind'};
/** play an Undercroft sound: the recorded file `name` if loaded, else the synth fallback */
function ufx(name,pos,o={}){
  if(!ctx)return null; uc.log.push(name); if(uc.log.length>60)uc.log.shift();
  if(hasSfx(name)){ const h=playSfx(name,Object.assign({pos,ref:o.ref||5},o.sfx||{})); if(h)return h; }
  const fn=US[UC_SYN[name]]; if(!fn)return null;
  fn(ctx.currentTime+(o.delay||0),o.dest||(pos?at(pos,o.ref||5):sfxBus),o.arg||{}); return true;
}
function ucRead(){
  const u=G.undercroft, P=G.player;
  if(u&&'inside' in u)uc.inside=!!u.inside;
  else { const p=P&&P.pos; uc.inside=uc.evtInside||!!(p&&p.y>30&&Math.hypot(p.x-UC_O.x,p.z-(UC_O.z-50))<70); }
  if(!uc.inside)return;
  try{ uc.room=u&&u.room?u.room(P.pos):null; }catch(_){ uc.room=null; }
  try{ uc.lit=!!(uc.room&&u&&u.isLit&&u.isLit(uc.room)); }catch(_){ uc.lit=false; }
}
let ucLastT=0;
function updateUndercroft(_dt,mode){
  ucRead();
  const dt=U.clamp(ctx.currentTime-(ucLastT||ctx.currentTime),0,1); ucLastT=ctx.currentTime;
  const k0=uc.k; uc.k=U.damp(uc.k,uc.inside?1:0,uc.inside?1.6:2.2,dt); if(uc.k<.001&&!uc.inside)uc.k=0;
  const k=uc.k; if(k===0&&k0===0)return;
  // acoustics: a close brick vault (the cave's convolver, a shorter send) — only while the cave isn't the one sounding
  if(cv.k<.01){ tgt(revSend.gain,revBase*(1-k)+.06*k,.3); tgt(mSend.gain,.55*(1-k*.7),.3); tgt(aSend.gain,.15*(1-k),.3);
    tgt(caveSend.gain,.36*k,.3); tgt(caveAmbSend.gain,.3*k,.3); tgt(caveMusSend.gain,.5*k,.3); tgt(caveCoreSend.gain,k*(rec.state==='boss'?.15:.5),.6); }
  tgt(ubed.bus.gain,k*(mode==='paused'?.6:1),.3);
  const P=G.player.pos, mill=ucW(22,-6,-50), dm=Math.hypot(P.x-mill.x,P.z-mill.z);
  tgt(ubed.choirG.gain,(uc.lit?.022:.034)+(uc.boss?.02:0),1.5);
  tgt(ubed.millG.gain,MILL_NEAR*U.clamp(1-(dm-4)/26,0,1)+MILL_FAR,.8); tgt(ubed.millF.frequency,800+Math.sin(ctx.currentTime*.9)*180,.3);
  tgt(ubed.roomG.gain,.05,1);
  if(mode!=='play'||!uc.inside)return;
  const t=ctx.currentTime;
  if((uc.dripT-=dt)<=0){ uc.dripT=rnd(.5,2.2); const a=Math.random()*6.283, r=rnd(1.5,9);
    ufx('uc_drip',new THREE.Vector3(P.x+Math.cos(a)*r,P.y+rnd(1.6,3.2),P.z+Math.sin(a)*r),{ref:3}); }
  if((uc.creakT-=dt)<=0){ uc.creakT=rnd(9,18); const a=Math.random()*6.283; ufx('uc_creak',new THREE.Vector3(P.x+Math.cos(a)*8,P.y+3,P.z+Math.sin(a)*8),{ref:6,sfx:{vary:.06}}); }
}
/* the Nameless: a sad breathy moan on the wind-up (the telegraph), paper-and-cloth on a hit, a sigh as they go */
const nmon=new WeakMap();
function namelessSnd(m){
  if(!ctx)return; const P=G.player; let M=nmon.get(m); if(!M){ M={s:m.state,hit:m.lastHit,dead:false,mur:rnd(2,8)}; nmon.set(m,M); return; }
  const d=Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z); if(d>40){ M.s=m.state; M.hit=m.lastHit; return; }
  const pos=new THREE.Vector3(m.pos.x,m.pos.y+1.5,m.pos.z);
  if(m.dying){ if(!M.dead){ M.dead=true; ufx('nameless_death',pos); } return; }
  if(m.lastHit!=null&&m.lastHit!==M.hit){ M.hit=m.lastHit; ufx('nameless_hurt',pos); }
  if(m.state!==M.s){ if(m.state==='windup')ufx('nameless_grab',pos,{ref:6}); else if(m.state==='attack')ufx('nameless_lunge',pos,{ref:4,sfx:{vary:.06}}); M.s=m.state; }
  if(d<14&&(m.state==='chase'||m.state==='idle')){ M.mur-=1/30; if(M.mur<=0){ M.mur=rnd(5,11); ufx('nameless_murmur',pos,{ref:4}); } }
}
function wireUndercroft(){
  G.on('undercroft:enter',()=>{ uc.evtInside=true; requestCave(); if(ctx)ufx('uc_enter',null); });
  G.on('undercroft:exit',()=>{ uc.evtInside=false; if(ctx)ufx('uc_enter',null,{arg:{exit:true}}); });
  G.on('undercroft:bossStart',()=>{ uc.boss=true; });
  G.on('undercroft:bossReset',()=>{ uc.boss=false; });
  G.on('undercroft:bossTelegraph',e=>{ if(!ctx||!e)return; const p=e.pos?new THREE.Vector3(e.pos.x,e.pos.y+2,e.pos.z):null;
    // the quill and page wind-ups: a recording whose peak lands on the strike (windSfx), else the synth build
    if(e.kind==='quill'||e.kind==='pages'){ const L=e.lead||1, name=e.kind==='quill'?'crane_quill_wind':'crane_pages_wind';
      if(windSfx(name,L,{pos:p,ref:6})){ uc.log.push(name); if(uc.log.length>60)uc.log.shift(); } else ufx(name,p,{ref:6,arg:{lead:L}}); }
    else if(e.kind==='ledger')ufx('uc_ledger',p,{ref:8}); });
  G.on('undercroft:bossHit',e=>{ if(ctx)ufx('uc_hit',null); });
  G.on('undercroft:bossDead',e=>{ uc.boss=false; if(!ctx||(e&&e.restored))return; ufx('uc_resolve',null); });
  G.on('glass:raise',e=>{ if(ctx)ufx('glass_raise',null,{arg:{on:!(e&&e.on===false)}}); });
}
const ucAPI={ get active(){return uc.inside;}, get mix(){return +uc.k.toFixed(3);}, get boss(){return uc.boss;}, get log(){return uc.log.slice();},
  sfxNames:UC_SFX, synth:US,
  levels(){ if(!ctx)return null; const v=g=>+g.gain.value.toFixed(4); return {bus:v(ubed.bus),choir:v(ubed.choirG),mill:v(ubed.millG),room:v(ubed.roomG),wind:v(amb.windG),surf:v(amb.surfG)}; },
  /** play any Undercroft sound by its reserved name (recorded if present, synth otherwise) */
  play(name,pos){ return !!ufx(name,pos?new THREE.Vector3(pos.x,pos.y+1.5,pos.z):null,{ref:8}); },
  crane(action,pos){ return ucAPI.play('crane_'+action,pos); } };

/* =====================================================================
   THE VIGIL (temple_boss.js, Boss agent) — ambience (a tall cut-stone hall: a wordless low vigil that never quite stops,
   a slow far bell, the seam's violet hum growing as you go down), the Vigilants, the Answer, the Lens beam.
   Inert until the player is inside (G.temple.inside, or by position at O = (−800, 60, 0) before temple.js lands).
   Recorded files: each sound first tries a recorded SFX under its reserved name (add the stem to SFX_LIST once
   sfx/<name>.mp3 exists — reserved Suno names: answer_rise, answer_hands, answer_glare, vigilant_hiss, vigilant_burn,
   seam_close, lens_beam) and falls back to the synth version below.
   ===================================================================== */
const TP_SFX=['answer_rise','answer_hands','answer_glare','vigilant_hiss','vigilant_burn','seam_close','lens_beam',
  'tp_enter','tp_drip','tp_bell','tp_hit','tp_resolve','vigilant_windup','vigilant_glance','vigilant_hurt','vigilant_death','vigilant_sweep',
  'answer_sweep_wind','answer_grasp_wind','answer_pulse_wind'];
const tp={k:0,inside:false,evtInside:false,room:null,lit:false,boss:false,dripT:2,bellT:14,log:[],beam:null};
const tbed={};
const TP_O=new THREE.Vector3(-800,60,0);
function tpW(x,y,z){ const t=G.temple; if(t&&t.toWorld){ try{ const v=t.toWorld(x,y,z); if(v)return new THREE.Vector3(v.x,v.y,v.z); }catch(_){} } const o=(t&&t.origin)||TP_O; return new THREE.Vector3(o.x+x,o.y+y,o.z+z); }
function buildTemple(){
  tbed.bus=ctx.createGain(); tbed.bus.gain.value=0; tbed.bus.connect(ambBus);
  // the vigil: low wordless voices on D–A–D with a slow swell, as if a congregation were still kneeling somewhere below
  tbed.vigilG=ctx.createGain(); tbed.vigilG.gain.value=0; tbed.vigilG.connect(tbed.bus);
  const vf=filt('bandpass',420,3,tbed.vigilG), vf2=filt('bandpass',700,5,tbed.vigilG);
  [[38,0],[45,.4],[50,.8],[57,.21]].forEach(([m,ph])=>{ const s=ctx.createOscillator(); s.type='sawtooth'; s.frequency.value=midi(m)*(1+(Math.random()-.5)*.003);
    const v=ctx.createGain(); v.gain.value=midi(m)*.005; const l=ctx.createOscillator(); l.frequency.value=.11+ph*.15; l.connect(v); v.connect(s.frequency); l.start();
    const g=ctx.createGain(); g.gain.value=m<40?.6:.9; s.connect(g); g.connect(vf); g.connect(vf2); s.start(); });
  tbed.vigilLfo=ctx.createGain(); tbed.vigilLfo.gain.value=.01; const vl=ctx.createOscillator(); vl.frequency.value=.045; vl.connect(tbed.vigilLfo); tbed.vigilLfo.connect(tbed.vigilG.gain); vl.start();
  // the seam: a violet hum, two close sines beating, louder as you near the sanctum
  tbed.seamG=ctx.createGain(); tbed.seamG.gain.value=0; tbed.seamG.connect(tbed.bus);
  for(const f of [61.7,62.6,123.5]){ const o=ctx.createOscillator(); o.type='sine'; o.frequency.value=f; const g=ctx.createGain(); g.gain.value=f>100?.3:1; o.connect(g); g.connect(tbed.seamG); o.start(); }
  // cold stone room tone
  tbed.roomG=ctx.createGain(); tbed.roomG.gain.value=0; tbed.roomG.connect(tbed.bus); loopNoise(filt('lowpass',120,.7,tbed.roomG),true);
}
/* -- synth placeholders: (t, out, o) -- */
const TS={
  drip(t,out){ const f=rnd(900,1700), g=rnd(.025,.05); const s=osc('sine',f,t,t+.2,envGain(out,t,.001,g,0,.15)); s.frequency.exponentialRampToValueAtTime(f*1.3,t+.03);
    osc('sine',f*1.02,t+.24,t+.4,envGain(out,t+.24,.001,g*.3,0,.12)); },                       // a drop in a tall stone room: a long tail
  bell(t,out){ S.bell(t,38,{dest:out,g:.06,decay:7}); S.bell(t+.02,50,{dest:out,g:.025,decay:5}); },
  enter(t,out,o={}){ S.rumble(t,{dest:out,g:.22,dur:1.8,f0:70,f1:40,lp:260}); if(!o.exit){ I.choir(out,t+.4,[38,45,50],3,.03); TS.bell(t+1.2,out); } },
  hiss(t,out){ S.hiss(t,{dest:out,dur:.9,f0:2400,f1:600,g:.12,Q:1.4}); S.moan(t+.1,{dest:out,f:130,dur:1,g:.06}); },          // a Vigilant turns toward your light
  vWind(t,out){ S.hiss(t,{dest:out,dur:.8,f0:500,f1:3000,g:.09,Q:2}); noise(t,.8,filt('bandpass',900,1.2,envGain(out,t,.6,.05,.1,.2))); },   // sleeves rising
  glance(t,out){ S.clank(t,{dest:out,f:880,g:.06}); noise(t,.05,filt('highpass',3000,.7,envGain(out,t,.001,.08,0,.05))); },
  burn(t,out){ S.hiss(t,{dest:out,dur:1.1,f0:4000,f1:900,g:.16,Q:.9}); for(let i=0;i<8;i++){ const tt=t+Math.random()*.8; noise(tt,.03,filt('bandpass',rnd(2000,5000),3,envGain(out,tt,.001,.1,0,.03))); } },
  vSweep(t,out){ S.whoosh(t,{dest:out,f0:250,f1:1200,dur:.35,g:.2}); },
  // the Answer's wind-ups (the fallback for answer_*_wind): o.lead = s until the strike
  sWind(t,out,o){ S.hiss(t,{dest:out,dur:o.lead||1,f0:400,f1:2200,g:.08,Q:2}); },
  gWind(t,out,o){ const L=o.lead||1; noise(t,L,filt('lowpass',300,1,envGain(out,t,L*.8,.12,0,.2)),true); },
  puWind(t,out,o){ S.rumble(t,{dest:out,g:.2,dur:o.lead||.8,f0:40,f1:80}); },
  vHurt(t,out){ S.moan(t,{dest:out,f:180,dur:.5,g:.08}); noise(t,.06,filt('bandpass',1600,1.5,envGain(out,t,.002,.1,0,.06))); },
  vDeath(t,out){ S.dissolve(t,{dest:out,dur:1.6,g:.15}); I.choir(out,t,[50,45],1.8,.02); },
  rise(t,out){ S.rumble(t,{dest:out,g:.5,dur:3,f0:55,f1:30,lp:300}); I.choir(out,t+.3,[38,45,51,56],4,.06); S.hiss(t,{dest:out,dur:2.5,f0:300,f1:2600,g:.08,Q:.8}); },
  hands(t,out){ S.rumble(t,{dest:out,g:.18,dur:.9,f0:80,f1:45}); noise(t,.9,filt('bandpass',500,1,envGain(out,t,.4,.07,.1,.4))); },
  glare(t,out){ S.chime(t,[86,91,93,98],{dest:out,g:.035,step:.05,decay:1.4}); S.hiss(t,{dest:out,dur:1.2,f0:1500,f1:7000,g:.07,Q:3}); },
  hit(t,out){ noise(t,.07,filt('bandpass',1500,1.1,envGain(out,t,.002,.13,0,.08))); S.thud(t,{dest:out,g:.2,f0:120,f1:50,dur:.2,click:.2}); },
  close(t,out){ S.rumble(t,{dest:out,g:.6,dur:3.5,f0:60,f1:25,lp:280}); S.dissolve(t+.4,{dest:out,dur:3,g:.18}); S.thud(t+3.2,{dest:out,g:.7,f0:90,f1:30,dur:.6}); S.bell(t+3.4,50,{dest:out,g:.12,decay:6}); },
  resolve(t,out){ S.chime(t,[62,66,69,74,78,81],{dest:out,g:.05,step:.14,decay:3}); I.choir(out,t+.4,[50,54,57,62],6,.04); },
  beam(t,out,o={}){ if(o.on===false)return; S.chime(t,[93],{dest:out,g:.02,decay:.4}); }
};
const TP_SYN={answer_rise:'rise',answer_hands:'hands',answer_glare:'glare',vigilant_hiss:'hiss',vigilant_burn:'burn',seam_close:'close',lens_beam:'beam',
  tp_enter:'enter',tp_drip:'drip',tp_bell:'bell',tp_hit:'hit',tp_resolve:'resolve',vigilant_windup:'vWind',vigilant_glance:'glance',vigilant_hurt:'vHurt',vigilant_death:'vDeath',
  vigilant_sweep:'vSweep',answer_sweep_wind:'sWind',answer_grasp_wind:'gWind',answer_pulse_wind:'puWind'};
/** play a Vigil sound: the recorded file `name` if loaded, else the synth fallback */
function tfx(name,pos,o={}){
  if(!ctx)return null; tp.log.push(name); if(tp.log.length>60)tp.log.shift();
  if(hasSfx(name)){ const h=playSfx(name,Object.assign({pos,ref:o.ref||5},o.sfx||{})); if(h)return h; }
  const fn=TS[TP_SYN[name]]; if(!fn)return null;
  fn(ctx.currentTime+(o.delay||0),o.dest||(pos?at(pos,o.ref||5):sfxBus),o.arg||{}); return true;
}
function tpRead(){
  const t=G.temple, P=G.player;
  if(t&&'inside' in t)tp.inside=!!t.inside;
  else { const p=P&&P.pos; tp.inside=tp.evtInside||!!(p&&p.y>25&&p.y<75&&Math.hypot(p.x-TP_O.x,p.z-(TP_O.z-55))<75); }
  if(!tp.inside)return;
  try{ tp.room=t&&t.room?t.room(P.pos):null; }catch(_){ tp.room=null; }
  try{ tp.lit=!!(tp.room&&t&&t.isLit&&t.isLit(tp.room)); }catch(_){ tp.lit=false; }
}
let tpLastT=0;
function updateTemple(_dt,mode){
  tpRead();
  const dt=U.clamp(ctx.currentTime-(tpLastT||ctx.currentTime),0,1); tpLastT=ctx.currentTime;
  const k0=tp.k; tp.k=U.damp(tp.k,tp.inside?1:0,tp.inside?1.4:2.2,dt); if(tp.k<.001&&!tp.inside)tp.k=0;
  const k=tp.k; if(k===0&&k0===0)return;
  if(!tbed.bus)buildTemple();   // the bed's voices only start the first time you go down (they cost the audio thread)
  // acoustics: a tall stone nave — the cave's convolver with a longer send than the Undercroft's brick
  if(cv.k<.01&&uc.k<.01){ tgt(revSend.gain,revBase*(1-k)+.08*k,.3); tgt(mSend.gain,.55*(1-k*.7),.3); tgt(aSend.gain,.15*(1-k),.3);
    tgt(caveSend.gain,.5*k,.3); tgt(caveAmbSend.gain,.42*k,.3); tgt(caveMusSend.gain,.6*k,.3); tgt(caveCoreSend.gain,k*(rec.state==='boss'?.18:.55),.6); }
  tgt(tbed.bus.gain,k*(mode==='paused'?.6:1),.3);
  const P=G.player.pos, seam=tpW(0,-16,-100), ds=Math.hypot(P.x-seam.x,P.z-seam.z);
  const tb=G.templeBoss, closed=!!(tb&&tb.defeated);
  tgt(tbed.vigilG.gain,closed?.008:(tp.lit?.02:.03)+(tp.boss?.012:0),1.5);
  tgt(tbed.seamG.gain,closed?0:(.012+.07*U.clamp(1-(ds-6)/60,0,1))*(tp.boss?1.6:1),1);
  tgt(tbed.roomG.gain,.05,1);
  if(mode!=='play'||!tp.inside)return;
  if((tp.dripT-=dt)<=0){ tp.dripT=rnd(1.2,3.5); const a=Math.random()*6.283, r=rnd(3,12);
    tfx('tp_drip',new THREE.Vector3(P.x+Math.cos(a)*r,P.y+rnd(3,8),P.z+Math.sin(a)*r),{ref:4}); }
  if((tp.bellT-=dt)<=0){ tp.bellT=rnd(24,40); if(!tp.boss&&!closed)tfx('tp_bell',null,{dest:at(new THREE.Vector3(seam.x,seam.y-10,seam.z),30)}); }
}
/* the Vigilants: a hiss as one turns to your light, cloth rising on the wind-up (the telegraph), a dry crack off the skin */
const vmon=new WeakMap();
function vigilantSnd(m){
  if(!ctx)return; const P=G.player; let M=vmon.get(m); if(!M){ M={s:m.state,hit:m.lastHit,dead:false,glance:m.lastGlance,hunt:m.hunting}; vmon.set(m,M); return; }
  const d=Math.hypot(m.pos.x-P.pos.x,m.pos.z-P.pos.z); if(d>40){ M.s=m.state; M.hit=m.lastHit; M.hunt=m.hunting; return; }
  const pos=new THREE.Vector3(m.pos.x,m.pos.y+1.8,m.pos.z);
  if(m.dying){ if(!M.dead){ M.dead=true; tfx('vigilant_death',pos); } return; }
  if(m.lastHit!=null&&m.lastHit!==M.hit){ M.hit=m.lastHit; tfx('vigilant_hurt',pos); }
  if(m.lastGlance!=null&&m.lastGlance!==M.glance){ M.glance=m.lastGlance; tfx('vigilant_glance',pos); }
  if(m.hunting&&!M.hunt)tfx('vigilant_hiss',pos,{ref:7}); M.hunt=m.hunting;
  if(m.state!==M.s){ if(m.state==='windup')tfx('vigilant_windup',pos,{ref:6}); else if(m.state==='attack')tfx('vigilant_sweep',pos,{ref:4,sfx:{vary:.06}}); M.s=m.state; }
}
function wireTemple(){
  G.on('temple:enter',()=>{ tp.evtInside=true; requestCave(); if(ctx)tfx('tp_enter',null); });
  G.on('temple:exit',()=>{ tp.evtInside=false; if(ctx)tfx('tp_enter',null,{arg:{exit:true}}); });
  G.on('temple:bossStart',()=>{ tp.boss=true; });
  G.on('temple:bossReset',()=>{ tp.boss=false; });
  G.on('temple:bossTelegraph',e=>{ if(!ctx||!e)return; const p=e.pos?new THREE.Vector3(e.pos.x,e.pos.y+1,e.pos.z):null;
    // sweep, grasp and pulse: a recording whose peak lands on the strike (windSfx), else the synth build; rise and slam stay synth
    const W={sweep:['answer_sweep_wind',8,1],grasp:['answer_grasp_wind',6,1],pulse:['answer_pulse_wind',6,.8]}[e.kind];
    if(W){ const L=e.lead||W[2]; if(windSfx(W[0],L,{pos:p,ref:W[1]})){ tp.log.push(W[0]); if(tp.log.length>60)tp.log.shift(); } else tfx(W[0],p,{ref:W[1],arg:{lead:L}}); }
    else if(e.kind==='rise'||e.kind==='slam')TS.gWind(ctx.currentTime,p?at(p,6):sfxBus,{lead:e.lead||1}); });
  G.on('temple:bossHit',e=>{ if(ctx&&e&&!e.glare)tfx('tp_hit',null); });
  G.on('temple:bossDead',e=>{ tp.boss=false; if(!ctx||(e&&e.restored))return; tfx('tp_resolve',null,{delay:3.6}); });
  // the Lens: a thin bright hum while the beam is focused (lens.js emits lens:focus {on})
  G.on('lens:focus',e=>{ if(!ctx)return; const on=!!(e&&e.on); const t=ctx.currentTime;
    if(on&&!tp.beam){ if(hasSfx('lens_beam')){ tp.beam={h:playSfx('lens_beam',{dest:sfxBus,gain:.5})}; }
      else { const g=ctx.createGain(); g.gain.value=0; g.connect(sfxBus); g.gain.setTargetAtTime(.025,t,.08); const o1=osc('sine',1244,t,t+600,g), o2=osc('triangle',1250.5,t,t+600,g); tp.beam={g,o:[o1,o2]}; }
      tfx('lens_beam',null,{arg:{on:true}}); }
    else if(!on&&tp.beam){ const b=tp.beam; tp.beam=null; if(b.h)fadeSfx(b.h,t,.08); else { b.g.gain.setTargetAtTime(0,t,.06); for(const o of b.o)try{o.stop(t+.5);}catch(_){} } } });
}
const tpAPI={ get active(){return tp.inside;}, get mix(){return +tp.k.toFixed(3);}, get boss(){return tp.boss;}, get log(){return tp.log.slice();}, get beam(){return !!tp.beam;},
  sfxNames:TP_SFX, synth:TS,
  levels(){ if(!ctx||!tbed.bus)return null; const v=g=>+g.gain.value.toFixed(4); return {bus:v(tbed.bus),vigil:v(tbed.vigilG),seam:v(tbed.seamG),room:v(tbed.roomG),wind:v(amb.windG),surf:v(amb.surfG)}; },
  /** play any Vigil sound by its reserved name (recorded if present, synth otherwise) */
  play(name,pos){ return !!tfx(name,pos?new THREE.Vector3(pos.x,pos.y+1.5,pos.z):null,{ref:8}); } };

/* =====================================================================
   STAFF OILS AND FORAGE (oils.js, forage.js) — small, dry synth placeholders, driven only by their events. Spec: OILS.md.
   Kept low and short on purpose: a coat is on through whole fights, so nothing here may sit on top of the combat sounds,
   and none of it is a sweep or a whoosh: a cork, a rag on wood, a catch, a crackle, a sputter, a twig, a scraper.
   Recorded files (OIL_REC, synth name -> stem; each plays only once its stem is in SFX_LIST and loaded, else the synth below):
     oil_apply (dressing the staff), oil_catch (the coat catching), oil_end (the coat running out), oil_ignite (a struck monster
     catching), oil_burn (a burn tick), forage_pick (picking gorse and the like), kiln_scrape (scraping pitch off the kiln).
   ===================================================================== */
const OIL_REC={dress:'oil_apply',on:'oil_catch',off:'oil_end',ignite:'oil_ignite',burn:'oil_burn',pick:'forage_pick',scrape:'kiln_scrape'};   // synth name -> recorded stem
const ol={log:[],burnT:-9,igniteT:-9,lastBurn:new WeakMap(),lastIgnite:new WeakMap()};
/* -- synth placeholders: (t, out, o) -- */
function crackle(t,out,n,g,spread){ for(let i=0;i<n;i++){ const tt=t+Math.random()*spread, d=rnd(.006,.022);
  noise(tt,d,filt('bandpass',rnd(1600,5200),rnd(2,4.5),envGain(out,tt,.001,g*rnd(.45,1),0,d))); } }
const OS={
  // uncork, then three short strokes of an oily rag along the staff (the dressing takes about 1.2 s)
  dress(t,out){ const c=osc('sine',900,t,t+.06,envGain(out,t,.001,.05,0,.035)); c.frequency.exponentialRampToValueAtTime(320,t+.03);
    noise(t,.012,filt('highpass',2500,.7,envGain(out,t,.001,.05,0,.012)));
    [.26,.56,.84].forEach((dt,i)=>{ const tt=t+dt, f=rnd(560,820);
      noise(tt,.28,filt('bandpass',f,1.3,envGain(out,tt,.05,.045-i*.006,.07,.12)),true);
      noise(tt+.2,.02,filt('bandpass',2400,3,envGain(out,tt+.2,.001,.015,0,.02))); }); },   // a faint tack as the rag lifts
  // the coat catches: a soft low knock and a brief scatter of crackle
  on(t,out){ S.thud(t,{dest:out,g:.1,f0:170,f1:70,dur:.12,click:.25,nf:1400}); crackle(t+.02,out,6,.05,.25);
    const g=envGain(out,t,.01,.012,.05,.3); osc('triangle',98,t,t+.45,filt('lowpass',400,1,g)); },
  // a struck monster catches: one dry crack, a very short flare (no sweep), a few crackles
  ignite(t,out){ noise(t,.03,filt('highpass',1800,.7,envGain(out,t,.001,.09,0,.03)));
    noise(t+.01,.18,filt('bandpass',950,.8,envGain(out,t+.01,.01,.045,0,.15)),true); crackle(t+.03,out,6,.05,.3); },
  // one burn tick: a couple of grains and a muffled pop
  burn(t,out){ crackle(t,out,2+(Math.random()<.5?1:0),.03,.12); noise(t,.02,filt('lowpass',600,.7,envGain(out,t,.002,.03,0,.03)),true); },
  // the coat runs out: a sputter that thins, a dull tick as it goes
  off(t,out){ [[0,.04],[.08,.03],[.19,.02],[.33,.012]].forEach(([dt,g])=>crackle(t+dt,out,2,g,.04));
    const s=osc('sine',220,t+.36,t+.48,envGain(out,t+.36,.002,.022,0,.08)); s.frequency.exponentialRampToValueAtTime(160,t+.44);
    noise(t+.36,.12,filt('lowpass',900,.7,envGain(out,t+.36,.01,.02,0,.1))); },
  // a sprig snapped off a bush: two twig cracks and a short rustle
  pick(t,out){ noise(t,.012,filt('bandpass',3200,3,envGain(out,t,.001,.08,0,.012))); noise(t+.03,.008,filt('bandpass',2600,3,envGain(out,t+.03,.001,.05,0,.01)));
    noise(t+.01,.15,filt('bandpass',2200,.7,envGain(out,t+.01,.02,.03,0,.12))); },
  // pitch scraped off the kiln floor: two gritty strokes with a scraper, then a dull knock of the pot
  scrape(t,out){ for(const [dt,f0,f1] of [[0,1100,1700],[.3,1300,1900]]){ const tt=t+dt, g=envGain(out,tt,.02,.05,.14,.06);
      for(let k=1;k<7;k++)g.gain.setValueAtTime(.05*rnd(.45,1),tt+.02+k*.022);   // the grit: the blade catches and slips
      const b=filt('bandpass',f0,2.5,g); b.frequency.setValueAtTime(f0,tt); b.frequency.linearRampToValueAtTime(f1,tt+.22); noise(tt,.25,b); }
    const k=osc('sine',185,t+.6,t+.72,filt('lowpass',500,1,envGain(out,t+.6,.002,.06,0,.09))); k.frequency.exponentialRampToValueAtTime(140,t+.68); }
};
/** play an oil / forage sound: the recorded file if one is mapped and loaded, else the synth placeholder */
function ofx(name,pos,o={}){
  if(!ctx)return null; ol.log.push(name); if(ol.log.length>60)ol.log.shift();
  const rec=OIL_REC[name]; if(rec&&hasSfx(rec)){ const h=playSfx(rec,Object.assign({pos,ref:o.ref||4,gain:o.gain==null?.8:o.gain},o.sfx||{})); if(h)return h; }
  const fn=OS[name]; if(!fn)return null;
  fn(ctx.currentTime+(o.delay||0),o.dest||(pos?at(pos,o.ref||4):sfxBus),o.arg||{}); return true;
}
const oilAt=e=>{ const p=V3(e&&e.pos); if(p){ p.y+=1; return p; } return null; };
const oilKey=e=>(e&&e.target)||null;
function wireOils(){
  const now=()=>ctx.currentTime;
  G.on('oil:apply',e=>{ if(!ctx||(e&&e.restored))return; ofx('dress',pNear(1.1),{ref:3}); });
  G.on('oil:on',e=>{ if(!ctx||(e&&e.restored))return; ofx('on',pNear(1.4),{ref:3}); });
  G.on('oil:off',e=>{ if(!ctx||!e||e.restored)return;
    if(/^(replace|replaced|load|reset|clear|debug)$/.test(String(e.reason||'')))return;   // a new coat or a reload is not the coat running out
    ofx('off',pNear(1.4),{ref:3}); });
  G.on('oil:ignite',e=>{ if(!ctx)return; const t=now(), k=oilKey(e);
    if(t-ol.igniteT<.12)return; ol.igniteT=t; if(k&&typeof k==='object')ol.lastIgnite.set(k,t);
    ofx('ignite',oilAt(e)||pNear(1),{sfx:{vary:.1}}); });
  // burn ticks: never more than one every .3 s overall, one a second per target, none right on top of that target's ignite
  G.on('oil:burn',e=>{ if(!ctx)return; const t=now(), k=oilKey(e);
    if(t-ol.burnT<.3)return;
    if(k&&typeof k==='object'){ if(t-(ol.lastBurn.get(k)||-9)<.8||t-(ol.lastIgnite.get(k)||-9)<.35)return; ol.lastBurn.set(k,t); }
    ol.burnT=t; ofx('burn',oilAt(e)||pNear(1),{ref:3,sfx:{vary:.1}}); });
  G.on('forage:pick',e=>{ if(!ctx||!e)return; const p=V3(e.pos)||pNear(.6);
    ofx(e.item==='pitch'?'scrape':'pick',p,{ref:3}); });
}
const oilAPI={ get log(){return ol.log.slice();}, synth:OS, rec:OIL_REC,
  /** play an oil / forage sound by its synth name (dress, on, ignite, burn, off, pick, scrape) */
  play(name,pos){ return !!ofx(name,pos?new THREE.Vector3(pos.x,pos.y+1,pos.z):null); } };

/* ---------- pause-menu controls ---------- */
let volEl=null, musEl=null, muteEl=null;
function syncUI(){ if(volEl){volEl.value=Math.round(settings.volume*100);musEl.value=Math.round(settings.music*100);muteEl.checked=settings.muted;} }
function buildUI(){
  const sheet=document.querySelector('#pause .sheet'); if(!sheet)return;
  const box=document.createElement('div');
  box.style.cssText='display:grid;grid-template-columns:auto 1fr;gap:8px 14px;align-items:center;font-size:14px;color:#3d2f33';
  box.innerHTML='<label for="volAll">Volume</label><input id="volAll" type="range" min="0" max="100" style="width:100%;accent-color:#4b3863">'+
    '<label for="volMusic">Music</label><input id="volMusic" type="range" min="0" max="100" style="width:100%;accent-color:#4b3863">'+
    '<label for="volMute" style="grid-column:1 / -1;display:flex;gap:8px;align-items:center"><input id="volMute" type="checkbox" style="accent-color:#4b3863"> Mute all sound <kbd style="margin-left:4px">N</kbd></label>';
  const actions=sheet.querySelector('.actions'); sheet.insertBefore(box,actions);
  volEl=box.querySelector('#volAll'); musEl=box.querySelector('#volMusic'); muteEl=box.querySelector('#volMute');
  volEl.addEventListener('input',()=>{settings.volume=volEl.value/100;applyVolume();save();});
  musEl.addEventListener('input',()=>{settings.music=musEl.value/100;applyVolume();save();});
  muteEl.addEventListener('change',()=>{settings.muted=muteEl.checked;applyVolume();save();});
  syncUI();
  const keys=document.getElementById('keys'); if(keys){const s=document.createElement('span');s.innerHTML='<kbd>N</kbd> sound';keys.appendChild(s);}
}

/* ---------- system ---------- */
G.audio={settings,get ready(){return !!ctx;},get context(){return ctx;},get output(){return comp;},get layers(){return layers;},get _amb(){return amb;}, sfx:{list:SFX_LIST,get loaded(){return Object.keys(sfxBuf).filter(k=>sfxBuf[k].buf);},play:(n,o)=>playSfx(n,o||{}),get loops(){return loops.size;}, get log(){return sfxLog.slice();},surface:p=>surfaceAt(p||G.player.pos),
    /** lazy loading by area: the pack a group name or stem loads with; load(pack|'all') -> promise once fetched (and decoded, with a
        context); packs = per pack {wanted, why, state, stems, fetched, decoded, failed, bytes, loads, frees, idleFor}; rules = SFX_PACKS */
    packOf, load:n=>loadPack(n), get packs(){ return packInfo(); }, rules:SFX_PACKS, eager:SFX_EAGER,
    /** test hooks: the grace period (s), run the poll now, move the packs' clock on by s seconds */
    get grace(){ return sfxGrace; }, set grace(v){ sfxGrace=Math.max(0,+v||0); }, poll:()=>{ pollPacks(); return packInfo(); }, advance:s=>{ packClock+=Math.max(0,+s||0); return packClock; }},S,I,unlock,
  music:{ get loaded(){return rec.loaded;}, get failed(){return rec.failed;}, get error(){return rec.error;}, get playing(){return rec.playing;},
    get state(){return rec.state;}, get override(){return rec.override;}, get startTime(){return rec.start;}, get offset(){return rec.offset;},
    get groups(){ const o={}; for(const k of REC.files){ const n=rec.nodes[k]; o[k]={loaded:!!rec.bufs[k],duration:rec.bufs[k]?rec.bufs[k].duration:0,playing:!!(n&&n.src),gain:n?+n.gain.gain.value.toFixed(3):0,target:+(rec.w[k]||0).toFixed(3)}; } return o; },
    get synth(){ const o={}; for(const k of LAYER_NAMES)o[k]=+layers[k].w.toFixed(3); return o; },
    get filter(){ return coreLP?Math.round(coreLP.frequency.value):null; },
    get bossSong(){ const n=rec.nodes.boss; return {requested:bossRec.requested,loaded:!!bossRec.buf,failed:bossRec.failed,error:bossRec.error,
      duration:bossRec.buf?bossRec.buf.duration:0,offset:bossRec.offset,playing:!!bossRec.src,starts:bossRec.starts,
      gain:n?+n.gain.gain.value.toFixed(3):0,target:+bossRec.w.toFixed(3),
      loop:[BOSS.loopStart,BOSS.loopEnd],file:'audio/bq-boss.mp3'}; },
    get cave(){ const o={requested:caveRec.requested,loaded:caveRec.loaded,failed:caveRec.failed,error:caveRec.error,playing:caveRec.playing,offset:caveRec.offset,
        filter:caveCoreLP?Math.round(caveCoreLP.frequency.value):null,files:CAVE_KEYS.map(k=>'audio/bq-'+CAVE_FILES[k]+'.mp3'),groups:{}};
      for(const k of CAVE_KEYS){ const n=rec.nodes[k]; o.groups[k]={loaded:!!rec.bufs[k],duration:rec.bufs[k]?rec.bufs[k].duration:0,playing:!!(n&&n.src),gain:n?+n.gain.gain.value.toFixed(3):0,target:+(rec.w[k]||0).toFixed(3)}; }
      return o; },
    /** test hook: tap a group's output (island core/rhythm/power or cave ccore/crhythm/cpower) */
    tap(k){ const n=rec.nodes[k]; return n?n.gain:null; },
    setOverride, restart(){ if(rec.loaded)startStems(ctx.currentTime+.05); },
    meta:{key:'D minor',meter:'6/8',pulseBpm:+(60/PULSE).toFixed(2),beatBpm:+(60/BEAT).toFixed(2),bar:BAR,loopStart:REC.loopStart,loopEnd:REC.loopEnd,chart:CHART,caveChart:CAVE_CHART,motif:'D E F E C'} }};
G.audio.cave=caveAPI;
G.audio.undercroft=ucAPI;
G.audio.temple=tpAPI;
G.audio.oils=oilAPI;
G.system('audio',{order:92,modes:'always',
  init(){ wire(); wireCave(); wireUndercroft(); wireTemple(); wireOils(); buildUI(); },
  update(dt){
    tickPacks(dt);   // which recordings are wanted: runs before the context exists too (the files are fetched before the first gesture)
    if(!ctx||ctx.state!=='running')return;
    const mode=G.state.mode;
    setListener();
    const ref=mode==='title'?G.camera.position:(G.player&&G.player.pos)||G.camera.position;
    updateCave(dt,mode);
    updateUndercroft(dt,mode);
    updateTemple(dt,mode);
    updateAmbience(dt,ref,mode);
    updateMusic(dt,mode);
    if(mode==='play'){ updatePlayerSounds(dt); updateMonsterSounds(); }
    updateCreatureLoops(mode);
  }
});
})();
