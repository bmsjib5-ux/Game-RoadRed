// Visual check: open the local build (index.html) in headless Edge over the
// DevTools protocol, drive the game through its debug handle (window.__roadred),
// and save screenshots.
// usage: node tests/shots.js <out-dir> [all|select|layout|ai|scenery|garage]
// env:   W, H (viewport), MOBILE=1 (phone emulation with touch), EDGE (browser path),
//        STOPS=0.2,0.64 and WAIT=ms (scenery plan: where to stop, how long to let the district label fade)
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const OUT = process.argv[2];
const PLAN = process.argv[3] || 'all';
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9337;
const URL = require('url').pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(require('os').tmpdir(), 'roadred-edge-profile')}`,
  '--allow-file-access-from-files', `--window-size=${W},${H}`, '--enable-gpu', '--ignore-gpu-blocklist', '--no-first-run', '--disable-extensions', '--mute-audio', '--hide-scrollbars', URL
], { stdio: 'ignore' });

const getJSON = (u) => new Promise((res, rej) => http.get(u, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej));

(async () => {
  let target = null;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500);
    try { target = (await getJSON(`http://127.0.0.1:${PORT}/json`)).find((t) => t.type === 'page' && t.url.startsWith('file:')); } catch (e) { /* not up yet */ }
  }
  if (!target) throw new Error('no page target');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) logs.push(msg.params.type + ': ' + msg.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 400));
    else if (msg.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text).slice(0, 600));
    else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') logs.push('log: ' + msg.params.entry.text.slice(0, 300) + ' ' + (msg.params.entry.url || ''));
  };
  const send = (method, params = {}) => new Promise((res) => { const k = ++id; pending.set(k, res); ws.send(JSON.stringify({ id: k, method, params })); });
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.result?.value; };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(OUT, name + '.jpg'), Buffer.from(r.result.data, 'base64'));
    console.log('shot', name);
  };
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: process.env.MOBILE ? 2 : 1, mobile: !!process.env.MOBILE });
  if (process.env.MOBILE) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await ev('try{localStorage.clear()}catch(e){}'); // no best lap left over from an earlier run
  await send('Page.reload');

  let st = '';
  for (let i = 0; i < 120; i++) {
    await sleep(1000);
    st = await ev('document.body.dataset.state || (document.getElementById("error").hidden ? "loading" : "error: " + document.getElementById("errorMsg").textContent)');
    if (st !== 'loading') break;
  }
  console.log('state after load:', st);
  const tp = (f) => ev(`(()=>{const G=__roadred,S=RoadRedSim;Object.assign(G.car,S.createCar(G.track,${f}*G.track.length));G.snap();return G.car.s})()`);
  const hold = (k, on) => ev(`__roadred.input.${k}=${on}`);

  if (st === 'select') {
    await sleep(2500); await shot('01-select');
    if (PLAN === 'layout') {
      console.log('touch class:', await ev('document.body.classList.contains("touch")'), 'scrollW', await ev('document.documentElement.scrollWidth'), 'innerW', await ev('innerWidth'));
      await ev('document.getElementById("startBtn").click()');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      await hold('up', true); await sleep(4000); await shot('02-race'); await hold('up', false);
      await ev('document.getElementById("pauseBtn").click()'); await sleep(500); await shot('03-pause');
    }
    if (PLAN === 'all') {
      await ev('document.querySelectorAll("#drivers .card")[1].click()'); await sleep(2500); await shot('02-select-female');
      await ev('document.getElementById("startBtn").click()'); await sleep(2000); await shot('03-countdown');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      await hold('up', true); await sleep(3500); await shot('04-race-start'); await hold('up', false);
      const stops = [['05-palace', 0.24], ['06-chinatown', 0.40], ['07-chinatown-s', 0.455], ['08-river', 0.575], ['09-express', 0.72], ['10-park', 0.84], ['11-sukhumvit', 0.915], ['12-finish-straight', 0.985]];
      for (const [name, f] of stops) { await tp(f); await sleep(400); await tp(f); await sleep(700); await shot(name); }
      await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC"}))'); await tp(0.3); await sleep(900); await shot('13-far-cam');
      await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC"}))'); await tp(0.3); await sleep(900); await shot('14-hood-cam');
      console.log('fps probe:', await ev('new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++;performance.now()-t<2000?requestAnimationFrame(f):r((n/2).toFixed(1))};requestAnimationFrame(f)})'));
    }
    if (PLAN === 'scenery') {
      // A lap in stills: every painted view and sign, from where a driver meets it. STOPS=0.1,0.25 picks spots.
      console.log('scenery pieces:', await ev('__roadred.scenery.join(" ")'));
      await ev('document.getElementById("startBtn").click()');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      const stops = process.env.STOPS ? process.env.STOPS.split(',').map(Number)
        : [0.02, 0.1, 0.18, 0.215, 0.25, 0.29, 0.325, 0.345, 0.39, 0.43, 0.49, 0.535, 0.585, 0.62, 0.66, 0.7, 0.75, 0.79, 0.84, 0.88, 0.92, 0.955];
      for (const f of stops) { await tp(f); await sleep(400); await tp(f); await sleep(+(process.env.WAIT || 700)); await shot('s' + f.toFixed(3).slice(2)); }
    }
    if (PLAN === 'garage') {
      // The garage with test money: parts, looks tried on and bought, the car from several sides, then a race on nitro.
      const q = (sel) => `document.querySelector('${sel}')`;
      const view = async (yaw, name, wait = 2600) => { await ev(`__roadred.view(${yaw})`); await sleep(wait); await shot(name); };
      await ev('__roadred.garage.money = 20000');
      await ev(q('#garageBtn') + '.click()'); await sleep(2600); await shot('g01-power');
      for (const p of ['engine', 'engine', 'tires', 'brakes', 'nitro', 'nitro']) await ev(q(`[data-part="${p}"]`) + '.click()');
      await sleep(300); await shot('g02-power-bought');
      await ev(q('#gTabLooks') + '.click()');
      await ev(q('[data-kind="paint"][data-id="purple"]') + '.click()'); await view(0.8, 'g03-try-purple');
      const looks = (process.env.LOOKS || 'paint:orange,finish:gloss|paint:pink,finish:metal|paint:cyan,finish:matte|paint:white,finish:gloss|paint:black,finish:chrome|paint:gold,finish:metal|paint:purple,finish:chrome').split('|');
      for (const set of looks) {
        for (const kv of set.split(',')) { const [k, id] = kv.split(':'); await ev(`(()=>{const G=__roadred;G.garage.owned.${k}.includes('${id}')||G.garage.owned.${k}.push('${id}');${q(`[data-kind="${k}"][data-id="${id}"]`)}.click()})()`); }
        await view(0.8, 'g04-' + set.replace(/[^a-z]+/g, '-'), 1400);
      }
      await ev(q('[data-kind="glow"][data-id="ice"]') + '.click()'); await ev(q('#gBuyBtn') + '.click()');
      await ev(q('[data-kind="trail"][data-id="gold"]') + '.click()'); await ev(q('#gBuyBtn') + '.click()');
      await view(2.5, 'g05-rear-glow-trail');
      await view(Math.PI, 'g06-straight-behind');
      await view(1.57, 'g07-side');
      console.log('garage:', await ev('JSON.stringify(__roadred.garage)'));
      await ev(q('#gDone') + '.click()'); await sleep(1500); await shot('g08-select');
      await ev(q('#startBtn') + '.click()');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      await hold('up', true); await sleep(3500); await hold('nitro', true); await sleep(900); await shot('g09-nitro'); await hold('nitro', false);
      await sleep(2500); await shot('g10-trail-speed');
      console.log('car:', await ev('JSON.stringify({kmh:Math.round(__roadred.car.speed*3.6),nitro:+__roadred.car.nitro.toFixed(2)})'));
      await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC"}))'); await hold('nitro', true); await sleep(700); await shot('g11-nitro-far'); await hold('nitro', false); await hold('up', false);
      console.log('fps probe:', await ev('new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++;performance.now()-t<2000?requestAnimationFrame(f):r((n/2).toFixed(1))};requestAnimationFrame(f)})'));
    }
    if (PLAN === 'drift') {
      // LSD in the garage, then a slide through the sharp right-hander in Yaowarat (about 900 m in): smoke, skid marks, score.
      const q = (sel) => `document.querySelector('${sel}')`;
      await ev('__roadred.garage.money = 20000');
      await ev(q('#garageBtn') + '.click()'); await sleep(1500);
      for (let i = 0; i < 3; i++) await ev(q('[data-part="diff"]') + '.click()');
      await ev(q('[data-part="nitro"]') + '.click()');
      await sleep(1200); await shot('d01-garage-lsd');
      await ev(q('#gDone') + '.click()'); await sleep(800);
      await ev(q('#startBtn') + '.click()');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      const at = +(process.env.AT || 840), v = +(process.env.V || 25);
      await ev(`(()=>{const G=__roadred,S=RoadRedSim;Object.assign(G.car,S.createCar(G.track,${at}),{spec:G.car.spec,nitro:0.3});G.car.vx=Math.sin(G.car.h)*${v};G.car.vz=Math.cos(G.car.h)*${v};G.snap();})()`);
      // On a phone, use the on-screen pads the way a thumb would: the gas pedal is let go to tap the brake.
      const pad = (k, down, id) => ev(`document.querySelector('[data-key="${k}"]').dispatchEvent(new PointerEvent('${down ? 'pointerdown' : 'pointerup'}',{pointerId:${id},bubbles:true,cancelable:true}))`);
      if (process.env.MOBILE) {
        await pad('up', true, 1); await sleep(+(process.env.LEAD || 900));
        await pad('right', true, 2); await pad('up', false, 1); await sleep(90); await pad('brake', true, 3); await sleep(160); await pad('brake', false, 3); await pad('up', true, 4);
        console.log('touch drift started:', await ev('__roadred.car.drifting'));
      } else {
        await hold('up', true); await sleep(+(process.env.LEAD || 900));
        await hold('right', true); await hold('brake', true); await sleep(160); await hold('brake', false);
      }
      await sleep(450); await shot('d02-drift-in');
      console.log('drift:', await ev('JSON.stringify({on:__roadred.car.drifting,deg:Math.round(__roadred.car.driftAngle*57.3),kmh:Math.round(Math.hypot(__roadred.car.vx,__roadred.car.vz)*3.6),chain:Math.round(__roadred.car.driftChain),nitro:+__roadred.car.nitro.toFixed(2)})'));
      if (process.env.MOBILE) await pad('right', false, 2);
      await hold('right', false); await sleep(500); await shot('d03-drift-hold');
      console.log('drift:', await ev('JSON.stringify({on:__roadred.car.drifting,deg:Math.round(__roadred.car.driftAngle*57.3),chain:Math.round(__roadred.car.driftChain),hit:__roadred.car.hit})'));
      await hold('left', true); await sleep(700); await hold('left', false); await sleep(600); await shot('d04-after');
      await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC"}))'); await sleep(900); await shot('d05-far-cam-marks');
      await hold('up', false);
      console.log('after:', await ev('JSON.stringify({bank:__roadred.car.driftBank,chain:Math.round(__roadred.car.driftChain),label:document.getElementById("driftLabel").textContent})'));
      console.log('fps probe:', await ev('new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++;performance.now()-t<2000?requestAnimationFrame(f):r((n/2).toFixed(1))};requestAnimationFrame(f)})'));
    }
    if (PLAN === 'ai') {
      // Put every car at `back` metres before the line (or after it, if negative), rolling at `speed` m/s.
      const place = (spots, speed, lastLap) => ev(`(()=>{const G=__roadred,S=RoadRedSim,L=G.track.length,spots=${JSON.stringify(spots)};
        G.field.entries.forEach((e,k)=>{const [back,off]=spots[k];Object.assign(e.car,S.createCar(G.track,(L-back)%L,off));
          e.car.vx=Math.sin(e.car.h)*${speed};e.car.vz=Math.cos(e.car.h)*${speed};e.car.speed=${speed};if(e.ai)e.ai.laneNow=off;
          if(${lastLap}){Object.assign(e.race,{lap:3,cps:7,lastS:null,time:131,lapStart:88,lapTimes:[45.2,43.1],best:43.1,dist:3*L-back});}
          else e.race.dist=e.race.dist-((e.race.dist%L)+L)%L+(L-back)%L;});
        G.snap();})()`);
      await ev('document.getElementById("startBtn").click()'); await sleep(1900); await shot('02-grid');
      for (let i = 0; i < 40 && (await ev('__roadred.state')) !== 'race'; i++) await sleep(500);
      await hold('up', true); await sleep(2600); await shot('03-launch');
      await place([[-80, 2.5], [-66, -2.5], [-54, 1], [-40, -1]], 45, false); await sleep(1300); await shot('04-pack');
      await ev('window.dispatchEvent(new KeyboardEvent("keydown",{code:"KeyC"}))'); await sleep(700); await shot('05-pack-far-cam');
      console.log('fps while racing:', await ev('new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++;performance.now()-t<2000?requestAnimationFrame(f):r((n/2).toFixed(1))};requestAnimationFrame(f)})'));
      await place([[40, 3], [150, -3], [330, 3], [120, -1]], 30, true);
      for (let i = 0; i < 80 && (await ev('document.getElementById("results").hidden')); i++) await sleep(500);
      await hold('up', false); await sleep(900); await shot('06-results');
      console.log('order:', await ev('[...document.querySelectorAll("#resOrder li")].map(l=>l.textContent).join(" | ")'), '| title:', await ev('document.getElementById("resTitle").textContent'));
      await sleep(10000); await shot('07-results-final');
      console.log('order:', await ev('[...document.querySelectorAll("#resOrder li")].map(l=>l.textContent).join(" | ")'));
      console.log('fps probe:', await ev('new Promise(r=>{let n=0;const t=performance.now();const f=()=>{n++;performance.now()-t<2000?requestAnimationFrame(f):r((n/2).toFixed(1))};requestAnimationFrame(f)})'));
    }
  } else await shot('00-failed');
  console.log(logs.length ? 'console:\n' + [...new Set(logs)].slice(0, 25).join('\n') : 'console: clean');
  ws.close();
})().catch((e) => console.error('shots failed:', e.message)).finally(() => { edge.kill(); setTimeout(() => process.exit(0), 300); });
