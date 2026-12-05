# Recorded sounds for the six bosses and the Drowned: sfx/giant_* (the Wreck Giant, northfire.js), sfx/drowned_* (the Drowned,
# northisle_foes.js), sfx/undertow_* (the Undertow), sfx/crane_* (the Tithe-Keeper), sfx/answer_* + seam_close (the Answer) and
# sfx/gloaming_* (the Gloaming, finale_boss.js). Each name may be one file <name> or variants <name>-1, <name>-2 …; the stems are
# read from G.audio.sfx.list at run time.
# 1. every listed stem with one of those prefixes loads (G.audio.sfx.loaded) and decodes as a mono buffer;
# 2. all 41 reserved names have at least one listed stem (fails, naming the missing ones, while files are missing);
# 3. each sound plays a recording of its own group when the thing in the game that should play it does:
#    - the Wreck Giant through the real fire room (Test tools start 'north-fight'): its rise (roar), walking at Rowan (step), its
#      slam and sweep (G.northFire.debug.attack), a cistern chain pulled with it under the spout (chain, then douse), and the
#      crumble at the end (crack);
#    - the Drowned for real in the north island graveyard ('north-landing', then walked up the path until they rise): the rise,
#      an idle groan while they come on, a real wind-up and the lunge after it (one kept, Rowan standing in its reach), a real
#      staff hit, a death, and, after walking back in so they rise again, leaving (> 35 m) so they sink. The wind-up must make
#      exactly one sound: the recording, and no synth moan beside it;
#    - the Undertow, the Tithe-Keeper and the Answer by the same audio call their boss code makes (G.audio.cave.undertow(action,
#      pos), G.audio.undercroft.play(name,pos), G.audio.temple.play(name,pos));
#    - the Gloaming through its real fight (start 'finale', G.finaleBoss.debug hooks for the attacks, the phase and the hp): the
#      rise, a staff blow through the fog (whff), the beam making it solid, a blow while solid (hurt), a slam's wind-up and its
#      impact, the call, phase 2 (tendril), a tendril reaching the lamp (gutter), a root cut, the death.
#    When a name has no recording loaded the trigger still runs and the synth calls it made are reported (SKIP, counted failed).
# 4. no page errors.
# Stepped headless page (G.headless.hold: only G.step moves the game) with audio autoplay. A test-only system after the audio
# (order 92.5) copies each frame's new entries of G.audio.sfx.log (which keeps only the last 40) into a full history; every synth
# voice (G.audio.S.*) is wrapped to count its calls.
# Each check has a time budget; a check whose groundwork failed is reported SKIP (and counts as failed).
# Usage: python3 test/bosssfx_e2e.py "http://localhost:PORT/dev.html?debug&headless&sfx=all"   (sfx=all: every recording at startup, as before lazy loading)
import asyncio, json, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8991/dev.html?debug&headless&sfx=all"
RESERVED = {
    'giant':    ['giant_slam','giant_step','giant_whoosh','giant_douse','giant_roar','giant_chain','giant_crack'],
    'drowned':  ['drowned_rise','drowned_sink','drowned_groan','drowned_windup','drowned_lunge','drowned_hurt','drowned_death'],
    'undertow': ['undertow_creak','undertow_hiss','undertow_lash','undertow_surge','undertow_grab','undertow_hurt','undertow_death'],
    'crane':    ['crane_recite','crane_quill','crane_pages','crane_split','crane_death'],
    'answer':   ['answer_rise','answer_hands','answer_glare','seam_close'],
    'gloaming': ['gloaming_rise','gloaming_slam','gloaming_wind','gloaming_solid','gloaming_whff','gloaming_hurt','gloaming_tendril',
                 'gloaming_cut','gloaming_gutter','gloaming_call','gloaming_death'],
}
ALL = [n for v in RESERVED.values() for n in v]
GROUP = {n: g for g, v in RESERVED.items() for n in v}
PREFIX = r'^(giant|drowned|undertow|crane|answer|seam|gloaming)_'

LIB = r"""
window.C=(()=>{
const grp=s=>s.replace(/-\d+$/,'');
// full history of recordings played: [{stem,f}] (G.audio.sfx.log keeps only the last 40)
const H=[]; let prev=[], frame=0;
function fresh(cur){ // cur = (prev ++ new).slice(-40): the smallest number of new entries that explains cur
  for(let n=0;n<=cur.length;n++){ const k=cur.length-n; if(k>prev.length)continue; if(cur.length<40&&k!==prev.length)continue;
    let same=true; for(let i=0;i<k;i++)if(prev[prev.length-k+i]!==cur[i]){ same=false; break; }
    if(same)return cur.slice(k); }
  return cur.slice(); }
G.system('bosssfxTrack',{order:92.5,modes:'always',update(){ frame++; const cur=G.audio.sfx.log; for(const s of fresh(cur))H.push({stem:s,f:frame}); prev=cur; }});
// every synth voice: [{fn,f}]
const SY=[]; const S=G.audio.S;
for(const k of Object.keys(S)){ const fn=S[k]; if(typeof fn!=='function')continue; S[k]=function(){ SY.push({fn:k,f:frame}); return fn.apply(this,arguments); }; }
const P=()=>G.player;
function keep(){ const p=P(); if(p.alive!==false)p.hp=p.maxHp; }
/* each(): a test-only hook run before every frame (e.g. keep the beam from breaking a wind-up); quiet: the companions make no new
   nips or dives (Ember's nip interrupts a wind-up: G.monsters.interrupt), any nip under way is called off */
let each=null, quiet=false;
function hush(){ const D=G.companions&&G.companions.debug; if(!D)return; const E=D.E, Cv=D.C;
  if(E){ E.nipCD=Math.max(E.nipCD||0,9); if(E.mode==='nip'){ E.mode='follow'; E.target=null; } } if(Cv)Cv.diveCD=Math.max(Cv.diveCD||0,9); }
function step(n){ for(let i=0;i<n;i++){ keep(); if(quiet)hush(); if(each)each(); G.step(1/30,1); } }
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.state.mode!=='play'&&G.state.mode!=='dead'&&!(G.talk&&G.talk.isOpen))G.setMode('play'); }
function calm(){ for(let i=0;i<10&&G.talk&&G.talk.isOpen;i++)G.talk.advance(); if(G.cine&&G.cine.on&&G.cine.skip)G.cine.skip(); play(); }
function start(id){ G.devtools.start(id); for(let i=0;i<40;i++){ calm(); step(1); } calm(); }
function settle(n,until){ for(let i=0;i<n;i++){ if(until&&until())return true; calm(); step(1); } return !!(until&&until()); }
const mark=()=>({h:H.length,s:SY.length});
const since=k=>H.slice(k.h).map(e=>e.stem);
const synth=k=>SY.slice(k.s).map(e=>e.fn);
const has=(k,name)=>since(k).some(s=>grp(s)===name);
function at(x,z){ const p=P(); p.teleport(x,G.floorAt(x,z,G.world.height(x,z)+2),z,p.yaw||0); step(3); }
/* walk (one step a frame, through G.moveCharacter) until `until()` or within `stop` m */
function walkTo(x,z,stop,max,until){ const p=P(); let n=0; for(;n<(max||900);n++){ if(until&&until())break; const dx=x-p.pos.x, dz=z-p.pos.z, d=Math.hypot(dx,dz); if(d<stop)break;
    p.heading=Math.atan2(dx,dz); G.moveCharacter(p.pos,dx/d*.15,dz/d*.15,p.radius,'player'); p.pos.y=G.floorAt(p.pos.x,p.pos.z,p.pos.y+.7); step(1); } return n; }
/** stand d m from monster m, facing it */
function near(m,d){ const p=P(); const a=Math.atan2(p.pos.x-m.pos.x,p.pos.z-m.pos.z); const x=m.pos.x+Math.sin(a)*d, z=m.pos.z+Math.cos(a)*d;
  p.teleport(x,G.floorAt(x,z,m.pos.y+2),z,Math.atan2(m.pos.x-x,m.pos.z-z)); }
function strike(pos,d,r){ return G.combat.strike({x:pos.x,y:pos.y+1,z:pos.z,radius:r||.9,team:'player',damage:d||1,knockback:1,kind:'melee',source:P()}).length; }
const out=(r,k,name)=>{ r.played=has(k,name); r.after=since(k).slice(-8); const sy=synth(k); r.synth=sy.length; r.synthFns=[...new Set(sy)].slice(0,10); return r; };
return {set each(f){ each=f; }, set quiet(v){ quiet=!!v; }, H,SY,grp,step,play,calm,start,settle,mark,since,synth,has,at,walkTo,near,strike,out,keep,get frame(){return frame;}};
})();
if(G.headless)G.headless.hold=true;
'lib'
"""

failed = set()
def check(name, ok, info):
    print(('ok   ' if ok else 'FAIL ') + name + ' : ' + json.dumps(info, default=str)[:400], flush=True)
    if not ok: failed.add(name)
def skip(name, why):
    failed.add(name); print('SKIP ' + name + ' : ' + why, flush=True)

async def run(pg, name, budget, js, test, needs=()):
    """one check with its own time budget; SKIP when a check it depends on failed"""
    bad = [n for n in needs if n in failed]
    if bad: skip(name, 'needs ' + ', '.join(bad)); return None
    try: r = await asyncio.wait_for(pg.evaluate(js), budget)
    except asyncio.TimeoutError: check(name, False, {'timeout': budget}); return None
    except Exception as e: check(name, False, {'error': str(e).split('\n')[0][:300]}); return None
    try: ok = bool(test(r))
    except Exception as e: ok = False; r = {'r': r, 'test_error': str(e)}
    check(name, ok, r); return r

async def main():
    t0 = time.time()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
        pg = await b.new_page(viewport={'width':960,'height':600}); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.set_default_timeout(240000)
        try:
            await pg.goto(URL, timeout=180000)
            await pg.wait_for_function("window.G&&G.audio&&G.flow&&document.getElementById('begin')", timeout=180000)
            await pg.wait_for_timeout(2000)
            await asyncio.wait_for(pg.evaluate("document.getElementById('begin').click(); G.audio.unlock&&G.audio.unlock(); 1"), 30)
            await suite(pg)
        finally:
            check('noPageErrors', not errs, errs[:3])
            await b.close()
    print('time %.0f s' % (time.time() - t0))
    print('RESULT: ' + ('ALL PASS' if not failed else 'FAILED ' + ', '.join(sorted(failed))))
    sys.exit(1 if failed else 0)

async def suite(pg):
    # ---------------------------------------------------------------- 1. the listed stems load and decode as mono
    stems = await asyncio.wait_for(pg.evaluate("Object.keys(G.audio.sfx.list).filter(s=>/%s/.test(s))" % PREFIX), 30)
    groups = {}
    for s in stems:
        g = s.rsplit('-', 1)[0] if s.rsplit('-', 1)[-1].isdigit() else s
        groups.setdefault(g, []).append(s)
    loaded = []
    deadline = time.time() + 60
    while True:   # fetched at load, decoded once the audio context runs
        loaded = await asyncio.wait_for(pg.evaluate("G.audio.sfx.loaded"), 30)
        if all(s in loaded for s in stems) or time.time() > deadline: break
        await pg.wait_for_timeout(1000)
    check('loaded', all(s in loaded for s in stems), {'listed': len(stems), 'missing': [s for s in stems if s not in loaded]})
    await run(pg, 'mono', 60, """(async()=>{ const o={}; for(const n of %s){ try{ const r=await fetch('sfx/'+n+'.mp3'); if(!r.ok){ o[n]='http '+r.status; continue; }
          const b=await G.audio.context.decodeAudioData(await r.arrayBuffer()); o[n]=b.numberOfChannels; }catch(e){ o[n]='error '+e.message; } } return o; })()""" % json.dumps(stems),
        lambda r: all(v == 1 for v in r.values()))
    # ---------------------------------------------------------------- 2. every reserved name has a recording
    missing = [n for n in ALL if n not in groups]
    check('reserved', not missing, {'missing': missing, 'listed': {g: len(v) for g, v in sorted(groups.items())}})
    unknown = [g for g in groups if g not in ALL]
    if unknown: print('note: listed but not one of the 41 reserved names (nothing plays them): ' + ', '.join(unknown))

    def needs_rec(name):
        """why the recording for `name` can't be checked (None = it can)"""
        if name not in groups: return 'no recording listed for %s (see reserved)' % name
        if not any(s in loaded for s in groups[name]): return 'no recording of %s loaded (see loaded)' % name
        return None

    async def sound(name, budget, js, extra=None):
        """the trigger check for one sound: js returns C.out(r,k,NAME); passes when a stem of `name` was played after k.
           Without a recording the trigger still runs (for the synth fallback and for page errors) and is reported SKIP."""
        js = js.replace('NAME', json.dumps(name))
        why = needs_rec(name)
        place = PLACE[GROUP[name]]
        if why:
            if place in failed: skip(name, why + '; needs ' + place); return None
            try: r = await asyncio.wait_for(pg.evaluate(js), budget)
            except Exception as e: r = {'error': str(e).split('\n')[0][:200]}
            skip(name, why + '; trigger ran, synth fallback: ' + json.dumps({k: r.get(k) for k in ('synth', 'synthFns', 'error')} if isinstance(r, dict) else r, default=str)[:300])
            return r
        return await run(pg, name, budget, js, lambda r: r['played'] and (extra(r) if extra else True), needs=(place,))

    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await asyncio.wait_for(pg.evaluate("(()=>{ G.step(1/30,40); if(G._onb)G._onb.S.seen.opening=1; if(G.progress&&G.progress.endReward)G.progress.endReward(); C.play(); G.step(1/30,5); return 1; })()"), 120)
    PLACE = {'drowned': 'graveyard', 'giant': 'fireRoom', 'undertow': 'api', 'crane': 'api', 'answer': 'api', 'gloaming': 'finale'}

    # ---------------------------------------------------------------- 3a. the Drowned: walked up to the graveyard until they rise
    await run(pg, 'graveyard', 120, """(()=>{ C.start('north-landing'); const N=G.northIsle, F=G.northIsleFoes; C.at(N.path[2][0],N.path[2][1]);
        window.__rose=null; G.on('northFoes:rise',e=>{ window.__rose={n:e.n}; }); window.__k=C.mark();
        let w=C.walkTo(170,-690,1,900,()=>!!window.__rose); if(!window.__rose)w+=C.walkTo(176,-700,1,600,()=>!!window.__rose); C.step(3);
        return {rose:window.__rose,walked:w,up:F.debug.drowned().length,lure:F.lureBurns(),ctx:G.audio.context.state}; })()""",
        lambda r: r['rose'] and r['up'] >= 3 and r['ctx'] == 'running')
    await sound('drowned_rise', 30, "(()=>{ const r={k:window.__k}; return C.out(r,r.k,NAME); })()")
    # the idle groan: every 5-12 s (2-8 s for the first) while one walks or stands
    await sound('drowned_groan', 120, """(()=>{ const F=G.northIsleFoes, r={k:C.mark()}; let i=0; for(;i<30*30&&!C.has(r.k,NAME);i++)C.step(1);
        r.seconds=+(i/30).toFixed(1); r.states=F.debug.drowned().map(m=>m.state); return C.out(r,r.k,NAME); })()""")
    # one kept (the others despawned), Rowan standing in its reach: its own AI winds up a grab or a lurch
    # one kept (the others despawned), the companions held off (a nip breaks a wind-up), Rowan kept in its reach (re-placed each
    # second if it drifts or is thrown off): its own AI winds up a grab or a lurch, whenever its attack token and cooldown allow
    await sound('drowned_windup', 120, """(()=>{ const F=G.northIsleFoes, up=F.debug.drowned().filter(m=>!m.dying&&!m.sinkAway); const m=up.find(q=>q.state!=='rise')||up[0];
        for(const q of up)if(q!==m)G.monsters.despawn(q,false); window.__m=m; C.quiet=true; C.step(40); C.near(m,1.8);
        let k=null, i=0; for(;i<30*40;i++){ if(i%30===0&&Math.hypot(m.pos.x-G.player.pos.x,m.pos.z-G.player.pos.z)>2.2)C.near(m,1.8); const k0=C.mark(); C.step(1); if(m.state==='windup'){ k=k0; break; } }
        if(!k)return {played:false,why:'no wind-up',state:m.state,seconds:+(i/30).toFixed(1)};
        C.step(4); const r={k,atk:m.atk,seconds:+(i/30).toFixed(1),stillWindup:m.state==='windup'}; const rec=C.since(k).filter(s=>/^drowned_/.test(s)), syn=C.synth(k).filter(f=>f==='moan'||f==='hiss');
        r.recs=rec; r.moans=syn; r.one=rec.length===1&&C.grp(rec[0])===NAME&&syn.length===0; return C.out(r,r.k,NAME); })()""",
        lambda r: r['one'])
    # (a companion may break a wind-up: then it winds up again)
    await sound('drowned_lunge', 120, """(()=>{ const m=window.__m, r={k:C.mark()}; C.quiet=true; let i=0; for(;i<30*40&&m.state!=='attack';i++){ if(i%30===0&&Math.hypot(m.pos.x-G.player.pos.x,m.pos.z-G.player.pos.z)>2.2)C.near(m,1.8); C.step(1); } C.step(3);
        r.state=m.state; r.frames=i; return C.out(r,r.k,NAME); })()""")
    await sound('drowned_hurt', 30, """(()=>{ const m=window.__m; C.step(30); const r={k:C.mark(),hp0:m.hp}; r.hits=0; for(let n=0;n<4&&m.hp>=r.hp0;n++){ r.hits+=C.strike(m.pos,1,1.2); C.step(3); } r.hp=m.hp; C.quiet=false; return C.out(r,r.k,NAME); })()""",
        lambda r: r['hp'] < r['hp0'])
    await sound('drowned_death', 30, """(()=>{ const m=window.__m, r={k:C.mark()}; let n=0; while(m.alive&&!m.dying&&n<10){ C.strike(m.pos,3,1.2); n++; C.step(3); }
        r.strikes=n; r.dying=m.dying; C.step(4); return C.out(r,r.k,NAME); })()""")
    # back down to the beach (re-arms them), up again until they rise, then away past 35 m: they sink
    await sound('drowned_sink', 120, """(()=>{ const F=G.northIsleFoes, N=G.northIsle, P=G.player, b=N.cove.beach; C.step(60); C.at(b.x,b.z); C.step(10); const armed=F.debug.counts().armed;
        window.__rose=null; C.at(N.path[2][0],N.path[2][1]); C.walkTo(170,-690,1,900,()=>!!window.__rose); if(!window.__rose)C.walkTo(176,-700,1,600,()=>!!window.__rose); C.step(60);
        let sank=null; G.on('northFoes:sink',e=>{ if(!sank)sank=e; }); const r={k:C.mark(),armed,rose:!!window.__rose,up:F.debug.drowned().length};
        C.walkTo(b.x,b.z,2,1500,()=>!!sank); C.step(3); r.sank=sank; r.gd=+F.graveDist(P.pos.x,P.pos.z).toFixed(1); return C.out(r,r.k,NAME); })()""",
        lambda r: r['rose'] and r['sank'])

    # ---------------------------------------------------------------- 3b. the Wreck Giant: the fight running in the fire room
    await run(pg, 'fireRoom', 120, """(()=>{ window.__k=C.mark(); C.start('north-fight'); const ok=C.settle(30*14,()=>G.northFire.giant.state==='fight');
        return {ok,inside:G.northFire.inside,state:G.northFire.giant.state}; })()""",
        lambda r: r['ok'] and r['inside'])
    await sound('giant_roar', 30, "(()=>{ const r={k:window.__k,first:C.since(window.__k).filter(s=>/^giant_/.test(s)).slice(0,4)}; return C.out(r,r.k,NAME); })()")
    # it walks at Rowan across the room: a step on each footfall
    await sound('giant_step', 60, """(()=>{ const NF=G.northFire, g=NF.giant, D=NF.debug, P=G.player; D.B.atk=null; D.B.cool=99;
        const gp=g.pos, a=Math.atan2(gp.x-NF.O.x,gp.z-NF.O.z)+Math.PI, w=NF.toWorld(Math.sin(a)*(NF.R-1.5),0,Math.cos(a)*(NF.R-1.5)); P.teleport(w.x,w.y,w.z,0);
        const r={k:C.mark(),d0:+Math.hypot(gp.x-P.pos.x,gp.z-P.pos.z).toFixed(1)}; let i=0; for(;i<30*6&&!C.has(r.k,NAME);i++)C.step(1); r.frames=i; D.B.cool=1; return C.out(r,r.k,NAME); })()""")
    await sound('giant_slam', 30, """(()=>{ const D=G.northFire.debug; D.B.cool=99; C.step(20); const r={k:C.mark()}; r.atk=D.attack('slam'); let i=0; for(;i<60&&!C.has(r.k,NAME);i++)C.step(1); r.frames=i; return C.out(r,r.k,NAME); })()""")
    await sound('giant_whoosh', 30, """(()=>{ const D=G.northFire.debug; C.step(30); D.B.cool=99; const r={k:C.mark()}; r.atk=D.attack('sweep'); let i=0; for(;i<60&&!C.has(r.k,NAME);i++)C.step(1); r.frames=i; return C.out(r,r.k,NAME); })()""")
    # a cistern's chain pulled with the giant standing under its spout: the chain, then the douse
    await sound('giant_chain', 30, """(()=>{ const NF=G.northFire, D=NF.debug; C.step(30); D.B.atk=null; NF.giant.hold(true); const t=NF.tanks[0]; t.level=1; t.pull=null;
        D.B.x=t.lc.x; D.B.z=t.lc.z; C.step(2); const r={k:C.mark()}; r.pulled=NF.pullTank(0); C.step(2); window.__kc=r.k; return C.out(r,r.k,NAME); })()""")
    await sound('giant_douse', 30, """(()=>{ const NF=G.northFire, r={k:window.__kc}; let i=0; for(;i<45&&!NF.giant.doused;i++)C.step(1); C.step(2); NF.giant.hold(false);
        r.doused=NF.giant.doused; r.frames=i; return C.out(r,r.k,NAME); })()""", lambda r: r['doused'])
    await sound('giant_crack', 30, """(()=>{ const g=G.northFire.giant, r={k:C.mark()}; g.crumble(); C.step(6); r.state=g.state; return C.out(r,r.k,NAME); })()""")

    # ---------------------------------------------------------------- 3c. the Undertow, the Tithe-Keeper, the Answer: their boss code's audio call
    await run(pg, 'api', 30, "(()=>({cave:!!(G.audio.cave&&G.audio.cave.undertow),uc:!!(G.audio.undercroft&&G.audio.undercroft.play),tp:!!(G.audio.temple&&G.audio.temple.play)}))()",
        lambda r: r['cave'] and r['uc'] and r['tp'])
    # cave_boss.js voice(): creak, wind (the hiss over a telegraph), lash, rise / surge, grab (a 'drag' telegraph), hurt, death
    UT = {'undertow_creak': 'creak', 'undertow_hiss': 'wind', 'undertow_lash': 'lash', 'undertow_surge': 'surge', 'undertow_grab': 'grab', 'undertow_hurt': 'hurt', 'undertow_death': 'death'}
    for name, action in UT.items():
        await sound(name, 20, """(()=>{ const p=G.player.pos, r={k:C.mark()}; r.ret=!!G.audio.cave.undertow(%s,new G.THREE.Vector3(p.x+4,p.y+3,p.z)); C.step(2); return C.out(r,r.k,NAME); })()""" % json.dumps(action))
    for name in RESERVED['crane']:
        await sound(name, 20, """(()=>{ const p=G.player.pos, r={k:C.mark()}; r.ret=G.audio.undercroft.play(NAME,new G.THREE.Vector3(p.x+3,p.y,p.z)); C.step(2); return C.out(r,r.k,NAME); })()""")
    for name in RESERVED['answer']:
        await sound(name, 20, """(()=>{ const p=G.player.pos, r={k:C.mark()}; r.ret=G.audio.temple.play(NAME,new G.THREE.Vector3(p.x+3,p.y,p.z)); C.step(2); return C.out(r,r.k,NAME); })()""")

    # ---------------------------------------------------------------- 3d. the Gloaming: its real fight on the plateau
    GL = r"""window.GL={B:()=>G.finaleBoss.debug.B, FB:()=>G.finaleBoss,
      until(f,max){ let k=0; while(!f()&&k<max){ C.step(1); k++; } return k; },
      near(){ const b=GL.B().pos, L=G.world.lighthouse, a=Math.atan2(b.x-L.x,b.z-L.z); G.player.teleport(b.x-Math.sin(a)*4,42,b.z-Math.cos(a)*4,a); },
      strikeBoss(d){ const hb=G.finaleBoss.debug.bodyHB; return G.combat.strike({x:hb.pos.x+2.4,y:hb.pos.y+1,z:hb.pos.z,radius:1.1,team:'player',damage:d||2,knockback:5,kind:'melee'}).includes(hb); },
      stag(){ const M=G.monsters; if(!M)return 0; let n=0; for(const m of M.list.slice()){ if(m.finale&&m.alive&&!m.gloaming){ M.despawn(m); n++; } } return n; },
      god(on){ if(G.devtools&&G.devtools.cheats)G.devtools.cheats.god=!!on; },
      /* the beam can't make it solid again within 1.5 s of the last crossing (finale_boss.js updateBeam): kept "just crossed", it
         stays fog and a wind-up isn't broken */
      holdBeam(on){ const B=GL.B(); C.each=on?()=>{ B.lastCross=G.time; }:null; }}; 1"""
    await run(pg, 'finale', 120, GL + """; (()=>{ C.start('finale'); GL.god(true); window.__started=false; G.on('gloaming:start',()=>{ window.__started=true; });
        const L=G.world.lighthouse; window.__k=C.mark(); G.player.teleport(L.x-14,42,L.z-6,-2.3); const f=GL.until(()=>window.__started,300); GL.stag(); C.step(2);
        return {started:window.__started,active:GL.FB().active,state:GL.B().state,frames:f}; })()""",
        lambda r: r['started'] and r['active'])
    await sound('gloaming_rise', 30, "(()=>{ const r={k:window.__k}; return C.out(r,r.k,NAME); })()")
    await run(pg, 'gloamingFight', 60, """(()=>{ const B=GL.B(); const f=GL.until(()=>{ C.calm(); return B.state==='fight'; },600); GL.stag(); return {state:B.state,frames:f}; })()""",
        lambda r: r['state'] == 'fight', needs=('finale',))
    # a blow while it's fog: the staff passes through (whff)
    await sound('gloaming_whff', 60, """(()=>{ const B=GL.B(), FB=GL.FB(); const r={tries:0};
        for(let t=0;t<4;t++){ r.tries++; GL.until(()=>!FB.solid,400); GL.holdBeam(true); C.step(10); GL.near();
          r.solid=FB.solid; if(r.solid){ GL.holdBeam(false); continue; }
          r.k=C.mark(); r.hit=GL.strikeBoss(3); C.step(2); GL.holdBeam(false); if(C.has(r.k,NAME))break; }
        return C.out(r,r.k||C.mark(),NAME); })()""",
        lambda r: not r['solid'])
    # the beam comes round: it turns solid
    await sound('gloaming_solid', 60, """(()=>{ const B=GL.B(); GL.until(()=>!GL.FB().solid,400); const r={k:C.mark()}; r.frames=GL.until(()=>GL.FB().solid,900); C.step(2); r.solid=GL.FB().solid; return C.out(r,r.k,NAME); })()""",
        lambda r: r['solid'])
    await sound('gloaming_hurt', 30, """(()=>{ const B=GL.B(), FB=GL.FB(); const r={k:C.mark(),hp0:B.hp,tries:0};
        for(let t=0;t<3&&B.hp>=r.hp0;t++){ r.tries++; if(!(FB.solid&&B.solidT>.4))GL.until(()=>FB.solid&&B.solidT>.4,900); GL.near(); C.step(8); r.solidAtHit=FB.solid; r.hit=GL.strikeBoss(2); C.step(2); }
        r.hp=B.hp; return C.out(r,r.k,NAME); })()""",
        lambda r: r['hp'] < r['hp0'])
    # a slam: the wind-up as the arm rises, the impact as it lands (the beam's next window is waited out first: it breaks a wind-up)
    await sound('gloaming_wind', 60, """(()=>{ const B=GL.B(); GL.until(()=>!GL.FB().solid&&!B.atk,600); GL.holdBeam(true); GL.near(); const r={k:C.mark()}; G.finaleBoss.debug.attack('slam'); C.step(2);
        r.atk=B.atk&&B.atk.kind; window.__ks=C.mark(); return C.out(r,r.k,NAME); })()""")
    await sound('gloaming_slam', 30, """(()=>{ const B=GL.B(), r={k:window.__ks}; r.frames=GL.until(()=>!B.atk||B.atk.phase==='recover',120); C.step(2); GL.holdBeam(false); r.atk=B.atk&&B.atk.kind; return C.out(r,r.k,NAME); })()""")
    await sound('gloaming_call', 60, """(()=>{ GL.holdBeam(false); const B=GL.B(); GL.until(()=>!B.atk,300); const r={k:C.mark()}; G.finaleBoss.debug.attack('call'); C.step(2); r.atk=B.atk&&B.atk.kind; C.step(60); GL.stag();
        for(const m of G.finaleBoss.debug.hollows)if(m.alive)G.monsters.despawn(m,true); return C.out(r,r.k,NAME); })()""")
    # phase 2 (half its hp): tendrils for the tower
    await sound('gloaming_tendril', 30, """(()=>{ const D=G.finaleBoss.debug, B=D.B, r={k:C.mark()}; D.setHp(17); C.step(4); r.phase=B.phase; return C.out(r,r.k,NAME); })()""",
        lambda r: r['phase'] == 2)
    # a tendril reaches the lamp: the beam gutters
    await sound('gloaming_gutter', 30, """(()=>{ const D=G.finaleBoss.debug, B=D.B, rt=D.roots[0]; GL.until(()=>B.state==='fight'&&B.staggerT<=0,200); const r={k:C.mark()}; rt.delay=0; rt.grow=.999; GL.until(()=>B.gutterT>0,60); C.step(2); r.gutterT=+B.gutterT.toFixed(2); return C.out(r,r.k,NAME); })()""",
        lambda r: r['gutterT'] > 0)
    await sound('gloaming_cut', 30, """(()=>{ const D=G.finaleBoss.debug, rt=D.roots[1], r={k:C.mark()}; let n=0; while(!rt.cut&&n<4){ G.combat.strike({x:rt.pos.x+1,y:rt.pos.y+.8,z:rt.pos.z,radius:1,team:'player',damage:2,kind:'melee'}); n++; C.step(4); }
        r.cut=rt.cut; r.blows=n; return C.out(r,r.k,NAME); })()""", lambda r: r['cut'])
    await sound('gloaming_death', 30, """(()=>{ const D=G.finaleBoss.debug, B=D.B, r={k:C.mark()}; D.setHp(0); C.step(4); r.state=B.state; GL.god(false); return C.out(r,r.k,NAME); })()""",
        lambda r: r['state'] in ('dying', 'dead'))

asyncio.run(main())
