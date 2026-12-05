# Recorded sounds for the companions, the potions, the boat, the north island (sea cave, fire room, tower door, the sixth cairn),
# Rowan's techniques, the Vigil's mirrors, the keeper's bench and the kiln: the hooks outside js/audio.js that play a recording
# through G.audio.sfx.play when one is loaded and keep their old synth otherwise. Each name may be one file <name> or variants
# <name>-1, <name>-2 …; the stems are read from G.audio.sfx.list at run time.
# 1. every listed stem of the 31 names loads (G.audio.sfx.loaded) and decodes as a mono buffer;
# 2. each sound, through the path the game takes (G.companions.send, G.potions.drink, G.boat.debug, the cave's own wheel and scene,
#    the fire room's rescue, the door's own interact entry, the cairn's pick/set, G.templePuzzles.turnMirror, G.progress.temper, the
#    kiln's G.forage.debug.pick, real input for the techniques): the recording plays (at the thing that makes it, or flat for Rowan's
#    own), the synth layer it replaces does NOT play, and every tuned layer (chime, bell) still does;
#    a name with no stem listed (the lead dropped its takes) runs the same trigger and passes when the old synth plays instead;
# 3. the fallback, once per helper: with the recording made unavailable (G.audio.sfx.play wrapped to answer null for that name) the
#    synth plays exactly as before; the kiln's knock: skipped while kiln_scrape is listed, played when it isn't;
# 4. no page errors.
# Stepped headless page (G.headless.hold: only G.step moves the game) with audio autoplay. G.audio.sfx.play and every synth voice
# (G.audio.S.*) are wrapped to log their calls synchronously, each with the index of the G.step under way and its arguments, so the
# synth layer of a hook is told apart from every other sound by its exact parameters. Nothing a check asserts depends on a random
# roll: variants are picked at random but the check accepts any stem of the group; no check waits on a monster's own choices.
# Each check has a time budget; a check whose groundwork failed is reported SKIP (and counts as failed).
# Usage: python3 test/storysfx_e2e.py "http://localhost:PORT/dev.html?debug&headless&sfx=all"   (sfx=all: every recording at startup, as before lazy loading)
import asyncio, json, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8812/dev.html?debug&headless&sfx=all"
NAMES = ['ember_bark', 'ember_nip', 'corvin_caw', 'ember_scrabble', 'ember_sniff', 'corvin_snip', 'bundle_drop', 'seachest_open',
         'potion_uncork', 'potion_gulp', 'potion_refuse', 'boat_part', 'boat_patch', 'nc_sluice_wheel', 'nc_trap_shut', 'nc_trap_open',
         'rowan_doublejump', 'staff_lunge', 'staff_sweep', 'staff_whirl', 'staff_slam', 'staff_plunge',
         'tobias_hook', 'tobias_hook_throw', 'tobias_wall', 'giant_deluge', 'tower_door_barred', 'cairn_stone_pick', 'cairn_stone_set',
         'tp_mirror_turn', 'temper_strike']

LIB = r"""
window.C=(()=>{
const grp=s=>s.replace(/-\d+$/,'');
let frame=0;   // the G.step under way: a test system (order 92.5) moves it on; every logged call carries it
G.system('storysfxTrack',{order:92.5,modes:'always',update(){ frame++; }});
const A=G.audio;
// every recording asked for through G.audio.sfx.play: {name,stem,f,pos,gain,ref}; names in `block` answer null (no recording)
const RP=[], block=new Set(), orig=A.sfx.play;
const r2=v=>Math.round(v*100)/100;
A.sfx.play=function(n,o){ o=o||{}; const e={name:n,f:frame,pos:o.pos?{x:r2(o.pos.x),y:r2(o.pos.y),z:r2(o.pos.z)}:null,gain:o.gain==null?1:r2(o.gain),ref:o.ref||null,dest:!!o.dest};
  if(block.has(n)){ e.blocked=true; e.stem=null; RP.push(e); return null; }
  const h=orig.call(this,n,o); e.stem=h&&h.stem||null; RP.push(e); return h; };
// every synth voice: {fn,f,a}: a = its numeric options (and notes for chime / bell)
const SY=[]; const S=A.S;
const nums=(o,x)=>{ if(x&&typeof x==='object'&&!Array.isArray(x))for(const k in x)if(typeof x[k]==='number')o[k]=x[k]; return o; };
for(const k of Object.keys(S)){ const fn=S[k]; if(typeof fn!=='function')continue;
  S[k]=function(){ const a=arguments, o={}; if(Array.isArray(a[1]))o.notes=a[1].slice(); else if(typeof a[1]==='number')o.note=a[1]; nums(o,a[1]); nums(o,a[2]);
    SY.push({fn:k,f:frame,a:o}); return fn.apply(this,a); }; }
const EV=[]; for(const ev of ['companion:heel','companion:caw','companion:scout','companion:nip','companion:spot','potion:refuse','potions:change','boat:part','boat:patching','boat:built',
  'north:door','northIsleStory:stone','temple:mirror','northCave:sluice','northCave:open','player:combo','player:doublejump','player:plunge','forage:pick','progress:tempering','progress:upgrade'])
  G.on(ev,e=>EV.push({ev,e:JSON.parse(JSON.stringify(e||{},(k,v)=>typeof v==='object'&&v&&v.isVector3?{x:v.x,y:v.y,z:v.z}:v)),f:frame}));
const P=()=>G.player;
let keepHp=true;
const god=on=>{ if(G.devtools&&G.devtools.cheats)G.devtools.cheats.god=!!on; };
function keep(){ const p=P(); if(keepHp&&p.alive!==false)p.hp=p.maxHp; p.stamina=1; p.exhausted=false; }
let each=null;
function step(n){ for(let i=0;i<n;i++){ keep(); if(each)each(); G.step(1/30,1); } }
const run=s=>step(Math.round(s*30));
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.state.mode!=='play'&&G.state.mode!=='dead'&&!(G.talk&&G.talk.isOpen))G.setMode('play'); }
function calm(){ for(let i=0;i<10&&G.talk&&G.talk.isOpen;i++)G.talk.advance(); for(let i=0;i<14;i++)G.ui.advance&&G.ui.advance(); if(G.cine&&G.cine.on&&G.cine.skip)G.cine.skip(); play(); }
function clearMobs(){ for(const m of (G.monsters&&G.monsters.list||[]).slice())if(m.alive&&!m.dying&&!m.boss)G.monsters.despawn(m); }
function start(id){ G.devtools.start(id); for(let i=0;i<40;i++){ calm(); step(1); } calm(); }
const mark=()=>({rp:RP.length,sy:SY.length,ev:EV.length,f:frame});
/* sig: {fn, a:{...}} — a synth call whose function is fn and whose options match every value given (numbers to 1e-6, arrays exactly) */
const same=(x,y)=>Array.isArray(y)?JSON.stringify(x)===JSON.stringify(y):typeof y==='number'?typeof x==='number'&&Math.abs(x-y)<1e-6:x===y;
const match=(e,sig)=>e.fn===sig.fn&&Object.keys(sig.a||{}).every(k=>same(e.a[k],sig.a[k]));
const syn=(k,sig)=>SY.slice(k.sy).filter(e=>match(e,sig));
const recs=(k,name)=>RP.slice(k.rp).filter(e=>e.name===name);
const evs=(k,ev)=>EV.slice(k.ev).filter(x=>x.ev===ev);
/* the summary every check returns: for `name`, the recordings that played (stems, frames, positions, gains), the calls of each
   replaced-layer signature (repl) and of each tuned signature (tuned) since k */
function out(k,name,repl,tuned,extra){ const r=Object.assign({},extra||{}); const rc=recs(k,name);
  r.asked=rc.length; r.played=rc.filter(e=>e.stem).map(e=>({stem:e.stem,f:e.f,pos:e.pos,gain:e.gain,ref:e.ref}));
  r.repl=(repl||[]).map(s=>syn(k,s).length); r.replF=[].concat(...(repl||[]).map(s=>syn(k,s).map(e=>e.f))).slice(0,8);
  r.tuned=(tuned||[]).map(s=>syn(k,s).length); return r; }
const KEYS=['forward','back','left','right','sprint','jump','roll','attack','lock'];
function release(){ for(const a of KEYS)G.input.setVirtual(a,false); }
return {RP,SY,EV,block,grp,step,run,play,calm,start,mark,syn,recs,evs,out,release,clearMobs,god,P,
  set keepHp(v){ keepHp=!!v; }, set each(f){ each=f; }, get frame(){return frame;}};
})();
if(G.headless)G.headless.hold=true;
'lib'
"""

failed = set()
notes = []
def check(name, ok, info):
    print(('ok   ' if ok else 'FAIL ') + name + ' : ' + json.dumps(info, default=str)[:600], flush=True)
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
    for n in notes: print('note: ' + n)
    print('time %.0f s' % (time.time() - t0))
    print('RESULT: ' + ('ALL PASS' if not failed else 'FAILED ' + ', '.join(sorted(failed))))
    sys.exit(1 if failed else 0)

def near(pos, want, tol):
    return pos is not None and want is not None and ((pos['x'] - want['x']) ** 2 + (pos['y'] - want['y']) ** 2 + (pos['z'] - want['z']) ** 2) ** .5 <= tol

async def suite(pg):
    # ---------------------------------------------------------------- 1. the listed stems load and decode as mono
    allstems = await asyncio.wait_for(pg.evaluate("Object.keys(G.audio.sfx.list)"), 30)
    groups = {}
    for s in allstems:
        g = s.rsplit('-', 1)[0] if s.rsplit('-', 1)[-1].isdigit() else s
        if g in NAMES: groups.setdefault(g, []).append(s)
    stems = [s for v in groups.values() for s in v]
    loaded = []
    deadline = time.time() + 60
    while True:   # fetched at load, decoded once the audio context runs
        loaded = await asyncio.wait_for(pg.evaluate("G.audio.sfx.loaded"), 30)
        if all(s in loaded for s in stems) or time.time() > deadline: break
        await pg.wait_for_timeout(1000)
    check('loaded', all(s in loaded for s in stems), {'listed': len(stems), 'missing': [s for s in stems if s not in loaded]})
    await run(pg, 'mono', 180, """(async()=>{ const o={}; for(const n of %s){ try{ const r=await fetch('sfx/'+n+'.mp3'); if(!r.ok){ o[n]='http '+r.status; continue; }
          const b=await G.audio.context.decodeAudioData(await r.arrayBuffer()); o[n]=b.numberOfChannels; }catch(e){ o[n]='error '+e.message; } } return o; })()""" % json.dumps(stems),
        lambda r: all(v == 1 for v in r.values()))
    absent = [n for n in NAMES if n not in groups]
    if absent: notes.append('no stem listed (checked as synth fallback): ' + ', '.join(absent))
    print('listed: ' + json.dumps({g: len(v) for g, v in sorted(groups.items())}), flush=True)

    def has(name): return name in groups and any(s in loaded for s in groups[name])

    async def sound(name, place, budget, js, extra=None, pos=None, flat=False, n=None):
        """the trigger check for one sound. js returns C.out(k,NAME,[replaced sigs],[tuned sigs],extra).
           With a recording: it played (n times when given), every replaced signature 0 times, every tuned one at least once, and
           positional (pos(r): the expected place, tolerance) or flat. Without one: no recording, every replaced signature played."""
        js = js.replace('NAME', json.dumps(name))
        rec = has(name)
        def test(r):
            if extra and not extra(r): return False
            if not all(t >= 1 for t in r['tuned']): return False
            if not rec: return not r['played'] and all(c >= 1 for c in r['repl'])
            if not r['played'] or any(c != 0 for c in r['repl']): return False
            if n is not None and len(r['played']) != n: return False
            for e in r['played']:
                if flat and e['pos'] is not None: return False
                if pos:
                    want, tol = pos(r)
                    if not near(e['pos'], want, tol): return False
            return True
        label = name if rec else name + ' (no recording: synth)'
        r = await run(pg, label, budget, js, test, needs=(place,) if place else ())
        if r is None and label != name: failed.add(name)
        return r

    async def fallback(name, place, budget, js, extra=None):
        """the same trigger with `name` made unavailable: no recording, every replaced signature plays, every tuned one too"""
        js = js.replace('NAME', json.dumps(name))
        wrapped = "(()=>{ C.block.add(%s); try{ return %s; } finally{ C.block.clear(); } })()" % (json.dumps(name), js)
        return await run(pg, 'fallback:' + name, budget, wrapped,
                         lambda r: not r['played'] and all(c >= 1 for c in r['repl']) and all(t >= 1 for t in r['tuned']) and (extra(r) if extra else True),
                         needs=(place,) if place else ())

    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await asyncio.wait_for(pg.evaluate("(()=>{ G.step(1/30,40); if(G._onb)G._onb.S.seen.opening=1; if(G.progress&&G.progress.endReward)G.progress.endReward(); C.play(); G.step(1/30,5); return 1; })()"), 120)

    # ================================================================ 2a. the companions (start 'companions': both with you, on the moor)
    await run(pg, 'companions', 120, """(()=>{ C.start('companions'); C.clearMobs(); C.step(30); const D=G.companions.debug;
        return {ember:G.companions.has('ember'),corvin:G.companions.has('corvin'),E:D.E.mode,Cm:D.C.mode,ctx:G.audio.context.state,ready:G.audio.ready}; })()""",
        lambda r: r['ember'] and r['corvin'] and r['ctx'] == 'running' and r['ready'])
    # signatures of companions.js's synth (sfx(kind)): one voice of each kind, the one no other sound uses
    BARK = "[{fn:'shriek',a:{f:1250}},{fn:'shriek',a:{f:1400}}]"
    CAW = "[{fn:'shriek',a:{f:640}},{fn:'shriek',a:{f:600}}]"
    # heel: R with Ember following and no spot near: a bark at Ember, in the frame of companion:heel
    HEEL = """(()=>{ C.clearMobs(); const D=G.companions.debug; if(!window.__open){ G.player.teleport(90,null,0,0); C.step(90); window.__open=1; }
        for(let i=0;i<300&&(D.E.mode==='heel'||D.E.mode==='task'||D.E.mode==='intro');i++)C.step(1); C.step(10); const k=C.mark(); const ret=G.companions.send('ember'); C.step(4);
        const h=C.evs(k,'companion:heel'); const r=C.out(k,NAME,%s,[],{ret,heel:h.length}); r.sameFrame=h.length&&r.played.length?r.played[0].f===h[0].f:null;
        r.ember={x:+D.E.pos.x.toFixed(2),y:+(D.E.pos.y+.4).toFixed(2),z:+D.E.pos.z.toFixed(2)}; C.step(30); return r; })()""" % BARK
    await sound('ember_bark', 'companions', 30, HEEL, extra=lambda r: r['heel'] == 1 and r['ret'] == 'heel' and (r['sameFrame'] is not False),
                pos=lambda r: (r['ember'], .5), n=1)
    await fallback('ember_bark', 'companions', 30, HEEL)
    # T with the cooldown running: the refusal caw (g .7)
    await sound('corvin_caw', 'companions', 30, """(()=>{ const D=G.companions.debug; D.S.cd=20; C.step(2); const k=C.mark(); const ret=G.companions.send('corvin'); C.step(2);
        const c=C.evs(k,'companion:caw').filter(x=>x.e.why==='cooldown'); const r=C.out(k,NAME,%s,[],{ret,caws:c.length});
        r.raven={x:+D.C.pos.x.toFixed(2),y:+(D.C.pos.y+.4).toFixed(2),z:+D.C.pos.z.toFixed(2)}; return r; })()""" % CAW,
        extra=lambda r: r['ret'] == 'caw' and r['caws'] == 1 and (not r['played'] or abs(r['played'][0]['gain'] - .7) < .01), pos=lambda r: (r['raven'], .5), n=1)
    # T with no cooldown and no spot: Corvin sets off to scout, with a caw at full level
    await run(pg, 'corvin_caw:scout', 30, """(()=>{ const D=G.companions.debug; D.S.cd=0; C.step(2); const k=C.mark(); const ret=G.companions.send('corvin'); C.step(2);
        const r=C.out(k,'corvin_caw',%s,[],{ret,scout:C.evs(k,'companion:scout').length}); D.S.cd=0; C.step(200); return r; })()""" % CAW,
        lambda r: r['ret'] == 'scout' and r['scout'] == 1 and ((len(r['played']) >= 1 and r['played'][0]['gain'] == 1 and r['repl'] == [0, 0]) if has('corvin_caw') else r['repl'][0] >= 1),
        needs=('companions',))
    # a nip: a Hollow 1.6 m ahead held in its wind-up, Ember beside it; G.companions.debug.tryNip sends her, the nip lands at once
    await sound('ember_nip', 'companions', 30, """(()=>{ C.clearMobs(); C.god(true); const D=G.companions.debug, p=G.player, h=p.heading||0;
        const m=G.monsters.spawn('hollow',{x:p.pos.x+Math.sin(h)*1.6,z:p.pos.z+Math.cos(h)*1.6},{aggro:false}); C.step(2); const hp=m.pos.clone();
        C.each=()=>{ if(m.alive&&!m.dying){ m.pos.copy(hp); m.state='windup'; } }; C.step(1);
        D.E.mode='follow'; D.E.nipCD=0; D.E.pos.set(hp.x+.9,hp.y,hp.z); C.step(1); const k=C.mark(); const ok=D.tryNip(); let i=0; for(;i<40&&!C.evs(k,'companion:nip').length;i++)C.step(1);
        const nip=C.evs(k,'companion:nip'); const r=C.out(k,NAME,[{fn:'clank',a:{f:900}},{fn:'shriek',a:{f:1500}}],[],{tried:ok,nips:nip.length,frames:i});
        r.ember={x:+D.E.pos.x.toFixed(2),y:+(D.E.pos.y+.4).toFixed(2),z:+D.E.pos.z.toFixed(2)}; r.sameFrame=nip.length&&r.played.length?r.played[0].f===nip[0].f:null;
        C.each=null; if(m.alive&&!m.dying)G.monsters.despawn(m); C.god(false); C.step(10); return r; })()""",
        extra=lambda r: r['tried'] and r['nips'] == 1 and r['sameFrame'] is not False, pos=lambda r: (r['ember'], 1.5), n=1)
    # the spots, from a clean slate (G.companions.debug.reset, both earned quietly): the hollow log (Ember: sniff at the gap, scrabble
    # inside), the cottage grate (Hesper's key), the sea chest (its lid), the dead tree (Corvin snips the bundle, it drops)
    SPOT = r"""const D=G.companions.debug, s=D.SP[%s]; const at=()=>{ G.player.teleport(s.stand.x,s.place==='island'?null:s.stand.y,s.stand.z,Math.atan2(s.at.x-s.stand.x,s.at.z-s.stand.z)); C.step(40); return D.spotHere(s.who)&&D.spotHere(s.who).id; };
        const fin=()=>{ let i=0; for(;i<1200&&(D.E.task||D.C.task);i++){ if(G.state.mode!=='play'){ G.progress.endReward(); C.calm(); } C.step(1); } C.step(10); G.progress.endReward(); C.step(4); return i; };"""
    await run(pg, 'spotsReset', 30, """(()=>{ const D=G.companions.debug; D.reset(); D.earn('ember'); D.earn('corvin'); C.step(60); C.clearMobs(); return {ember:G.companions.has('ember'),corvin:G.companions.has('corvin'),spots:Object.keys(D.S.spots).length}; })()""",
        lambda r: r['ember'] and r['corvin'] and r['spots'] == 0, needs=('companions',))
    LOG = """(()=>{ %s const here=at(); const k=C.mark(); const ret=G.companions.send('ember'); const n=fin(); window.__logk=k;
        const r=C.out(k,NAME,%%s,[],{here,ret,n,done:!!D.S.spots.log}); r.at={x:s.at.x,y:s.at.y+.4,z:s.at.z}; r.door=D.E&&D.E.task===null; return r; })()""" % (SPOT % "'log'")
    SNIFF = "[{fn:'whoosh',a:{f0:2400,f1:4000}}]"
    SCRAB = "[{fn:'whoosh',a:{f0:1800,f1:3200}}]"
    # sniff: at the gap (Ember's own place then); scrabble: at the spot (s.at)
    await sound('ember_sniff', 'spotsReset', 90, LOG % SNIFF, extra=lambda r: r['here'] == 'log' and r['ret'] == 'spot:log' and r['done'], n=1)
    await sound('ember_scrabble', 'spotsReset', 30, """(()=>{ const D=G.companions.debug, s=D.SP.log, k=window.__logk; const r=C.out(k,NAME,%s,[]); r.at={x:s.at.x,y:+(s.at.y+.4).toFixed(2),z:s.at.z}; return r; })()""" % SCRAB,
        pos=lambda r: (r['at'], .05), n=1)
    # the grate: the same task (sniff and scrabble again), with the recordings made unavailable: the synth as before
    await fallback('ember_sniff', 'spotsReset', 90, """(()=>{ C.block.add('ember_scrabble'); %s const here=at(); const k=C.mark(); G.companions.send('ember'); fin();
        return C.out(k,NAME,%s,[],{here,key:D.S.key,scrab:C.syn(k,%s[0]).length}); })()""" % (SPOT % "'grate'", SNIFF, SCRAB),
        extra=lambda r: r['here'] == 'grate' and r['key'] and r['scrab'] >= 5)
    # the sea chest in the cottage, opened with Hesper's key: its lid
    await sound('seachest_open', 'spotsReset', 30, """(()=>{ G.world.cottage.doorOpen=true; C.play(); G.player.teleport(157.25,42.24,25.45,Math.PI); C.step(4);
        const c=G.interact.pick(G.player.pos), lbl=c&&G.interact.label(c); const k=C.mark(); c&&c.use(); C.step(10); G.progress.endReward(); C.step(4);
        const r=C.out(k,NAME,[{fn:'clank',a:{f:420}}],[],{lbl,chest:G.companions.debug.S.chest}); return r; })()""",
        extra=lambda r: r['chest'] and 'sea-chest' in (r['lbl'] or ''), n=1)
    # the dead tree: Corvin snips the bundle's cord (snip at Corvin), it falls and lands (bundle_drop where it lands)
    await sound('corvin_snip', 'spotsReset', 90, """(()=>{ %s const here=at(); const k=C.mark(); const ret=G.companions.send('corvin'); const n=fin(); window.__bk=k;
        const F=D.FALL; const r=C.out(k,NAME,[{fn:'clank',a:{f:1400}}],[],{here,ret,n,landed:F.landed}); return r; })()""" % (SPOT % "'bundle'"),
        extra=lambda r: r['here'] == 'bundle' and r['landed'], n=1)
    await sound('bundle_drop', 'spotsReset', 30, """(()=>{ const F=G.companions.debug.FALL; const r=C.out(window.__bk,NAME,[{fn:'thud',a:{f0:110,f1:50}}],[]); r.fall={x:+F.pos.x.toFixed(2),y:+(F.pos.y+.4).toFixed(2),z:+F.pos.z.toFixed(2)}; return r; })()""",
        pos=lambda r: (r['fall'], .05), n=1)

    # ================================================================ 2b. the potions (Rowan's own: flat)
    UNCORK = "[{fn:'clank',a:{f:1850}},{fn:'thud',a:{f0:900,f1:420}}]"
    GULP = "[{fn:'thud',a:{f0:230,f1:110}},{fn:'thud',a:{f0:215,f1:110}},{fn:'thud',a:{f0:200,f1:110}}]"
    MENDED = "[{fn:'chime',a:{notes:[69,73,76,81]}}]"
    DRINK = """(()=>{ C.start('loop'); C.clearMobs(); C.keepHp=false; const p=G.player; p.hp=Math.max(1,p.maxHp-6); G.potions.add(1,{silent:true}); C.step(4);
        const k=C.mark(); const ret=G.potions.drink(); let i=0; for(;i<30*12&&(G.potions.drinking||G.potions.healing);i++)C.step(1); C.step(10); C.keepHp=true;
        const u=C.out(k,'potion_uncork',%s,[]), g=C.out(k,'potion_gulp',%s,[],{}), m=C.out(k,'_',[],%s);
        return {ret,frames:i,uncork:u,gulp:g,mended:m.tuned[0],played:[...u.played,...g.played],repl:[...u.repl,...g.repl],tuned:[m.tuned[0]],hp:[p.hp,p.maxHp]}; })()""" % (UNCORK, GULP, MENDED)
    def drink_ok(r, name):
        sub = r['uncork'] if name == 'potion_uncork' else r['gulp']
        if r['ret'] is not True or r['mended'] < 1: return False
        if has(name): return len(sub['played']) == 1 and sub['played'][0]['pos'] is None and all(c == 0 for c in sub['repl'])
        return not sub['played'] and all(c >= 1 for c in sub['repl'])
    await run(pg, 'potion_uncork+potion_gulp', 60, DRINK, lambda r: drink_ok(r, 'potion_uncork') and drink_ok(r, 'potion_gulp'))
    await run(pg, 'fallback:potion_uncork+potion_gulp', 60, "(()=>{ C.block.add('potion_uncork'); C.block.add('potion_gulp'); try{ return %s; } finally{ C.block.clear(); } })()" % DRINK,
        lambda r: r['ret'] is True and r['mended'] >= 1 and not r['played'] and all(c >= 1 for c in r['repl']))
    # at full health: the refusal, a quiet tap at half level
    await sound('potion_refuse', None, 30, """(()=>{ const p=G.player; p.hp=p.maxHp; G.potions.add(1,{silent:true}); C.step(2); const k=C.mark(); const ret=G.potions.drink(); C.step(2);
        return C.out(k,NAME,[{fn:'clank',a:{f:1500,g:.02}}],[],{ret,ev:C.evs(k,'potion:refuse').length}); })()""",
        extra=lambda r: r['ret'] == 'whole' and r['ev'] == 1 and (not r['played'] or r['played'][0]['gain'] == .5), flat=True, n=1)

    # ================================================================ 2c. the boat (start 'boat': all four parts, at the wreck)
    await run(pg, 'boat', 120, """(()=>{ C.start('boat'); C.clearMobs(); C.step(10); return {parts:G.boat.count(),built:G.boat.built}; })()""", lambda r: r['parts'] == 4 and not r['built'])
    # a part picked up (the rope, given back first): boat_part where it lay
    PART = """(()=>{ const B=G.boat, p=B.PARTS.find(x=>x.id===%s); delete B.state.parts[p.id]; C.step(2); const k=C.mark(); B.debug.give(p.id); C.step(2);
        const r=C.out(k,NAME,[{fn:'thud',a:{g:.2,dur:.18}}],[],{ev:C.evs(k,'boat:part').length,n:B.count()}); r.at={x:p.x,y:+(G.world.height(p.x,p.z)+.4).toFixed(2),z:p.z}; return r; })()"""
    await sound('boat_part', 'boat', 30, PART % "'rope'", extra=lambda r: r['ev'] == 1 and r['n'] == 4, pos=lambda r: (r['at'], .05), n=1)
    await fallback('boat_part', 'boat', 30, PART % "'sail'", extra=lambda r: r['ev'] == 1)
    # patching her: one recording from the first strike, none of the six synth strikes; the bell when she's done stays synth
    PATCH = """(()=>{ const B=G.boat, k=C.mark(); B.debug.patch(); let i=0; for(;i<30*6&&!B.built;i++)C.step(1); C.step(10);
        const st=C.evs(k,'boat:patching'); const r=C.out(k,NAME,[{fn:'clank',a:{g:.16,dur:.2}},{fn:'thud',a:{g:.16,dur:.2}}],[{fn:'bell',a:{note:57}}],{built:B.built,frames:i});
        r.strikes=r.repl[0]+r.repl[1]; r.at=st.length&&r.played.length?+((r.played[0].f-st[0].f)/30).toFixed(2):null; return r; })()"""
    await sound('boat_patch', 'boat', 30, PATCH, extra=lambda r: r['built'] and (r['at'] is None or abs(r['at'] - .35) < .07), flat=True, n=1)
    await fallback('boat_patch', 'boat', 60, """(()=>{ const B=G.boat; B.state.built=false; C.step(2); return %s; })()""" % PATCH,
        extra=lambda r: r['built'] and r['strikes'] == 6)

    # ================================================================ 2d. Rowan's techniques (start 'loop', the moor; real input, quick.py's sequences)
    TECH = r"""(()=>{ C.start('loop'); C.clearMobs(); const p=G.player; let best=null;
        for(let x=70;x<=120&&!best;x+=4)for(let z=-50;z<=50&&!best;z+=4){ const y=G.world.height(x,z); let ok=y>(G.world.seaLevel||0)+1; for(let a=0;a<8&&ok;a++)for(let d=1;d<=6&&ok;d++){ const yy=G.world.height(x+Math.sin(a*Math.PI/4)*d,z+Math.cos(a*Math.PI/4)*d); if(Math.abs(yy-y)>.6)ok=false; } if(ok)best={x,z}; }
        window.__flat=best; if(best){ p.teleport(best.x,null,best.z,0); C.step(20); } return {spot:best,order:G.moves.order,grounded:p.grounded}; })()"""
    await run(pg, 'moor', 120, TECH, lambda r: r['spot'] and r['grounded'] and set(['lunge', 'sweep', 'slam', 'spin', 'plunge']) <= set(r['order']))
    SEQ = {
        'lunge': "V('roll',true);st(4);V('roll',false);V('attack',true);st(2);V('attack',false);st(30);",
        'sweep': "V('forward',true);V('sprint',true);st(25);V('attack',true);st(2);V('attack',false);st(30);V('forward',false);V('sprint',false);",
        'slam': "V('jump',true);st(4);V('jump',false);st(1);V('attack',true);st(2);V('attack',false);st(40);",
        'spin': "V('jump',true);st(3);V('jump',false);st(3);V('jump',true);st(2);V('jump',false);st(1);V('attack',true);st(2);V('attack',false);st(40);",
        'plunge': "V('jump',true);st(4);V('jump',false);st(1);V('roll',true);st(2);V('roll',false);st(1);V('attack',true);st(2);V('attack',false);st(50);",
    }
    def tech_js(move, name, repl, tuned, ev):
        return """(()=>{ const s=window.__flat, p=G.player, V=(a,on)=>G.input.setVirtual(a,on), st=n=>C.step(n); C.release(); p.teleport(s.x,null,s.z,0); C.step(30);
            const k=C.mark(); %s C.release(); C.step(10);
            const did=C.evs(k,'player:combo').map(x=>x.e.id), e=C.evs(k,%s); const r=C.out(k,%s,%s,%s,{did,ev:e.length});
            r.sameFrame=e.length&&r.played.length?r.played[0].f===e[0].f:null; return r; })()""" % (SEQ[move], json.dumps(ev), json.dumps(name), repl, tuned)
    TECHS = [
        # name, sequence, the replaced layer, the tuned layer, the event in whose frame it plays
        ('rowan_doublejump', 'spin', "[{fn:'whoosh',a:{f0:700,f1:2400}}]", "[{fn:'chime',a:{notes:[86,93]}}]", 'player:doublejump'),
        ('staff_lunge', 'lunge', "[{fn:'whoosh',a:{f0:500,f1:3200}}]", "[]", 'player:combo'),
        ('staff_sweep', 'sweep', "[{fn:'whoosh',a:{f0:260,f1:1900}}]", "[]", 'player:combo'),
        ('staff_whirl', 'spin', "[{fn:'whoosh',a:{f0:340,f1:2600}}]", "[{fn:'chime',a:{notes:[81,86]}}]", 'player:combo'),
        ('staff_slam', 'slam', "[{fn:'thud',a:{f0:130,f1:45}},{fn:'whoosh',a:{f0:200,f1:900}}]", "[]", 'player:combo'),
        ('staff_plunge', 'plunge', "[{fn:'thud',a:{f0:100,f1:30}},{fn:'rumble',a:{f0:60,f1:35}}]", "[{fn:'chime',a:{notes:[62,69,74,81]}}]", 'player:plunge'),
    ]
    for name, move, repl, tuned, ev in TECHS:
        # slam: the recording plays on landing, not in the frame of player:combo (that's the rise, slamUp): no same-frame test there
        same_ok = (lambda r: r['sameFrame'] is not False) if name != 'staff_slam' else (lambda r: True)
        await sound(name, 'moor', 60, tech_js(move, name, repl, tuned, ev), extra=lambda r, m=move, s=same_ok: m in r['did'] and s(r), flat=True, n=1)
    # the fallback once for the helper (combat.js sfx): the plunge, both its untuned layers and the chime
    await fallback('staff_plunge', 'moor', 60, tech_js('plunge', 'staff_plunge', TECHS[5][2], TECHS[5][3], 'player:plunge'), extra=lambda r: 'plunge' in r['did'])
    # the techniques left synth (dive, slamUp, plungeUp): their whooshes still play
    await run(pg, 'synthOnly:slamUp+plungeUp', 60, """(()=>{ const s=window.__flat, p=G.player, V=(a,on)=>G.input.setVirtual(a,on), st=n=>C.step(n); C.release(); p.teleport(s.x,null,s.z,0); C.step(30);
        const k=C.mark(); %s C.release(); p.teleport(s.x,null,s.z,0); C.step(30); %s C.release(); C.step(10);
        return {up:C.syn(k,{fn:'whoosh',a:{f0:900,f1:400}}).length,pup:C.syn(k,{fn:'whoosh',a:{f0:1200,f1:300}}).length}; })()""" % (SEQ['slam'], SEQ['plunge']),
        lambda r: r['up'] >= 1 and r['pup'] >= 1, needs=('moor',))

    # ================================================================ 2e. the keeper's bench: tempering (four strikes, the bell on the last)
    TEMPER = """(async()=>{ const PR=G.progress; PR.give('mark',6); for(const u of PR.UPGRADES)for(const c in u.cost)if(c!=='mark')G.inv.add(c,8);
        const u=PR.UPGRADES.find(x=>PR.canBuy(x.id)); if(!u)return {id:null,played:[],repl:[0],tuned:[0]}; const k=C.mark(); const ok=PR.temper(u.id); const t0=performance.now();
        while(PR.tempering&&performance.now()-t0<8000){ C.step(1); await new Promise(f=>setTimeout(f,40)); } C.step(4);
        const r=C.out(k,NAME,[{fn:'clank',a:{g:.13}},{fn:'clank',a:{g:.15}},{fn:'clank',a:{g:.17}},{fn:'clank',a:{g:.19}},{fn:'thud',a:{g:.18,dur:.2}}],[{fn:'bell',a:{note:57}}],{id:u.id,ok,owns:PR.owns(u.id)});
        r.gains=r.played.map(e=>e.gain); return r; })()"""
    await sound('temper_strike', None, 30, TEMPER, extra=lambda r: r['ok'] and r['owns'] and (not r['played'] or r['gains'] == [.81, .94, 1.06, 1.19]), flat=True, n=4)
    # (async: the strikes come on timers, so the block is held until it's done, not by fallback()'s synchronous wrapper)
    await run(pg, 'fallback:temper_strike', 30, TEMPER.replace('NAME', '"temper_strike"').replace('(async()=>{', '(async()=>{ C.block.add("temper_strike");').replace('return r; })()', 'C.block.clear(); return r; })()'),
              lambda r: r['ok'] and not r['played'] and r['repl'] == [1, 1, 1, 1, 4] and r['tuned'] == [1])

    # ================================================================ 2f. the kiln (start 'loop'): the knock skipped while kiln_scrape is listed
    KILN = """(()=>{ const F=G.forage; C.release(); F.debug.ripen&&F.debug.ripen(); C.step(2); const k=C.mark(); const n=F.debug.pick('kiln'); C.step(2);
        return {n,ev:C.evs(k,'forage:pick').length,knock:C.syn(k,{fn:'thud',a:{g:.12,dur:.16}}).length,listed:Object.keys(G.audio.sfx.list).filter(s=>/^kiln_scrape(-\\d+)?$/.test(s))}; })()"""
    await run(pg, 'kiln:knock', 60, "(()=>{ C.start('loop'); C.clearMobs(); return %s; })()" % KILN,
        lambda r: r['n'] > 0 and r['ev'] == 1 and r['knock'] == (0 if r['listed'] else 1))
    # kiln_scrape's keys taken out of G.audio.sfx.list for the moment (and put back): the knock plays
    await run(pg, 'fallback:kiln:knock', 30, """(()=>{ const L=G.audio.sfx.list, keep={}; for(const s of Object.keys(L))if(/^kiln_scrape(-\\d+)?$/.test(s)){ keep[s]=L[s]; delete L[s]; }
        try{ return Object.assign(%s,{hidden:Object.keys(keep)}); } finally{ Object.assign(L,keep); } })()""" % KILN,
        lambda r: r['n'] > 0 and r['ev'] == 1 and r['knock'] == 1 and not r['listed'], needs=('kiln:knock',))

    # ================================================================ 2g. the Vigil: a mirror's quarter-turn (start 'temple')
    MIRROR = """(()=>{ const TP=G.templePuzzles, id=Object.keys(TP.mirrors).find(i=>i!=='M2'), m=TP.mirrors[id]; const k=C.mark(); TP.turnMirror(id); C.step(2);
        const r=C.out(k,NAME,[{fn:'thud',a:{f0:220,f1:90}}],[],{id,ev:C.evs(k,'temple:mirror').length}); r.at={x:m.pos.x,y:m.pos.y,z:m.pos.z}; return r; })()"""
    await run(pg, 'temple', 120, "(()=>{ C.start('temple'); C.clearMobs(); C.step(10); return {mirrors:Object.keys(G.templePuzzles.mirrors)}; })()", lambda r: len(r['mirrors']) >= 2)
    await sound('tp_mirror_turn', 'temple', 30, MIRROR, extra=lambda r: r['ev'] == 1, pos=lambda r: (r['at'], .05), n=1)
    await fallback('tp_mirror_turn', 'temple', 30, MIRROR, extra=lambda r: r['ev'] == 1)

    # ================================================================ 2h. the north island: the barred door (start 'north-landing')
    DOOR = """(()=>{ const e=G.interact.list.find(x=>{ try{ return (typeof x.label==='function'?x.label():x.label)==='Try the door'; }catch(_){ return false; } });
        const d=G.northIsle.debug.doorPos; const k=C.mark(); e&&e.use(); C.step(2);
        const r=C.out(k,NAME,[{fn:'thud',a:{g:.22,dur:.2}},{fn:'thud',a:{g:.18,dur:.18}}],[],{found:!!e,ev:C.evs(k,'north:door').length}); r.at={x:d.x,y:+(d.y+1.2).toFixed(2),z:d.z}; return r; })()"""
    await run(pg, 'northLanding', 120, "(()=>{ C.start('north-landing'); C.clearMobs(); C.step(10); return {door:!!G.northIsle.debug.doorPos,isle:G.northIsle.inside}; })()", lambda r: r['door'] and r['isle'])
    await sound('tower_door_barred', 'northLanding', 30, DOOR, extra=lambda r: r['found'] and r['ev'] == 1, pos=lambda r: (r['at'], .05), n=1)
    await fallback('tower_door_barred', 'northLanding', 30, DOOR, extra=lambda r: r['found'] and r['ev'] == 1)

    # ================================================================ 2i. the sea cave (start 'north-cave-in'): the sluice wheel
    WHEEL = """(()=>{ const N=G.northCave, D=N.debug, k=C.mark(); D.turnWheel(); C.step(2); const r=C.out(k,NAME,[{fn:'clank',a:{g:.18,dur:.3}},{fn:'thud',a:{g:.2,dur:.4}}],[],{ev:C.evs(k,'northCave:sluice').length});
        r.at=(()=>{ const w=D.toWorld(1.15,2.2,-25.4); return {x:w.x,y:w.y,z:w.z}; })(); return r; })()"""
    await run(pg, 'northCave', 120, "(()=>{ C.start('north-cave-in'); C.clearMobs(); C.step(10); return {inside:G.northCave.inside,drained:G.northCave.state.drained}; })()", lambda r: r['inside'] and not r['drained'])
    await sound('nc_sluice_wheel', 'northCave', 30, WHEEL, extra=lambda r: r['ev'] == 1, pos=lambda r: (r['at'], .3), n=1)
    await fallback('nc_sluice_wheel', 'northCave', 60, "(()=>{ const S=G.northCave.state; let i=0; for(;i<300&&S.draining;i++)C.step(1); S.drained=false; S.draining=null; C.step(2); return %s; })()" % WHEEL,
                   extra=lambda r: r['ev'] == 1)
    # his father (start 'north-father'): the talk read through, he goes back up, the trapdoor bangs shut; later the bar burns through
    await run(pg, 'northFather', 120, """(()=>{ C.start('north-father'); C.clearMobs(); window.__ck=C.mark(); let i=0; for(;i<30*12&&!G.talk.isOpen;i++)C.step(1);
        const open=G.talk.isOpen; for(let j=0;j<120&&G.talk.isOpen;j++){ const s=G.talk.state(); if(s.choices.length){ const h=s.choices.findIndex(c=>/Come home/.test(c)); G.talk.choose(h<0?0:h); } else G.talk.advance(); C.step(1); }
        C.play(); return {open,met:G.northCave.state.met,frames:i}; })()""", lambda r: r['open'] and r['met'])
    TRAP = """(()=>{ const N=G.northCave, S=N.state, k=window.__ck; let i=0; for(;i<30*%d&&!(%s);i++){ C.step(1); C.calm(); } C.step(3);
        const t=N.trapPos(); const r=C.out(k,NAME,%s,[],{frames:i}); r.at={x:t.x,y:t.y+1.4,z:t.z}; return r; })()"""
    SHUT = "[{fn:'thud',a:{g:.25,dur:.25}},{fn:'clank',a:{g:.14,dur:.2}}]"
    OPEN = "[{fn:'thud',a:{g:.3,dur:.4}},{fn:'clank',a:{g:.2,dur:.3}}]"
    await sound('nc_trap_shut', 'northFather', 60, TRAP % (8, "!N.debug.knox.visible&&S.met&&!S.scene", SHUT), extra=lambda r: True, pos=lambda r: (r['at'], 2), n=1)
    await sound('nc_trap_open', 'northFather', 60, (TRAP % (20, "S.open", OPEN)).replace('const N=G.northCave, S=N.state, k=window.__ck;', 'const N=G.northCave, S=N.state, k=C.mark();'),
                extra=lambda r: True, pos=lambda r: (r['at'], 2), n=1)

    # ================================================================ 2j. the fire room (start 'north-fight'): the hint (the boathook off the wall) and the rescue
    await run(pg, 'northFight', 120, """(()=>{ C.start('north-fight'); C.god(true); let i=0; for(;i<30*14&&!(G.northFire.giant&&G.northFire.giant.state==='fight');i++){ C.step(1); C.calm(); }
        return {fight:G.northFire.giant&&G.northFire.giant.state,inside:G.northFire.inside}; })()""", lambda r: r['fight'] == 'fight' and r['inside'])
    HINT = """(()=>{ const D=G.northFireStory.debug; const k=C.mark(); D.hint(); C.step(40); const T=D.T, O=G.northFire.O||{x:0,y:0,z:0};
        const r=C.out(k,NAME,[{fn:'clank',a:{g:.2,dur:.3}}],[],{mode:T.mode}); return r; })()"""
    await fallback('tobias_hook', 'northFight', 30, HINT)
    await sound('tobias_hook', 'northFight', 30, "(()=>{ C.step(200); G.northFireStory.debug.ST.scene=null; return %s; })()" % HINT, extra=lambda r: True, n=1)
    # the rescue: the hook thrown, the cistern's deluge on the giant (with its own giant_douse), he's swatted into the wall
    await run(pg, 'rescue', 60, """(()=>{ const D=G.northFireStory.debug; C.step(150); const k=C.mark(); window.__rk=k; D.rescue(); for(let i=0;i<30*9;i++){ C.step(1); }
        return {rescued:D.ST.rescued,mode:D.T.mode,douse:C.RP.slice(k.rp).filter(e=>e.name==='giant_douse').length}; })()""", lambda r: r['rescued'], needs=('northFight',))
    RES = "(()=>{ const r=C.out(window.__rk,NAME,%s,[]); r.douse=C.RP.slice(window.__rk.rp).filter(e=>e.name==='giant_douse').length; return r; })()"
    await sound('tobias_hook_throw', 'rescue', 30, RES % "[{fn:'clank',a:{g:.2,dur:.3}}]", n=1)
    await sound('giant_deluge', 'rescue', 30, RES % "[{fn:'thud',a:{g:.3,dur:.4}}]", extra=lambda r: r['douse'] >= 1, n=1)
    await sound('tobias_wall', 'rescue', 30, RES % "[{fn:'thud',a:{g:.3,dur:.4}}]", n=1)

    # ================================================================ 2k. the sixth cairn (start 'north-died', out of the fire room)
    await run(pg, 'cairn', 120, """(()=>{ C.start('north-died'); C.step(30); C.calm(); G.northFire.debug.S.trans=null; G.northFire.exit({instant:true}); C.step(30); C.calm(); const NS=G.northIsleStory;
        NS.debug.takeToy(); C.step(4); return {stage:NS.stage(),toy:!!NS.state.cairn.toy}; })()""", lambda r: r['stage'] == 'died' and r['toy'])
    STONE = """(()=>{ const D=G.northIsleStory.debug, k=C.mark(); const ok=D.pick(%d); C.step(4); const a=C.out(k,'cairn_stone_pick',[{fn:'thud',a:{g:.14,f0:170,f1:70}}],[]);
        const k2=C.mark(); const ok2=D.set(); C.step(4); const b=C.out(k2,'cairn_stone_set',[{fn:'thud',a:{g:.32,f0:170,f1:70}}],[]); const st=G.northIsleStory.state.cairn.stones;
        return {ok,ok2,stones:st,pick:a,set:b,top:D.cairnTop(st)}; })()"""
    def cairn_test(r, name, rec):
        sub = r['pick'] if name == 'cairn_stone_pick' else r['set']
        if not (r['ok'] and r['ok2']): return False
        if rec: return len(sub['played']) == 1 and sub['played'][0]['pos'] is not None and all(c == 0 for c in sub['repl'])
        return not sub['played'] and all(c >= 1 for c in sub['repl'])
    r = await run(pg, 'cairn_stone_pick+cairn_stone_set', 30, STONE % 0, lambda r: cairn_test(r, 'cairn_stone_pick', has('cairn_stone_pick')) and cairn_test(r, 'cairn_stone_set', has('cairn_stone_set')), needs=('cairn',))
    if r and has('cairn_stone_set'):
        check('cairn_stone_set:at', abs(r['set']['played'][0]['pos']['y'] - r['top']) < .05, {'pos': r['set']['played'][0]['pos'], 'top': r['top']})
    await run(pg, 'fallback:cairn', 30, "(()=>{ C.block.add('cairn_stone_pick'); C.block.add('cairn_stone_set'); try{ return %s; } finally{ C.block.clear(); } })()" % (STONE % 1),
        lambda r: cairn_test(r, 'cairn_stone_pick', False) and cairn_test(r, 'cairn_stone_set', False), needs=('cairn',))

asyncio.run(main())
