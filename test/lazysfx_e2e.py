# The recorded sound effects load lazily, by area (js/audio.js: SFX_PACKS, sfxWants, G.audio.sfx.packs / load / packOf).
# 1. startup: before any play, the page requests only the `core` pack's files (Playwright request events on sfx/), and core
#    loads; the counts and bytes of core against the whole list are reported;
# 2. the table: every listed stem matches exactly one pack by the longest rule (none falls through to core unmatched), and the
#    packs' stem counts add up to the whole list;
# 3. for each other pack, through the game's real way in (Test tools start points: the cave mouth, the Undercroft, the Vigil,
#    the north beach; the Stag woken by G.monsters.startStag; the Gloaming by G.finaleBoss.start), with the clock held:
#    - before the pack has loaded, the same calls the game makes (G.audio.cave/undercroft/temple.play, G.audio.sfx.play) fall
#      back without error (the area API plays its synth: true; G.audio.sfx.play: null) and no recording of that pack is logged;
#    - after a poll (frames stepped) the pack is wanted, it loads (waited on, generous budget), and the same call then plays a
#      recording of that pack (G.audio.sfx.log);
#    the brinelings' pack comes with the cave (and with the north island);
# 4. approach: standing outside, near an entrance the game already has (the cave mouth, the trapdoor, the door in the wood,
#    the patched boat, the Stag's arena, the lighthouse after the cure), makes that pack wanted (`why` says near/at);
# 5. freeing: with the grace kept at 90 s a pack left behind is still loaded after 50 s of the packs' clock, and wanted again
#    it is not freed after 60 more (no thrash); then away from every area, past the grace (G.audio.sfx.advance moves the
#    packs' clock: no 90 s sleep), every non-core pack is freed (no decoded buffers, `loaded` is core only), core is intact,
#    a recording already playing keeps its buffer and ends normally, and going back into the cave loads it again;
# 6. a second page with ?sfx=all requests every file at startup and decodes every one once the context runs;
# 7. no page errors (both pages).
# Stepped headless page (G.headless.hold: only G.step moves the game), audio autoplay. Each check has its own time budget; a
# check whose groundwork failed is reported SKIP (and counts as failed).
# Usage: python3 test/lazysfx_e2e.py "http://localhost:PORT/dev.html?debug&headless"
import asyncio, json, os, sys, time
from playwright.async_api import async_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8991/dev.html?debug&headless"
SFX_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'sfx')

LIB = r"""
window.L=(()=>{
const grp=s=>s.replace(/-\d+$/,'');
const god=()=>{ if(G.devtools&&G.devtools.cheats)G.devtools.cheats.god=true; };
function keep(){ const p=G.player; if(p.alive!==false)p.hp=p.maxHp; p.stamina=1; p.exhausted=false; }
function step(n){ for(let i=0;i<n;i++){ keep(); G.step(1/30,1); } }
function play(){ const pz=document.getElementById('pause'); if(pz&&!pz.hidden){ const r=document.getElementById('resume'); r&&r.click(); }
  if(G.state.mode!=='play'&&G.state.mode!=='dead'&&!(G.talk&&G.talk.isOpen))G.setMode('play'); }
function calm(){ for(let i=0;i<10&&G.talk&&G.talk.isOpen;i++)G.talk.advance(); if(G.cine&&G.cine.on&&G.cine.skip)G.cine.skip(); play(); }
/** a start point applied without stepping: nothing has polled the packs yet */
function start(id){ god(); G.devtools.start(id); calm(); }
/** frames until the packs have been polled at least twice (a poll every .5 s of the packs' clock) */
function settle(){ for(let i=0;i<40;i++){ calm(); step(1); } calm(); }
const P=()=>G.audio.sfx.packs;
const log=()=>G.audio.sfx.log;
/** the recordings of pack `p` among the log's entries after index k */
const logged=(k,p)=>log().slice(k).filter(s=>G.audio.sfx.packOf(s)===p);
function tp(x,z,yaw){ const y=G.floorAt?G.floorAt(x,z,G.world.height(x,z)+2):G.world.height(x,z); G.player.teleport(x,isFinite(y)?y:G.world.height(x,z),z,yaw||0); }
return {grp,step,calm,start,settle,P,log,logged,tp,keep};
})();
if(G.headless)G.headless.hold=true;
'lib'
"""

failed = set()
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

async def wait_loaded(pg, name, pack, budget=120, needs=()):
    """wait (polling, at least 3 rounds) until `pack` has every stem fetched and decoded; the check's own budget"""
    bad = [n for n in needs if n in failed]
    if bad: skip(name, 'needs ' + ', '.join(bad)); return None
    deadline = time.time() + budget; rounds = 0; r = None
    while True:
        try: r = await asyncio.wait_for(pg.evaluate("(p=>{ const i=G.audio.sfx.packs[p]; return Object.assign({},i); })(%s)" % json.dumps(pack)), 30)
        except Exception as e: r = {'error': str(e)[:200]}
        rounds += 1
        done = isinstance(r, dict) and r.get('state') == 'loaded' and r.get('decoded') == r.get('stems')
        if (done and rounds >= 3) or time.time() > deadline: break
        await pg.wait_for_timeout(500)
    check(name, done, r); return r

def sizes(stems):
    return sum(os.path.getsize(os.path.join(SFX_DIR, s + '.mp3')) for s in stems if os.path.exists(os.path.join(SFX_DIR, s + '.mp3')))

LAUNCH = ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']

async def open_page(b, url, errs, reqs):
    pg = await b.new_page(viewport={'width':960,'height':600})
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('request', lambda r: reqs.append(r.url.split('?')[0]) if '/sfx/' in r.url else None)
    pg.set_default_timeout(240000)
    await pg.goto(url, timeout=180000)
    await pg.wait_for_function("window.G&&G.audio&&G.audio.sfx&&G.flow&&document.getElementById('begin')", timeout=180000)
    return pg

async def main():
    t0 = time.time()
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=LAUNCH)
        errs, reqs = [], []
        try:
            pg = await open_page(b, URL, errs, reqs)
            await suite(pg, reqs)
            await pg.close()
        except Exception as e:
            check('lazyPage', False, {'error': str(e)[:300]})
        check('noPageErrors', not errs, errs[:3])
        errs1, reqs1 = [], []
        try:   # a fresh page: start points applied one after another carry some state over (the boat left at the north cove)
            pg1 = await open_page(b, URL, errs1, reqs1)
            await approach_and_free(pg1)
            await pg1.close()
        except Exception as e:
            check('approachPage', False, {'error': str(e)[:300]})
        check('noPageErrors:approach', not errs1, errs1[:3])
        errs2, reqs2 = [], []
        try:
            sep = '&' if '?' in URL else '?'
            pg2 = await open_page(b, URL + sep + 'sfx=all', errs2, reqs2)
            await eager(pg2, reqs2)
            await pg2.close()
        except Exception as e:
            check('eagerPage', False, {'error': str(e)[:300]})
        check('noPageErrors:eager', not errs2, errs2[:3])
        await b.close()
    print('time %.0f s' % (time.time() - t0))
    print('RESULT: ' + ('ALL PASS' if not failed else 'FAILED ' + ', '.join(sorted(failed))))
    sys.exit(1 if failed else 0)

AREAS = [
    # pack, how in (JS), a name the game plays there and the call it makes
    ('cave', "L.start('cave:mouth')", 'cave_drip', "G.audio.cave.play('cave_drip',G.player.pos)"),
    ('undercroft', "L.start('undercroft')", 'uc_drip', "G.audio.undercroft.play('uc_drip',G.player.pos)"),
    ('temple', "L.start('temple')", 'tp_drip', "G.audio.temple.play('tp_drip',G.player.pos)"),
    ('north', "L.start('north-landing')", 'drowned_groan', "G.audio.sfx.play('drowned_groan',{pos:G.player.pos,ref:5})"),
    ('stag', "L.start('stag'); G.monsters.startStag()", 'stag_hurt', "G.audio.sfx.play('stag_hurt',{pos:G.player.pos,ref:10})"),
    ('finale', "L.start('finale'); G.finaleBoss.start()", 'gloaming_call', "G.audio.sfx.play('gloaming_call',{pos:G.player.pos,ref:10})"),
]

async def suite(pg, reqs):
    # ---------------------------------------------------------------- 1. startup: core only
    await pg.wait_for_timeout(1500)
    deadline = time.time() + 150; info = None; rounds = 0
    while True:   # core fetched (no context yet: decoded later)
        info = await asyncio.wait_for(pg.evaluate("G.audio.sfx.packs.core"), 30); rounds += 1
        if (info['fetched'] + info['failed'] == info['stems'] and rounds >= 3) or time.time() > deadline: break
        await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(1000)   # anything else the page would fetch has had its chance
    stems = await asyncio.wait_for(pg.evaluate("Object.keys(G.audio.sfx.list)"), 30)
    packof = await asyncio.wait_for(pg.evaluate("Object.fromEntries(Object.keys(G.audio.sfx.list).map(s=>[s,G.audio.sfx.packOf(s)]))"), 30)
    asked = [u.rsplit('/', 1)[-1][:-4] for u in reqs if u.endswith('.mp3')]
    other = [s for s in asked if packof.get(s) != 'core']
    core = [s for s in stems if packof[s] == 'core']
    by_pack = {}
    for s in stems: by_pack.setdefault(packof[s], []).append(s)
    check('startup:coreOnly', not other and info['fetched'] == info['stems'] and set(asked) == set(core),
          {'requested': len(asked), 'notCore': other[:8], 'coreStems': len(core), 'coreFetched': info['fetched'], 'coreBytes': info['bytes'],
           'allStems': len(stems), 'allBytes': sizes(stems), 'coreBytesOnDisk': sizes(core),
           'packs': {k: [len(v), sizes(v)] for k, v in by_pack.items()}})

    # ---------------------------------------------------------------- 2. the table
    await run(pg, 'table', 30, """(()=>{ const R=G.audio.sfx.rules, L=Object.keys(G.audio.sfx.list), I=G.audio.sfx.packs, bad=[], none=[], tie=[];
        for(const s of L){ const b=s.replace(/-\\d+$/,''); let best=-1, who=[];
          for(const p in R)for(const r of R[p]){ const hit=r.endsWith('_')?b.startsWith(r):b===r; if(!hit)continue;
            if(r.length>best){ best=r.length; who=[p]; } else if(r.length===best&&who.indexOf(p)<0)who.push(p); }
          if(!who.length)none.push(s); else if(who.length>1)tie.push(s); else if(who[0]!==G.audio.sfx.packOf(s))bad.push(s); }
        const counts={}; for(const s of L){ const p=G.audio.sfx.packOf(s); counts[p]=(counts[p]||0)+1; }
        let sum=0, same=true; for(const p in I){ sum+=I[p].stems; if((counts[p]||0)!==I[p].stems)same=false; }
        return {listed:L.length, sum, same, unmatched:none, ambiguous:tie, mismatched:bad, counts}; })()""",
        lambda r: r['sum'] == r['listed'] and r['same'] and not r['unmatched'] and not r['ambiguous'] and not r['mismatched'])

    # ---------------------------------------------------------------- the game, held
    await asyncio.wait_for(pg.evaluate("document.getElementById('begin').click(); G.audio.unlock&&G.audio.unlock(); 1"), 30)
    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await wait_loaded(pg, 'startup:coreDecoded', 'core', 120)
    await run(pg, 'startup:othersIdle', 30, "(()=>{ const I=G.audio.sfx.packs, o={}; for(const p in I)if(p!=='core')o[p]=I[p].state+'/'+I[p].fetched; return o; })()",
        lambda r: all(v == 'idle/0' for v in r.values()))

    # ---------------------------------------------------------------- 3. each area: fallback first, then wanted, loaded, recorded
    for pack, enter, name, call in AREAS:
        await run(pg, pack + ':fallback', 120, """(()=>{ %s; const i=G.audio.sfx.packs[%s], k=G.audio.sfx.log.length;
              let r, err=null; try{ r=%s; }catch(e){ err=String(e); }
              return {state:i.state, decoded:i.decoded, ret:r&&typeof r==='object'?'handle':r, err, logged:L.logged(k,%s)}; })()"""
            % (enter, json.dumps(pack), call, json.dumps(pack)),
            lambda r: r['state'] == 'idle' and r['decoded'] == 0 and r['err'] is None and not r['logged'] and r['ret'] in (True, None))
        await run(pg, pack + ':wanted', 60, "(()=>{ L.settle(); const i=G.audio.sfx.packs[%s]; return {wanted:i.wanted, why:i.why, state:i.state}; })()" % json.dumps(pack),
            lambda r: r['wanted'] and r['state'] in ('loading', 'loaded'), needs=(pack + ':fallback',))
        await wait_loaded(pg, pack + ':loaded', pack, 120, needs=(pack + ':wanted',))
        await run(pg, pack + ':recorded', 30, """(()=>{ L.calm(); const k=G.audio.sfx.log.length; let r, err=null; try{ r=%s; }catch(e){ err=String(e); }
              const got=G.audio.sfx.log.slice(-1)[0]; return {ret:!!r, err, last:got, pack:got?G.audio.sfx.packOf(got):null, group:got?L.grp(got):null}; })()""" % call,
            lambda r, n=name, p=pack: r['ret'] and r['err'] is None and r['group'] == n and r['pack'] == p, needs=(pack + ':loaded',))
        if pack == 'cave':
            await run(pg, 'brineling:wanted', 30, "(()=>{ const i=G.audio.sfx.packs.brineling; return {wanted:i.wanted, why:i.why, state:i.state}; })()",
                lambda r: r['wanted'] and r['why'] == 'with the cave', needs=('cave:wanted',))
            await wait_loaded(pg, 'brineling:loaded', 'brineling', 120, needs=('brineling:wanted',))
            await run(pg, 'brineling:recorded', 30, """(()=>{ const ok=G.audio.cave.play('brineling_snap',G.player.pos); const got=G.audio.sfx.log.slice(-1)[0];
                  return {ret:ok, last:got, pack:got?G.audio.sfx.packOf(got):null}; })()""",
                lambda r: r['ret'] and r['pack'] == 'brineling' and r['last'].startswith('brineling_snap'), needs=('brineling:loaded',))
        if pack == 'north':
            await run(pg, 'brineling:north', 30, "(()=>{ const i=G.audio.sfx.packs.brineling; return {wanted:i.wanted, why:i.why}; })()",
                lambda r: r['wanted'], needs=('north:wanted',))

async def approach_and_free(pg):
    await asyncio.wait_for(pg.evaluate("document.getElementById('begin').click(); G.audio.unlock&&G.audio.unlock(); 1"), 30)
    await asyncio.wait_for(pg.evaluate(LIB), 30)
    await wait_loaded(pg, 'approach:coreDecoded', 'core', 150)
    # ---------------------------------------------------------------- 4. approach: outside, near the entrance
    APPROACH = [
        # the sand bar at low tide, ~22 m west of the mouth (the way a player walks in)
        # the sand bar at low tide, ~22 m west of the mouth: the way a player walks up to it
        ('cave', "L.start('sandbar'); G.player.teleport(160,G.floorAt(160,56.5,0),56.5,Math.PI/2)", "!G.cave.inside", 'near the mouth'),
        ('undercroft', "L.start('loop'); const d=G.undercroft.door; L.tp(d.x+12,d.z+12,0)", "!G.undercroft.inside", 'near the trapdoor'),
        ('temple', "L.start('loop'); const d=G.temple.door; L.tp(d.x+15,d.z,0)", "!G.temple.inside", 'near the door'),
        ('north', "L.start('north-sail')", "!G.northIsle.inside", ('near the boat', 'crossing')),
        ('stag', "L.start('stag')", "!(G.monsters.boss&&G.monsters.boss.alive)", 'near the arena'),
        ('finale', "L.start('finale')", "!G.finaleBoss.active", 'at the lighthouse'),
    ]
    for pack, place, outside, why in APPROACH:
        whys = why if isinstance(why, tuple) else (why,)
        await run(pg, pack + ':approach', 90, """(()=>{ %s; L.calm(); const out0=%s, p0=G.player.pos.clone(); L.settle(); const i=G.audio.sfx.packs[%s];
              return {outside:out0&&(%s), stayed:+G.player.pos.distanceTo(p0).toFixed(2), wanted:i.wanted, why:i.why, pos:G.player.pos.toArray().map(v=>+v.toFixed(1))}; })()""" % (place, outside, json.dumps(pack), outside),
            lambda r, w=whys: r['outside'] and r['stayed'] < 3 and r['wanted'] and r['why'] in w)

    # ---------------------------------------------------------------- 5. freeing
    # a neutral spot: no pack wanted (searched on a grid on the main island, then checked)
    spot = await run(pg, 'free:neutral', 90, """(()=>{ L.start('loop'); L.settle(); let last=null;
          const C=[[28,9],[0,-40],[40,-60],[-40,-80],[60,-20],[-60,60],[100,-40],[20,40],[-20,-20]];
          for(const [x,z] of C){ L.tp(x,z,0); const I=G.audio.sfx.poll(), w=Object.keys(I).filter(p=>p!=='core'&&I[p].wanted);
            if(!w.length)return {x,z,wanted:w}; last={x,z,w}; }
          return {x:null,last}; })()""", lambda r: r['x'] is not None)
    await run(pg, 'free:noThrash', 120, """(async()=>{ L.start('cave:mouth'); L.settle(); await G.audio.sfx.load('cave'); L.tp(%s,%s,0); L.settle();
          const A=G.audio.sfx, a=A.packs.cave; A.advance(50); const b=A.poll().cave;
          L.start('cave:mouth'); L.settle(); const c=A.packs.cave; L.tp(%s,%s,0); L.settle(); A.advance(60); const d=A.poll().cave;
          return {grace:A.grace, leftWanted:a.wanted, after50:[b.state,b.decoded,b.idleFor], backIn:c.wanted, after60more:[d.state,d.decoded,d.idleFor], stems:d.stems, frees:d.frees}; })()"""
          % ((spot or {}).get('x'), (spot or {}).get('z'), (spot or {}).get('x'), (spot or {}).get('z')),
        lambda r: r['grace'] == 90 and not r['leftWanted'] and r['after50'][0] == 'loaded' and r['after50'][1] == r['stems'] and r['backIn']
                  and r['after60more'][0] == 'loaded' and r['after60more'][1] == r['stems'],
        needs=('free:neutral',))
    await run(pg, 'free:afterGrace', 60, """(()=>{ const A=G.audio.sfx; L.tp(%s,%s,0); L.settle();
          const h=A.play('cave_enter',{gain:.01}); const buf=h&&h.src.buffer; window.__ended=false; if(h)h.src.addEventListener('ended',()=>{ window.__ended=true; });
          A.advance(A.grace+1); const I=A.poll(); const o={};
          for(const p in I)o[p]=[I[p].state,I[p].decoded,I[p].fetched,I[p].bytes];
          const loaded=A.loaded, notCore=loaded.filter(s=>A.packOf(s)!=='core');
          return {packs:o, core:[I.core.state,I.core.decoded,I.core.stems], loaded:loaded.length, notCore:notCore.slice(0,5), playing:!!h, kept:!!(h&&h.src.buffer===buf&&buf&&buf.duration>0), dur:buf?+buf.duration.toFixed(2):0,
            fallback:A.play('cave_enter')===null}; })()""" % ((spot or {}).get('x'), (spot or {}).get('z')),
        lambda r: all(v[0] == 'idle' and v[1] == 0 and v[2] == 0 and v[3] == 0 for k, v in r['packs'].items() if k != 'core')
                  and r['core'][0] == 'loaded' and r['core'][1] == r['core'][2] and r['loaded'] == r['core'][2] and not r['notCore']
                  and r['playing'] and r['kept'] and r['fallback'],
        needs=('free:neutral',))
    # the recording started before the free ends by itself (the audio clock runs on its own; generous budget)
    if 'free:afterGrace' in failed: skip('free:playingEnds', 'needs free:afterGrace')
    else:
        ended = False; deadline = time.time() + 30; rounds = 0
        while True:
            ended = await asyncio.wait_for(pg.evaluate("window.__ended"), 30); rounds += 1
            if (ended and rounds >= 2) or time.time() > deadline: break
            await pg.wait_for_timeout(500)
        check('free:playingEnds', ended, {'ended': ended})
    await run(pg, 'free:reload', 30, "(()=>{ L.start('cave:mouth'); L.settle(); const i=G.audio.sfx.packs.cave; return {wanted:i.wanted, state:i.state, loads:i.loads, frees:i.frees}; })()",
        lambda r: r['wanted'] and r['state'] in ('loading', 'loaded') and r['loads'] >= 2 and r['frees'] >= 1, needs=('free:afterGrace',))
    await wait_loaded(pg, 'free:reloaded', 'cave', 120, needs=('free:reload',))
    await run(pg, 'free:replays', 30, """(()=>{ G.audio.cave.play('cave_drip',G.player.pos); const got=G.audio.sfx.log.slice(-1)[0]; return {last:got, pack:got?G.audio.sfx.packOf(got):null}; })()""",
        lambda r: r['pack'] == 'cave' and r['last'].startswith('cave_drip'), needs=('free:reloaded',))

async def eager(pg, reqs):
    # ---------------------------------------------------------------- 6. ?sfx=all: everything at startup
    deadline = time.time() + 180; rounds = 0; r = None
    while True:
        r = await asyncio.wait_for(pg.evaluate("""(()=>{ const I=G.audio.sfx.packs; let st=0,f=0,x=0; const s={};
              for(const p in I){ st+=I[p].stems; f+=I[p].fetched; x+=I[p].failed; s[p]=I[p].state; } return {eager:G.audio.sfx.eager, stems:st, fetched:f, failed:x, states:s}; })()"""), 30)
        rounds += 1
        if (r['fetched'] + r['failed'] == r['stems'] and rounds >= 3) or time.time() > deadline: break
        await pg.wait_for_timeout(500)
    asked = set(u.rsplit('/', 1)[-1][:-4] for u in reqs if u.endswith('.mp3'))
    r['requested'] = len(asked)
    check('eager:fetched', r['eager'] and r['fetched'] == r['stems'] and len(asked) == r['stems'], r)
    await asyncio.wait_for(pg.evaluate("document.getElementById('begin').click(); G.audio.unlock&&G.audio.unlock(); 1"), 30)
    deadline = time.time() + 180; rounds = 0
    while True:
        d = await asyncio.wait_for(pg.evaluate("({loaded:G.audio.sfx.loaded.length, listed:Object.keys(G.audio.sfx.list).length, states:Object.values(G.audio.sfx.packs).map(i=>i.state)})"), 30)
        rounds += 1
        if (d['loaded'] == d['listed'] and rounds >= 3) or time.time() > deadline: break
        await pg.wait_for_timeout(500)
    check('eager:decoded', d['loaded'] == d['listed'] and all(s == 'loaded' for s in d['states']), d)
    # nothing is ever freed in eager mode
    await run(pg, 'eager:kept', 30, "(()=>{ const A=G.audio.sfx; A.advance(1000); const I=A.poll(); return {states:Object.values(I).map(i=>i.state), pinned:Object.values(I).every(i=>i.pinned), loaded:A.loaded.length}; })()",
        lambda r: all(s == 'loaded' for s in r['states']) and r['pinned'] and r['loaded'] == d['listed'], needs=('eager:decoded',))

asyncio.run(main())
