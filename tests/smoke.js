// Headless smoke test: run the real game code against three.js r147 with the
// renderer, canvas and DOM stubbed. Catches runtime errors in world building,
// asset parsing, the state machine and a full 3-lap race.
// usage: npm run smoke   (needs `npm install` once, for three@0.147.0)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GAME = path.resolve(__dirname, '..');
const THREE_DIR = path.join(GAME, 'node_modules', 'three');

const realTHREE = require(path.join(THREE_DIR, 'build', 'three.cjs'));
const T = Object.assign({}, realTHREE);
global.window = global; global.self = global; global.THREE = T;

// ---- DOM stubs
const painted = []; // first pixel of every putImageData call
const noopCtx = new Proxy({}, {
  get(t, k) {
    if (k === 'measureText') return (s) => ({ width: String(s).length * 12 });
    if (k === 'getImageData') return (x, y, w, h) => { const data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < data.length; i += 4) { data[i] = 200; data[i + 1] = 20; data[i + 2] = 30; data[i + 3] = 255; } return { data, width: w, height: h }; };
    if (k === 'putImageData') return (img) => { painted.push(Array.from(img.data.slice(0, 3))); };
    if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => ({ addColorStop() {} });
    if (k in t) return t[k];
    return () => {};
  },
  set(t, k, v) { t[k] = v; return true; }
});
function el(id) {
  const listeners = {};
  let text = '';
  const e = {
    id, hidden: false, className: '', src: '', width: 300, height: 150, dataset: {}, style: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    listeners,
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); },
    querySelectorAll: () => Array.from({ length: 5 }, () => el('i')),
    append(...kids) { e.children.push(...kids); }, setAttribute() {}, setPointerCapture() {},
    getContext: () => noopCtx
  };
  // Like the DOM: setting text drops the children; reading it includes them.
  Object.defineProperty(e, 'textContent', {
    get: () => text + e.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join(' '),
    set: (v) => { text = String(v); e.children.length = 0; }
  });
  return e;
}
const els = {};
// Same initial visibility as the markup.
for (const id of ['error', 'select', 'hud', 'countdown', 'toast', 'wrong', 'touch', 'pause', 'results']) { els[id] = el(id); els[id].hidden = true; }
const winListeners = {};
global.document = {
  getElementById: (id) => (els[id] = els[id] || el(id)),
  createElement: (tag) => el(tag),
  querySelectorAll: () => [],
  body: el('body'),
  addEventListener() {},
  hidden: false
};
global.addEventListener = (t, f) => { (winListeners[t] = winListeners[t] || []).push(f); };
global.matchMedia = () => ({ matches: false });
global.devicePixelRatio = 1; global.innerWidth = 1280; global.innerHeight = 720;
const store = {};
global.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
global.location = { reload() {} };
let raf = null;
global.requestAnimationFrame = (f) => { raf = f; };
global.createImageBitmap = async () => ({ width: 4, height: 4 });
global.FileReader = class { readAsDataURL() { setTimeout(() => { this.result = 'data:,'; this.onload(); }, 0); } };
// NO_SCENERY=1: the painted pieces are "missing", the game must fall back to its plain props.
const NO_SCENERY = !!process.env.NO_SCENERY;
// NO_FACADES=1: the building fronts are "missing", the city must fall back to its drawn windows.
const NO_FACADES = !!process.env.NO_FACADES;
global.fetch = async (url) => {
  if (NO_SCENERY && url.includes('scn-')) return { ok: false, status: 404 };
  if (NO_FACADES && url.includes('fac-')) return { ok: false, status: 404 };
  const buf = fs.readFileSync(path.join(GAME, url));
  return { ok: true, status: 200, body: null, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
};

// ---- three stubs (no GPU)
T.WebGLRenderer = class {
  constructor() { this.capabilities = { getMaxAnisotropy: () => 8, isWebGL2: true }; this.rendered = 0; }
  setPixelRatio() {} setSize() {} getPixelRatio() { return 1; }
  render(scene, camera) { this.rendered++; scene.updateMatrixWorld(); camera.updateMatrixWorld(); }
};
T.PMREMGenerator = class { fromScene() { return { texture: new realTHREE.Texture() }; } dispose() {} };
T.Clock = class { getDelta() { return 1 / 60; } };
for (const f of ['loaders/GLTFLoader.js']) vm.runInThisContext(fs.readFileSync(path.join(THREE_DIR, 'examples', 'js', f), 'utf8'), { filename: f });

vm.runInThisContext(fs.readFileSync(path.join(GAME, 'src', 'sim.js'), 'utf8'), { filename: 'sim.js' });
global.RoadRedSim = global.RoadRedSim || module.exports;
vm.runInThisContext(fs.readFileSync(path.join(GAME, 'src', 'game.js'), 'utf8'), { filename: 'game.js' });

const S = global.RoadRedSim;
const G = global.__roadred;
const key = (type, code) => (winListeners[type] || []).forEach((f) => f({ code, repeat: false, preventDefault() {} }));
const frame = (n = 1) => { for (let i = 0; i < n; i++) { const f = raf; raf = null; f(); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } else console.log('ok  ', m); };
// Depth-first search through the stub DOM built by the game.
const findEl = (root, test) => { for (const c of root.children || []) { if (typeof c !== 'object') continue; if (test(c)) return c; const d = findEl(c, test); if (d) return d; } return null; };
const click = (e) => e.listeners.click.forEach((f) => f({}));

(async () => {
  for (let i = 0; i < 100 && document.body.dataset.state !== 'select'; i++) { await sleep(50); if (raf) frame(); }
  assert(!els.error || els.error.hidden !== false || !els.errorMsg.textContent.includes('ไม่สำเร็จ'), 'no load error: ' + (els.errorMsg && els.errorMsg.textContent));
  assert(document.body.dataset.state === 'select', 'reaches driver select after loading assets');
  frame(120);

  // Painted scenery: every piece listed in the game was cut by tools/build_scenery.py and loaded.
  const cut = fs.readdirSync(path.join(GAME, 'assets')).filter((f) => /^scn-.*\.jpg$/.test(f) && !f.endsWith('-a.jpg')).map((f) => f.slice(4, -4)).sort();
  if (NO_SCENERY) assert(G.scenery.length === 0, 'runs without the painted scenery (plain props instead)');
  else assert(cut.length >= 19 && cut.join() === [...G.scenery].sort().join(), `painted scenery loaded: ${G.scenery.length} pieces (${cut.length} cut on disk)`);
  // Building fronts: every pair made by tools/build_facades.py loaded, or none (all-or-nothing fallback).
  const fronts = fs.readdirSync(path.join(GAME, 'assets')).filter((f) => /^fac-.*\.jpg$/.test(f) && !f.endsWith('-e.jpg')).map((f) => f.slice(4, -4)).sort();
  if (NO_FACADES) assert(G.facades.length === 0, 'runs without the building fronts (drawn windows instead)');
  else assert(fronts.length === 9 && fronts.join() === [...G.facades].sort().join(), `building fronts loaded: ${G.facades.join(', ')}`);

  // Count what was built.
  let meshes = 0, tris = 0, nan = 0, skinned = 0, carBodies = 0;
  const scene = findScene();
  scene.traverse((o) => {
    if (o.isSkinnedMesh) skinned++;
    if (!o.isMesh && !o.isInstancedMesh) return;
    meshes++;
    const g = o.geometry, p = g.attributes.position;
    const n = (g.index ? g.index.count : p.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    tris += n;
    if (!o.isSkinnedMesh && !o.isInstancedMesh && n > 20000) carBodies++;
    for (let i = 0; i < p.array.length; i += 97) if (!Number.isFinite(p.array[i])) nan++;
  });
  console.log(`     scene: ${meshes} meshes, ~${Math.round(tris / 1000)}k triangles, ${skinned} skinned`);
  assert(nan === 0, 'no NaN vertices');
  assert(skinned === 2, 'both drivers loaded as skinned meshes');
  let rivals = G.field.entries.filter((e) => !e.isPlayer);
  assert(rivals.length === 3 && carBodies === 4, `player car plus ${rivals.length} rival cars in the scene (${carBodies} car bodies)`);
  assert(painted.length === 3 && painted[0][2] > painted[0][0] && painted[2][1] > painted[2][0], `rival paint recoloured from crimson: ${JSON.stringify(painted)}`);
  assert(els.rivalInfo.textContent.includes('เมฆ') && els.rivalInfo.textContent.includes('มรกต'), 'driver select names the rivals: ' + els.rivalInfo.textContent);
  assert(G.field.player.place === 4 && G.car === G.field.player.car, 'player starts last on the grid');

  // Garage: buy parts and looks with the starting money, then race with them.
  const money0 = G.garage.money;
  assert(money0 === S.START_MONEY && els.selMoney.textContent === '฿' + S.START_MONEY, 'a new player starts with ' + els.selMoney.textContent);
  click(els.garageBtn);
  assert(G.state === 'garage' && els.garage.hidden === false && els.select.hidden === true, 'garage button opens the garage in place of the driver panel');
  assert(els.gParts.children.length === 5 && els.gStats.children.length === 18, 'five parts (with the LSD) and six figures listed');
  click(findEl(els.gParts, (e) => e.dataset && e.dataset.part === 'brakes'));
  assert(G.garage.parts.brakes === 1 && G.garage.money === money0 - S.PARTS.brakes.cost[0], `brakes step 1 bought for ฿${S.PARTS.brakes.cost[0]} (left ${els.gMoney.textContent})`);
  click(findEl(els.gParts, (e) => e.dataset && e.dataset.part === 'brakes'));
  assert(G.garage.parts.brakes === 1, 'cannot buy step 2 without the money');
  G.garage.money += 4000; // as if after a few races
  click(findEl(els.gParts, (e) => e.dataset && e.dataset.part === 'nitro'));
  assert(G.garage.parts.nitro === 1 && els.nitroPad.hidden === false && els.nosBox.hidden === false, 'nitro kit bought: N2O button and gauge appear');
  click(els.gTabLooks);
  assert(els.gLooks.hidden === false && els.gPower.hidden === true && els.gLooks.children.length === 4, 'looks tab: paint, finish, underglow, trail');
  const stockMap = G.playerMap, paintedBefore = painted.length;
  const sw = (kind, id) => findEl(els.gLooks, (e) => e.dataset && e.dataset.kind === kind && e.dataset.id === id);
  let m = G.garage.money;
  click(sw('paint', 'purple'));
  assert(G.trial && G.trial.id === 'purple' && G.garage.money === m && els.gBuy.hidden === false && G.playerMap !== stockMap, 'trying purple paint: shown on the car, not paid for, buy bar up');
  click(els.gTabPower); click(els.gTabLooks);
  assert(!G.trial && G.playerMap === stockMap, 'leaving the looks tab takes the try-on off');
  click(sw('paint', 'purple')); click(els.gBuyBtn);
  assert(G.garage.look.paint === 'purple' && G.garage.money === m - 250 && !G.trial && els.gBuy.hidden === true, 'bought purple paint for ฿250');
  for (const [kind, id] of [['finish', 'chrome'], ['glow', 'ice'], ['trail', 'gold']]) { click(sw(kind, id)); click(els.gBuyBtn); }
  assert(G.garage.look.finish === 'chrome' && G.garage.look.glow === 'ice' && G.garage.look.trail === 'gold', 'chrome finish, ice underglow and gold trail bought');
  assert(painted.length === paintedBefore + 2, `paint and finish textures made for the player car (${painted.length - paintedBefore})`);
  click(sw('paint', 'crimson'));
  assert(G.garage.look.paint === 'crimson' && G.playerMap === stockMap && G.garage.owned.paint.includes('purple'), 'owned colours swap back and forth for free');
  click(sw('paint', 'purple'));
  m = G.garage.money;
  click(sw('paint', 'gold')); G.garage.money = 10; click(els.gBuyBtn);
  assert(G.garage.look.paint === 'purple' && !G.garage.owned.paint.includes('gold'), 'cannot buy a colour without the money');
  G.garage.money = m;
  const kept = S.loadGarage(JSON.parse(store['roadred.garage']));
  assert(kept.parts.nitro === 1 && kept.look.trail === 'gold' && kept.owned.paint.includes('purple'), 'garage saved to localStorage');
  key('keydown', 'Escape');
  assert(G.state === 'select' && !G.trial && G.garage.look.paint === 'purple', 'Escape leaves the garage, the try-on goes, the bought paint stays');
  frame(30);

  // Start: click the button, run the countdown.
  els.startBtn.listeners.click[0]();
  assert(G.car.spec && G.car.spec.nitroTime > 0 && G.car.spec.brake > S.CAR.brake && G.field.entries.every((e) => e.isPlayer || !e.car.spec), 'the race uses the tuned car; rivals drive stock');
  assert(G.state === 'countdown', 'start button begins the countdown');
  rivals = G.field.entries.filter((e) => !e.isPlayer); // the start builds a fresh grid
  frame(60 * 2);
  assert(rivals.every((e) => Math.abs(e.car.speed) < 0.01), 'rivals wait on the grid during the countdown');
  frame(60 * 3);
  assert(G.state === 'race', 'lights go out and the race starts');

  // Controls.
  key('keydown', 'ArrowUp'); frame(120);
  key('keydown', 'ShiftLeft'); frame(1);
  assert(G.car.boosting, 'Shift lights the nitro');
  frame(59); key('keyup', 'ShiftLeft');
  assert(G.car.nitro < 0.7 && !G.car.boosting || G.car.nitro < 0.7, `nitro tank drains (${(G.car.nitro * 100).toFixed(0)}% left)`);
  key('keyup', 'ArrowUp');
  assert(G.car.speed > 20, `Up accelerates (${(G.car.speed * 3.6).toFixed(0)} km/h after 3 s)`);
  assert(rivals.every((e) => e.car.speed > 15 && e.race.dist > 0), 'rivals race away from the line: ' + rivals.map((e) => `${e.id} ${(e.car.speed * 3.6).toFixed(0)} km/h`).join(', '));
  assert(/^[1-4]$/.test(els.pos.textContent), 'HUD shows the position: ' + els.pos.textContent + els.posOf.textContent);
  const h0 = G.car.h;
  key('keydown', 'ArrowLeft'); frame(20); key('keyup', 'ArrowLeft');
  assert(G.car.h > h0, 'Left steers left');
  key('keydown', 'ArrowRight'); frame(40); key('keyup', 'ArrowRight');
  assert(G.car.h < h0 + 0.2, 'Right steers right');
  // Drift: Space while steering at speed.
  key('keydown', 'ArrowUp'); frame(60);
  const v0 = G.car.speed;
  key('keydown', 'ArrowLeft'); key('keydown', 'Space'); frame(10); key('keyup', 'Space');
  assert(G.car.drifting && G.car.driftAngle > 0, `Space while steering at ${(v0 * 3.6).toFixed(0)} km/h starts a drift`);
  frame(20);
  assert(els.drift.hidden === false && Number(els.driftPts.textContent.replace(/,/g, '')) > 0, 'drift score counts up on the HUD: ' + els.driftPts.textContent);
  key('keyup', 'ArrowLeft'); key('keydown', 'ArrowRight');
  for (let i = 0; i < 120 && G.car.drifting; i++) frame();
  key('keyup', 'ArrowRight'); key('keyup', 'ArrowUp');
  assert(!G.car.drifting, 'counter-steer ends the drift');
  frame(100);
  assert((G.car.driftBank > 0 && els.driftTotal.textContent.includes('รวม')) || els.driftLabel.textContent === 'ชนกำแพง', `the drift banks (${G.car.driftBank} points) or is lost to a wall: "${els.driftLabel.textContent} ${els.driftPts.textContent}"`);
  const bank = G.car.driftBank;
  key('keydown', 'KeyR'); frame(5);
  assert(G.car.speed === 0 && Math.abs(G.car.offset) < 0.5 && G.car.driftBank === bank, 'R puts the car back in its lane and keeps the banked drift points');
  key('keydown', 'ArrowUp'); frame(90); key('keyup', 'ArrowUp');
  key('keydown', 'ArrowLeft'); key('keydown', 'Space'); frame(15);
  assert(!G.car.drifting && G.car.braking, `Space while steering but off the throttle is a plain brake (${(G.car.speed * 3.6).toFixed(0)} km/h)`);
  key('keyup', 'ArrowLeft'); frame(225); key('keyup', 'Space');
  assert(Math.abs(G.car.speed) < 0.1, 'Space brakes to a stop');
  key('keydown', 'ArrowDown'); frame(120); key('keyup', 'ArrowDown');
  assert(G.car.speed < -3, `Down reverses (${G.car.speed.toFixed(1)} m/s)`);
  key('keydown', 'KeyC'); key('keydown', 'KeyC'); key('keydown', 'KeyC');
  key('keydown', 'KeyP'); assert(G.state === 'paused', 'P pauses'); frame(10);
  key('keydown', 'KeyP'); assert(G.state === 'race', 'P resumes');
  key('keydown', 'KeyR'); frame(5);

  // Autopilot via the same key events, to the finish.
  const track = G.track;
  let frames = 0;
  const set = (code, on) => key(on ? 'keydown' : 'keyup', code);
  while (G.state === 'race' && frames < 60 * 400) {
    const car = G.car, v = Math.max(car.speed, 0);
    const aim = S.pointAt(track, car.s + 10 + v * 0.55);
    let d = Math.atan2(aim.x - car.x, aim.z - car.z) - car.h;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    let target = S.CAR.maxSpeed;
    for (let ds = 0; ds < 40 + v * 2.2; ds += 4) {
      const i = Math.floor(((car.s + ds) % track.length) / track.step) % track.count;
      const k = Math.abs(track.curv[i]);
      if (k > 1e-4) target = Math.min(target, Math.sqrt((0.6 * S.CAR.grip) / k) + ds * 0.3);
    }
    set('ArrowLeft', d > 0.04); set('ArrowRight', d < -0.04);
    set('ArrowUp', v < target - 1); set('Space', v > target + 4);
    frame(); frames++;
  }
  ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space'].forEach((c) => set(c, false));
  assert(G.state === 'finish', `keyboard autopilot finishes 3 laps (${(frames / 60).toFixed(0)} s, laps ${G.race.lapTimes.map(S.formatTime).join(' / ')})`);
  frame(60 * 8);
  assert(els.results.hidden === false, 'results sheet shown after the car stops');
  assert(els.resTotal.textContent.includes(':'), 'total time shown: ' + els.resTotal.textContent);
  const won = S.prizeFor(G.field.player.place, 'normal', false, G.car.driftBank).total;
  assert(G.car.driftBank < 1000, `the braking autopilot does not drift by accident (${G.car.driftBank} points, all from the drift check)`);
  assert(G.garage.money === m + won && els.resPrize.textContent === '+฿' + won.toLocaleString('en-US'), `prize money paid for P${G.field.player.place}: ${els.resPrize.textContent} (${els.resPrizeNote.textContent})`);
  frame(60 * 2);
  assert(G.garage.money === m + won, 'paid once');
  const rows = () => els.resOrder.children.map((li) => li.textContent.replace(/\s+/g, ' ').trim());
  const place = G.field.player.place;
  assert(els.resOrder.children.length === 4, 'finishing order lists all four cars: ' + rows().join(' | '));
  assert(place >= 1 && place <= 4 && els.resTitle.textContent.length > 0, `player classified P${place}: "${els.resTitle.textContent}"`);
  assert(els.resOrder.children[place - 1].className === 'me', 'player row is highlighted');
  frame(60 * 90);
  assert(rivals.every((e) => e.race.finished) && !rows().join().includes('ยังวิ่งอยู่'), 'order fills in as rivals finish: ' + rows().join(' | '));
  assert(G.field.player.place === place, 'player keeps the classified place');
  assert(rivals.every((e) => Math.abs(e.car.speed) < 0.3), 'rivals pull up after the flag');
  const dPlayer = rivals.map((e) => Math.hypot(e.car.x - G.car.x, e.car.z - G.car.z));
  assert(Math.min(...dPlayer) > 6, `nobody parked on top of the player (nearest ${Math.min(...dPlayer).toFixed(0)} m)`);
  els.againBtn.listeners.click[0]();
  assert(G.state === 'countdown', '"race again" restarts');
  assert(G.field.player.place === 4 && G.field.entries.every((e) => !e.race.finished), 'new grid for the rematch');
  frame(60 * 5);
  els.pauseBtn.listeners.click[0]();
  els.quitBtn.listeners.click[0]();
  assert(G.state === 'select', 'quit returns to driver select');
  frame(60);

  // Difficulty: three choices on the select screen; the next grid uses the chosen one.
  const lv = els.levels.children;
  assert(lv.length === 3 && lv.map((b) => b.textContent).join('/') === 'ง่าย/ปานกลาง/ยาก', 'difficulty picker offers: ' + lv.map((b) => b.textContent).join(' / '));
  assert(G.level === 'normal' && G.field.level === 'normal', 'medium is the default');
  const gripOf = () => G.field.entries.filter((e) => !e.isPlayer).map((e) => +e.ai.grip.toFixed(2)).join(',');
  const normalGrip = gripOf();
  lv[2].listeners.click[0]();
  assert(G.level === 'hard' && els.levelNote.textContent.length > 0, 'picking "ยาก" selects hard: ' + els.levelNote.textContent);
  els.startBtn.listeners.click[0]();
  assert(G.field.level === 'hard' && gripOf() !== normalGrip, `hard grid built with faster rivals (grip ${normalGrip} → ${gripOf()})`);
  frame(60 * 5);
  key('keydown', 'KeyP'); els.quitBtn.listeners.click[0]();
  lv[0].listeners.click[0]();
  els.startBtn.listeners.click[0]();
  assert(G.field.level === 'easy', `easy grid built with slower rivals (grip ${gripOf()})`);
  key('keydown', 'KeyP'); els.quitBtn.listeners.click[0]();
  lv[1].listeners.click[0]();
  console.log('SMOKE OK');
  process.exit(0);
})().catch((e) => { console.error('FAIL (exception):', e); process.exit(1); });

function findScene() {
  // The game keeps its scene private; grab it through the renderer stub's last render call.
  let found = null;
  const orig = T.WebGLRenderer.prototype.render;
  T.WebGLRenderer.prototype.render = function (scene, camera) { found = scene; return orig.call(this, scene, camera); };
  frame();
  T.WebGLRenderer.prototype.render = orig;
  return found;
}
