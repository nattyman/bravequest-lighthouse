# Recorded sounds for Rowan (sfx/staff_*, rowan_*, bolt_hit, step_*), the Hollow's death (sfx/hollow_death) and the dungeon one-shots
# (sfx/cave_*, uc_*, tp_*). Each name may be one file <name> or variants <name>-1, <name>-2 …; the stems are read from
# G.audio.sfx.list at run time.
# 1. every listed stem with one of those prefixes loads (G.audio.sfx.loaded) and decodes as a mono buffer;
# 2. all 36 reserved names have at least one listed stem (fails, naming the missing ones, while files are missing);
# 3. each sound plays a recording of its own group when the thing in the game that should play it does:
#    - Rowan through the real game (Test tools start 'loop', real input through G.input.setVirtual): a tap of attack and taps
#      queued into the combo (swing 1 and 2: staff_swing, swing 3: staff_heavy), attack held into a charge and let go at the first
#      glow (staff_bolt, at a Hollow: bolt_hit) or past the second (staff_spin), a tap with the staff not owned (staff_shove), a
#      swing landing on a Hollow (staff_hit), a Hollow's own blow (rowan_hurt), roll, jump, jump held while falling (rowan_glide),
#      a drop from 5 m (rowan_land);
#    - footsteps: Rowan walked with the stick on each surface (grass on the moor, stone round the lighthouse, leaves in the old
#      wood, sand on the beach, wet stone and wading in the sea cave's mouth); a recording of that surface's group plays and no
#      other step_* group does; a frame with one footstep makes exactly one step recording and no S.step synth;
#    - hollow_death: a real Hollow (G.monsters.spawn) struck down (G.combat.strike);
#    - the dungeon one-shots through the path each takes in the game (named per check: the ambience timers for the drips, the
#      game's events, or G.audio.cave/undercroft/temple.play where the game calls that).
#    When a name has no recording loaded the trigger still runs and the synth calls it made are reported (SKIP, counted failed).
# 4. for staff_bolt, staff_spin and bolt_hit the tuned chime layer (S.chime) still plays beside the recording;
# 5. no page errors.
# Stepped headless page (G.headless.hold: only G.step moves the game) with audio autoplay. A test-only system after the audio
# (order 92.5) copies each frame's new entries of G.audio.sfx.log (which keeps only the last 40) into a full history; every synth
# voice (G.audio.S.*) is wrapped to count its calls. Monsters other than the ones a check uses are cleared, the companions held off.
# Each check has a time budget; a check whose groundwork failed is reported SKIP (and counts as failed).
# Usage: python3 test/worldsfx_e2e.py "http://localhost:PORT/dev.html?debug&headless&sfx=all"   (sfx=all: every recording at startup, as before lazy loading)
import asyncio, json, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8991/dev.html?debug&headless&sfx=all"
RESERVED = {
    'rowan':   ['staff_swing','staff_heavy','staff_spin','staff_bolt','staff_shove','staff_hit','bolt_hit','rowan_hurt','rowan_roll',
                'rowan_jump','rowan_glide','rowan_land'],
    'step':    ['step_grass','step_stone','step_leaves','step_sand','step_wetstone','step_wade'],
    'hollow':  ['hollow_death'],
    'cave':    ['cave_drip','cave_boom','cave_raft_creak','cave_raft_knock','cave_crate_knock','cave_gust_warn','cave_gust_burst',
                'cave_seal_open','cave_jar_capture','cave_jar_release','cave_enter','cave_exit'],
    'uc':      ['uc_drip','uc_enter','uc_hit'],
    'tp':      ['tp_drip','tp_hit'],
}
ALL = [n for v in RESERVED.values() for n in v]
PREFIX = r'^(staff_|rowan_|bolt_|step_|hollow_death|cave_|uc_|tp_)'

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
// frame: the index of the G.step under way, the same for an event, the synth calls it makes and the recordings logged in that step
G.system('worldsfxTrack',{order:92.5,modes:'always',update(){ const cur=G.audio.sfx.log; for(const s of fresh(cur))H.push({stem:s,f:frame}); prev=cur; frame++; }});
// every synth voice: [{fn,f}]
const SY=[]; const S=G.audio.S;
for(const k of Object.keys(S)){ const fn=S[k]; if(typeof fn!=='function')continue; S[k]=function(){ SY.push({fn:k,f:frame}); return fn.apply(this,arguments); }; }
// Rowan's events, by frame
const EV=[]; for(const ev of ['player:attack','player:footstep','player:hurt','strike','monster:killed'])G.on(ev,e=>EV.push({ev,e,f:frame}));
const P=()=>G.player, I=()=>G.input;
let keepHp=true, mobs=new Set();
const god=on=>{ if(G.devtools&&G.devtools.cheats)G.devtools.cheats.god=!!on; };
function keep(){ const p=P(); if(keepHp&&p.alive!==false)p.hp=p.maxHp; p.stamina=1; p.exhausted=false; }
/* the companions make no nips or dives; every monster the check didn't make is cleared (the loop brings hollows at night) */
function hush(){ const D=G.companions&&G.companions.debug; if(D){ const E=D.E, Cv=D.C;
    if(E){ E.nipCD=Math.max(E.nipCD||0,9); if(E.mode==='nip'){ E.mode='follow'; E.target=null; } } if(Cv)Cv.diveCD=Math.max(Cv.diveCD||0,9); }
  if(G.monsters&&G.monsters.list)for(const m of G.monsters.list.slice())if(!mobs.has(m)&&m.alive&&!m.dying&&!m.boss)G.monsters.despawn(m); }
/* each(): a test-only hook run before every frame (e.g. hold a Hollow where it is) */
let each=null;
function step(n){ for(let i=0;i<n;i++){ keep(); hush(); if(each)each(); G.step(1/30,1); } }
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.state.mode!=='play'&&G.state.mode!=='dead'&&!(G.talk&&G.talk.isOpen))G.setMode('play'); }
function calm(){ for(let i=0;i<10&&G.talk&&G.talk.isOpen;i++)G.talk.advance(); if(G.cine&&G.cine.on&&G.cine.skip)G.cine.skip(); play(); }
function start(id){ G.devtools.start(id); for(let i=0;i<40;i++){ calm(); step(1); } calm(); }
const mark=()=>({h:H.length,s:SY.length,e:EV.length});
const since=k=>H.slice(k.h).map(e=>e.stem);
const synth=k=>SY.slice(k.s).map(e=>e.fn);
const evs=(k,ev)=>EV.slice(k.e).filter(x=>x.ev===ev);
const has=(k,name)=>since(k).some(s=>grp(s)===name);
const KEYS=['forward','back','left','right','sprint','jump','roll','attack','lock'];
function release(){ for(const a of KEYS)I().setVirtual(a,false); }
function tap(a,n){ I().setVirtual(a,true); step(1); I().setVirtual(a,false); step(n==null?1:n); }
/** hold `a` until f() (or max frames), then let go; returns frames held */
function holdUntil(a,f,max){ I().setVirtual(a,true); let i=0; for(;i<max&&!f();i++)step(1); I().setVirtual(a,false); return i; }
/** stand at (x,z) on the floor facing yaw (the camera behind) */
function place(x,z,yaw,y){ const p=P(); const fy=G.floorAt(x,z,y==null?G.world.height(x,z)+2:y); p.teleport(x,fy,z,yaw||0); p.aimCamera&&p.aimCamera(yaw||0,.15); step(4); return fy; }
/** a Hollow d m ahead of Rowan, idle (not aggro unless asked), kept by hush() */
function hollow(d,aggro){ const p=P(), h=p.heading||0; const m=G.monsters.spawn('hollow',{x:p.pos.x+Math.sin(h)*d,z:p.pos.z+Math.cos(h)*d},{aggro:!!aggro}); mobs.add(m); return m; }
function face(m){ const p=P(); const a=Math.atan2(m.pos.x-p.pos.x,m.pos.z-p.pos.z); p.heading=a; p.aimCamera&&p.aimCamera(a,.15); }
function clearMobs(){ for(const m of mobs)if(m.alive&&!m.dying)G.monsters.despawn(m); mobs.clear(); }
const out=(r,k,name)=>{ r.played=has(k,name); r.after=since(k).slice(-8); const sy=synth(k); r.synth=sy.length; r.synthFns=[...new Set(sy)].slice(0,10); return r; };
return {H,SY,EV,grp,step,play,calm,start,mark,since,synth,evs,has,release,tap,holdUntil,place,hollow,face,clearMobs,out,keep,
  god, set keepHp(v){ keepHp=!!v; }, set each(f){ each=f; }, get frame(){return frame;}, mobs};
})();
if(G.headless)G.headless.hold=true;
'lib'
"""

# a straight walk of `len` m on one surface: scanned on a grid inside `box` [x0,x1,z0,z1], every sample on the line the same surface
# (G.audio.sfx.surface, the audio's own rule), on dry land (or, in the cave, the floor between o.lo and o.hi), the floor never
# jumping more than .5 m between samples
FIND = r"""
window.FIND=(surf,box,o)=>{ o=o||{}; const len=o.len||5, sea=(G.world.seaLevel||0)+.5, W=G.world, gs=o.grid||3;
  const fl=(x,z)=>{ const y=G.floorAt(x,z,(o.y!=null?o.y:W.height(x,z))+2); return isFinite(y)?y:null; };
  for(let x=box[0];x<=box[1];x+=gs)for(let z=box[2];z<=box[3];z+=gs)for(let a=0;a<8;a++){ const yaw=a*Math.PI/4, sx=Math.sin(yaw), sz=Math.cos(yaw);
    let ok=true, last=null;
    for(let s=0;s<=len&&ok;s+=.5){ const px=x+sx*s, pz=z+sz*s, y=fl(px,pz); if(y==null||(o.dry!==false&&y<sea)||(o.lo!=null&&y<o.lo)||(o.hi!=null&&y>o.hi)){ ok=false; break; }
      if(last!=null&&Math.abs(y-last)>.5){ ok=false; break; } last=y; if(G.audio.sfx.surface({x:px,y,z:pz})!==surf)ok=false; }
    if(ok)return {x,z,yaw}; }
  return null; };
1
"""

failed = set()
def check(name, ok, info):
    print(('ok   ' if ok else 'FAIL ') + name + ' : ' + json.dumps(info, default=str)[:500], flush=True)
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
    if unknown: print('note: listed with these prefixes but not one of the 36 names this suite covers: ' + ', '.join(unknown))

    def needs_rec(name):
        """why the recording for `name` can't be checked (None = it can)"""
        if name not in groups: return 'no recording listed for %s (see reserved)' % name
        if not any(s in loaded for s in groups[name]): return 'no recording of %s loaded (see loaded)' % name
        return None

    async def sound(name, place, budget, js, extra=None):
        """the trigger check for one sound: js returns C.out(r,k,NAME); passes when a stem of `name` was played after k.
           Without a recording the trigger still runs (for the synth fallback and for page errors) and is reported SKIP."""
        js = js.replace('NAME', json.dumps(name))
        why = needs_rec(name)
        if why:
            if place in failed: skip(name, why + '; needs ' + place); return None
            try: r = await asyncio.wait_for(pg.evaluate(js), budget)
            except Exception as e: r = {'error': str(e).split('\n')[0][:200]}
            skip(name, why + '; trigger ran, synth fallback: ' + json.dumps({k: r.get(k) for k in ('synth', 'synthFns', 'error')} if isinstance(r, dict) else r, default=str)[:300])
            return r
        return await run(pg, name, budget, js, lambda r: r['played'] and (extra(r) if extra else True), needs=(place,))

    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await asyncio.wait_for(pg.evaluate(FIND), 30)
    await asyncio.wait_for(pg.evaluate("(()=>{ G.step(1/30,40); if(G._onb)G._onb.S.seen.opening=1; if(G.progress&&G.progress.endReward)G.progress.endReward(); C.play(); G.step(1/30,5); return 1; })()"), 120)

    # ---------------------------------------------------------------- 3a. Rowan on the island: the loop running, staff and cloak owned
    # (the moor east of the hamlet road: a flat open patch found by FIND, so a swing or a roll isn't stopped by anything)
    await run(pg, 'island', 120, """(()=>{ C.start('loop'); const s=FIND('grass',[60,120,-60,60],{len:8}); if(!s)return {spot:null};
        window.__moor=s; C.place(s.x,s.z,s.yaw); C.step(20);
        return {spot:s,mode:G.state.mode,staff:G.items.staff.owned,grounded:G.player.grounded,surf:G.audio.sfx.surface(),ctx:G.audio.context.state}; })()""",
        lambda r: r['spot'] and r['mode'] == 'play' and r['staff'] and r['grounded'] and r['ctx'] == 'running')
    # one tap: swing 1; taps queued in each swing's recovery carry the combo on to swings 2 and 3
    await sound('staff_swing', 'island', 60, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(30); const r={k:C.mark()}; let i=0;
        for(;i<120;i++){ if(i%5===0)C.tap('attack',0); else C.step(1); if(C.evs(r.k,'player:attack').some(x=>x.e.combo===3))break; }
        C.step(20); window.__kc=r.k; const at=C.evs(r.k,'player:attack'); r.combos=at.map(x=>x.e.combo);
        // which recording each swing made (same frame as its event)
        r.per=at.map(x=>({c:x.e.combo,rec:C.H.filter(h=>h.f===x.f&&/^staff_/.test(h.stem)).map(h=>h.stem)}));
        r.ok12=r.per.filter(p=>p.c===1||p.c===2).every(p=>p.rec.length===1&&C.grp(p.rec[0])===NAME); return C.out(r,r.k,NAME); })()""",
        lambda r: 1 in r['combos'] and 2 in r['combos'] and r['ok12'])
    await sound('staff_heavy', 'island', 30, """(()=>{ const r={k:window.__kc||C.mark()}; const at=C.evs(r.k,'player:attack').filter(x=>x.e.combo===3);
        r.thirds=at.length; r.rec=at.map(x=>C.H.filter(h=>h.f===x.f&&/^staff_/.test(h.stem)).map(h=>h.stem)); r.ok=r.thirds>0&&r.rec.every(a=>a.length===1&&C.grp(a[0])===NAME);
        return C.out(r,r.k,NAME); })()""", lambda r: r['ok'])
    # attack held into a charge, let go at the first glow (ready 1): a bolt, along his heading at a Hollow 7 m ahead
    await sound('staff_bolt', 'island', 60, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(10); C.god(true); const m=C.hollow(7); window.__hb=m; C.step(3); C.face(m); C.step(2);
        const r={k:C.mark()}; let ch=0; G.input.setVirtual('attack',true); for(;ch<90&&G.player.state!=='charge';ch++)C.step(1); C.step(16); G.input.setVirtual('attack',false); C.step(1);
        const b=C.evs(r.k,'player:attack').filter(x=>x.e.bolt); r.bolts=b.length; r.charged=ch; r.great=b.length?!!b[0].e.great:null;
        r.chimeSame=b.length?C.SY.filter(y=>y.f===b[0].f&&y.fn==='chime').length:0; r.recSame=b.length?C.H.filter(h=>h.f===b[0].f).map(h=>h.stem):[];
        window.__kb=r.k; return C.out(r,r.k,NAME); })()""", lambda r: r['bolts'] == 1 and r['chimeSame'] >= 1 and any(s.startswith('staff_bolt') for s in r['recSame']))
    # the bolt reaching the Hollow: a 'strike' of kind bolt, the recording at the hit and its chime beside it
    await sound('bolt_hit', 'island', 30, """(()=>{ const r={k:window.__kb}; let i=0; for(;i<60&&!C.evs(r.k,'strike').some(x=>x.e.kind==='bolt');i++)C.step(1); C.step(2);
        const h=C.evs(r.k,'strike').filter(x=>x.e.kind==='bolt'); r.hits=h.length; r.frames=i;
        r.chimeSame=h.length?C.SY.filter(y=>y.f===h[0].f&&y.fn==='chime').length:0; r.recSame=h.length?C.H.filter(x=>x.f===h[0].f).map(x=>x.stem):[];
        return C.out(r,r.k,NAME); })()""", lambda r: r['hits'] >= 1 and r['chimeSame'] >= 1 and any(s.startswith('bolt_hit') for s in r['recSame']))
    # a swing landing on the Hollow (1.6 m ahead): a 'strike' of kind melee
    await sound('staff_hit', 'island', 30, """(()=>{ const m=window.__hb; C.step(10); const r={k:C.mark()}; if(!m||!m.alive||m.dying)return {k:r.k,played:false,why:'no hollow'};
        m.pos.set(G.player.pos.x+Math.sin(G.player.heading)*1.6,m.pos.y,G.player.pos.z+Math.cos(G.player.heading)*1.6); C.face(m); C.step(1);
        let i=0; for(;i<60&&!C.evs(r.k,'strike').some(x=>x.e.kind==='melee');i++){ if(i%12===0){ C.face(m); C.tap('attack',0); } else C.step(1); } C.step(2);
        const h=C.evs(r.k,'strike').filter(x=>x.e.kind==='melee'&&x.e.team==='player'); r.hits=h.length; r.recSame=h.length?C.H.filter(x=>x.f===h[0].f).map(x=>x.stem):[];
        C.god(false); return C.out(r,r.k,NAME); })()""", lambda r: r['hits'] >= 1 and any(s.startswith('staff_hit') for s in r['recSame']))
    # attack held past the second glow (ready 2), locked on a Hollow 2.5 m off (inside the spin's reach; unlocked, the charge aims
    # over the shoulder and a far aim point makes a great bolt): the spin; its chime still plays. God mode keeps a blow from
    # breaking the charge.
    await sound('staff_spin', 'island', 60, """(()=>{ C.clearMobs(); const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(10); C.god(true); const m=C.hollow(2.5); C.step(2); const hp=m.pos.clone(); C.each=()=>{ if(m.alive&&!m.dying){ m.pos.copy(hp); m.state='idle'; } }; C.face(m); C.step(2);
        C.tap('lock',2); const r={k:C.mark(),locked:!!G.player.lockTarget};
        G.input.setVirtual('attack',true); let ch=0; for(;ch<90&&G.player.state!=='charge';ch++)C.step(1); C.step(50);
        r.d=+Math.hypot(m.pos.x-G.player.pos.x,m.pos.z-G.player.pos.z).toFixed(2); r.lockedAtRelease=!!G.player.lockTarget; r.grounded=G.player.grounded;
        G.input.setVirtual('attack',false); C.step(4); C.each=null; C.tap('lock',2); C.god(false);
        const sp=C.evs(r.k,'player:attack').filter(x=>x.e.spin); r.spins=sp.length; r.chimeSame=sp.length?C.SY.filter(y=>y.f===sp[0].f&&y.fn==='chime').length:0;
        r.recSame=sp.length?C.H.filter(h=>h.f===sp[0].f).map(h=>h.stem):[]; r.lockAfter=!!G.player.lockTarget; C.clearMobs(); C.step(30); return C.out(r,r.k,NAME); })()""",
        lambda r: r['spins'] == 1 and r['chimeSame'] >= 1 and any(s.startswith('staff_spin') for s in r['recSame']))
    # before the staff is taken a tap of attack is a shove (G.items.staff.owned, put back after)
    await sound('staff_shove', 'island', 30, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(20); const ST=G.items.staff; ST.owned=false; const r={k:C.mark()};
        C.tap('attack',8); ST.owned=true; const sh=C.evs(r.k,'player:attack').filter(x=>x.e.shove); r.shoves=sh.length; r.recSame=sh.length?C.H.filter(h=>h.f===sh[0].f).map(h=>h.stem):[];
        return C.out(r,r.k,NAME); })()""", lambda r: r['shoves'] == 1)
    # a real Hollow's blow (aggro, beside him); hp 3 so the blow leaves him low: the low-health chimes still play after the recording
    await sound('rowan_hurt', 'island', 90, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(10); const m=C.hollow(3,true); C.step(2); const r={k:C.mark()};
        C.keepHp=false; G.player.hp=3; let i=0; for(;i<30*25&&!C.evs(r.k,'player:hurt').length;i++){ if(G.player.hp<3)G.player.hp=3; C.step(1); }
        const h=C.evs(r.k,'player:hurt'); r.hurts=h.length; r.hp=h.length?h[0].e.hp:null; r.seconds=+(i/30).toFixed(1);
        r.recSame=h.length?C.H.filter(x=>x.f===h[0].f).map(x=>x.stem):[]; r.chimes=h.length?C.SY.filter(y=>y.f===h[0].f&&y.fn==='chime').length:0;
        C.keepHp=true; C.step(1); C.clearMobs(); C.step(30); return C.out(r,r.k,NAME); })()""",
        lambda r: r['hurts'] >= 1 and any(s.startswith('rowan_hurt') for s in r['recSame']) and (r['hp'] is None or r['hp'] > 2 or r['chimes'] >= 3))
    await sound('rowan_roll', 'island', 30, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(30); const r={k:C.mark()}; C.tap('roll',20); r.rolled=C.H.length>=0; return C.out(r,r.k,NAME); })()""")
    await sound('rowan_jump', 'island', 30, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(30); const r={k:C.mark()}; C.tap('jump',40); return C.out(r,r.k,NAME); })()""")
    # dropped 9 m with jump held: the cloak opens once he is falling
    await sound('rowan_glide', 'island', 30, """(()=>{ const s=window.__moor, p=G.player; C.place(s.x,s.z,s.yaw); C.step(10); p.teleport(p.pos.x,p.pos.y+9,p.pos.z,s.yaw); const r={k:C.mark()};
        r.frames=C.holdUntil('jump',()=>p.state==='glide',60); r.glided=r.frames<60; C.step(2); C.holdUntil('jump',()=>p.grounded,240); C.step(10); return C.out(r,r.k,NAME); })()""", lambda r: r['glided'])
    # dropped 5 m (nothing held): the landing, louder for the drop, and the footfall on the moor's grass with it
    await sound('rowan_land', 'island', 30, """(()=>{ const s=window.__moor, p=G.player; C.place(s.x,s.z,s.yaw); C.step(10); p.teleport(p.pos.x,p.pos.y+5,p.pos.z,s.yaw); const r={k:C.mark()};
        let i=0, air=false; for(;i<120;i++){ C.step(1); if(!p.grounded)air=true; else if(air)break; } r.frames=i; r.air=air; const f=C.frame-1; r.recSame=C.H.filter(h=>h.f===f).map(h=>h.stem);
        C.step(10); return C.out(r,r.k,NAME); })()""", lambda r: r['air'] and any(s.startswith('rowan_land') for s in r['recSame']) and any(s.startswith('step_grass') for s in r['recSame']))

    # ---------------------------------------------------------------- 3b. footsteps on each surface: walked with the stick
    # WALK: Rowan placed at a FIND spot, the stick held forward for 1 s (about 5 m); every step recording and footstep event in that time
    WALK = """(()=>{ const s=window.__spot; if(!s)return {played:false,why:'no spot'}; C.place(s.x,s.z,s.yaw,s.y); C.step(10); const p=G.player, r={k:C.mark(),spot:s};
        r.surf0=G.audio.sfx.surface(); G.input.setVirtual('forward',true); const p0=p.pos.clone(); C.step(30); G.input.setVirtual('forward',false); r.surf1=G.audio.sfx.surface(); C.step(8);
        r.moved=+Math.hypot(p.pos.x-p0.x,p.pos.z-p0.z).toFixed(1); const steps=C.since(r.k).filter(x=>/^step_/.test(x)); r.groups=[...new Set(steps.map(C.grp))]; r.n=steps.length;
        const fe=C.evs(r.k,'player:footstep'); r.events=fe.length;
        // a frame with one footstep event: exactly one step recording, no S.step synth
        const one=fe.filter(x=>fe.filter(y=>y.f===x.f).length===1);
        r.single=one.map(x=>({rec:C.H.filter(h=>h.f===x.f&&/^step_/.test(h.stem)).length,syn:C.SY.filter(y=>y.f===x.f&&y.fn==='step').length}));
        r.singleOk=one.length>0&&r.single.every(o=>o.rec===1&&o.syn===0); r.single=r.single.slice(0,4);
        return C.out(r,r.k,NAME); })()"""
    def walked(r): return r['n'] >= 1 and r['groups'] == [r['groups'][0]] and r['singleOk']
    # where: [surface, box to search, FIND options]
    L = await asyncio.wait_for(pg.evaluate("(()=>{ const L=G.world.lighthouse; return {x:L.x,z:L.z}; })()"), 30)
    SPOTS = {'step_grass': ('grass', [60, 120, -60, 60], {'len': 7}), 'step_stone': ('stone', [110, L['x'] + 10, -60, 60], {'len': 7, 'grid': 1}),
             'step_leaves': ('leaves', [-150, -80, -60, 60], {'len': 7}), 'step_sand': ('sand', [-60, 230, -110, 110], {'len': 7, 'grid': 4})}
    for name, (surf, box, o) in SPOTS.items():
        await run(pg, 'spot_' + surf, 60, "(()=>{ window.__spot=FIND(%s,%s,%s); return {spot:window.__spot}; })()" % (json.dumps(surf), json.dumps(box), json.dumps(o)),
                  lambda r: r['spot'], needs=('island',))
        await sound(name, 'spot_' + surf, 60, WALK, lambda r, n=name: walked(r) and r['groups'] == [n])

    # ---------------------------------------------------------------- 3c. the Hollow's death: a real one, struck down
    await sound('hollow_death', 'island', 30, """(()=>{ const s=window.__moor; C.place(s.x,s.z,s.yaw); C.step(10); const m=C.hollow(4); C.step(3); const r={k:C.mark()}; let n=0;
        while(m.alive&&!m.dying&&n<10){ G.combat.strike({x:m.pos.x,y:m.pos.y+1,z:m.pos.z,radius:.9,team:'player',damage:2,knockback:1,kind:'melee',source:G.player}); n++; C.step(3); }
        r.strikes=n; r.dying=m.dying; const k=C.evs(r.k,'monster:killed'); r.killed=k.length; r.recSame=k.length?C.H.filter(h=>h.f===k[0].f).map(h=>h.stem):[];
        r.dissolveSame=k.length?C.SY.filter(y=>y.f===k[0].f&&y.fn==='dissolve').length:null; C.step(10); C.clearMobs(); return C.out(r,r.k,NAME); })()""",
        lambda r: r['killed'] == 1 and r['dissolveSame'] == 0)

    # ---------------------------------------------------------------- 3d. the sea cave: footing, then its one-shots
    # cave_enter: G.cave.enter (the travel path; emits cave:enter, which plays it)
    await sound('cave_enter', 'island', 60, """(()=>{ const r={k:C.mark()}; G.cave.enter('mouth',{instant:true}); C.step(20); C.calm(); r.inside=G.cave.inside; r.room=G.cave.room(G.player.pos); return C.out(r,r.k,NAME); })()""")
    await run(pg, 'cave', 60, """(()=>{ if(!G.cave.inside){ G.debugEnterCave('mouth'); C.calm(); } C.step(20); return {inside:G.cave.inside,room:G.cave.room(G.player.pos),water:+G.cave.water().toFixed(2),audio:G.audio.cave.active}; })()""",
        lambda r: r['inside'] and r['audio'], needs=('island',))
    # the mouth: dry rock above the tide (wet stone) and the tide's edge (wading). FIND in cave-local coordinates, mapped to the world
    # (wading: the floor .6 m under the water to .15 m over it, a line along the shore, so the tide moving under the walk doesn't matter)
    CAVE_FIND = """(()=>{ const C0=G.cave, o=C0.origin, w=C0.water(), b=[o.x-30,o.x+30,o.z-40,o.z+10], wade=%s;
        const s=FIND(wade?'wade':'wetstone',b,{y:o.y+w+3,dry:false,len:5,grid:1,lo:wade?o.y+w-.6:o.y+w+.6,hi:wade?o.y+w+.15:o.y+w+6});
        if(s)s.y=o.y+w+3; window.__spot=s; return {spot:s,water:+w.toFixed(2)}; })()"""
    await run(pg, 'spot_wetstone', 60, CAVE_FIND % 'false', lambda r: r['spot'], needs=('cave',))
    await sound('step_wetstone', 'spot_wetstone', 60, WALK, lambda r: walked(r) and r['groups'] == ['step_wetstone'])
    await run(pg, 'spot_wade', 60, CAVE_FIND % 'true', lambda r: r['spot'], needs=('cave',))
    await sound('step_wade', 'spot_wade', 60, WALK, lambda r: walked(r) and r['groups'] == ['step_wade'])
    # drips: the cave's own ambience timer (every .25-1.5 s while inside). The dungeon timers run on the audio clock (real time),
    # not on G.step, and take at most 1 s from any one frame (audio.js clamps a frame's dt to 1 s): a runner that stalls for
    # several seconds inside one step (seen on GitHub's runners: 5-8 s) moves the timer on by only 1 s, so a check that counted
    # wall time missed drips that hadn't yet had their time. TIMER steps the game a little and waits 50 ms between steps, and
    # counts the time the timers actually got (the audio clock between steps, capped at 1 s each, as the game does) until that
    # passes the given seconds (well over the longest interval) or a drip plays; wall time only bounds it (100 s)
    TIMER = """(async()=>{ const r={k:C.mark()}, t0=performance.now(), a0=G.audio.context.currentTime, modes=new Set(), ins=new Set();
        const api=NAME.startsWith('cave_')?G.audio.cave:NAME.startsWith('uc_')?G.audio.undercroft:G.audio.temple;
        let tt=0, steps=0, lastA=a0; const stalls=[];
        while(tt<%d&&performance.now()-t0<100000&&!C.has(r.k,NAME)){ const a1=G.audio.context.currentTime, d=a1-lastA; lastA=a1;
          if(d>1)stalls.push(+d.toFixed(1)); tt+=Math.min(1,Math.max(0,d)); C.step(2); steps+=2; modes.add(G.state.mode); ins.add(api.active);
          await new Promise(f=>setTimeout(f,50)); }
        r.timer=+tt.toFixed(1); r.steps=steps; r.stalls=stalls.slice(0,12);
        r.wall=+((performance.now()-t0)/1000).toFixed(1); r.audio=+(G.audio.context.currentTime-a0).toFixed(1);
        r.modes=[...modes]; r.inside=[...ins]; r.calls=api.log.slice(-6); r.raw=G.audio.sfx.log.slice(-6); return C.out(r,r.k,NAME); })()"""
    await sound('cave_drip', 'cave', 120, TIMER % 6)
    # the far boom (its timer runs 8-15 s): G.audio.cave.play, the cave's own player for its reserved names
    await sound('cave_boom', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; r.ret=G.audio.cave.play(NAME,{x:p.x+20,y:p.y-3,z:p.z}); C.step(2); return C.out(r,r.k,NAME); })()""")
    # the raft: cave:raft {state:'drifting'} starts the creak timer (first creak at once), {bump:true} a knock, {state:'arrived'} stops it
    await sound('cave_raft_creak', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; G.emit('cave:raft',{state:'drifting',pos:{x:p.x+3,y:p.y,z:p.z}}); C.step(6); r.drifting=G.audio.cave.drifting; return C.out(r,r.k,NAME); })()""")
    await sound('cave_raft_knock', 'cave', 30, """(()=>{ const r={k:C.mark()}; G.emit('cave:raft',{bump:true}); C.step(2); G.emit('cave:raft',{state:'arrived'}); C.step(2); r.drifting=G.audio.cave.drifting; return C.out(r,r.k,NAME); })()""")
    # the stair room's crates knock on a timer only in that room: G.audio.cave.play (the same cfx call)
    await sound('cave_crate_knock', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; r.ret=G.audio.cave.play(NAME,{x:p.x+3,y:p.y,z:p.z}); C.step(2); return C.out(r,r.k,NAME); })()""")
    # a vent: cave:gust {phase:'telegraph', lead} (playSfx with peakAt = lead), then {phase:'burst'}
    await sound('cave_gust_warn', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; G.emit('cave:gust',{pos:{x:p.x+4,y:p.y,z:p.z},phase:'telegraph',lead:1.2}); C.step(2); return C.out(r,r.k,NAME); })()""")
    await sound('cave_gust_burst', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; G.emit('cave:gust',{pos:{x:p.x+4,y:p.y,z:p.z},phase:'burst'}); C.step(2); return C.out(r,r.k,NAME); })()""")
    # a seal eaten: cave:sealOpen
    await sound('cave_seal_open', 'cave', 30, """(()=>{ const p=G.player.pos, r={k:C.mark()}; G.emit('cave:sealOpen',{id:'gallery',pos:{x:p.x+3,y:p.y+1,z:p.z}}); C.step(2); return C.out(r,r.k,NAME); })()""")
    # the moth jar: cave:jar {action:'capture'|'release'}
    await sound('cave_jar_capture', 'cave', 30, """(()=>{ const r={k:C.mark()}; G.emit('cave:jar',{action:'capture',count:5}); C.step(2); return C.out(r,r.k,NAME); })()""")
    await sound('cave_jar_release', 'cave', 30, """(()=>{ const r={k:C.mark()}; G.emit('cave:jar',{action:'release',count:5}); C.step(2); return C.out(r,r.k,NAME); })()""")
    # cave_exit: G.cave.exit (the travel path; emits cave:exit)
    await sound('cave_exit', 'cave', 60, """(()=>{ const r={k:C.mark()}; G.cave.exit({instant:true}); C.step(20); C.calm(); r.inside=G.cave.inside; return C.out(r,r.k,NAME); })()""")

    # ---------------------------------------------------------------- 3e. the Undercroft and the Vigil
    # uc_enter: the boss debug's enter (G.undercroft.enter, emits undercroft:enter)
    await sound('uc_enter', 'island', 60, """(()=>{ const r={k:C.mark()}; r.room=G.undercroftBoss.debug.enter('cellars'); C.calm(); C.step(15); r.inside=G.audio.undercroft.active; window.__uc=r.inside; return C.out(r,r.k,NAME); })()""")
    await run(pg, 'undercroft', 30, "(()=>({inside:G.audio.undercroft.active}))()", lambda r: r['inside'], needs=('island',))
    # drips: the Undercroft's ambience timer (every .5-2.2 s, audio clock; TIMER counts the time it gets)
    await sound('uc_drip', 'undercroft', 120, TIMER % 8)
    # a blow on the Tithe-Keeper: undercroft_boss.js emits undercroft:bossHit, which plays it
    await sound('uc_hit', 'undercroft', 30, """(()=>{ const r={k:C.mark()}; G.emit('undercroft:bossHit',{}); C.step(2); return C.out(r,r.k,NAME); })()""")
    await run(pg, 'temple', 60, """(()=>{ const room=G.templeBoss.debug.enter('nave'); C.calm(); C.step(15); return {room,inside:G.audio.temple.active}; })()""",
        lambda r: r['inside'], needs=('island',))
    # drips: the Vigil's ambience timer (every 1.2-3.5 s, audio clock; TIMER counts the time it gets)
    await sound('tp_drip', 'temple', 120, TIMER % 12)
    # a blow on the Answer: temple_boss.js emits temple:bossHit, which plays it
    await sound('tp_hit', 'temple', 30, """(()=>{ const r={k:C.mark()}; G.emit('temple:bossHit',{}); C.step(2); return C.out(r,r.k,NAME); })()""")

asyncio.run(main())
