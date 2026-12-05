# Recorded sounds added in js/audio.js for the lantern and the lighthouse (sfx/rowan_interact, lantern_*, tower_*, lamp_placed), the
# staff oils and forage (oil_*, forage_pick, kiln_scrape), the old wood (owl_hoot, tree_creak), the sea cave (cave_lap, cave_vein_dry,
# cave_seal_seen, brineling_splash, cave_page), the Undercroft (uc_creak, nameless_lunge, crane_quill_wind, crane_pages_wind), the Vigil
# (vigilant_sweep, answer_sweep_wind, answer_grasp_wind, answer_pulse_wind), a freed negative (negative_dissolve) and Halloran
# (halloran_murmur). Each name may be one file <name> or variants <name>-1, <name>-2 …; the stems are read from G.audio.sfx.list.
# 1. every listed stem of those 32 names loads (G.audio.sfx.loaded) and decodes as a mono buffer;
# 2. each sound, through the path the game takes to it (real input, the game's own events with the payload the game sends, the
#    ambience timers, a real Nameless / Vigilant held in its attack state), in the frame it fires:
#    - plays a recording of its own group, positional (into a panner with the hook's refDistance, at the expected place where the
#      game gives one) or flat, as the hook should be;
#    - and the old untuned synth layer it replaces does not also play in that frame (the module's named synth voice: G.audio.S,
#      G.audio.cave/undercroft/temple/oils.synth, all wrapped to log their calls; the old wood's hoot and creak are raw oscillators,
#      recognised by type and first frequency: sine 390 Hz, sawtooth 70 Hz);
#    - while any tuned layer at that moment still plays (the lantern pickup's chime, the freed negative's reward sting);
#    - the five wind-ups land their recording's own peak (SFX_LIST peak) on the strike: start time + (peak - offset into the file)
#      / playback rate = the telegraph's lead, within 60 ms;
#    A name with no stem listed (the lead dropped its takes) is "no recording yet": its trigger must still play the synth (pass).
# 3. the fallback: a second page with every file of those 32 names refused at the network (so nothing of theirs ever loads) runs
#    the same triggers; each must play its synth layer exactly as before, the tuned layers too, and no recording of that name;
# 4. no page errors on either page.
# Every check is deterministic: no random roll decides a pass. The ambience timers are stepped to their longest interval (owl 21 s,
# creak 17 s of game time; the cave lap 3.2 s and the Undercroft creak's first 6 s, of audio time) and the rate limits are waited out.
# Usage: python3 test/islandsfx_e2e.py "http://localhost:PORT/dev.html?debug&headless&sfx=all"   (sfx=all: every recording at startup, as before lazy loading)
import asyncio, json, re, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8811/dev.html?debug&headless&sfx=all"
NAMES = ['rowan_interact', 'lantern_pickup', 'lantern_drop', 'lantern_shutter_close', 'lantern_shutter_open', 'tower_door_dark',
         'tower_enter', 'lamp_placed', 'oil_apply', 'oil_catch', 'oil_end', 'oil_ignite', 'oil_burn', 'forage_pick', 'kiln_scrape',
         'owl_hoot', 'tree_creak', 'cave_lap', 'cave_vein_dry', 'cave_seal_seen', 'brineling_splash', 'cave_page', 'uc_creak',
         'nameless_lunge', 'crane_quill_wind', 'crane_pages_wind', 'vigilant_sweep', 'answer_sweep_wind', 'answer_grasp_wind',
         'answer_pulse_wind', 'negative_dissolve', 'halloran_murmur']
STEM_RE = re.compile(r'^(%s)(-\d+)?$' % '|'.join(NAMES))
FILE_RE = re.compile(r'/sfx/(%s)(-\d+)?\.mp3(\?.*)?$' % '|'.join(NAMES))

LIB = r"""
window.C=(()=>{
const grp=s=>s.replace(/-\d+$/,'');
const ac=G.audio.context;
// frame: the index of the G.step under way (an event emitted between steps belongs to the next one, as do its synth calls)
let frame=0;
// full history of recordings played: [{stem,f}] (G.audio.sfx.log keeps only the last 40)
const H=[]; let prev=[];
function fresh(cur){ for(let n=0;n<=cur.length;n++){ const k=cur.length-n; if(k>prev.length)continue; if(cur.length<40&&k!==prev.length)continue;
    let same=true; for(let i=0;i<k;i++)if(prev[prev.length-k+i]!==cur[i]){ same=false; break; } if(same)return cur.slice(k); } return cur.slice(); }
G.system('islandsfxTrack',{order:92.5,modes:'always',update(){ const cur=G.audio.sfx.log; for(const s of fresh(cur))H.push({stem:s,f:frame}); prev=cur; frame++; }});
// every named synth voice: [{fn,f,a}] (a = the voice's numbers: f0 / f / notes, enough to tell one call site from another)
const SY=[];
const sig=args=>{ const o={}; for(const x of args){ if(Array.isArray(x)){ o.notes=x.slice(0,6); } else if(x&&typeof x==='object'&&!(x instanceof AudioNode)){ for(const k of ['f0','f','f1','g','lead'])if(typeof x[k]==='number')o[k]=x[k]; } } return o; };
function wrap(obj,pre){ if(!obj)return; for(const k of Object.keys(obj)){ const fn=obj[k]; if(typeof fn!=='function')continue; obj[k]=function(){ SY.push({fn:pre+k,f:frame,a:sig(arguments)}); return fn.apply(this,arguments); }; } }
wrap(G.audio.S,'S.'); wrap(G.audio.cave.synth,'CS.'); wrap(G.audio.undercroft.synth,'US.'); wrap(G.audio.temple.synth,'TS.'); wrap(G.audio.oils.synth,'OS.');
// raw oscillators (the old wood's synth is not a named voice): type and the first frequency set, by frame
const OSC=[], f0=new WeakMap(), sv=AudioParam.prototype.setValueAtTime;
AudioParam.prototype.setValueAtTime=function(v,t){ if(!f0.has(this))f0.set(this,v); return sv.apply(this,arguments); };
const co=ac.createOscillator.bind(ac); ac.createOscillator=function(){ const o=co(); OSC.push({f:frame,o}); return o; };
// recordings by where they go: a buffer source -> its gain -> a panner (positional) or anything else (flat); and its start(when, offset)
// (playSfx: src.connect(gain), gain.connect(panner or bus), then src.start(when, offset); every start is kept, the judge picks NAME's by fingerprint)
// a buffer's fingerprint: its length and three of its samples (the same file decoded by the same context gives the same samples)
const fp=b=>{ const d=b.getChannelData(0), n=d.length; return n+':'+d[n>>2]+':'+d[n>>1]+':'+d[(3*n)>>2]; };
const SRC=new WeakMap(), REC=[], cn=AudioNode.prototype.connect, st=AudioBufferSourceNode.prototype.start;
AudioNode.prototype.connect=function(d){ try{ if(this instanceof AudioBufferSourceNode&&d instanceof GainNode)SRC.set(d,this); else if(this instanceof GainNode&&SRC.has(this))SRC.get(this).__dest=d; }catch(_){}
  return cn.apply(this,arguments); };
AudioBufferSourceNode.prototype.start=function(when,off){ try{ const b=this.buffer, d=this.__dest; if(b&&!this.loop){
    const e={f:frame,fp:fp(b),when:+when||0,off:+off||0,now:ac.currentTime,rate:this.playbackRate.value,pan:d instanceof PannerNode};
    if(e.pan){ e.ref=d.refDistance; e.pos={x:d.positionX.value,y:d.positionY.value,z:d.positionZ.value}; } REC.push(e); } }catch(_){}
  return st.apply(this,arguments); };
// hold: {m, state, pos} pins a monster in a state and a place after its AI has run and before the audio reads it (order 91.5)
window.__hold=null;
G.system('islandsfxHold',{order:91.5,modes:'always',update(){ const h=window.__hold; if(!h)return; const m=h.m; if(!m.alive||m.dying)return;
  if(h.state){ m.state=h.state; m.st=0; } if(h.pos){ m.pos.set(h.pos.x,h.pos.y,h.pos.z); m.kv&&m.kv.set(0,0,0); } }});
const P=()=>G.player, I=()=>G.input;
let mobs=new Set(), each=null, wild=false;   // wild: leave a place's own monsters alone (until only() picks one)
function keep(){ const p=P(); if(p.alive!==false)p.hp=p.maxHp; p.stamina=1; p.exhausted=false; }
function hush(){ const D=G.companions&&G.companions.debug; if(D){ const E=D.E, Cv=D.C;
    if(E){ E.nipCD=Math.max(E.nipCD||0,9); if(E.mode==='nip'){ E.mode='follow'; E.target=null; } } if(Cv)Cv.diveCD=Math.max(Cv.diveCD||0,9); }
  if(!wild&&G.monsters&&G.monsters.list)for(const m of G.monsters.list.slice())if(!mobs.has(m)&&m.alive&&!m.dying&&!m.boss)G.monsters.despawn(m); }
function step(n){ for(let i=0;i<n;i++){ keep(); hush(); if(each)each(); G.step(1/30,1); } }
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.state.mode!=='play'&&G.state.mode!=='dead'&&!(G.talk&&G.talk.isOpen))G.setMode('play'); }
function calm(){ for(let i=0;i<10&&G.talk&&G.talk.isOpen;i++)G.talk.advance(); if(G.talk&&G.talk.isOpen&&G.talk.close)G.talk.close(); if(G.cine&&G.cine.on&&G.cine.skip)G.cine.skip(); play(); }
function start(id){ G.devtools.start(id); for(let i=0;i<40;i++){ calm(); step(1); } calm(); }
const mark=()=>({h:H.length,s:SY.length,o:OSC.length,r:REC.length,f:frame});
const KEYS=['forward','back','left','right','sprint','jump','roll','attack','lock','interact','shutter'];
function release(){ for(const a of KEYS)try{ I().setVirtual(a,false); }catch(_){} }
function tap(a,n){ I().setVirtual(a,true); step(1); I().setVirtual(a,false); step(n==null?1:n); }
function place(x,z,yaw,y){ const p=P(); const fy=G.floorAt(x,z,y==null?G.world.height(x,z)+2:y); p.teleport(x,fy,z,yaw||0); p.aimCamera&&p.aimCamera(yaw||0,.15); step(4); return fy; }
/** keep one monster of `kind` near the player (from the place's own pack), despawn every other */
function only(kind){ const p=P().pos; let best=null,bd=1e9;
  for(const m of G.monsters.list)if(m.kind===kind&&m.alive&&!m.dying){ const d=Math.hypot(m.pos.x-p.x,m.pos.z-p.z); if(d<bd){bd=d;best=m;} }
  for(const m of G.monsters.list.slice())if(m!==best&&m.alive)G.monsters.despawn(m);
  mobs.clear(); if(best)mobs.add(best); wild=false; return best; }
function off(d){ const p=P().pos, h=P().heading||0; return {x:p.x+Math.sin(h)*d,y:p.y,z:p.z+Math.cos(h)*d}; }
/* what happened in frame f: recordings (stems), synth voices, raw oscillators, recording starts */
function at(f){ return {rec:H.filter(e=>e.f===f).map(e=>e.stem), syn:SY.filter(e=>e.f===f), osc:OSC.filter(e=>e.f===f).map(e=>({type:e.o.type,f:f0.get(e.o.frequency)})), starts:REC.filter(e=>e.f===f)}; }
const oscF=o=>f0.get(o.frequency);
return {H,SY,OSC,REC,oscF,grp,step,play,calm,start,mark,release,tap,place,only,off,at,keep,mobs, set each(f){ each=f; }, set wild(v){ wild=!!v; }, get frame(){return frame;}};
})();
if(G.headless)G.headless.hold=true;
'lib'
"""

# one place in the old wood / on the moor: a straight run of one surface (G.audio.sfx.surface), on dry land, the floor level
FIND = r"""
window.FIND=(surf,box,o)=>{ o=o||{}; const len=o.len||5, sea=(G.world.seaLevel||0)+.5, W=G.world, gs=o.grid||3;
  const fl=(x,z)=>{ const y=G.floorAt(x,z,W.height(x,z)+2); return isFinite(y)?y:null; };
  for(let x=box[0];x<=box[1];x+=gs)for(let z=box[2];z<=box[3];z+=gs)for(let a=0;a<8;a++){ const yaw=a*Math.PI/4, sx=Math.sin(yaw), sz=Math.cos(yaw);
    let ok=true, last=null;
    for(let s=0;s<=len&&ok;s+=.5){ const px=x+sx*s, pz=z+sz*s, y=fl(px,pz); if(y==null||y<sea){ ok=false; break; }
      if(last!=null&&Math.abs(y-last)>.5){ ok=false; break; } last=y; if(G.audio.sfx.surface({x:px,y,z:pz})!==surf)ok=false; }
    if(ok)return {x,z,yaw}; }
  return null; };
1
"""

# The checks. Each trigger runs the game to the moment and returns {k} (a C.mark() from before it) plus anything it knows
# (pos: where the sound should be). SPEC per name: the old synth layer's signature (a JS predicate over one synth call `y`,
# or for raw oscillators over one oscillator `o`), the hook's refDistance (None = flat), and the tuned layer that must stay.
SPEC = {
    'rowan_interact':        dict(syn="y.fn==='S.whoosh'&&y.a.f0===800", ref=None),
    'lantern_pickup':        dict(syn="y.fn==='S.clank'&&y.a.f===620", ref=4, tuned="x.syn.some(y=>y.fn==='S.chime'&&y.a.notes&&y.a.notes[0]===74&&y.a.notes[1]===81)"),
    'lantern_drop':          dict(syn="y.fn==='S.clank'&&y.a.f===420", ref=4),
    'lantern_shutter_close': dict(syn="y.fn==='S.clank'&&y.a.f===360", ref=None),
    'lantern_shutter_open':  dict(syn="y.fn==='S.clank'&&y.a.f===500", ref=None),
    'tower_door_dark':       dict(syn="(y.fn==='S.rumble'&&y.a.f0===50)||(y.fn==='S.hiss'&&y.a.f0===1600)", ref=None),
    'tower_enter':           dict(syn="y.fn==='S.thud'&&y.a.f0===90", ref=None),
    'lamp_placed':           dict(syn="(y.fn==='S.clank'&&y.a.f===700)||(y.fn==='S.hiss'&&y.a.f0===600)", ref=None),
    'oil_apply':             dict(syn="y.fn==='OS.dress'", ref=3),
    'oil_catch':             dict(syn="y.fn==='OS.on'", ref=3),
    'oil_end':               dict(syn="y.fn==='OS.off'", ref=3),
    'oil_ignite':            dict(syn="y.fn==='OS.ignite'", ref=4),
    'oil_burn':              dict(syn="y.fn==='OS.burn'", ref=3),
    'forage_pick':           dict(syn="y.fn==='OS.pick'", ref=3),
    'kiln_scrape':           dict(syn="y.fn==='OS.scrape'", ref=3),
    'owl_hoot':              dict(osc="o.type==='sine'&&o.f===390", ref=10),
    'tree_creak':            dict(osc="o.type==='sawtooth'&&o.f===70", ref=8),
    'cave_lap':              dict(syn="y.fn==='CS.slap'", ref=3),
    'cave_vein_dry':         dict(syn="y.fn==='CS.veinDry'", ref=4),
    'cave_seal_seen':        dict(syn="y.fn==='CS.sealSeen'", ref=6),
    'brineling_splash':      dict(syn="y.fn==='CS.splash'||y.fn==='CS.slap'", ref=4),
    'cave_page':             dict(syn="y.fn==='CS.page'", ref=None),
    'uc_creak':              dict(syn="y.fn==='US.creak'", ref=6),
    'nameless_lunge':        dict(syn="y.fn==='US.nLunge'||(y.fn==='S.whoosh'&&y.a.f0===300&&y.a.f1===1400)", ref=4),
    'crane_quill_wind':      dict(syn="y.fn==='US.qWind'||(y.fn==='S.hiss'&&y.a.f0===1200)", ref=6, lead=1.0),
    'crane_pages_wind':      dict(syn="y.fn==='US.pWind'", ref=6, lead=.95),
    'vigilant_sweep':        dict(syn="y.fn==='TS.vSweep'||(y.fn==='S.whoosh'&&y.a.f0===250)", ref=4),
    'answer_sweep_wind':     dict(syn="y.fn==='TS.sWind'||(y.fn==='S.hiss'&&y.a.f0===400)", ref=8, lead=1.05),
    'answer_grasp_wind':     dict(syn="y.fn==='TS.gWind'", ref=6, lead=1.1),
    'answer_pulse_wind':     dict(syn="y.fn==='TS.puWind'||(y.fn==='S.rumble'&&y.a.f0===40)", ref=6, lead=.8),
    'negative_dissolve':     dict(syn="y.fn==='S.dissolve'", ref=6, tuned="x.rec.some(s=>/^reward_sting/.test(s))||x.syn.some(y=>y.fn==='S.chime'&&y.a.notes&&y.a.notes[0]===74&&y.a.notes[1]===78)"),
    'halloran_murmur':       dict(syn="y.fn==='S.voice'", ref=5),
}
assert sorted(SPEC) == sorted(NAMES)

# JS that judges a trigger's result for NAME: finds the frame it fired in (the first frame after the mark with a recording of
# NAME, or else with its synth signature) and reports what happened there. EXP = the place the sound should come from (or null).
JUDGE = r"""
(async()=>{ const r=await (%(trig)s); const NAME=%(name)s, k=r.k, isSyn=y=>(%(syn)s), isOsc=o=>(%(osc)s);
  const recF=C.H.filter(e=>e.f>=k.f&&C.grp(e.stem)===NAME).map(e=>e.f), synF=C.SY.filter(e=>e.f>=k.f&&isSyn(e)).map(e=>e.f);
  const oF=C.OSC.filter(e=>e.f>=k.f&&isOsc({type:e.o.type,f:C.oscF(e.o)})).map(e=>e.f);
  const cands=recF.concat(synF,oF); const f=cands.length?Math.min.apply(null,cands):null;
  const out={why:r.why,info:r.info,frame:f,anyRec:recF.length>0,recFrames:recF.length};
  if(f==null)return Object.assign(out,{played:false,synth:false});
  const x=C.at(f); out.recs=x.rec; out.played=x.rec.some(s=>C.grp(s)===NAME); out.synth=x.syn.some(isSyn)||x.osc.some(isOsc);
  out.synthCalls=[...new Set(x.syn.map(y=>y.fn))].slice(0,12); out.tuned=%(tuned)s;
  // the recording's own start(s) this frame, told apart by buffer fingerprint (NAME's stems, decoded in section 1)
  const D=window.__dur[NAME]||{}; const mine=x.starts.filter(e=>Object.values(D).some(d=>d.fp===e.fp));
  out.starts=mine.map(e=>{ const stem=Object.keys(D).find(s=>D[s].fp===e.fp), d=D[stem];
    const o={stem,pan:e.pan,ref:e.ref,pos:e.pos&&{x:+e.pos.x.toFixed(2),y:+e.pos.y.toFixed(2),z:+e.pos.z.toFixed(2)}};
    if(d){ const peak=(G.audio.sfx.list[stem]||{}).peak||0; o.land=+((e.when-e.now)+(peak-(e.off-d.start))/e.rate).toFixed(3); }
    if(r.pos&&e.pos)o.d=+Math.hypot(e.pos.x-r.pos.x,e.pos.y-r.pos.y,e.pos.z-r.pos.z).toFixed(2);
    return o; });
  return out; })()
"""

failed = set()
def check(name, ok, info):
    print(('ok   ' if ok else 'FAIL ') + name + ' : ' + json.dumps(info, default=str)[:600], flush=True)
    if not ok: failed.add(name)
def skip(name, why):
    failed.add(name); print('SKIP ' + name + ' : ' + why, flush=True)

async def ev(pg, js, budget):
    return await asyncio.wait_for(pg.evaluate(js), budget)

async def run(pg, name, budget, js, test, needs=()):
    bad = [n for n in needs if n in failed]
    if bad: skip(name, 'needs ' + ', '.join(bad)); return None
    try: r = await ev(pg, js, budget)
    except asyncio.TimeoutError: check(name, False, {'timeout': budget}); return None
    except Exception as e: check(name, False, {'error': str(e).split('\n')[0][:300]}); return None
    try: ok = bool(test(r))
    except Exception as e: ok = False; r = {'r': r, 'test_error': str(e)}
    check(name, ok, r); return r

def judge_rec(name, r, listed):
    """the recording page: recording at the moment, positional as the hook is, no old synth, tuned layer kept, wind-ups on the beat"""
    sp = SPEC[name]
    if not r or r.get('frame') is None: return False
    if not listed:   # no recording yet: the synth must play as before
        return r['synth'] and not r['anyRec'] and r['tuned'] is not False
    if not (r['played'] and not r['synth'] and r['tuned'] is not False): return False
    st = r['starts']
    if not st: return False
    if sp['ref'] is None:
        if any(s['pan'] for s in st): return False
    else:
        if not all(s['pan'] and abs(s['ref'] - sp['ref']) < 1e-6 for s in st): return False
        if any('d' in s and s['d'] > .6 for s in st): return False
    if sp.get('lead') is not None:
        if not all(s.get('land') is not None and abs(s['land'] - sp['lead']) < .06 for s in st): return False
    return True

def judge_fb(name, r):
    """the fallback page: the synth plays, no recording of the name, tuned layer kept"""
    return bool(r) and r.get('frame') is not None and r['synth'] and not r['anyRec'] and r['tuned'] is not False

async def main():
    t0 = time.time()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
        for mode in ('rec', 'fallback'):
            pg = await b.new_page(viewport={'width':960,'height':600}); errs = []; pg.on('pageerror', lambda e, errs=errs: errs.append(str(e)))
            pg.set_default_timeout(240000)
            refused = []
            if mode == 'fallback':
                async def refuse(route, req):
                    refused.append(req.url.rsplit('/', 1)[-1]); await route.abort()
                await pg.route(FILE_RE, refuse)
            try:
                await pg.goto(URL, timeout=180000)
                await pg.wait_for_function("window.G&&G.audio&&G.flow&&document.getElementById('begin')", timeout=180000)
                await pg.wait_for_timeout(2000)
                await ev(pg, "document.getElementById('begin').click(); G.audio.unlock&&G.audio.unlock(); 1", 30)
                await suite(pg, mode, refused)
            finally:
                check('noPageErrors_' + mode, not errs, errs[:3])
                await pg.close()
        await b.close()
    print('time %.0f s' % (time.time() - t0))
    print('RESULT: ' + ('ALL PASS' if not failed else 'FAILED ' + ', '.join(sorted(failed))))
    sys.exit(1 if failed else 0)

async def suite(pg, mode, refused):
    rec = mode == 'rec'
    sfx = lambda n: n if rec else n + '_fallback'
    stems = await ev(pg, "Object.keys(G.audio.sfx.list)", 30)
    mine = [s for s in stems if STEM_RE.match(s)]
    groups = {}
    for s in mine: groups.setdefault(STEM_RE.match(s).group(1), []).append(s)
    listed = {n: n in groups for n in NAMES}
    if rec:
        # ------------------------------------------------------------ 1. the listed stems load and decode as mono
        deadline = time.time() + 60
        while True:
            loaded = await ev(pg, "G.audio.sfx.loaded", 30)
            if all(s in loaded for s in mine) or time.time() > deadline: break
            await pg.wait_for_timeout(1000)
        check('loaded', all(s in loaded for s in mine), {'listed': len(mine), 'missing': [s for s in mine if s not in loaded]})
        missing = [n for n in NAMES if not listed[n]]
        if missing: print('note: no recording listed yet for (their checks expect the synth): ' + ', '.join(missing))
    else:
        await pg.wait_for_timeout(3000)
        loaded = await ev(pg, "G.audio.sfx.loaded", 30)
        check('refused', mine and not any(s in loaded for s in mine) or not mine, {'listed': len(mine), 'loadedAnyway': [s for s in mine if s in loaded], 'refusedFiles': len(refused)})
    # decoded length and leading silence of each stem (the same decode the game does), to tell its starts apart and time its peak
    await run(pg, 'mono' if rec else 'decode_fallback', 90, """(async()=>{ const o={}, D={}, ac=G.audio.context; for(const n of %s){ try{ const r=await fetch('sfx/'+n+'.mp3'); if(!r.ok){ o[n]='http '+r.status; continue; }
          const b=await ac.decodeAudioData(await r.arrayBuffer()); o[n]=b.numberOfChannels; const d=b.getChannelData(0); let a=0; while(a<d.length&&Math.abs(d[a])<1e-4)a++;
          const g=n.replace(/-\\d+$/,''); const L=d.length; (D[g]=D[g]||{})[n]={fp:L+':'+d[L>>2]+':'+d[L>>1]+':'+d[(3*L)>>2],start:a/b.sampleRate}; }catch(e){ o[n]='error '+e.message; } }
        window.__dur=D; return o; })()""" % json.dumps(mine), (lambda r: all(v == 1 for v in r.values())) if rec else (lambda r: True))

    async def sound(name, place, budget, trig):
        sp = SPEC[name]
        js = JUDGE % {'name': json.dumps(name), 'syn': sp.get('syn', 'false'), 'osc': sp.get('osc', 'false'),
                      'tuned': ('(x=>(%s))(x)' % sp['tuned']) if sp.get('tuned') else 'null', 'trig': trig.replace('NAME', json.dumps(name))}
        if rec and not listed[name]: print('note: %s has no recording listed: expecting the synth' % name)
        await run(pg, sfx(name), budget, js, (lambda r: judge_rec(name, r, listed[name])) if rec else (lambda r: judge_fb(name, r)), needs=(sfx(place),))

    await ev(pg, LIB, 30); await ev(pg, FIND, 30)
    await ev(pg, "(()=>{ G.step(1/30,40); if(G._onb)G._onb.S.seen.opening=1; if(G.progress&&G.progress.endReward)G.progress.endReward(); C.play(); G.step(1/30,5); return 1; })()", 120)

    # ---------------------------------------------------------------- 2a. the island: the loop running, on the moor
    await run(pg, sfx('island'), 120, """(()=>{ C.start('loop'); const s=FIND('grass',[60,120,-60,60],{len:6}); if(!s)return {spot:null};
        window.__moor=s; C.place(s.x,s.z,s.yaw); C.step(20);
        return {spot:s,mode:G.state.mode,grounded:G.player.grounded,ctx:G.audio.context.state}; })()""",
        lambda r: r['spot'] and r['mode'] == 'play' and r['grounded'] and r['ctx'] == 'running')
    # the lantern set down with a tap of interact (nothing else in reach): lantern_drop at the lantern, and Rowan's reach (rowan_interact)
    await sound('lantern_drop', 'island', 40, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(10); const L=G.items.lantern; L.found=true; L.carried=true; L.inCradle=false; L.shut=false; C.step(5);
        const r={k:C.mark()}; C.tap('interact',6); r.info={carried:L.carried}; r.pos={x:L.pos.x,y:L.pos.y+.4,z:L.pos.z}; window.__kd=r.k; return r; })()""")
    await sound('rowan_interact', 'island', 30, """({k:window.__kd})""")
    # picked up again with a tap of interact beside it: lantern_pickup at Rowan (where the game says), its chime still plays
    await sound('lantern_pickup', 'island', 40, """(()=>{ const L=G.items.lantern, p=G.player; if(L.carried)return {k:C.mark(),why:'still carried'};
        C.place(L.pos.x+.8,L.pos.z,-Math.PI/2); C.step(4); const r={k:C.mark()}; C.tap('interact',6); r.info={carried:L.carried}; return r; })()""")
    # the shutter (the game's event: player.js emits lantern:shutter {shut} on the shutter key while the lantern is uncured)
    await sound('lantern_shutter_close', 'island', 30, """(()=>{ const r={k:C.mark()}; G.emit('lantern:shutter',{shut:true}); C.step(2); return r; })()""")
    await sound('lantern_shutter_open', 'island', 30, """(()=>{ const r={k:C.mark()}; G.emit('lantern:shutter',{shut:false}); C.step(2); return r; })()""")
    # lighthouse.js: door:blocked {reason} when the dark pushes him back; tower:enter / tower:exit; lamp:placed
    await sound('tower_door_dark', 'island', 30, """(()=>{ const r={k:C.mark()}; G.emit('door:blocked',{reason:'dark'}); C.step(2); return r; })()""")
    await sound('tower_enter', 'island', 30, """(()=>{ const r={k:C.mark()}; G.emit('tower:enter'); C.step(2); G.emit('tower:exit'); C.step(2); return r; })()""")
    await sound('lamp_placed', 'island', 30, """(()=>{ const r={k:C.mark()}; G.emit('lamp:placed'); C.step(2); return r; })()""")
    # creatures.js: negative:freed {kind,pos,freed,total}; the reward sting (or its chime) still plays
    await sound('negative_dissolve', 'island', 30, """(()=>{ const p=G.player.pos, q={x:p.x+3,y:p.y,z:p.z+1}; const r={k:C.mark(),pos:{x:q.x,y:q.y+1,z:q.z}};
        G.emit('negative:freed',{kind:'test',pos:new G.THREE.Vector3(q.x,q.y,q.z),freed:1,total:9}); C.step(2); return r; })()""")
    # creatures.js: talk {who:'Halloran', line}: a long line (14 syllables) at Halloran
    await sound('halloran_murmur', 'island', 30, """(()=>{ const h=G.creatures.halloran, p=h&&(h.pos||(h.g&&h.g.position)); const r={k:C.mark(),pos:p?{x:p.x,y:p.y+1.6,z:p.z}:null};
        G.emit('talk',{who:'Halloran',line:'x'.repeat(130),index:0,phase:'test'}); C.step(2); return r; })()""")
    # oils.js / forage.js events, at Rowan (pNear) or at the struck foe (oilAt: pos + 1 m); the rate limits waited out between them
    OIL = """(async()=>{ await new Promise(f=>setTimeout(f,450)); const p=G.player.pos, r={k:C.mark()}; %s C.step(2); return r; })()"""
    await sound('oil_apply', 'island', 30, OIL % "r.pos={x:p.x,y:p.y+1.1,z:p.z}; G.emit('oil:apply',{id:'kilnfire'});")
    await sound('oil_catch', 'island', 30, OIL % "r.pos={x:p.x,y:p.y+1.4,z:p.z}; G.emit('oil:on',{id:'kilnfire',dur:30});")
    await sound('oil_end', 'island', 30, OIL % "r.pos={x:p.x,y:p.y+1.4,z:p.z}; G.emit('oil:off',{id:'kilnfire',reason:'spent'});")
    await sound('oil_ignite', 'island', 30, OIL % "const q={x:p.x+2,y:p.y,z:p.z}; r.pos={x:q.x,y:q.y+1,z:q.z}; G.emit('oil:ignite',{pos:q,target:{},fresh:true});")
    await sound('oil_burn', 'island', 30, OIL % "const q={x:p.x+2,y:p.y,z:p.z+1}; r.pos={x:q.x,y:q.y+1,z:q.z}; G.emit('oil:burn',{pos:q,target:{},damage:1});")
    await sound('forage_pick', 'island', 30, OIL % "const q={x:p.x+1,y:p.y+.5,z:p.z}; r.pos=q; G.emit('forage:pick',{id:'t',item:'gorse',n:1,pos:new G.THREE.Vector3(q.x,q.y,q.z)});")
    await sound('kiln_scrape', 'island', 30, OIL % "const q={x:p.x+1,y:p.y+.2,z:p.z}; r.pos=q; G.emit('forage:pick',{id:'k',item:'pitch',n:1,pos:new G.THREE.Vector3(q.x,q.y,q.z)});")

    # ---------------------------------------------------------------- 2b. the old wood: the ambience timers, stepped
    await run(pg, sfx('wood'), 60, """(()=>{ const s=FIND('leaves',[-150,-80,-60,60],{len:3}); if(!s)return {spot:null}; window.__wood=s; C.place(s.x,s.z,s.yaw); C.step(5);
        return {spot:s,surf:G.audio.sfx.surface()}; })()""", lambda r: r['spot'] and r['surf'] == 'leaves', needs=(sfx('island'),))
    # the hoot every 9-21 s, the creak every 7-17 s of game time: stepped until each has gone off once (at most 22 s)
    WOOD = """(()=>{ const s=window.__wood; C.place(s.x,s.z,s.yaw); const r={k:C.mark()}, isO=o=>(%s); let i=0;
        for(;i<22*30;i++){ C.step(1); const f=C.frame-1, x=C.at(f); if(x.rec.some(t=>C.grp(t)===NAME)||x.osc.some(isO))break; } C.step(2); r.info={seconds:+(i/30).toFixed(1)}; return r; })()"""
    await sound('owl_hoot', 'wood', 90, WOOD % SPEC['owl_hoot']['osc'])
    await sound('tree_creak', 'wood', 90, WOOD % SPEC['tree_creak']['osc'])

    # ---------------------------------------------------------------- 2c. the sea cave
    await run(pg, sfx('cave'), 60, """(()=>{ G.cave.enter('mouth',{instant:true}); C.step(20); C.calm(); if(!G.cave.inside){ G.debugEnterCave('mouth'); C.calm(); } C.step(20);
        return {inside:G.cave.inside,audio:G.audio.cave.active}; })()""", lambda r: r['inside'] and r['audio'], needs=(sfx('island'),))
    # the lap at the waterline: its timer runs on the audio clock, at most 3.2 s apart: stepped with 50 ms waits for up to 8 s
    # (and at least 80 rounds, so a runner that stalls inside one step can't spend the whole wall budget on a frame or two)
    await sound('cave_lap', 'cave', 120, """(async()=>{ const r={k:C.mark()}, t0=performance.now(); let hit=false;
        for(let i=0;(i<80||performance.now()-t0<8000)&&!hit;i++){ C.step(2); await new Promise(f=>setTimeout(f,50)); hit=C.H.some(e=>e.f>=r.k.f&&C.grp(e.stem)===NAME)||C.SY.some(e=>e.f>=r.k.f&&e.fn==='CS.slap'); }
        r.info={wall:+((performance.now()-t0)/1000).toFixed(1)}; return r; })()""")
    # cave_puzzles.js: cave:veinDry {room}; cave:seal {id, state:'seen'} (the seal's place from the payload); monsters.js: brineling:splash {pos}; cave_boss.js: cave:page
    await sound('cave_vein_dry', 'cave', 30, """(()=>{ const r={k:C.mark()}; G.emit('cave:veinDry',{room:'mouth'}); C.step(2); return r; })()""")
    await sound('cave_seal_seen', 'cave', 30, """(()=>{ const p=G.player.pos, q={x:p.x+4,y:p.y+1,z:p.z}; const r={k:C.mark(),pos:q}; G.emit('cave:seal',{id:'gallery',state:'seen',pos:q}); C.step(2); return r; })()""")
    await sound('brineling_splash', 'cave', 30, """(()=>{ const p=G.player.pos, q={x:p.x+3,y:p.y,z:p.z+2}; const r={k:C.mark(),pos:q}; G.emit('brineling:splash',{pos:q}); C.step(2); return r; })()""")
    await sound('cave_page', 'cave', 30, """(()=>{ const r={k:C.mark()}; G.emit('cave:page',{n:1,first:true}); C.step(2); return r; })()""")
    await ev(pg, "(()=>{ G.cave.exit({instant:true}); C.step(20); C.calm(); return 1; })()", 60)

    # ---------------------------------------------------------------- 2d. the Undercroft
    await run(pg, sfx('undercroft'), 120, """(()=>{ const B=G.undercroftBoss; C.wild=true; const room=B.debug.enter('cellars'); C.calm(); C.step(15); return {room,inside:G.audio.undercroft.active}; })()""",
        lambda r: r['inside'], needs=(sfx('island'),))
    # the beam creak: the first one 6 s (audio clock) after coming in, then every 9-18 s: stepped with 50 ms waits for up to 25 s
    # (and at least 200 rounds, for the same reason as the lap)
    await sound('uc_creak', 'undercroft', 180, """(async()=>{ const r={k:C.mark()}, t0=performance.now(); let hit=false;
        for(let i=0;(i<200||performance.now()-t0<25000)&&!hit;i++){ C.step(2); await new Promise(f=>setTimeout(f,50)); hit=C.H.some(e=>e.f>=r.k.f&&C.grp(e.stem)===NAME)||C.SY.some(e=>e.f>=r.k.f&&e.fn==='US.creak'); }
        r.info={wall:+((performance.now()-t0)/1000).toFixed(1)}; return r; })()""")
    # a Nameless of the cellars' own pack, pinned 3 m off in 'chase', then put into 'attack' (the lunge)
    await run(pg, sfx('nameless'), 60, """(()=>{ const m=C.only('nameless'); window.__m=m; if(!m)return {nameless:false}; window.__hold={m,state:'chase',pos:C.off(3)}; C.step(6); return {nameless:true,state:m.state}; })()""",
        lambda r: r['nameless'], needs=(sfx('undercroft'),))
    await sound('nameless_lunge', 'nameless', 30, """(()=>{ const m=window.__m; C.step(2); const r={k:C.mark(),pos:{x:m.pos.x,y:m.pos.y+1.5,z:m.pos.z}}; window.__hold.state='attack'; C.step(3); window.__hold.state='chase'; C.step(3); return r; })()""")
    await ev(pg, "(()=>{ window.__hold=null; C.step(1); return 1; })()", 30)
    # undercroft_boss.js: undercroft:bossTelegraph {kind, pos, lead} (quillWind 1.0, pageWind .95); the sound is at pos + 2 m
    TELE = """(()=>{ const p=G.player.pos, q={x:p.x+4,y:p.y,z:p.z}; const r={k:C.mark(),pos:{x:q.x,y:q.y+%s,z:q.z}};
        G.emit('%s',{kind:'%s',pos:new G.THREE.Vector3(q.x,q.y,q.z),lead:%s}); C.step(2); return r; })()"""
    await sound('crane_quill_wind', 'undercroft', 30, TELE % (2, 'undercroft:bossTelegraph', 'quill', 1.0))
    await sound('crane_pages_wind', 'undercroft', 30, TELE % (2, 'undercroft:bossTelegraph', 'pages', .95))

    # ---------------------------------------------------------------- 2e. the Vigil
    await run(pg, sfx('temple'), 120, """(()=>{ C.mobs.clear(); C.wild=true; const room=G.templeBoss.debug.enter('nave'); C.calm(); C.step(15); return {room,inside:G.audio.temple.active}; })()""",
        lambda r: r['inside'], needs=(sfx('island'),))
    await run(pg, sfx('vigilant'), 60, """(()=>{ const m=C.only('vigilant'); window.__m=m; if(!m)return {vigilant:false}; window.__hold={m,state:'chase',pos:C.off(3)}; C.step(6); return {vigilant:true,state:m.state}; })()""",
        lambda r: r['vigilant'], needs=(sfx('temple'),))
    await sound('vigilant_sweep', 'vigilant', 30, """(()=>{ const m=window.__m; C.step(2); const r={k:C.mark(),pos:{x:m.pos.x,y:m.pos.y+1.8,z:m.pos.z}}; window.__hold.state='attack'; C.step(3); window.__hold.state='chase'; C.step(3); return r; })()""")
    await ev(pg, "(()=>{ window.__hold=null; C.step(1); return 1; })()", 30)
    # temple_boss.js: temple:bossTelegraph {kind, pos, lead} (sweepWind 1.05, graspWind 1.1, pulseWind .8); the sound is at pos + 1 m
    await sound('answer_sweep_wind', 'temple', 30, TELE % (1, 'temple:bossTelegraph', 'sweep', 1.05))
    await sound('answer_grasp_wind', 'temple', 30, TELE % (1, 'temple:bossTelegraph', 'grasp', 1.1))
    await sound('answer_pulse_wind', 'temple', 30, TELE % (1, 'temple:bossTelegraph', 'pulse', .8))

asyncio.run(main())
