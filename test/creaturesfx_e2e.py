# Recorded sounds for the Brinelings (cave crabs), the Nameless (Undercroft) and the Vigilants (temple):
# sfx/brineling_*, sfx/nameless_*, sfx/vigilant_*. Each name may be one file <name> or variants <name>-1, <name>-2 …;
# the stems are read from G.audio.sfx.list at run time.
# 1. every listed stem of the three creatures loads (G.audio.sfx.loaded) and decodes as a mono buffer;
# 2. all 15 reserved names have at least one listed stem (fails, naming the missing ones, while files are missing);
# 3. each sound plays a recording of its own group on the game event that should trigger it, with real monsters from each
#    place's own packs (cave gallery, Undercroft cellars, temple nave): real hits (G.combat.strike), real deaths, a real chase
#    for the crab's scuttle, a real notice (the open lantern) for the Vigilant's hiss, the ink skin cracked off by staff
#    blows for the burn; a test-only system between the monster AI and the audio (order 91.5) holds a monster in a state
#    where the state itself is the trigger (wind-ups, the crab's snap, the Nameless chasing while it murmurs);
# 4. no page errors.
# Stepped headless page (G.headless.hold: only G.step moves the game) with audio autoplay. A second test-only system after
# the audio (order 92.5) copies each frame's new entries of G.audio.sfx.log (which keeps only the last 40) into a full history.
# Each check has a time budget; a check whose groundwork failed is reported SKIP (and counts as failed).
# Usage: python3 test/creaturesfx_e2e.py "http://localhost:PORT/dev.html?debug&headless&sfx=all"   (sfx=all: every recording at startup, as before lazy loading)
import asyncio, json, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8991/dev.html?debug&headless&sfx=all"
RESERVED = {
    'brineling': ['brineling_chitter','brineling_scuttle','brineling_snap','brineling_hurt','brineling_death'],
    'nameless':  ['nameless_murmur','nameless_grab','nameless_hurt','nameless_death'],
    'vigilant':  ['vigilant_glance','vigilant_windup','vigilant_hiss','vigilant_burn','vigilant_hurt','vigilant_death'],
}
ALL = [n for v in RESERVED.values() for n in v]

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
G.system('creaturesfxTrack',{order:92.5,modes:'always',update(){ frame++; const cur=G.audio.sfx.log; for(const s of fresh(cur))H.push({stem:s,f:frame}); prev=cur; }});
// hold: {m, state, pos} — pins a monster in a state (and a place) after its AI has run, before the audio reads it
window.__hold=null;
G.system('creaturesfxHold',{order:91.5,modes:'always',update(){ const h=window.__hold; if(!h)return; const m=h.m; if(!m.alive||m.dying)return;
  if(h.state){ m.state=h.state; m.st=0; } if(h.pos){ m.pos.set(h.pos.x,h.pos.y,h.pos.z); m.kv&&m.kv.set(0,0,0); } }});
const P=()=>G.player;
function keep(){ const p=P(); if(p.alive!==false)p.hp=p.maxHp; }
function step(n){ for(let i=0;i<n;i++){ keep(); G.step(1/30,1); } }
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.talk&&G.talk.isOpen)G.talk.close(); if(G.state.mode!=='play'&&G.state.mode!=='dead')G.setMode('play'); }
const mark=()=>H.length;
const since=k=>H.slice(k).map(e=>e.stem);
const has=(k,name)=>since(k).some(s=>grp(s)===name);
/** keep one monster of `kind` near the player (from the place's own pack), despawn every other monster */
function only(kind){ const p=P().pos; let best=null,bd=1e9;
  for(const m of G.monsters.list)if(m.kind===kind&&m.alive&&!m.dying){ const d=Math.hypot(m.pos.x-p.x,m.pos.z-p.z); if(d<bd){bd=d;best=m;} }
  for(const m of G.monsters.list.slice())if(m!==best&&m.alive)G.monsters.despawn(m);
  return best; }
/** stand d m from monster m, facing it (on the floor where there is one) */
function near(m,d){ const p=P(); const a=Math.atan2(p.pos.x-m.pos.x,p.pos.z-m.pos.z); let best=null;
  for(let k=0;k<16&&!best;k++){ const b=a+k*Math.PI/8, x=m.pos.x+Math.sin(b)*d, z=m.pos.z+Math.cos(b)*d, f=G.floorAt(x,z,m.pos.y+2); if(isFinite(f)&&Math.abs(f-m.pos.y)<1.2)best={x,z,y:f}; }
  if(!best)best={x:m.pos.x+Math.sin(a)*d,z:m.pos.z+Math.cos(a)*d,y:m.pos.y};
  p.teleport(best.x,best.y,best.z,Math.atan2(m.pos.x-best.x,m.pos.z-best.z)); }
/** a spot d m from the player (same height): where a held monster is pinned */
function off(d){ const p=P().pos, h=P().heading||0; return {x:p.x+Math.sin(h)*d,y:p.y,z:p.z+Math.cos(h)*d}; }
function strike(m,d){ return G.combat.strike({x:m.pos.x,y:m.pos.y+1,z:m.pos.z,radius:.9,team:'player',damage:d||1,knockback:2,kind:'melee',source:P()}).length; }
const dist=m=>+Math.hypot(m.pos.x-P().pos.x,m.pos.z-P().pos.z).toFixed(1);
return {H,grp,step,play,keep,mark,since,has,only,near,off,strike,dist,get frame(){return frame;}};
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
    stems = await asyncio.wait_for(pg.evaluate("Object.keys(G.audio.sfx.list).filter(s=>/^(brineling|nameless|vigilant)_/.test(s))"), 30)
    groups = {}
    for s in stems:
        g = s.split('-')[0] if s.rsplit('-', 1)[-1].isdigit() else s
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
    if unknown: print('note: listed but not one of the 15 reserved names (not played by these creatures): ' + ', '.join(unknown))

    def needs_rec(name):
        """why the trigger check for `name` can't run (None = it can)"""
        if name not in groups: return 'no recording listed for %s (see reserved)' % name
        if not any(s in loaded for s in groups[name]): return 'no recording of %s loaded (see loaded)' % name
        return None

    async def sound(name, budget, js, extra=None):
        """the trigger check for one sound: js returns {k (mark before the trigger), ...}; passes when a stem of `name` was played after k"""
        why = needs_rec(name)
        if why: skip(name, why); return None
        return await run(pg, name, budget, js, lambda r: r['played'] and (extra(r) if extra else True), needs=(PLACE[name.split('_')[0]],))

    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await asyncio.wait_for(pg.evaluate("(()=>{ G.step(1/30,40); if(G._onb)G._onb.S.seen.opening=1; if(G.progress&&G.progress.endReward)G.progress.endReward(); C.play(); G.step(1/30,5); return 1; })()"), 120)
    PLACE = {'brineling': 'cave', 'nameless': 'undercroft', 'vigilant': 'temple'}
    END = "r.played=C.has(r.k,NAME); r.after=C.since(r.k).slice(-8); return r;"

    # ---------------------------------------------------------------- 3a. Brinelings: the cave gallery's own crabs
    await run(pg, 'cave', 120, """(()=>{ G.debugEnterCave('gallery'); C.play(); C.step(30); const m=C.only('brineling'); window.__m=m; if(!m)return {crab:false,room:G.cave.room(G.player.pos)};
        C.near(m,6); C.step(2); return {crab:true,room:G.cave.room(G.player.pos),state:m.state,d:C.dist(m),ctx:G.audio.context.state}; })()""",
        lambda r: r['crab'] and r['room'] == 'gallery' and r['ctx'] == 'running')
    # scuttle: provoked (no hit), it chases the player across the floor; the clicks come by distance travelled
    await sound('brineling_scuttle', 60, """(()=>{ const m=window.__m, NAME='brineling_scuttle'; m.provokedUntil=G.time+30; const p0=m.pos.clone(), r={k:C.mark()};
        for(let i=0;i<120&&!C.has(r.k,NAME);i++)C.step(1); r.moved=+Math.hypot(m.pos.x-p0.x,m.pos.z-p0.z).toFixed(2); r.state=m.state; m.provokedUntil=null; """ + END + "})()")
    # wind-up and snap, held 24 m off (past the 20 m the crab's idle chitter reaches, inside the 28 m its other sounds do)
    await sound('brineling_chitter', 30, """(()=>{ const m=window.__m, NAME='brineling_chitter'; window.__hold={m,state:'idle',pos:C.off(24)}; C.step(10);
        const k0=C.mark(); C.step(20); const idle=C.has(k0,NAME); const r={k:C.mark(),idleChitter:idle,d:C.dist(m)}; window.__hold.state='windup'; C.step(8); """ + END + "})()",
        lambda r: not r['idleChitter'])
    await sound('brineling_snap', 30, """(()=>{ const m=window.__m, NAME='brineling_snap'; window.__hold={m,state:'windup',pos:C.off(24)}; C.step(3);
        const r={k:C.mark()}; window.__hold.state='attack'; C.step(6); window.__hold.state='idle'; C.step(3); """ + END + "})()")
    await sound('brineling_hurt', 30, """(()=>{ const m=window.__m, NAME='brineling_hurt'; window.__hold={m,state:'idle',pos:C.off(24)}; C.step(5);
        const r={k:C.mark(),hp0:m.hp}; r.hit=C.strike(m,1); C.step(4); r.hp=m.hp; """ + END + "})()")
    await sound('brineling_death', 30, """(()=>{ const m=window.__m, NAME='brineling_death'; const r={k:C.mark()}; let n=0; while(m.alive&&!m.dying&&n<6){ C.strike(m,3); n++; C.step(3); }
        window.__hold=null; r.strikes=n; r.dying=m.dying; C.step(6); """ + END + "})()")
    await pg.evaluate("window.__hold=null; 0")

    # ---------------------------------------------------------------- 3b. the Nameless: the Undercroft cellars' own pack
    await run(pg, 'undercroft', 120, """(()=>{ const B=G.undercroftBoss; const room=B.debug.enter('cellars'); C.play(); C.step(15); const m=C.only('nameless'); window.__m=m; if(!m)return {nameless:false,room};
        C.near(m,8); C.step(2); return {nameless:true,room,state:m.state,d:C.dist(m),inside:G.audio.undercroft.active}; })()""",
        lambda r: r['nameless'] and r['room'] == 'cellars')
    # murmur: near (8 m) and chasing; its timer is 5-11 s (2-8 s for the first), stepped frame by frame
    await sound('nameless_murmur', 90, """(()=>{ const m=window.__m, NAME='nameless_murmur'; window.__hold={m,state:'chase',pos:C.off(8)}; const r={k:C.mark()};
        let i=0; for(;i<480&&!C.has(r.k,NAME);i++)C.step(1); r.seconds=+(i/30).toFixed(1); """ + END + "})()")
    await sound('nameless_grab', 30, """(()=>{ const m=window.__m, NAME='nameless_grab'; window.__hold={m,state:'chase',pos:C.off(4)}; C.step(3);
        const r={k:C.mark()}; window.__hold.state='windup'; C.step(8); window.__hold.state='chase'; C.step(2); """ + END + "})()")
    await sound('nameless_hurt', 30, """(()=>{ const m=window.__m, NAME='nameless_hurt'; window.__hold={m,state:'chase',pos:C.off(4)}; C.step(3);
        const r={k:C.mark(),hp0:m.hp}; r.hit=C.strike(m,1); C.step(4); r.hp=m.hp; """ + END + "})()")
    await sound('nameless_death', 30, """(()=>{ const m=window.__m, NAME='nameless_death'; const r={k:C.mark()}; let n=0; while(m.alive&&!m.dying&&n<8){ C.strike(m,2); n++; C.step(3); }
        window.__hold=null; r.strikes=n; r.dying=m.dying; C.step(6); """ + END + "})()")
    await pg.evaluate("window.__hold=null; 0")

    # ---------------------------------------------------------------- 3c. the Vigilants: the temple nave's own pack
    await run(pg, 'temple', 120, """(()=>{ const B=G.templeBoss; const room=B.debug.enter('nave'); C.play(); C.step(15); const m=C.only('vigilant'); window.__m=m; if(!m)return {vigilant:false,room};
        const L=G.items.lantern; L.found=true; L.carried=true; L.inCradle=false; L.shut=false;
        C.near(m,22); C.step(10); return {vigilant:true,room,state:m.state,hunting:m.hunting,skin:m.skin,d:C.dist(m),lanternLit:!!(L.lit&&L.lit()),inside:B.inside()}; })()""",
        lambda r: r['vigilant'] and r['skin'] == 1 and not r['hunting'] and r['lanternLit'] and r['inside'])
    # hiss: it turns to the open lantern once the player comes within its sight (16 m)
    await sound('vigilant_hiss', 30, """(()=>{ const m=window.__m, NAME='vigilant_hiss'; const r={k:C.mark(),before:m.state}; C.near(m,10); let i=0; for(;i<30&&!m.hunting;i++)C.step(1); C.step(3);
        r.hunting=m.hunting; r.state=m.state; r.frames=i; """ + END + "})()", lambda r: r['hunting'])
    await sound('vigilant_windup', 30, """(()=>{ const m=window.__m, NAME='vigilant_windup'; window.__hold={m,state:'chase',pos:C.off(3)}; C.step(3);
        const r={k:C.mark()}; window.__hold.state='windup'; C.step(8); window.__hold.state='chase'; C.step(2); """ + END + "})()")
    # a staff blow glances off the ink skin (no damage)
    await sound('vigilant_glance', 30, """(()=>{ const m=window.__m, NAME='vigilant_glance'; window.__hold={m,state:'chase',pos:C.off(2.5)}; C.step(3);
        const r={k:C.mark(),hp0:m.hp,skin0:m.skin}; r.hit=C.strike(m,1); C.step(4); r.hp=m.hp; r.skin=m.skin; r.cracks=m.cracks; """ + END + "})()",
        lambda r: r['skin0'] == 1 and r['hp'] == r['hp0'])
    # enough blows crack the skin off (vigilant:burn {by:'staff'}); temple_boss.js plays the burn through G.audio.temple.play
    await sound('vigilant_burn', 30, """(()=>{ const m=window.__m, NAME='vigilant_burn'; let by=null; G.on('vigilant:burn',e=>{ if(e.monster===m)by=e.by; });
        const r={k:C.mark()}; let n=0; while(m.skin&&n<8){ C.strike(m,1); n++; C.step(10); } C.step(3); r.blows=n; r.skin=m.skin; r.by=by; r.hp=m.hp; """ + END + "})()",
        lambda r: r['skin'] == 0 and r['by'])
    # (if the burn check was skipped, the skin is cracked off here first: only a bare Vigilant can be hurt)
    await sound('vigilant_hurt', 30, """(()=>{ const m=window.__m, NAME='vigilant_hurt'; window.__hold={m,state:'chase',pos:C.off(2.5)}; C.step(3);
        let n=0; while(m.skin&&n<8){ C.strike(m,1); n++; C.step(10); }
        const r={k:C.mark(),hp0:m.hp,skin:m.skin}; r.hit=C.strike(m,1); C.step(4); r.hp=m.hp; """ + END + "})()",
        lambda r: r['hp'] < r['hp0'])
    await sound('vigilant_death', 30, """(()=>{ const m=window.__m, NAME='vigilant_death'; const r={k:C.mark()}; let n=0; while(m.alive&&!m.dying&&n<8){ C.strike(m,2); n++; C.step(3); }
        window.__hold=null; r.strikes=n; r.dying=m.dying; C.step(6); """ + END + "})()")
    await pg.evaluate("window.__hold=null; 0")

asyncio.run(main())
