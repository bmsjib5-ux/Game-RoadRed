/* RoadRed — 3D street racing on a stylised Bangkok circuit.
   three.js r147 (UMD globals). Simulation lives in sim.js (window.RoadRedSim). */
(function () {
  'use strict';
  const S = window.RoadRedSim;
  const T = window.THREE;
  const ASSET = 'assets/';
  const LAPS = 3;
  const DRIVERS = [
    { id: 'male', name: 'ไท', tag: 'RoadRed #07', note: 'เบรกลึก เข้าโค้งเยาวราชได้ไว', glb: 'driver-male', portrait: 'portrait-male.jpg', card: 'card-male.jpg' },
    { id: 'female', name: 'ดาว', tag: 'RoadRed #07', note: 'เร็วสุดบนทางด่วน คุมรถนิ่ง', glb: 'driver-female', portrait: 'portrait-female.jpg', card: 'card-female.jpg' }
  ];
  // Rival paint: the hue the crimson body colour is rotated to, a brightness gain, and the HUD colour.
  const PAINT = {
    mek: { hue: 215, gain: 1.15, css: '#4d8dff' },
    tawan: { hue: 46, gain: 1.45, css: '#ffc93a' },
    morakot: { hue: 150, gain: 1.1, css: '#35d688' }
  };
  // Where the GT07's exhausts and tail lights sit on the body (car space: +z forward, model scaled to 4.6 m long).
  const EXHAUST = { x: 0.36, y: 0.42, z: -2.22 };
  const TAIL = [new T.Vector3(0.62, 0.78, -2.16), new T.Vector3(-0.62, 0.78, -2.16)];
  const TRAIL_N = 28; // points per light trail
  const ASSET_BYTES = 10165281 + 2134992 + 3493295; // approximate, for the progress bar when Content-Length is missing
  // Scenery cut out of the Bangkok concept paintings (tools/build_scenery.py):
  // name -> [width / height of the piece, 1 if it comes with an alpha mask].
  const SCENERY = {
    monument: [1536 / 560, 1], river: [1792 / 724, 1], silom: [1792 / 558, 1], lumpini: [1344 / 730, 1], yaowarat: [1344 / 805, 1],
    'palace-roofs': [1172 / 676, 1], 'palace-wall': [573 / 246, 1], gantry: [1536 / 152, 0],
    'sign-yaowarat': [1024 / 400, 0], 'sign-hangthong': [512 / 224, 0], 'sign-thongkham': [512 / 152, 0],
    'neon-diamond': [176 / 576, 0], 'neon-clover': [192 / 484, 0], 'neon-lattice': [512 / 160, 0],
    skywalk: [1024 / 262, 0], 'led-sale': [512 / 496, 0], 'sign-massage': [768 / 200, 0], 'road-signs': [1280 / 187, 0], glass: [24 / 28, 0]
  };
  const scn = {}; // pieces that loaded: name -> { map, alpha, aspect }; a missing piece falls back to the plain 3D prop
  // Building fronts photographed-style by Higgsfield and made to repeat (tools/build_facades.py).
  // tile: metres one repeat covers (across, up); floors: storeys in one repeat; phase: where a floor
  // line sits in the picture (0 = top), so roofs and the ground floor meet the front at a ledge.
  const FACADES = {
    deco: { tile: [15.2, 15.2], floors: 4, phase: 0.227, ground: 'deco', rough: 0.85 },
    shophouse: { tile: [16.8, 13.6], floors: 4, phase: 0.234, ground: 'shophouse', rough: 0.9 },
    condo: { tile: [16.8, 15.5], floors: 5, phase: 0.055, ground: 'podium', rough: 0.75 },
    glass: { tile: [17.2, 19.5], floors: 5, phase: 0.146, ground: 'podium', rough: 0.3, metal: 0.25, env: 1 },
    block: { tile: [20.8, 13.2], floors: 4, phase: 0.217, ground: 'shops', rough: 0.85 }
  };
  const GROUNDS = { deco: [13.2, 5.8], shophouse: [12.6, 5.4], podium: [12.8, 5.6], shops: [12.6, 5.4] }; // metres across one repeat, height
  const fac = {}; // fronts that loaded: name ('gf-' + name for ground floors) -> { map, glow }
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const isTouch = matchMedia('(pointer: coarse)').matches;

  // Seeded random so the city looks the same every visit.
  let seed = 20261202;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];

  let renderer, scene, camera, composer, bloomOn = !isTouch, clock;
  let track, car, race, state = 'loading', camMode = 0, saved = {};
  let carHolder, carBody, carLights = {}, startLights = [], train = null, water = null;
  let field = null;        // everyone on the grid (S.createField); car/race point at the player's entry
  let level = 'normal';    // difficulty: a key of S.LEVELS, chosen on the select screen
  let garage = null;       // money, tuning steps and looks (S.newGarage shape), kept in localStorage
  let trial = null;        // { kind, id }: a look being tried on in the garage that is not bought yet
  let gTab = 'power', garageYaw = 2.5, garageSpin = true, dragX = null, flameDemo = 0, flameLevel = 0;
  let playerMat = null, baseMap = null, baseMR = null, paintMask = null, playerCss = '#ff2a45';
  const texCache = { paint: {}, finish: {} };
  let underglow = null, trail = null, flames = [];
  const levelBtns = [];
  const rivals = [];       // AI car visuals: { entry, holder, body, tail, prev }
  const drivers = {};
  let driverIdx = 0, minimap = null, lastDistrict = null, acc = 0, t = 0, shake = 0;
  let prevSpeed = 0, countdownT = 0, finishT = 0, lightsOut = 0;
  let driftFx = null, driftFlash = null; // tyre smoke + skid marks; the last banked or lost drift for the HUD
  const input = { up: false, down: false, left: false, right: false, brake: false, nitro: false };
  let gasUpT = -1e9; // when the on-screen gas pedal was last let go (ms)
  const camPos = new T.Vector3(), camLook = new T.Vector3();

  // ---------------------------------------------------------------- boot
  function newField() {
    field = S.createField(track, LAPS, level, S.AI_PROFILES, S.specFor(garage.parts));
    car = field.player.car;
    race = field.player.race;
    rivals.forEach((r, k) => { r.entry = field.entries[k]; r.prev = 0; });
    driftFlash = null;
    if (driftFx) clearDriftFx();
  }
  const paintOf = (e) => (e.isPlayer ? playerCss : (PAINT[e.id] || { css: '#ffffff' }).css);

  function start(data) {
    saved = data || {};
    try { saved.best = saved.best ?? JSON.parse(localStorage.getItem('roadred.best') || 'null'); } catch (e) { /* storage off */ }
    if (saved.driver != null) driverIdx = saved.driver;
    try { saved.level = saved.level ?? localStorage.getItem('roadred.level'); } catch (e) { /* storage off */ }
    if (S && S.LEVELS[saved.level]) level = saved.level;
    if (!T || !S) return fail('โหลดไลบรารี 3D ไม่สำเร็จ ลองรีเฟรชหน้า');
    try { saved.garage = saved.garage ?? JSON.parse(localStorage.getItem('roadred.garage') || 'null'); } catch (e) { /* storage off */ }
    garage = S.loadGarage(saved.garage);
    try { initRenderer(); } catch (e) { return fail('เบราว์เซอร์นี้เปิด WebGL ไม่ได้'); }
    track = S.buildTrack();
    newField();
    snapOrbit();
    bindInput();
    buildUI();
    fontsReady().then(() => Promise.all([loadScenery(), loadFacades()])).then(() => {
      buildWorld();
      return loadAssets();
    }).then(() => {
      setState('select');
    }).catch((e) => { console.error(e); fail('โหลดโมเดลไม่สำเร็จ: ' + e.message); });
    clock = new T.Clock();
    requestAnimationFrame(loop);
    window.claude?.hot?.snapshot?.(() => ({ driver: driverIdx, level, garage, best: race && race.best != null ? Math.min(race.best, saved.best ?? Infinity) : saved.best ?? null }));
  }

  function fail(msg) {
    $('loading').hidden = true;
    $('error').hidden = false;
    $('errorMsg').textContent = msg;
  }

  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    const wait = Promise.all([
      document.fonts.load('700 64px "Chakra Petch"', 'กขROADRED'),
      document.fonts.load('600 64px "IBM Plex Sans Thai"', 'กข')
    ]).catch(() => null);
    return Promise.race([wait, new Promise((r) => setTimeout(r, 2500))]);
  }

  // ------------------------------------------------------------ renderer
  function initRenderer() {
    renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, isTouch ? 1.25 : 1.5));
    renderer.outputEncoding = T.sRGBEncoding;
    scene = new T.Scene();
    scene.fog = new T.FogExp2(0x0d0a16, 0.0021);
    camera = new T.PerspectiveCamera(62, 1, 0.3, 2600);
    scene.environment = makeEnvironment();
    setupPost();
    resize();
    addEventListener('resize', resize);
  }

  function setupPost() {
    renderer.toneMapping = bloomOn ? T.NoToneMapping : T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    if (!bloomOn || !T.EffectComposer || !T.UnrealBloomPass) { composer = null; return; }
    const rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? 4 : 0 });
    composer = new T.EffectComposer(renderer, rt);
    composer.addPass(new T.RenderPass(scene, camera));
    composer.addPass(new T.UnrealBloomPass(new T.Vector2(256, 256), 0.65, 0.5, 1.0));
    composer.addPass(new T.ShaderPass(FINAL_SHADER));
  }

  // ACES tone map + sRGB at the end of the bloom chain.
  const FINAL_SHADER = {
    uniforms: { tDiffuse: { value: null }, exposure: { value: 1.0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform sampler2D tDiffuse; uniform float exposure; varying vec2 vUv;',
      'vec3 fit(vec3 v){ vec3 a = v*(v+0.0245786)-0.000090537; vec3 b = v*(0.983729*v+0.4329510)+0.238081; return a/b; }',
      'vec3 aces(vec3 c){ const mat3 I = mat3(0.59719,0.07600,0.02840,0.35458,0.90834,0.13383,0.04823,0.01566,0.83777);',
      ' const mat3 O = mat3(1.60475,-0.10208,-0.00327,-0.53108,1.10813,-0.07276,-0.07367,-0.00605,1.07602);',
      ' c *= exposure/0.6; c = O*fit(I*c); return clamp(c,0.0,1.0); }',
      'vec3 srgb(vec3 c){ return mix(pow(c, vec3(0.41666))*1.055-0.055, c*12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }',
      'void main(){ vec4 t = texture2D(tDiffuse, vUv); gl_FragColor = vec4(srgb(aces(t.rgb)), 1.0); }'
    ].join('\n')
  };

  function toggleBloom() {
    bloomOn = !bloomOn;
    setupPost();
    resize();
    scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => (m.needsUpdate = true)); });
    toast(bloomOn ? 'แสงนีออน: เปิด' : 'แสงนีออน: ปิด (ลื่นขึ้น)');
  }

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (composer) composer.setSize(w, h);
  }

  function makeEnvironment() {
    const pm = new T.PMREMGenerator(renderer);
    const es = new T.Scene();
    es.background = new T.Color(0x0a0912);
    const panel = (r, g, b, x, y, z, sx, sy) => {
      const m = new T.Mesh(new T.PlaneGeometry(sx, sy), new T.MeshBasicMaterial({ side: T.DoubleSide }));
      m.material.color.setRGB(r, g, b);
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      es.add(m);
    };
    panel(4, 0.25, 0.4, -8, 2, -6, 10, 2);      // crimson neon
    panel(3.5, 2.2, 0.8, 9, 3, 2, 6, 3);        // amber street light
    panel(0.4, 2.2, 2.6, -6, 1.5, 8, 6, 1.2);   // teal sign
    panel(1.2, 1.2, 1.6, 0, 12, 0, 30, 30);     // sky glow above
    panel(2.5, 0.5, 1.6, 7, 1, -8, 4, 2);       // pink
    const tex = pm.fromScene(es, 0.04).texture;
    pm.dispose();
    return tex;
  }

  // ------------------------------------------------------------- helpers
  function canvasTex(w, h, draw, srgb = true) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const tex = new T.CanvasTexture(c);
    if (srgb) tex.encoding = T.sRGBEncoding;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return tex;
  }

  function fitText(g, text, maxW, size, weight = 700, family = '"Chakra Petch", "IBM Plex Sans Thai", Tahoma, sans-serif') {
    let s = size;
    do { g.font = `${weight} ${s}px ${family}`; s -= 2; } while (g.measureText(text).width > maxW && s > 10);
  }

  // Neon / painted sign texture.
  function signTex(text, o = {}) {
    const w = o.w || 512, h = o.h || 128;
    return canvasTex(w, h, (g) => {
      g.fillStyle = o.bg || '#b3121f';
      g.fillRect(0, 0, w, h);
      if (o.border) { g.strokeStyle = o.border; g.lineWidth = h * 0.06; g.strokeRect(h * 0.05, h * 0.05, w - h * 0.1, h - h * 0.1); }
      g.fillStyle = o.fg || '#ffd54a';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      fitText(g, text, w * 0.86, Math.floor(h * (o.sub ? 0.46 : 0.62)));
      if (o.glow) { g.shadowColor = o.glow; g.shadowBlur = h * 0.08; }
      g.fillText(text, w / 2, h * (o.sub ? 0.4 : 0.54));
      if (o.sub) {
        g.shadowBlur = 0;
        fitText(g, o.sub, w * 0.8, Math.floor(h * 0.22), 600);
        g.fillStyle = o.subColor || o.fg || '#fff';
        g.fillText(o.sub, w / 2, h * 0.78);
      }
    });
  }

  // Merged geometry builder (one draw call per material).
  function Builder() { this.p = []; this.u = []; this.i = []; this.c = []; }
  Builder.prototype.quad = function (a, b, c, d, uv, rgb) {
    const k = this.p.length / 3;
    this.p.push(...a, ...b, ...c, ...d);
    this.u.push(...uv);
    if (rgb) this.c.push(...rgb, ...rgb, ...rgb, ...rgb);
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // Box with base centre (cx, y0, cz), length w along (fx, fz), depth d across, height h. UVs in "window units".
  Builder.prototype.box = function (cx, y0, cz, fx, fz, w, d, h, su = 24, sv = 28, bottom = false) {
    const nx = fz, nz = -fx, hw = w / 2, hd = d / 2;
    const P = (a, b, y) => [cx + fx * a + nx * b, y, cz + fz * a + nz * b];
    const ring = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    for (let e = 0; e < 4; e++) {
      const [a1, b1] = ring[e], [a2, b2] = ring[(e + 1) % 4];
      const len = Math.hypot(a2 - a1, b2 - b1);
      this.quad(P(a1, b1, y0), P(a2, b2, y0), P(a2, b2, y0 + h), P(a1, b1, y0 + h), [0, 0, len / su, 0, len / su, h / sv, 0, h / sv]);
    }
    const flat = [0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01];
    this.quad(P(-hw, -hd, y0 + h), P(hw, -hd, y0 + h), P(hw, hd, y0 + h), P(-hw, hd, y0 + h), flat);
    if (bottom) this.quad(P(-hw, -hd, y0), P(-hw, hd, y0), P(hw, hd, y0), P(hw, -hd, y0), flat);
  };
  Builder.prototype.mesh = function (mat) {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.p, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.u, 2));
    if (this.c.length) g.setAttribute('color', new T.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeVertexNormals();
    const m = new T.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  };

  // Strip that follows the track between two lateral offsets (+ = left).
  function ribbon(o1, o2, y1, y2, len, mat, i0 = 0, i1 = track.count, alongU = false, flipU = false) {
    const p = [], u = [], idx = [];
    const N = track.count;
    let k = 0;
    for (let i = i0; i <= i1; i++) {
      const j = ((i % N) + N) % N;
      const x = track.x[j], z = track.z[j], nx = track.nx[j], nz = track.nz[j];
      const s = (i * track.step) / len;
      p.push(x + nx * o1, y1, z + nz * o1, x + nx * o2, y2, z + nz * o2);
      if (alongU) u.push(flipU ? -s : s, 0, flipU ? -s : s, 1);
      else u.push(0, s, 1, s);
      if (k > 0) { const a = (k - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      k++;
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(u, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new T.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  }

  // Exact repeat length so textures meet seamlessly at the start line.
  const rep = (approx) => track.length / Math.max(1, Math.round(track.length / approx));
  const at = (frac) => S.pointAt(track, frac * track.length);
  const sampleIdx = (s) => Math.floor((((s % track.length) + track.length) % track.length) / track.step);

  // -------------------------------------------------------------- world
  function buildWorld() {
    buildSky();
    buildGround();
    buildRoad();
    buildWalls();
    buildLamps();
    buildCity();
    buildDistrictProps();
    buildGantry();
    buildGantrySigns();
    buildChevrons();
    buildScenery();
    const hemi = new T.HemisphereLight(0x7b86ff, 0x2a1212, 0.55);
    scene.add(hemi);
    const moon = new T.DirectionalLight(0xaebcff, 0.45);
    moon.position.set(-300, 400, 200);
    scene.add(moon);
    minimap = makeMinimap();
    driftFx = makeDriftFx();
  }

  // Night sky. The two dusk paintings keep an afterglow behind them: dusk.x for the river, dusk.y for the park.
  const SKY_GLSL = [
    'uniform vec2 dusk;',
    'vec3 skyColor(vec3 d){ float h = d.y; vec3 top = vec3(0.012,0.014,0.04); vec3 mid = vec3(0.06,0.025,0.09); vec3 hor = vec3(0.32,0.05,0.10);',
    ' vec3 c = mix(hor, mid, smoothstep(0.0, 0.12, h)); c = mix(c, top, smoothstep(0.12, 0.6, h));',
    ' vec2 dir = normalize(d.xz + vec2(1e-5)); float low = 1.0 - smoothstep(0.0, 0.5, h);',
    ' float a = max(dot(dir, vec2(-0.76, 0.65)), 0.0);',   // sunset over the river
    ' c += dusk.x * (vec3(0.62,0.16,0.06) * pow(a, 9.0) * low * low + vec3(0.26,0.035,0.11) * pow(a, 2.5) * low);',
    ' float b = max(dot(dir, vec2(-0.18, -0.98)), 0.0);',  // pink dusk beyond the park
    ' c += dusk.y * vec3(0.30,0.075,0.21) * pow(b, 6.0) * low;',
    ' return c; }'
  ].join('\n');

  function buildSky() {
    const sky = new T.Mesh(new T.SphereGeometry(2200, 32, 16), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: { dusk: { value: new T.Vector2(scn.river ? 1 : 0, scn.lumpini ? 1 : 0) } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vP;\n' + SKY_GLSL + '\nvoid main(){ vec3 c = skyColor(vP); if (vP.y < 0.0) c = vec3(0.03,0.02,0.04); gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <encodings_fragment>\n}'
    }));
    scene.add(sky);
    // Stars
    const sp = [];
    for (let i = 0; i < 700; i++) {
      const a = rnd() * Math.PI * 2, e = 0.15 + rnd() * 1.3;
      sp.push(Math.cos(a) * Math.cos(e) * 2000, Math.sin(e) * 2000, Math.sin(a) * Math.cos(e) * 2000);
    }
    const sg = new T.BufferGeometry();
    sg.setAttribute('position', new T.Float32BufferAttribute(sp, 3));
    const stars = new T.Points(sg, new T.PointsMaterial({ color: 0xc9d2ff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.7 }));
    stars.renderOrder = -3; // sky layers first, then the painted views (-1), then everything else that blends
    scene.add(stars);
    // Distant skyline ring
    const tex = canvasTex(2048, 256, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      let x = 0;
      while (x < w) {
        const bw = 14 + rnd() * 40, bh = 30 + rnd() * (rnd() < 0.15 ? 220 : 120);
        g.fillStyle = '#0c0a14';
        g.fillRect(x, h - bh, bw, bh);
        for (let wy = h - bh + 6; wy < h - 4; wy += 7) for (let wx = x + 3; wx < x + bw - 3; wx += 6) {
          if (rnd() < 0.22) { g.fillStyle = pick(['#ffcf7a', '#ffe9c2', '#8fe8ff', '#ff6b8b']); g.fillRect(wx, wy, 2, 3); }
        }
        if (rnd() < 0.08) { g.fillStyle = '#ff2448'; g.fillRect(x + bw / 2 - 1, h - bh - 10, 2, 10); }
        x += bw + rnd() * 6;
      }
    });
    tex.wrapS = T.RepeatWrapping;
    tex.repeat.x = 3;
    const ring = new T.Mesh(new T.CylinderGeometry(1400, 1400, 240, 64, 1, true), new T.MeshBasicMaterial({ map: tex, transparent: true, side: T.BackSide, fog: false, depthWrite: false }));
    ring.position.y = 95;
    ring.renderOrder = -2;
    scene.add(ring);
  }

  function buildGround() {
    const tex = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = '#121218'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(255,255,255,${rnd() * 0.04})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
    });
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(160, 160);
    const ground = new T.Mesh(new T.PlaneGeometry(4000, 4000), new T.MeshStandardMaterial({ map: tex, roughness: 0.95, envMapIntensity: 0.2 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.15;
    scene.add(ground);
  }

  function buildRoad() {
    const hw = track.halfWidth;
    const roadTex = canvasTex(512, 1024, (g, w, h) => {
      g.fillStyle = '#202127'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { const v = 22 + rnd() * 34; g.fillStyle = `rgba(${v},${v},${v + 6},0.6)`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(w * 0.22, 0, w * 0.12, h); g.fillRect(w * 0.66, 0, w * 0.12, h); // worn racing lines
      g.fillStyle = '#e9e9e9'; g.fillRect(w * 0.025, 0, w * 0.018, h); g.fillRect(w * 0.957, 0, w * 0.018, h);
      g.fillStyle = '#d8d8d8'; g.fillRect(w * 0.494, 0, w * 0.012, h * 0.45);
    });
    roadTex.wrapT = T.RepeatWrapping;
    ribbon(hw, -hw, 0.02, 0.02, rep(18), new T.MeshStandardMaterial({ map: roadTex, roughness: 0.6, metalness: 0.0, envMapIntensity: 0.4 }));

    // Run-off between kerb and wall.
    const runMat = new T.MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.85, envMapIntensity: 0.3 });
    ribbon(track.wallOffset, hw + track.curb, 0.015, 0.015, 10, runMat);
    ribbon(-hw - track.curb, -track.wallOffset, 0.015, 0.015, 10, runMat);

    // Kerbs: red/white in corners, white elsewhere.
    const kerbTex = canvasTex(64, 128, (g, w, h) => { g.fillStyle = '#e8e8e8'; g.fillRect(0, 0, w, h); g.fillStyle = '#d4142b'; g.fillRect(0, 0, w, h / 2); });
    kerbTex.wrapT = T.RepeatWrapping;
    const kerbMat = new T.MeshStandardMaterial({ map: kerbTex, roughness: 0.6 });
    const flatMat = new T.MeshStandardMaterial({ color: 0x8a8a90, roughness: 0.7 });
    const runs = [];
    let on = -1;
    for (let i = 0; i <= track.count; i++) {
      const corner = i < track.count && Math.abs(track.curv[i]) > 1 / 160;
      if (corner && on < 0) on = i;
      if (!corner && on >= 0) { runs.push([on - 12, i + 12]); on = -1; }
    }
    const L = rep(4);
    let last = 0;
    runs.forEach(([a, b]) => {
      if (a > last) {
        ribbon(hw + track.curb, hw, 0.03, 0.03, L, flatMat, last, a);
        ribbon(-hw, -hw - track.curb, 0.03, 0.03, L, flatMat, last, a);
      }
      ribbon(hw + track.curb, hw, 0.05, 0.05, L, kerbMat, a, b);
      ribbon(-hw, -hw - track.curb, 0.05, 0.05, L, kerbMat, a, b);
      last = b;
    });
    if (last < track.count) {
      ribbon(hw + track.curb, hw, 0.03, 0.03, L, flatMat, last, track.count);
      ribbon(-hw, -hw - track.curb, 0.03, 0.03, L, flatMat, last, track.count);
    }

    // Chequered start line at s = 0.
    const chk = canvasTex(256, 32, (g, w, h) => {
      for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f2f2f2'; g.fillRect(x * 16, y * 16, 16, 16); }
    });
    const p = at(0);
    const line = new T.Mesh(new T.PlaneGeometry(hw * 2, 1.6), new T.MeshStandardMaterial({ map: chk, roughness: 0.6 }));
    line.material.polygonOffset = true; line.material.polygonOffsetFactor = -2; line.material.polygonOffsetUnits = -2;
    line.rotation.order = 'YXZ';
    line.rotation.set(-Math.PI / 2, p.heading, 0); // flat, long side across the road
    line.position.set(p.x, 0.04, p.z);
    scene.add(line);
  }

  function buildWalls() {
    const wo = track.wallOffset, H = 1.1;
    const wallTex = canvasTex(1024, 128, (g, w, h) => {
      g.fillStyle = '#d9d9de'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#c3142a'; g.fillRect(0, 0, w / 2, h);
      g.fillStyle = '#0f0f13'; g.fillRect(w / 2, 0, w / 2, h);
      g.textBaseline = 'middle'; g.textAlign = 'center';
      fitText(g, 'ROADRED', w * 0.4, 84);
      g.fillStyle = '#ffffff'; g.fillText('ROADRED', w * 0.25, h * 0.55);
      fitText(g, 'กรุงเทพฯ', w * 0.4, 76);
      g.fillStyle = '#ffcf4a'; g.fillText('กรุงเทพฯ', w * 0.75, h * 0.55);
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, h - 10, w, 10);
    });
    wallTex.wrapS = T.RepeatWrapping;
    const wallMat = new T.MeshStandardMaterial({ map: wallTex, roughness: 0.7, side: T.DoubleSide, emissive: 0xffffff, emissiveMap: wallTex, emissiveIntensity: 0.12 });
    const len = rep(24);
    ribbon(wo, wo, 0, H, len, wallMat, 0, track.count, true, false);
    ribbon(-wo, -wo, 0, H, len, wallMat, 0, track.count, true, true);
    const capMat = new T.MeshStandardMaterial({ color: 0x55565c, roughness: 0.8, side: T.DoubleSide });
    ribbon(wo + 0.5, wo, H, H, 10, capMat);
    ribbon(-wo, -wo - 0.5, H, H, 10, capMat);
    const led = new T.MeshBasicMaterial({ color: new T.Color(2.2, 0.12, 0.25), toneMapped: false, side: T.DoubleSide });
    ribbon(wo - 0.02, wo - 0.02, H + 0.02, H + 0.14, 10, led);
    ribbon(-wo + 0.02, -wo + 0.02, H + 0.02, H + 0.14, 10, led);
  }

  function buildLamps() {
    const spacing = 34, n = Math.floor(track.length / spacing);
    const poleG = new T.CylinderGeometry(0.12, 0.16, 9, 6);
    const armG = new T.BoxGeometry(0.12, 0.12, 3.2);
    const headG = new T.BoxGeometry(0.6, 0.18, 1.2);
    const poolG = new T.CircleGeometry(8, 24);
    const poles = new T.InstancedMesh(poleG, new T.MeshStandardMaterial({ color: 0x2b2c33, roughness: 0.5, metalness: 0.6 }), n);
    const arms = new T.InstancedMesh(armG, poles.material, n);
    const heads = new T.InstancedMesh(headG, new T.MeshBasicMaterial({ color: new T.Color(3, 2.1, 1.1), toneMapped: false }), n);
    const poolTex = canvasTex(128, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,190,110,0.55)'); gr.addColorStop(1, 'rgba(255,190,110,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    const pools = new T.InstancedMesh(poolG, new T.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n);
    const m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), one = new T.Vector3(1, 1, 1);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const s = i * spacing + 10;
      const d = S.districtAt(track, s).key;
      if (d === 'chinatown') continue; // lanterns there instead
      const p = S.pointAt(track, s), side = i % 2 ? 1 : -1;
      const off = side * (track.wallOffset + 1.2);
      const x = p.x + p.nx * off, z = p.z + p.nz * off;
      e.set(0, Math.atan2(p.nx * -side, p.nz * -side), 0);
      q.setFromEuler(e);
      m.compose(new T.Vector3(x, 4.5, z), q, one); poles.setMatrixAt(k, m);
      const ax = x - p.nx * side * 1.5, az = z - p.nz * side * 1.5;
      m.compose(new T.Vector3(ax, 8.9, az), q, one); arms.setMatrixAt(k, m);
      const hx = x - p.nx * side * 2.9, hz = z - p.nz * side * 2.9;
      m.compose(new T.Vector3(hx, 8.75, hz), q, one); heads.setMatrixAt(k, m);
      e.set(-Math.PI / 2, 0, 0); q.setFromEuler(e);
      m.compose(new T.Vector3(hx, 0.06, hz), q, one); pools.setMatrixAt(k, m);
      k++;
    }
    [poles, arms, heads, pools].forEach((im) => { im.count = k; im.instanceMatrix.needsUpdate = true; scene.add(im); });
  }

  function windowTex(palette, density, facade) {
    return canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = facade; g.fillRect(0, 0, w, h);
      const cols = 8, rows = 8, cw = w / cols, rh = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const lit = rnd() < density;
        g.fillStyle = lit ? pick(palette) : '#1a1f2c';
        g.fillRect(c * cw + cw * 0.18, r * rh + rh * 0.22, cw * 0.64, rh * 0.5);
      }
      g.fillStyle = facade; g.fillRect(0, h - 8, 8, 8); // roof samples this corner
    });
  }

  function buildCity() {
    const mats = {
      warm: windowTex(['#ffcf7a', '#ffe2a8', '#ffb35c', '#ff8a5c'], 0.45, '#1d1716'),
      cool: windowTex(['#bfe6ff', '#8fd8ff', '#e8f4ff', '#79ffe9'], 0.5, '#0f141d'),
      mixed: windowTex(['#ffcf7a', '#bfe6ff', '#ffe9c2', '#ff7aa2'], 0.35, '#16151b')
    };
    const builders = {};
    Object.keys(mats).forEach((k) => {
      mats[k].wrapS = mats[k].wrapT = T.RepeatWrapping;
      builders[k] = new Builder();
    });
    if (scn.glass) { // Silom towers wear the glass front from the expressway painting
      mats.cool = scn.glass.map;
      mats.cool.wrapS = T.MirroredRepeatWrapping; mats.cool.wrapT = T.RepeatWrapping;
      mats.cool.repeat.y = -1; // loaded pictures run top-down
    }
    // Stretches of the outside (+1) left open so the painted view behind can be seen.
    const openings = [
      [scn.monument, 0.21, 0.31], [scn.yaowarat, 0.345, 0.395], [scn.river, 0.655, 0.745], [scn.silom, 0.745, 0.85], [scn.lumpini, 0.895, 0.955]
    ].filter((o) => o[0]);
    const isOpen = (side, f) => side > 0 && openings.some((o) => f >= o[1] && f < o[2]);
    const style = {
      royal: { mat: 'warm', kinds: ['deco'], h: [8, 16], gap: 26, every: 18, depth: [12, 20] },
      palace: { mat: 'warm', kinds: ['deco'], h: [6, 12], gap: 30, every: 22, depth: [10, 16], sides: [1] },
      chinatown: { mat: 'warm', kinds: ['shophouse'], h: [10, 24], gap: 2.5, every: 9, depth: [10, 14] },
      river: { mat: 'mixed', kinds: ['shophouse', 'block'], h: [10, 30], gap: 8, every: 16, depth: [12, 18], sides: [-1] },
      express: { mat: 'cool', kinds: ['glass', 'glass', 'condo'], h: [40, 130], gap: 10, every: 26, depth: [18, 28] },
      park: { mat: 'mixed', kinds: ['condo', 'glass'], h: [20, 60], gap: 60, every: 30, depth: [16, 24], sides: [1] },
      sukhumvit: { mat: 'mixed', kinds: ['condo', 'block', 'glass'], h: [14, 70], gap: 14, every: 16, depth: [12, 20] }
    };
    const city = Object.keys(fac).length ? facadeCity() : null;
    for (let s = 0; s < track.length; ) {
      const d = S.districtAt(track, s);
      const st = style[d.key];
      const p = S.pointAt(track, s);
      const f = s / track.length;
      (st.sides || [-1, 1]).forEach((side) => {
        if (rnd() < 0.15) return;
        if (side < 0 && f > 0.02 && f < 0.12) return; // keep the monument plaza open
        const w = st.every * (0.75 + rnd() * 0.2);
        const dep = st.depth[0] + rnd() * (st.depth[1] - st.depth[0]);
        const h = st.h[0] + rnd() * (st.h[1] - st.h[0]);
        const off = side * (track.wallOffset + st.gap + dep / 2 + rnd() * 3);
        if (isOpen(side, f)) return;
        const x = p.x + p.nx * off, z = p.z + p.nz * off;
        const r = Math.max(w, dep) / 2;
        const near = S.nearest(track, x, z, -1);
        if (Math.hypot(x - near.cx, z - near.cz) < track.wallOffset + 1.5 + r * 0.9) return;
        if (city) city.add(st.kinds, x, z, p.tx, p.tz, w, dep, h);
        else builders[st.mat].box(x, 0, z, p.tx, p.tz, w, dep, h);
      });
      s += st.every;
    }
    if (city) { city.finish(); return; }
    Object.keys(builders).forEach((k) => {
      builders[k].mesh(new T.MeshStandardMaterial({ map: mats[k], emissive: 0xffffff, emissiveMap: mats[k], emissiveIntensity: 0.9, roughness: 0.7, envMapIntensity: 0.4 }));
    });
  }

  // Blocks wearing the Higgsfield fronts: shop fronts on the ground floor, repeating storeys above,
  // a flat roof with plant rooms on the taller ones and a red warning light on the towers.
  // Picks and offsets come from a hash of the block number, so the seeded city layout is untouched.
  function facadeCity() {
    const hash = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
    const up = {}, gf = {}, roof = new Builder(), beacons = [];
    Object.keys(FACADES).forEach((k) => { up[k] = new Builder(); });
    Object.keys(GROUNDS).forEach((k) => { gf[k] = new Builder(); });
    let n = 0;
    function add(kinds, cx, cz, fx, fz, w, d, h) {
      const i = n++;
      const kind = kinds[Math.floor(hash(i, 1) * kinds.length)], F = FACADES[kind], G = GROUNDS[F.ground];
      const gH = G[1], fh = F.tile[1] / F.floors;
      const top = gH + fh * Math.max(1, Math.round((h - gH) / fh));
      const shade = 0.82 + hash(i, 2) * 0.26, warm = (hash(i, 3) - 0.5) * 0.12;
      const rgb = [shade * (1 + warm), shade, shade * (1 - warm)];
      const nx = fz, nz = -fx, hw = w / 2, hd = d / 2;
      const P = (a, b, y) => [cx + fx * a + nx * b, y, cz + fz * a + nz * b];
      const ring = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
      let along = 0;
      const u0 = hash(i, 4) * 8, g0 = hash(i, 5) * 8;
      const vb = F.phase, vt = F.phase - (top - gH) / F.tile[1];
      for (let e = 0; e < 4; e++) {
        const [a1, b1] = ring[e], [a2, b2] = ring[(e + 1) % 4];
        const len = Math.hypot(a2 - a1, b2 - b1);
        const ua = u0 + along / F.tile[0], ub = u0 + (along + len) / F.tile[0];
        const ga = g0 + along / G[0], gb = g0 + (along + len) / G[0];
        gf[F.ground].quad(P(a1, b1, 0), P(a2, b2, 0), P(a2, b2, gH), P(a1, b1, gH), [ga, 1, gb, 1, gb, 0, ga, 0], rgb);
        up[kind].quad(P(a1, b1, gH), P(a2, b2, gH), P(a2, b2, top), P(a1, b1, top), [ua, vb, ub, vb, ub, vt, ua, vt], rgb);
        along += len;
      }
      const flat = [0, 0, 0, 0, 0, 0, 0, 0];
      roof.quad(P(-hw, -hd, top), P(hw, -hd, top), P(hw, hd, top), P(-hw, hd, top), flat);
      if (top > 18) { // plant room / water tank
        const pw = w * (0.25 + hash(i, 6) * 0.2), pd = d * (0.25 + hash(i, 7) * 0.2);
        const ox = (hash(i, 8) - 0.5) * (w - pw) * 0.7, oz = (hash(i, 9) - 0.5) * (d - pd) * 0.7;
        roof.box(cx + fx * ox + nx * oz, top, cz + fz * ox + nz * oz, fx, fz, pw, pd, 2.6 + hash(i, 10) * 2.2);
      }
      if (top > 55) beacons.push(cx, top + 5.2, cz);
    }
    function finish() {
      const mat = (f, tint, o = {}) => {
        f.map.wrapS = f.glow.wrapS = T.RepeatWrapping;
        f.map.wrapT = f.glow.wrapT = o.clampV ? T.ClampToEdgeWrapping : T.RepeatWrapping;
        return new T.MeshStandardMaterial({
          map: f.map, emissiveMap: f.glow, emissive: 0xffffff, emissiveIntensity: tint, vertexColors: true,
          roughness: o.rough ?? 0.85, metalness: o.metal || 0, envMapIntensity: o.env ?? 0.3
        });
      };
      Object.keys(up).forEach((k) => { if (up[k].p.length) up[k].mesh(mat(fac[k], 1, { rough: FACADES[k].rough, metal: FACADES[k].metal, env: FACADES[k].env })); });
      Object.keys(gf).forEach((k) => { if (gf[k].p.length) gf[k].mesh(mat(fac['gf-' + k], 1.15, { clampV: true })); });
      roof.mesh(new T.MeshStandardMaterial({ color: 0x34343b, roughness: 0.95, emissive: 0x07070a }));
      if (beacons.length) {
        const dot = canvasTex(32, 32, (g, w) => {
          const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
          gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = gr; g.fillRect(0, 0, w, w);
        });
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(beacons, 3));
        const pts = new T.Points(geo, new T.PointsMaterial({ map: dot, color: new T.Color(1.6, 0.08, 0.06), size: 6, sizeAttenuation: true, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
        pts.matrixAutoUpdate = false;
        scene.add(pts);
      }
    }
    return { add, finish, count: () => n };
  }

  function signPlane(tex, w, h, x, y, z, yaw, basic = true) {
    const mat = basic ? new T.MeshBasicMaterial({ map: tex, toneMapped: false }) : new T.MeshStandardMaterial({ map: tex, roughness: 0.6 });
    if (basic) mat.color.setScalar(1.25);
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    scene.add(m);
    return m;
  }

  function buildDistrictProps() {
    const L = track.length;
    // Offsets: + = left of the driving direction (outside of this clockwise loop), - = infield.
    const gold = new T.MeshStandardMaterial({ color: 0xd9a441, metalness: 0.8, roughness: 0.32, emissive: 0x3a2200, envMapIntensity: 1.2 });
    const white = new T.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.6, emissive: 0x2a2418 });

    // --- Ratchadamnoen: monument on the inside of the straight + avenue trees.
    {
      const p = at(0.07), off = -(track.wallOffset + 46);
      const x = p.x + p.nx * off, z = p.z + p.nz * off;
      const g = new T.Group();
      g.position.set(x, 0, z);
      g.visible = !scn.monument; // the painted monument at the end of the straight replaces this stand-in
      const base = new T.Mesh(new T.CylinderGeometry(16, 17, 1.2, 40), white); base.position.y = 0.6; g.add(base);
      const core = new T.Mesh(new T.CylinderGeometry(2.6, 3, 9, 24), white); core.position.y = 5.7; g.add(core);
      const dome = new T.Mesh(new T.ConeGeometry(3.2, 4, 24), gold); dome.position.y = 12.2; g.add(dome);
      for (let k = 0; k < 4; k++) {
        const wing = new T.Mesh(new T.BoxGeometry(1.4, 22, 5), white);
        const a = (k * Math.PI) / 2 + Math.PI / 4;
        wing.position.set(Math.cos(a) * 9, 11, Math.sin(a) * 9);
        wing.rotation.y = -a;
        g.add(wing);
      }
      const glow = new T.PointLight(0xffc477, 2.2, 60, 1.6); glow.position.y = 6; g.add(glow);
      scene.add(g);
      addTrees(0.0, 0.16, 22, [1, -1], 0.35);
    }

    // --- Palace wall with merlons and golden spires on the inside of the sweep.
    {
      const b = new Builder();
      const i0 = sampleIdx(0.17 * L), i1 = sampleIdx(0.33 * L);
      const off = -(track.wallOffset + 7);
      for (let i = i0; i < i1; i += 2) {
        const j = i + 2;
        const a = { x: track.x[i] + track.nx[i] * off, z: track.z[i] + track.nz[i] * off };
        const c = { x: track.x[j] + track.nx[j] * off, z: track.z[j] + track.nz[j] * off };
        const dx = c.x - a.x, dz = c.z - a.z, l = Math.hypot(dx, dz) || 1;
        b.box((a.x + c.x) / 2, 0, (a.z + c.z) / 2, dx / l, dz / l, l + 0.05, 1.6, 5.2, 4, 5);
        if (i % 4 === 0) b.box((a.x + c.x) / 2, 5.2, (a.z + c.z) / 2, dx / l, dz / l, 1.2, 1.7, 1.1, 4, 5);
      }
      const boxWall = b.mesh(new T.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.7, emissive: 0x3b2e1c, side: T.DoubleSide }));
      const pw = scn['palace-wall'], pr = scn['palace-roofs'];
      if (pw) { // the white battlemented wall from the Grand Palace painting
        boxWall.visible = false;
        pw.map.wrapS = pw.alpha.wrapS = T.MirroredRepeatWrapping;
        const H = 6.6, mat = new T.MeshBasicMaterial({ map: pw.map, alphaMap: pw.alpha, alphaTest: 0.5, side: T.DoubleSide });
        mat.color.setRGB(0.80, 0.84, 0.98);
        ribbon(off + 0.8, off + 0.8, H, 0, H * pw.aspect, mat, i0, i1, true, true);
      }
      if (pr) { // temple roofs and golden chedis rising behind it
        pr.map.wrapS = pr.alpha.wrapS = T.MirroredRepeatWrapping;
        const H = 42, back = -(track.wallOffset + 25), mat = new T.MeshBasicMaterial({ map: pr.map, alphaMap: pr.alpha, alphaTest: 0.5, side: T.DoubleSide });
        mat.color.setRGB(0.92, 0.88, 0.94);
        ribbon(back, back, H - 4, -4, H * pr.aspect, mat, i0 - 4, i1 + 4, true, true);
      }
      for (let k = 0; k < 7; k++) {
        const p = at(0.18 + k * 0.022);
        const o = -(track.wallOffset + 30 + rnd() * 40);
        spire(p.x + p.nx * o, p.z + p.nz * o, 22 + rnd() * 18, gold, white);
      }
    }

    // --- Yaowarat: hanging signs facing traffic, lantern strings.
    {
      const texts = [
        ['ห้างทองเยาวราช', '#ffd54a', '#b3121f'], ['ทองคำแท้', '#b3121f', '#ffd54a'], ['ห้างทอง', '#ffe08a', '#8f0f1a'],
        ['ก๋วยเตี๋ยวเยาวราช', '#ffffff', '#c2185b'], ['ภัตตาคาร', '#ffd54a', '#1a237e'], ['โรงแรม', '#7ff7ff', '#10202a']
      ];
      const texCache = texts.map(([tx, fg, bg]) => signTex(tx, { fg, bg, border: fg, glow: fg }));
      // The first three exist as real neon in the Yaowarat painting: [piece, width in metres].
      const painted = [[scn['sign-yaowarat'], 8.6], [scn['sign-thongkham'], 6.6], [scn['sign-hangthong'], 5.4]];
      for (let s = 0.34 * L; s < 0.51 * L; s += 14) {
        const p = S.pointAt(track, s);
        const side = rnd() < 0.5 ? 1 : -1;
        const k = Math.floor(rnd() * texts.length);
        const off = side * (track.wallOffset + 0.5 + rnd() * 2);
        const y = 6 + rnd() * 9;
        if (painted[k] && painted[k][0]) picSign(painted[k][0], painted[k][1], p.x + p.nx * off, y + 0.6, p.z + p.nz * off, Math.atan2(-p.tx, -p.tz));
        else signPlane(texCache[k], 7, 1.75, p.x + p.nx * off, y, p.z + p.nz * off, Math.atan2(-p.tx, -p.tz));
      }
      const lantern = new T.SphereGeometry(0.45, 12, 8);
      lantern.scale(1, 1.25, 1);
      const lanMat = new T.MeshBasicMaterial({ color: new T.Color(2.4, 0.18, 0.12), toneMapped: false });
      const spots = [];
      const lineMat = new T.LineBasicMaterial({ color: 0x221a1a });
      for (let s = 0.345 * L; s < 0.51 * L; s += 22) {
        const p = S.pointAt(track, s), wo = track.wallOffset + 1;
        const pts = [];
        for (let k = 0; k <= 10; k++) {
          const f = k / 10, o = wo - 2 * wo * f;
          const y = 9 - Math.sin(f * Math.PI) * 1.6;
          pts.push(new T.Vector3(p.x + p.nx * o, y, p.z + p.nz * o));
          if (k > 0 && k < 10) spots.push([p.x + p.nx * o, y - 0.6, p.z + p.nz * o]);
        }
        scene.add(new T.Line(new T.BufferGeometry().setFromPoints(pts), lineMat));
      }
      const lan = new T.InstancedMesh(lantern, lanMat, spots.length);
      const m = new T.Matrix4();
      spots.forEach((v, i) => { m.makeTranslation(v[0], v[1], v[2]); lan.setMatrixAt(i, m); });
      scene.add(lan);
    }

    // --- Riverside: water, a temple prang across it, a golden bridge pylon.
    {
      const p = at(0.59), off = track.wallOffset + 196;
      let river;
      if (scn.river) {
        // Open water: everything left of the barrier from the end of Yaowarat round to the expressway,
        // out past the painting that stands across it.
        const i0 = sampleIdx(0.52 * L), i1 = sampleIdx(0.775 * L), o = track.wallOffset + 0.5, r = riverPanel(), pts = [];
        for (let i = i0; i <= i1; i++) pts.push(new T.Vector2(track.x[i] + track.nx[i] * o, track.z[i] + track.nz[i] * o));
        pts.push(new T.Vector2(track.x[i1] + track.nx[i1] * 480, track.z[i1] + track.nz[i1] * 480), new T.Vector2(r.x - r.fx * 330, r.z - r.fz * 330),
          new T.Vector2(track.x[i0] + track.nx[i0] * 420, track.z[i0] + track.nz[i0] * 420));
        const g = new T.ShapeGeometry(new T.Shape(pts));
        g.rotateX(Math.PI / 2); // shape (x, y) -> ground (x, z)
        river = new T.Mesh(g, riverMaterial());
        river.position.y = 0.02;
      } else {
        river = new T.Mesh(new T.PlaneGeometry(900, 380), new T.MeshStandardMaterial({ color: 0x06121d, roughness: 0.28, metalness: 0.5, envMapIntensity: 0.35 }));
        river.rotation.x = -Math.PI / 2;
        river.rotation.z = Math.atan2(p.tx, p.tz) + Math.PI / 2;
        river.position.set(p.x + p.nx * off, 0.01, p.z + p.nz * off);
      }
      scene.add(river);
      const tp = at(0.6), to = track.wallOffset + 170;
      if (!scn.river) prang(tp.x + tp.nx * to, tp.z + tp.nz * to, white, gold); // the painting has the real Wat Arun
      const bp = at(0.555), bo = track.wallOffset + 110; // bridge runs straight out across the river
      const px = bp.x + bp.nx * bo, pz = bp.z + bp.nz * bo;
      const pyl = new T.Mesh(new T.BoxGeometry(3, 70, 3), gold);
      pyl.position.set(px, 35, pz);
      scene.add(pyl);
      const cab = [];
      for (let k = 1; k <= 7; k++) {
        cab.push(new T.Vector3(px, 66, pz), new T.Vector3(px + bp.nx * k * 12, 8, pz + bp.nz * k * 12));
        cab.push(new T.Vector3(px, 66, pz), new T.Vector3(px - bp.nx * k * 12, 8, pz - bp.nz * k * 12));
      }
      const cl = new T.LineSegments(new T.BufferGeometry().setFromPoints(cab), new T.LineBasicMaterial({ color: 0xffd27a }));
      scene.add(cl);
      const deck = new T.Mesh(new T.BoxGeometry(180, 2, 16), new T.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.6 }));
      deck.position.set(px, 7, pz);
      deck.rotation.y = bp.heading; // box long axis (local x) along the track's left normal
      scene.add(deck);
      const ledMat = new T.MeshBasicMaterial({ color: new T.Color(2.4, 0.2, 0.3), toneMapped: false });
      const strip = new T.Mesh(new T.BoxGeometry(180, 0.3, 16.4), ledMat);
      strip.position.set(px, 7, pz); strip.rotation.y = deck.rotation.y;
      scene.add(strip);
      const pier = signTex('ท่าเรือ', { fg: '#ffffff', bg: '#0d47a1', border: '#ffffff', sub: 'Tha Ruea' });
      const q = at(0.575), qo = track.wallOffset + 3;
      signPlane(pier, 4.5, 1.6, q.x + q.nx * qo, 3.2, q.z + q.nz * qo, Math.atan2(-q.nx, -q.nz));
    }

    // --- Lumpini: trees, lake, pavilion on the inside.
    {
      addTrees(0.8, 0.9, 9, [-1], 0.9);
      const p = at(0.85), off = -(track.wallOffset + 70);
      const lx = p.x + p.nx * off, lz = p.z + p.nz * off;
      const lake = new T.Mesh(new T.CircleGeometry(48, 40), new T.MeshStandardMaterial({ color: 0x061420, roughness: 0.25, metalness: 0.5, envMapIntensity: 0.4 }));
      lake.rotation.x = -Math.PI / 2; lake.position.set(lx, 0.02, lz);
      scene.add(lake);
      pavilion(lx + p.nx * 34, lz + p.nz * 34, gold);
      const park = signTex('สวนลุมพินี', { fg: '#ffffff', bg: '#1b5e20', border: '#c8e6c9', sub: 'Lumpini Park' });
      const q = at(0.815), qo = -(track.wallOffset + 2.5);
      signPlane(park, 5, 1.9, q.x + q.nx * qo, 2.8, q.z + q.nz * qo, Math.atan2(q.nx, q.nz));
    }

    // --- Sukhumvit: skytrain viaduct along the outside, a train, a footbridge, shop signs.
    {
      const i0 = sampleIdx(0.885 * L), i1 = sampleIdx(0.995 * L);
      const off = track.wallOffset + 6;
      const b = new Builder();
      const path = [];
      for (let i = i0; i <= i1; i++) {
        const x = track.x[i] + track.nx[i] * off, z = track.z[i] + track.nz[i] * off;
        path.push(new T.Vector3(x, 13.2, z));
        if ((i - i0) % 12 === 0) b.box(x, 0, z, track.tx[i], track.tz[i], 2, 2.4, 12, 4, 4);
        if (i < i1) {
          const j = i + 1;
          const x2 = track.x[j] + track.nx[j] * off, z2 = track.z[j] + track.nz[j] * off;
          const dx = x2 - x, dz = z2 - z, l = Math.hypot(dx, dz) || 1;
          b.box((x + x2) / 2, 12, (z + z2) / 2, dx / l, dz / l, l + 0.1, 9, 1.2, 4, 4, true);
        }
      }
      b.mesh(new T.MeshStandardMaterial({ color: 0x6d717c, roughness: 0.8, emissive: 0x101116, envMapIntensity: 0.35 }));
      const ledMat = new T.MeshBasicMaterial({ color: new T.Color(0.2, 1.6, 2.2), toneMapped: false });
      const lb = new Builder();
      for (let k = 0; k < path.length - 1; k++) {
        const a = path[k], c = path[k + 1], dx = c.x - a.x, dz = c.z - a.z, l = Math.hypot(dx, dz) || 1;
        lb.box((a.x + c.x) / 2, 12.5, (a.z + c.z) / 2, dx / l, dz / l, l + 0.1, 9.24, 0.16, 4, 4);
      }
      lb.mesh(ledMat);
      // Train
      const trainTex = canvasTex(512, 64, (g, w, h) => {
        g.fillStyle = '#d7dbe2'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#0b7a3e'; g.fillRect(0, h * 0.72, w, h * 0.12);
        g.fillStyle = '#1565c0'; g.fillRect(0, h * 0.84, w, h * 0.08);
        for (let x = 12; x < w - 20; x += 34) { g.fillStyle = '#fff6d8'; g.fillRect(x, h * 0.22, 24, h * 0.36); }
      });
      const tmat = new T.MeshStandardMaterial({ map: trainTex, emissive: 0xffffff, emissiveMap: trainTex, emissiveIntensity: 0.5, roughness: 0.4 });
      const cars = [];
      for (let k = 0; k < 4; k++) {
        const m = new T.Mesh(new T.BoxGeometry(3, 3.4, 19), tmat);
        scene.add(m);
        cars.push(m);
      }
      const curve = new T.CatmullRomCurve3(path);
      train = { cars, curve, len: curve.getLength(), u: 0, dir: 1 };
      // Footbridge with banner
      const fp = at(0.93);
      const span = track.wallOffset * 2 + 6, sw = scn.skywalk;
      if (sw) { // the glass skywalk with its LED band, straight from the Sukhumvit painting
        const bh = span / sw.aspect, y = 5.3 + bh / 2;
        const core = new T.Mesh(new T.BoxGeometry(span - 0.2, bh * 0.94, 2.6), new T.MeshStandardMaterial({ color: 0x15171d, roughness: 0.8 }));
        core.position.set(fp.x, y, fp.z); core.rotation.y = fp.heading; scene.add(core);
        picSign(sw, span, fp.x - fp.tx * 1.33, y, fp.z - fp.tz * 1.33, Math.atan2(-fp.tx, -fp.tz), 1.3);
        picSign(sw, span, fp.x + fp.tx * 1.33, y, fp.z + fp.tz * 1.33, Math.atan2(fp.tx, fp.tz), 1.3);
        [-1, 1].forEach((side) => {
          const leg = new T.Mesh(new T.BoxGeometry(1.4, 5.6, 2.2), new T.MeshStandardMaterial({ color: 0x6d717c, roughness: 0.8 }));
          const o = side * (span / 2 - 0.9);
          leg.position.set(fp.x + fp.nx * o, 2.8, fp.z + fp.nz * o); leg.rotation.y = fp.heading; scene.add(leg);
        });
      } else {
        const fb = new T.Mesh(new T.BoxGeometry(span, 1.2, 3.2), new T.MeshStandardMaterial({ color: 0x9aa0aa, roughness: 0.7 }));
        fb.position.set(fp.x, 6.6, fp.z);
        fb.rotation.y = fp.heading;
        scene.add(fb);
        const ban = signTex('ถนนสุขุมวิท', { fg: '#ffffff', bg: '#0d47a1', border: '#ffffff', sub: 'Sukhumvit Road', w: 1024, h: 256 });
        signPlane(ban, 10, 2.5, fp.x - fp.tx * 1.7, 6.4, fp.z - fp.tz * 1.7, Math.atan2(-fp.tx, -fp.tz));
      }
      const shops = [['นวดแผนไทย', '#ffffff', '#6a1b9a'], ['ลดราคา', '#ffeb3b', '#d50000'], ['ร้านอาหาร', '#ffffff', '#e65100'], ['ลดราคา 50%', '#ffffff', '#c51162']];
      for (let k = 0; k < 9; k++) {
        const s = (0.9 + k * 0.0105) * L;
        const p = S.pointAt(track, s);
        const [tx, fg, bg] = shops[k % shops.length];
        const o = -(track.wallOffset + 0.6);
        const pic = k % 4 === 0 ? scn['sign-massage'] : null;
        if (pic) picSign(pic, 6.6, p.x + p.nx * o, 4 + (k % 3) * 2.2, p.z + p.nz * o, Math.atan2(-p.tx, -p.tz));
        else signPlane(signTex(tx, { fg, bg, border: fg, glow: fg }), 6, 1.5, p.x + p.nx * o, 4 + (k % 3) * 2.2, p.z + p.nz * o, Math.atan2(-p.tx, -p.tz));
      }
    }

    // --- Silom expressway: rooftop neon on towers is enough; add a few billboards.
    {
      const boards = [['ROADRED', '#ffffff', '#c3142a', 'สนามถนนกรุงเทพฯ'], ['ทางด่วน', '#ffffff', '#1b5e20', 'Expressway'], ['สีลม · สาทร', '#ffd54a', '#101018', 'Silom · Sathorn']];
      boards.forEach(([tx, fg, bg, sub], k) => {
        const p = at(0.68 + k * 0.045), o = (k % 2 ? 1 : -1) * (track.wallOffset + 9);
        signPlane(signTex(tx, { fg, bg, border: fg, sub, glow: fg }), 16, 4, p.x + p.nx * o, 9, p.z + p.nz * o, Math.atan2(-p.tx, -p.tz));
      });
    }
  }

  function spire(x, z, h, gold, white) {
    const g = new T.Group();
    const base = new T.Mesh(new T.BoxGeometry(8, 6, 8), white); base.position.y = 3; g.add(base);
    const roof = new T.Mesh(new T.ConeGeometry(6, 6, 4), new T.MeshStandardMaterial({ color: 0xb2161f, roughness: 0.5, emissive: 0x2a0004 }));
    roof.position.y = 9; roof.rotation.y = Math.PI / 4; g.add(roof);
    const sp = new T.Mesh(new T.ConeGeometry(1.4, h, 12), gold); sp.position.y = 12 + h / 2; g.add(sp);
    g.position.set(x, 0, z);
    scene.add(g);
  }

  function prang(x, z, white, gold) {
    const g = new T.Group();
    let y = 0;
    [[16, 18, 8], [12, 14, 10], [9, 10.5, 12], [6, 7.5, 12], [3.5, 4.8, 10]].forEach(([r1, r2, h]) => {
      const m = new T.Mesh(new T.CylinderGeometry(r1, r2, h, 16), white);
      m.position.y = y + h / 2; g.add(m); y += h;
    });
    const tip = new T.Mesh(new T.ConeGeometry(2.2, 14, 16), gold); tip.position.y = y + 7; g.add(tip);
    const light = new T.PointLight(0xffd08a, 3, 120, 1.4); light.position.set(0, 20, 30); g.add(light);
    g.position.set(x, 0, z);
    scene.add(g);
  }

  function pavilion(x, z, gold) {
    const g = new T.Group();
    const red = new T.MeshStandardMaterial({ color: 0xa3121b, roughness: 0.5, emissive: 0x200003 });
    const floor = new T.Mesh(new T.BoxGeometry(10, 1, 10), new T.MeshStandardMaterial({ color: 0xe9e3d3, roughness: 0.7 }));
    floor.position.y = 0.5; g.add(floor);
    for (let k = 0; k < 4; k++) {
      const c = new T.Mesh(new T.CylinderGeometry(0.3, 0.3, 5, 8), red);
      c.position.set(k % 2 ? 4 : -4, 3.5, k < 2 ? 4 : -4); g.add(c);
    }
    [[8.5, 3, 6.8], [6.5, 2.6, 8.6], [4.4, 2.4, 10.2]].forEach(([r, h, y]) => {
      const roof = new T.Mesh(new T.ConeGeometry(r, h, 4), red); roof.position.y = y; roof.rotation.y = Math.PI / 4; g.add(roof);
    });
    const tip = new T.Mesh(new T.ConeGeometry(0.4, 4, 8), gold); tip.position.y = 13; g.add(tip);
    const l = new T.PointLight(0xffb36b, 1.6, 40, 1.5); l.position.y = 4; g.add(l);
    g.position.set(x, 0, z);
    scene.add(g);
  }

  function addTrees(f0, f1, every, sides, density) {
    const spots = [];
    for (let s = f0 * track.length; s < f1 * track.length; s += every) {
      const p = S.pointAt(track, s);
      sides.forEach((side) => {
        for (let r = 0; r < 3; r++) {
          if (rnd() > density) continue;
          const o = side * (track.wallOffset + 5 + r * 9 + rnd() * 4);
          const x = p.x + p.nx * o + (rnd() - 0.5) * 4, z = p.z + p.nz * o + (rnd() - 0.5) * 4;
          const near = S.nearest(track, x, z, -1);
          if (Math.hypot(x - near.cx, z - near.cz) < track.wallOffset + 4) continue;
          spots.push([x, z, 0.8 + rnd() * 0.6]);
        }
      });
    }
    const crown = new T.InstancedMesh(new T.IcosahedronGeometry(3.2, 1), new T.MeshStandardMaterial({ color: 0x12331c, roughness: 1, emissive: 0x030d07, flatShading: true, envMapIntensity: 0.15 }), spots.length);
    const trunk = new T.InstancedMesh(new T.CylinderGeometry(0.3, 0.45, 4, 6), new T.MeshStandardMaterial({ color: 0x2a1d14, roughness: 1 }), spots.length);
    const m = new T.Matrix4(), q = new T.Quaternion();
    spots.forEach(([x, z, sc], i) => {
      m.compose(new T.Vector3(x, 2 * sc, z), q, new T.Vector3(sc, sc, sc)); trunk.setMatrixAt(i, m);
      m.compose(new T.Vector3(x, 5.6 * sc, z), q, new T.Vector3(sc, sc * 0.9, sc)); crown.setMatrixAt(i, m);
    });
    scene.add(crown, trunk);
  }

  function buildGantry() {
    const p = at(0), wo = track.wallOffset + 0.8;
    const g = new T.Group();
    const dark = new T.MeshStandardMaterial({ color: 0x1b1b21, metalness: 0.6, roughness: 0.4 });
    [-1, 1].forEach((side) => {
      const leg = new T.Mesh(new T.BoxGeometry(1, 9, 1), dark);
      leg.position.set(side * wo, 4.5, 0); g.add(leg);
    });
    const beam = new T.Mesh(new T.BoxGeometry(wo * 2 + 1, 2.4, 1.2), dark);
    beam.position.y = 9.2; g.add(beam);
    const brand = signTex('ROADRED', { fg: '#ffffff', bg: '#c3142a', sub: 'BANGKOK STREET CIRCUIT · สนามถนนกรุงเทพฯ', subColor: '#ffd54a', w: 2048, h: 256 });
    // Local frame: +z = driving direction, +x = driver's left. Cars on the grid look at the -z face.
    const face = new T.Mesh(new T.PlaneGeometry(wo * 2 - 9, 2.1), new T.MeshBasicMaterial({ map: brand, toneMapped: false }));
    face.material.color.setScalar(1.15);
    face.position.set(-2.2, 9.2, -0.62); face.rotation.y = Math.PI; g.add(face);
    const back = face.clone(); back.position.z = 0.62; back.rotation.y = 0; back.position.x = 2.2; g.add(back);
    const painted = scn.gantry;
    if (painted) {
      // The chequered truss from the Ratchadamnoen painting covers the beam; the name board moves on top
      // and the working start lights sit where the painting has its light panel.
      const strip = new T.Mesh(picGeo(wo * 2 + 1, 2.4), new T.MeshBasicMaterial({ map: painted.map, toneMapped: false }));
      strip.material.color.setScalar(1.2);
      strip.position.set(0, 9.2, -0.62); strip.rotation.y = Math.PI; g.add(strip);
      const top = new T.Mesh(new T.BoxGeometry(wo * 2 - 8.6, 2.5, 0.5), dark);
      top.position.set(0, 11.65, 0); g.add(top);
      face.position.set(0, 11.65, -0.27);
      back.position.set(0, 11.65, 0.27);
      const plate = new T.Mesh(new T.PlaneGeometry(6.9, 2.0), new T.MeshBasicMaterial({ color: 0x08080b }));
      plate.position.set(0, 9.2, -0.625); plate.rotation.y = Math.PI; g.add(plate);
    }
    // Five start lights filling left to right: in the middle of the painted truss,
    // or at the driver's left end of the plain beam.
    const lightG = new T.CircleGeometry(painted ? 0.46 : 0.38, 20);
    for (let k = 0; k < 5; k++) {
      const m = new T.Mesh(lightG, new T.MeshBasicMaterial({ color: 0x2a0508, toneMapped: false }));
      m.position.set(painted ? (2 - k) * 1.25 : wo - 2.2 - k * 0.95, 9.2, -0.63); m.rotation.y = Math.PI;
      g.add(m);
      startLights.push(m);
    }
    g.position.set(p.x, 0, p.z);
    g.rotation.y = p.heading;
    scene.add(g);
  }

  function setStartLights(n, green) {
    startLights.forEach((m, k) => {
      if (green) m.material.color.setRGB(0.2, 2.2, 0.6);
      else if (k < n) m.material.color.setRGB(3, 0.15, 0.2);
      else m.material.color.setRGB(0.16, 0.02, 0.03);
    });
  }

  // Overhead green district signs, as on Thai highways.
  function buildGantrySigns() {
    S.DISTRICTS.forEach((d, k) => {
      if (k === 0) return;
      const p = at(d.from - 0.008), wo = track.wallOffset + 0.6;
      const g = new T.Group();
      const dark = new T.MeshStandardMaterial({ color: 0x5d616b, metalness: 0.5, roughness: 0.5 });
      [-1, 1].forEach((side) => { const leg = new T.Mesh(new T.BoxGeometry(0.5, 8, 0.5), dark); leg.position.set(side * wo, 4, 0); g.add(leg); });
      const beam = new T.Mesh(new T.BoxGeometry(wo * 2, 0.5, 0.5), dark); beam.position.y = 7.8; g.add(beam);
      const tex = signTex(d.th, { fg: '#ffffff', bg: '#00703c', border: '#ffffff', sub: d.en, w: 1024, h: 320 });
      const face = new T.Mesh(new T.PlaneGeometry(8, 2.5), new T.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35 }));
      face.position.set(-wo / 2 + 1, 7.0, -0.3); face.rotation.y = Math.PI; g.add(face);
      g.position.set(p.x, 0, p.z);
      g.rotation.y = p.heading;
      scene.add(g);
    });
  }

  function buildChevrons() {
    const mk = (dir) => canvasTex(256, 96, (g, w, h) => {
      g.fillStyle = '#c3142a'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#ffffff';
      for (let k = 0; k < 3; k++) {
        const cx = 50 + k * 78;
        g.beginPath();
        if (dir > 0) { g.moveTo(cx + 22, 14); g.lineTo(cx - 14, h / 2); g.lineTo(cx + 22, h - 14); g.lineTo(cx + 4, h - 14); g.lineTo(cx - 32, h / 2); g.lineTo(cx + 4, 14); }
        else { g.moveTo(cx - 22, 14); g.lineTo(cx + 14, h / 2); g.lineTo(cx - 22, h - 14); g.lineTo(cx - 4, h - 14); g.lineTo(cx + 32, h / 2); g.lineTo(cx - 4, 14); }
        g.closePath(); g.fill();
      }
    });
    const left = mk(1), right = mk(-1);
    const N = track.count;
    let lastAt = -999;
    for (let i = 0; i < N; i++) {
      const k = track.curv[i];
      if (Math.abs(k) < 1 / 90) continue;
      const a = Math.abs(track.curv[(i - 3 + N) % N]), b = Math.abs(track.curv[(i + 3) % N]);
      if (Math.abs(k) < a || Math.abs(k) < b) continue;
      if (i - lastAt < 30) continue;
      lastAt = i;
      // Board on the outside wall, a little before the apex, facing oncoming cars.
      const j = (i - 14 + N) % N;
      const side = k > 0 ? -1 : 1;
      const o = side * (track.wallOffset + 0.4);
      const x = track.x[j] + track.nx[j] * o, z = track.z[j] + track.nz[j] * o;
      signPlane(k > 0 ? left : right, 4, 1.5, x, 2.1, z, Math.atan2(-track.tx[j], -track.tz[j]), false);
    }
  }

  // ------------------------------------------------------ painted scenery
  // Upright plane for a loaded picture (these textures are not flipped on upload, so v runs downwards).
  function picGeo(w, h) {
    const g = new T.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    return g;
  }

  // A sign or screen cut from a painting; glows like the drawn neon. One material per piece.
  function picSign(piece, w, x, y, z, yaw, gain = 1.25) {
    if (!piece.signMat) {
      piece.signMat = new T.MeshBasicMaterial({ map: piece.map, toneMapped: false });
      piece.signMat.color.setScalar(gain);
    }
    const m = new T.Mesh(picGeo(w, w / piece.aspect), piece.signMat);
    m.position.set(x, y, z);
    m.rotation.y = yaw;
    scene.add(m);
    return m;
  }

  // A painted view standing far behind the barriers, facing (fx, fz); its mask melts the edges into the sky.
  // Returns what the river needs to mirror it.
  function matte(piece, x, z, fx, fz, w, y0 = 0, gain = 1.15) {
    const h = w / piece.aspect, l = Math.hypot(fx, fz);
    const mat = new T.MeshBasicMaterial({ map: piece.map, alphaMap: piece.alpha, transparent: true, depthWrite: false, fog: false });
    mat.color.setScalar(gain);
    const m = new T.Mesh(picGeo(w, h), mat);
    m.position.set(x, y0 + h / 2, z);
    m.rotation.y = Math.atan2(fx, fz);
    m.renderOrder = -1;
    scene.add(m);
    return { mesh: m, x, z, y0, w, h, nx: fx / l, nz: fz / l, gain };
  }

  // Where the river painting stands: dead ahead of the riverside straight, across the water.
  function riverPanel() {
    const a = at(0.585), b = at(0.62);
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
    return { x: b.x + (dx / l) * 320, z: b.z + (dz / l) * 320, fx: -dx / l, fz: -dz / l, w: 360 };
  }

  // River surface: mirrors the sky and, exactly, the painting standing across the water.
  function riverMaterial() {
    if (water) return water;
    const piece = scn.river, r = riverPanel(), h = r.w / piece.aspect;
    water = new T.ShaderMaterial({
      fog: false, side: T.DoubleSide,
      uniforms: {
        dusk: { value: new T.Vector2(1, scn.lumpini ? 1 : 0) }, time: { value: 0 }, map: { value: piece.map }, amap: { value: piece.alpha },
        pc: { value: new T.Vector3(r.x, 0, r.z) }, pn: { value: new T.Vector2(r.fx, r.fz) }, ps: { value: new T.Vector2(r.w, h) }, gain: { value: 1.15 }
      },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: [
        'uniform sampler2D map; uniform sampler2D amap; uniform vec3 pc; uniform vec2 pn; uniform vec2 ps; uniform float gain; uniform float time; varying vec3 vW;',
        SKY_GLSL,
        'void main(){',
        ' vec3 v = normalize(vW - cameraPosition); float dist = length(vW - cameraPosition); vec2 q = vW.xz;',
        ' float w1 = sin(q.x*0.41 + q.y*0.23 + time*0.9) + sin(q.x*0.17 - q.y*0.52 - time*0.7);',
        ' float w2 = sin(q.x*0.29 - q.y*0.37 + time*0.8) + sin(q.x*0.53 + q.y*0.11 + time*1.1);',
        ' float amp = 0.016 / (1.0 + dist * 0.01);',
        ' vec3 n = normalize(vec3(w1 * amp, 1.0, w2 * amp));',
        ' vec3 r = reflect(v, n); r.y = abs(r.y) + 1e-4;',
        ' float fres = 0.3 + 0.7 * pow(1.0 - max(dot(-v, n), 0.0), 4.0);',
        ' vec3 col = vec3(0.004, 0.008, 0.016) + skyColor(normalize(r)) * fres * 0.8;',
        // where the mirrored ray meets the painting
        ' float dn = min(r.x * pn.x + r.z * pn.y, -1e-4);',
        ' float t = ((pc.x - vW.x) * pn.x + (pc.z - vW.z) * pn.y) / dn;',
        ' vec3 hp = vW + r * t;',
        ' vec2 uv = vec2(((hp.x - pc.x) * pn.y - (hp.z - pc.z) * pn.x) / ps.x + 0.5, 1.0 - (hp.y - pc.y) / ps.y);',
        ' vec2 cl = clamp(uv, 0.0, 1.0);',
        ' float a = texture2D(amap, cl).g * step(0.0, t) * step(abs(uv.x - 0.5), 0.5) * step(abs(uv.y - 0.5), 0.5);',
        ' col = mix(col, texture2D(map, cl).rgb * gain * fres, a * 0.9);',
        ' gl_FragColor = vec4(col, 1.0);',
        '#include <tonemapping_fragment>',
        '#include <encodings_fragment>',
        '}'
      ].join('\n')
    });
    return water;
  }

  function buildScenery() {
    const L = track.length, wo = track.wallOffset;
    const facing = (p) => Math.atan2(-p.tx, -p.tz); // a board across the road that oncoming cars read

    // Ratchadamnoen: the Democracy Monument closes the view down the main straight.
    if (scn.monument) {
      const a = at(0.04), b = at(0.16), dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz);
      matte(scn.monument, b.x + (dx / l) * 352, b.z + (dz / l) * 352, -dx / l, -dz / l, 176, -0.6, 1.2);
    }

    // Yaowarat: the neon street carries on where the circuit turns away from it, behind a gate sign.
    if (scn.yaowarat) matte(scn.yaowarat, 414, 318, -0.2, -0.98, 84, -0.5, 1.25);
    if (scn['sign-yaowarat']) {
      const p = S.pointAt(track, 766), w = 17, h = w / scn['sign-yaowarat'].aspect, y = 9.8 + h / 2;
      const pole = new T.MeshStandardMaterial({ color: 0x3a1418, roughness: 0.6, metalness: 0.3 });
      [-1, 1].forEach((side) => {
        const leg = new T.Mesh(new T.BoxGeometry(0.7, y + h / 2, 0.7), pole);
        leg.position.set(p.x + p.nx * side * (wo + 0.9), (y + h / 2) / 2, p.z + p.nz * side * (wo + 0.9));
        leg.rotation.y = p.heading; scene.add(leg);
      });
      const backing = new T.Mesh(new T.BoxGeometry(wo * 2 + 2.5, h + 0.5, 0.5), pole);
      backing.position.set(p.x, y, p.z); backing.rotation.y = p.heading; scene.add(backing);
      picSign(scn['sign-yaowarat'], w, p.x - p.tx * 0.27, y, p.z - p.tz * 0.27, facing(p));
    }
    {
      // Standing neon ornaments on the shopfronts, alternating sides (not where the street opens to the view).
      const kinds = [['neon-diamond', 1.9, 7.6], ['neon-clover', 2.3, 7.2], ['neon-lattice', 4.8, 4.4]];
      let j = 0;
      for (let s = 0.356 * L; s < 0.515 * L; s += 13, j++) {
        const [name, w, y] = kinds[j % 3], piece = scn[name];
        const side = j % 2 ? 1 : -1, f = s / L;
        if (!piece || (side > 0 && scn.yaowarat && f < 0.4)) continue;
        const p = S.pointAt(track, s), o = side * (wo + 1.5);
        picSign(piece, w, p.x + p.nx * o, y, p.z + p.nz * o, facing(p));
      }
    }

    // Riverside: sunset behind Wat Arun and the cable bridge, across open water.
    if (scn.river) {
      const r = riverPanel();
      matte(scn.river, r.x, r.z, r.fx, r.fz, r.w, 0, 1.15);
    }

    // Silom: the expressway skyline ahead of the long right-hander, with its green lane signs overhead.
    if (scn.silom) matte(scn.silom, -590, 330, 0.92, 0.39, 280, -0.5, 1.2);
    if (scn['road-signs']) {
      const steel = new T.MeshStandardMaterial({ color: 0x4b4f58, metalness: 0.5, roughness: 0.5 });
      [0.705, 0.757].forEach((f) => {
        const p = at(f), w = wo * 2 + 1.2, h = w / scn['road-signs'].aspect, y = 7.2 + h / 2;
        [-1, 1].forEach((side) => {
          const leg = new T.Mesh(new T.BoxGeometry(0.6, y + h / 2, 0.6), steel);
          leg.position.set(p.x + p.nx * side * (wo + 0.7), (y + h / 2) / 2, p.z + p.nz * side * (wo + 0.7));
          leg.rotation.y = p.heading; scene.add(leg);
        });
        const beam = new T.Mesh(new T.BoxGeometry(w, h, 0.4), steel);
        beam.position.set(p.x, y, p.z); beam.rotation.y = p.heading; scene.add(beam);
        picSign(scn['road-signs'], w, p.x - p.tx * 0.22, y, p.z - p.tz * 0.22, facing(p), 1.1);
      });
    }

    // Lumpini: the towers beyond the park at dusk, straight ahead of the park section.
    if (scn.lumpini) matte(scn.lumpini, -455, -125, 0, 1, 270, -0.5, 1.0);

    // Sukhumvit: LED screens from the mall front, on posts along the inside.
    if (scn['led-sale']) {
      const post = new T.MeshStandardMaterial({ color: 0x1c1d24, roughness: 0.7, metalness: 0.4 });
      [0.906, 0.948, 0.978].forEach((f) => {
        const p = at(f), w = 8.6, h = w / scn['led-sale'].aspect, o = -(wo + 5.2), y = 5.2 + h / 2;
        const x = p.x + p.nx * o, z = p.z + p.nz * o;
        const leg = new T.Mesh(new T.BoxGeometry(0.8, y, 0.8), post);
        leg.position.set(x, y / 2, z); leg.rotation.y = p.heading; scene.add(leg);
        const backing = new T.Mesh(new T.BoxGeometry(w + 0.4, h + 0.4, 0.5), post);
        backing.position.set(x, y, z); backing.rotation.y = p.heading; scene.add(backing);
        picSign(scn['led-sale'], w, x - p.tx * 0.27, y, z - p.tz * 0.27, facing(p), 1.3);
      });
    }
  }

  // Pieces are optional: one that fails to load is skipped and the plain prop stays.
  async function loadScenery() {
    await Promise.all(Object.keys(SCENERY).map(async (k) => {
      try {
        const [map, alpha] = await Promise.all([loadTexture(`scn-${k}.jpg`, true), SCENERY[k][1] ? loadTexture(`scn-${k}-a.jpg`, false) : null]);
        scn[k] = { map, alpha, aspect: SCENERY[k][0] };
      } catch (e) { console.warn('scenery piece not loaded: ' + k + ' — ' + e.message); }
    }));
  }

  // All or nothing: the city falls back to its drawn windows unless every front arrived.
  async function loadFacades() {
    const names = [...Object.keys(FACADES), ...Object.keys(GROUNDS).map((k) => 'gf-' + k)];
    await Promise.all(names.map(async (k) => {
      try {
        const [map, glow] = await Promise.all([loadTexture(`fac-${k}.jpg`, true), loadTexture(`fac-${k}-e.jpg`, true)]);
        fac[k] = { map, glow };
      } catch (e) { console.warn('building front not loaded: ' + k + ' — ' + e.message); }
    }));
    if (Object.keys(fac).length < names.length) Object.keys(fac).forEach((k) => delete fac[k]);
  }

  // -------------------------------------------------------------- assets
  let loadedBytes = 0;
  function addProgress(n) {
    loadedBytes += n;
    const f = clamp(loadedBytes / ASSET_BYTES, 0, 1);
    $('loadBar').style.width = (f * 100).toFixed(1) + '%';
    $('loadText').textContent = `กำลังโหลดฉาก รถ และนักแข่ง ${(loadedBytes / 1e6).toFixed(1)} / ${(ASSET_BYTES / 1e6).toFixed(1)} MB`;
  }

  async function fetchBytes(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(url + ' (' + res.status + ')');
    if (!res.body || !res.body.getReader) { const b = await res.arrayBuffer(); addProgress(b.byteLength); return b; }
    const reader = res.body.getReader();
    const parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); n += value.length; addProgress(value.length);
    }
    const out = new Uint8Array(n);
    let o = 0;
    parts.forEach((p) => { out.set(p, o); o += p.length; });
    return out.buffer;
  }

  async function loadTexture(name, srgb) {
    const buf = await fetchBytes(ASSET + name);
    const blob = new Blob([buf], { type: 'image/jpeg' });
    let img;
    try { img = await createImageBitmap(blob, { imageOrientation: 'none' }); }
    catch (e) { img = await createImageBitmap(blob); }
    const tex = new T.Texture(img);
    tex.flipY = false;
    tex.encoding = srgb ? T.sRGBEncoding : T.LinearEncoding;
    tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    tex.needsUpdate = true;
    return tex;
  }

  // Models ship as JSON: { format: 'glb', base64 } (see tools/build_assets.py).
  async function fetchModel(base) {
    const doc = JSON.parse(new TextDecoder().decode(await fetchBytes(ASSET + base + '.model.json')));
    const bin = atob(doc.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  async function loadModel(base) {
    const [buf, color, normal, mr] = await Promise.all([
      fetchModel(base),
      loadTexture(base + '-color.jpg', true),
      loadTexture(base + '-normal.jpg', false),
      loadTexture(base + '-mr.jpg', false)
    ]);
    const gltf = await new Promise((res, rej) => new T.GLTFLoader().parse(buf, '', res, rej));
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material;
      m.map = color; m.normalMap = normal; m.roughnessMap = mr; m.metalnessMap = mr;
      m.roughness = 1; m.metalness = 1;
      m.normalScale.set(1, o.geometry.attributes.tangent ? 1 : -1);
      m.envMapIntensity = 1.1;
      m.needsUpdate = true;
    });
    return gltf;
  }

  async function imageURL(name) {
    const buf = await fetchBytes(ASSET + name);
    const blob = new Blob([buf], { type: 'image/jpeg' });
    return await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
  }

  async function loadAssets() {
    const [carG, maleG, femaleG, ...pics] = await Promise.all([
      loadModel('car'), loadModel('driver-male'), loadModel('driver-female'),
      ...DRIVERS.flatMap((d) => [imageURL(d.portrait), imageURL(d.card)])
    ]);
    DRIVERS.forEach((d, k) => { d.portraitURL = pics[k * 2]; d.cardURL = pics[k * 2 + 1]; });
    setupCar(carG.scene);
    setupRivals(carG.scene);
    applyLooks();
    drivers.male = setupDriver(maleG.scene);
    drivers.female = setupDriver(femaleG.scene);
    fillDriverCards();
  }

  // One car in the scene: holder (position, heading) > body (roll, pitch) > model,
  // with tail-light glows and a contact shadow. Only the player's car carries a real headlight.
  let glowTex = null, shadowTex = null, poolTex = null;
  function carVisual(model, isPlayer) {
    const holder = new T.Group(), body = new T.Group();
    holder.add(body);
    body.add(model);
    glowTex = glowTex || canvasTex(64, 64, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    const sprite = (color, x, y, z, s) => {
      const sp = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true }));
      sp.position.set(x, y, z); sp.scale.setScalar(s);
      body.add(sp);
      return sp;
    };
    const tail = [sprite(new T.Color(1.2, 0.04, 0.06), 0.62, 0.78, -2.14, 0.34), sprite(new T.Color(1.2, 0.04, 0.06), -0.62, 0.78, -2.14, 0.34)];
    if (isPlayer) {
      const spot = new T.SpotLight(0xfff1dc, 2.6, 90, 0.42, 0.55, 1.1);
      spot.position.set(0, 0.8, 1.8);
      spot.target.position.set(0, 0, 25);
      body.add(spot, spot.target);
    } else {
      // A pool of light painted on the road stands in for headlights.
      poolTex = poolTex || canvasTex(64, 128, (g, w, h) => {
        const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.setTransform(1, 0, 0, 2, 0, 0); g.fillStyle = gr; g.fillRect(0, 0, w, h);
      });
      const pool = new T.Mesh(new T.PlaneGeometry(5.5, 13), new T.MeshBasicMaterial({ map: poolTex, color: 0x4a443a, blending: T.AdditiveBlending, transparent: true, depthWrite: false }));
      pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.07, 8.4);
      holder.add(pool);
    }
    shadowTex = shadowTex || canvasTex(64, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.setTransform(1, 0, 0, 2, 0, 0); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }, false);
    const sh = new T.Mesh(new T.PlaneGeometry(2.9, 5.6), new T.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.06;
    holder.add(sh);
    scene.add(holder);
    return { holder, body, tail };
  }

  function setupCar(model) {
    model.rotation.y = Math.PI / 2; // model nose is -X; game forward is +Z
    const box = new T.Box3().setFromObject(model);
    const size = box.getSize(new T.Vector3());
    const sc = 4.6 / size.z;
    model.scale.setScalar(sc);
    box.setFromObject(model);
    const c = box.getCenter(new T.Vector3());
    model.position.set(-c.x, -box.min.y, -c.z);
    const v = carVisual(model, true);
    carHolder = v.holder; carBody = v.body; carLights.tail = v.tail;
    model.traverse((o) => { if (o.isMesh && !playerMat) playerMat = o.material; });
    baseMap = playerMat.map; baseMR = playerMat.roughnessMap;
    addCarExtras(v);
    placeCar();
  }

  // Underglow on the road, nitro flames at the exhausts and the light trails behind the tail lights.
  function addCarExtras(v) {
    const pool = canvasTex(64, 128, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.setTransform(1, 0, 0, 2, 0, 0); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    });
    underglow = new T.Mesh(new T.PlaneGeometry(4.6, 7.6), new T.MeshBasicMaterial({ map: pool, blending: T.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    underglow.rotation.x = -Math.PI / 2; underglow.position.y = 0.075; underglow.renderOrder = 1; underglow.visible = false;
    v.holder.add(underglow);

    // Flame: bright at the nozzle, blue, gone at the tip. Two crossed planes pointing backward from the exhaust.
    const flameTex = canvasTex(64, 256, (g, w, h) => {
      const along = g.createLinearGradient(0, 0, 0, h);
      along.addColorStop(0, 'rgba(255,255,255,1)'); along.addColorStop(0.22, 'rgba(170,215,255,0.95)');
      along.addColorStop(0.6, 'rgba(60,110,255,0.45)'); along.addColorStop(1, 'rgba(40,60,255,0)');
      g.fillStyle = along; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'destination-in';
      const across = g.createLinearGradient(0, 0, w, 0);
      across.addColorStop(0, 'rgba(0,0,0,0)'); across.addColorStop(0.5, 'rgba(0,0,0,1)'); across.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = across; g.fillRect(0, 0, w, h);
    });
    const fg = new T.PlaneGeometry(0.24, 1.05);
    fg.translate(0, -0.525, 0); fg.rotateX(Math.PI / 2); // nozzle at the origin, flame along -z
    const fg2 = fg.clone(); fg2.rotateZ(Math.PI / 2);
    const fmat = new T.MeshBasicMaterial({ map: flameTex, color: new T.Color(0.75, 0.95, 2.4), blending: T.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide, fog: false });
    const smat = new T.SpriteMaterial({ map: glowTex, color: new T.Color(0.5, 0.8, 2.4), blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, transparent: true });
    flames = [-1, 1].map((sx) => {
      const f = new T.Group();
      const core = new T.Sprite(smat); core.scale.setScalar(0.36);
      f.add(new T.Mesh(fg, fmat), new T.Mesh(fg2, fmat), core);
      f.position.set(sx * EXHAUST.x, EXHAUST.y, EXHAUST.z);
      f.visible = false;
      v.body.add(f);
      return f;
    });
    trail = makeTrail();
  }

  // Drift effects: soft smoke puffs from the rear tyres (one Points cloud, size and fade per puff) and
  // black skid marks on the tarmac (a ring of quads; the oldest are overwritten).
  const SMOKE_N = 256, SKID_N = 600, REAR = [[0.8, -1.35], [-0.8, -1.35]];
  function makeDriftFx() {
    const puff = canvasTex(64, 64, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    });
    const geo = new T.BufferGeometry();
    const pos = new Float32Array(SMOKE_N * 3), size = new Float32Array(SMOKE_N), alpha = new Float32Array(SMOKE_N);
    geo.setAttribute('position', new T.BufferAttribute(pos, 3).setUsage(T.DynamicDrawUsage));
    geo.setAttribute('size', new T.BufferAttribute(size, 1).setUsage(T.DynamicDrawUsage));
    geo.setAttribute('alpha', new T.BufferAttribute(alpha, 1).setUsage(T.DynamicDrawUsage));
    const mat = new T.ShaderMaterial({
      uniforms: { map: { value: puff }, scale: { value: 400 } },
      vertexShader: 'attribute float size; attribute float alpha; varying float vA; uniform float scale;' +
        'void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = alpha > 0.0 ? size * projectionMatrix[1][1] * scale / -mv.z : 0.0; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform sampler2D map; varying float vA;' +
        'void main(){ float a = texture2D(map, gl_PointCoord).a * vA; if (a < 0.004) discard; gl_FragColor = vec4(0.62, 0.62, 0.68, a); }',
      transparent: true, depthWrite: false
    });
    const smoke = new T.Points(geo, mat);
    smoke.frustumCulled = false;
    scene.add(smoke);

    const sg = new T.BufferGeometry();
    sg.setAttribute('position', new T.BufferAttribute(new Float32Array(SKID_N * 4 * 3), 3).setUsage(T.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < SKID_N; i++) { const a = i * 4; idx.push(a, a + 1, a + 2, a, a + 2, a + 3); }
    sg.setIndex(idx);
    const skids = new T.Mesh(sg, new T.MeshBasicMaterial({ color: 0x030304, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    skids.frustumCulled = false;
    scene.add(skids);
    return { smoke, pos, size, alpha, age: new Float32Array(SMOKE_N).fill(1), vel: new Float32Array(SMOKE_N * 3), next: 0, carry: 0,
      skids, skidNext: 0, last: [null, null] };
  }
  function clearDriftFx() {
    driftFx.alpha.fill(0); driftFx.age.fill(1);
    driftFx.skids.geometry.attributes.position.array.fill(0);
    driftFx.skids.geometry.attributes.position.needsUpdate = true;
    driftFx.smoke.geometry.attributes.alpha.needsUpdate = true;
    driftFx.last = [null, null];
  }
  function updateDriftFx(dt) {
    const fx = driftFx;
    if (!fx) return;
    const on = car.drifting && (state === 'race' || state === 'finish');
    const s = Math.sin(car.h), c = Math.cos(car.h), b = Math.abs(car.driftAngle || 0);
    const wheel = (k) => [car.x + s * REAR[k][1] + c * REAR[k][0], car.z + c * REAR[k][1] - s * REAR[k][0]];
    // smoke
    if (on) {
      fx.carry += dt * (isTouch ? 45 : 80) * Math.min(1, 0.4 + b / 0.5);
      while (fx.carry >= 1) {
        fx.carry -= 1;
        for (let k = 0; k < 2; k++) {
          const i = fx.next, [x, z] = wheel(k);
          fx.next = (fx.next + 1) % SMOKE_N;
          fx.pos[i * 3] = x + (Math.random() - 0.5) * 0.4; fx.pos[i * 3 + 1] = 0.35; fx.pos[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
          fx.vel[i * 3] = car.vx * 0.12 + (Math.random() - 0.5) * 2.2; fx.vel[i * 3 + 1] = 0.5 + Math.random() * 0.8; fx.vel[i * 3 + 2] = car.vz * 0.12 + (Math.random() - 0.5) * 2.2;
          fx.age[i] = 0;
        }
      }
    } else fx.carry = 0;
    let live = false;
    for (let i = 0; i < SMOKE_N; i++) {
      if (fx.age[i] >= 1) { fx.alpha[i] = 0; continue; }
      live = true;
      const a = (fx.age[i] = Math.min(1, fx.age[i] + dt / 1.5));
      const damp = Math.exp(-dt * 1.6);
      fx.vel[i * 3] *= damp; fx.vel[i * 3 + 2] *= damp; fx.vel[i * 3 + 1] += dt * 0.25;
      fx.pos[i * 3] += fx.vel[i * 3] * dt; fx.pos[i * 3 + 1] += fx.vel[i * 3 + 1] * dt; fx.pos[i * 3 + 2] += fx.vel[i * 3 + 2] * dt;
      fx.size[i] = 0.8 + a * 3.6;
      fx.alpha[i] = 0.34 * Math.pow(1 - a, 1.6) * Math.min(1, a * 10);
    }
    fx.smoke.visible = live;
    if (live) {
      const g = fx.smoke.geometry.attributes;
      g.position.needsUpdate = g.size.needsUpdate = g.alpha.needsUpdate = true;
      fx.smoke.material.uniforms.scale.value = innerHeight * renderer.getPixelRatio() * 0.5;
    }
    // skid marks: a quad from where each rear tyre was to where it is
    const sp = fx.skids.geometry.attributes.position;
    let dirty = false;
    for (let k = 0; k < 2; k++) {
      if (!on) { fx.last[k] = null; continue; }
      const p = wheel(k), q = fx.last[k];
      if (!q) { fx.last[k] = p; continue; }
      const dx = p[0] - q[0], dz = p[1] - q[1], d = Math.hypot(dx, dz);
      if (d < 0.4) continue;
      if (d > 6) { fx.last[k] = p; continue; } // the car was put somewhere else
      const w = 0.11 + 0.05 * Math.min(1, b / 0.5), nx = (-dz / d) * w, nz = (dx / d) * w, v = fx.skidNext * 4;
      sp.setXYZ(v, q[0] - nx, 0.03, q[1] - nz); sp.setXYZ(v + 1, q[0] + nx, 0.03, q[1] + nz);
      sp.setXYZ(v + 2, p[0] + nx, 0.03, p[1] + nz); sp.setXYZ(v + 3, p[0] - nx, 0.03, p[1] - nz);
      fx.skidNext = (fx.skidNext + 1) % SKID_N;
      fx.last[k] = p;
      dirty = true;
    }
    if (dirty) sp.needsUpdate = true;
  }

  // Two ribbons (one per tail light) rebuilt every frame from where the lights have just been, turned to face the camera.
  function makeTrail() {
    const n = 2 * TRAIL_N * 2, geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(new Float32Array(n * 3), 3).setUsage(T.DynamicDrawUsage));
    geo.setAttribute('color', new T.BufferAttribute(new Float32Array(n * 3), 3).setUsage(T.DynamicDrawUsage));
    const idx = [];
    for (let k = 0; k < 2; k++) for (let i = 0; i < TRAIL_N - 1; i++) { const a = (k * TRAIL_N + i) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    const mesh = new T.Mesh(geo, new T.MeshBasicMaterial({ vertexColors: true, blending: T.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide, fog: false }));
    mesh.frustumCulled = false; mesh.visible = false;
    scene.add(mesh);
    return { mesh, hist: [[], []], color: new T.Color(), level: 0 };
  }

  const tTan = new T.Vector3(), tCam = new T.Vector3(), tSide = new T.Vector3();
  function updateTrail(dt) {
    if (!trail || !carBody) return;
    const it = S.lookItem('trail', shownLook().trail);
    const lit = !!(it && it.css);
    // In the garage the car is parked, so show the trail as if it were moving; on the road it grows with speed.
    const want = !lit ? 0 : state === 'garage' ? 1 : clamp((car.speed - 18) / 20, 0, 1) * (car.boosting ? 1.35 : 1);
    trail.level += (want - trail.level) * (1 - Math.exp(-dt * 6));
    trail.mesh.visible = trail.level > 0.01;
    if (lit) trail.color.set(it.css);
    if (!trail.mesh.visible) { trail.hist[0].length = trail.hist[1].length = 0; return; }
    carBody.updateWorldMatrix(true, false);
    const back = tTan.set(-Math.sin(car.h), 0, -Math.cos(car.h));
    for (let k = 0; k < 2; k++) {
      const h = trail.hist[k], p = TAIL[k].clone().applyMatrix4(carBody.matrixWorld);
      if (state === 'garage') {
        h.length = 0;
        for (let i = 0; i < TRAIL_N; i++) h.push(p.clone().addScaledVector(back, i * 0.1));
        continue;
      }
      if (h.length && h[0].distanceToSquared(p) > 100) h.length = 0; // the car was put somewhere else
      h.unshift(p);
      const len = Math.min(3, 0.8 + Math.max(0, car.speed) * 0.035);
      let d = 0;
      for (let i = 1; i < h.length; i++) { d += h[i].distanceTo(h[i - 1]); if (d > len || i >= TRAIL_N - 1) { h.length = i + 1; break; } }
    }
    const pos = trail.mesh.geometry.attributes.position, col = trail.mesh.geometry.attributes.color, c = trail.color;
    for (let k = 0; k < 2; k++) {
      const h = trail.hist[k], n = h.length;
      for (let i = 0; i < TRAIL_N; i++) {
        const v = (k * TRAIL_N + i) * 2;
        if (i >= n || n < 2) {
          const q = n ? h[n - 1] : carBody.position; // park unused points on the last one, dark
          pos.setXYZ(v, q.x, q.y, q.z); pos.setXYZ(v + 1, q.x, q.y, q.z);
          col.setXYZ(v, 0, 0, 0); col.setXYZ(v + 1, 0, 0, 0);
          continue;
        }
        tTan.subVectors(h[Math.max(0, i - 1)], h[Math.min(n - 1, i + 1)]).normalize();
        tCam.subVectors(camera.position, h[i]).normalize();
        tSide.crossVectors(tTan, tCam).normalize();
        const u = i / (n - 1), w = 0.05 * (1 - 0.6 * u), f = Math.pow(1 - u, 2.2) * trail.level * 1.5;
        pos.setXYZ(v, h[i].x + tSide.x * w, h[i].y + tSide.y * w, h[i].z + tSide.z * w);
        pos.setXYZ(v + 1, h[i].x - tSide.x * w, h[i].y - tSide.y * w, h[i].z - tSide.z * w);
        col.setXYZ(v, c.r * f, c.g * f, c.b * f); col.setXYZ(v + 1, c.r * f, c.g * f, c.b * f);
      }
    }
    pos.needsUpdate = true; col.needsUpdate = true;
  }

  // ---- looks: paint and finish are recoloured copies of the car's own textures, made once per choice.
  const shownLook = () => Object.assign({}, garage.look, trial ? { [trial.kind]: trial.id } : {});
  function applyLooks() {
    if (!playerMat || !garage) return;
    const lk = shownLook();
    const paint = S.lookItem('paint', lk.paint), finish = S.lookItem('finish', lk.finish), glow = S.lookItem('glow', lk.glow);
    playerMat.map = paintTexOf(paint);
    playerMat.roughnessMap = playerMat.metalnessMap = finishTexOf(finish);
    playerMat.envMapIntensity = finish.env ?? 1.1;
    playerMat.needsUpdate = true;
    playerCss = paint.css;
    if (underglow) {
      underglow.visible = !!glow.css;
      if (glow.css) underglow.material.color.set(glow.css).multiplyScalar(1.9);
    }
  }
  function paintTexOf(p) {
    if (!p.hue && p.hue !== 0) return baseMap; // the factory crimson
    return (texCache.paint[p.id] = texCache.paint[p.id] || repaint(baseMap, p) || baseMap);
  }
  function finishTexOf(f) {
    if (f.rough === undefined || !baseMR) return baseMR; // the factory gloss
    return (texCache.finish[f.id] = texCache.finish[f.id] || refinish(f) || baseMR);
  }
  // Which texels of the body texture are the crimson paint (the same test repaint uses).
  const isPaint = (r, g, b) => { const mx = Math.max(r, g, b), c = mx - Math.min(r, g, b); return r === mx && mx >= 26 && c >= mx * 0.4 && Math.abs(g - b) <= c * 0.4; };
  function paintMaskOf(N) {
    if (paintMask) return paintMask;
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(baseMap.image, 0, 0, N, N);
    const d = g.getImageData(0, 0, N, N).data;
    paintMask = new Uint8Array(N * N);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) paintMask[j] = isPaint(d[i], d[i + 1], d[i + 2]) ? 1 : 0;
    return paintMask;
  }
  // Copy of the roughness/metalness texture with the painted panels set to this finish (G = roughness, B = metalness).
  function refinish(f) {
    try {
      const N = 1024, mask = paintMaskOf(N), cv = document.createElement('canvas');
      cv.width = cv.height = N;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(baseMR.image, 0, 0, N, N);
      const img = g.getImageData(0, 0, N, N), d = img.data, R = Math.round(f.rough * 255), M = Math.round(f.metal * 255);
      for (let j = 0; j < mask.length; j++) if (mask[j]) { d[j * 4 + 1] = R; d[j * 4 + 2] = M; }
      g.putImageData(img, 0, 0);
      const out = new T.CanvasTexture(cv);
      out.flipY = false; out.encoding = T.LinearEncoding; out.anisotropy = baseMR.anisotropy;
      return out;
    } catch (e) { console.warn('finish failed', e); return null; }
  }

  // Rivals drive the same GT07 with the crimson paint rotated to their own colour.
  function setupRivals(model) {
    field.entries.forEach((e) => {
      if (e.isPlayer) return;
      const paint = PAINT[e.id] || { hue: e.hue, gain: 1.15, css: '#ffffff' };
      const m = model.clone(true);
      m.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        o.material.roughnessMap = o.material.metalnessMap = baseMR;
        const map = repaint(baseMap, paint);
        if (map) o.material.map = map;
        else { o.material.map = null; o.material.color.set(paint.css); } // could not read the pixels: flat colour
      });
      const v = carVisual(m, false);
      rivals.push({ entry: e, holder: v.holder, body: v.body, tail: v.tail, prev: 0 });
    });
    placeCar();
  }

  // Copy of the base-colour texture with the crimson paint moved to paint.hue (HSV; saturation times paint.sat).
  function repaint(tex, paint) {
    try {
      const N = 1024, cv = document.createElement('canvas');
      cv.width = cv.height = N;
      const g = cv.getContext('2d', { willReadFrequently: true });
      g.drawImage(tex.image, 0, 0, N, N);
      const img = g.getImageData(0, 0, N, N), d = img.data;
      const hp = (((paint.hue % 360) + 360) % 360) / 60, sector = Math.floor(hp), fx = 1 - Math.abs((hp % 2) - 1);
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], gr = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, gr, b), c = mx - Math.min(r, gr, b);
        if (!isPaint(r, gr, b)) continue;
        const v = Math.min(255, mx * paint.gain), cc = v * (c / mx) * (paint.sat ?? 1), x = cc * fx, m = v - cc;
        let R = 0, G = 0, B = 0;
        if (sector === 0) { R = cc; G = x; } else if (sector === 1) { R = x; G = cc; } else if (sector === 2) { G = cc; B = x; }
        else if (sector === 3) { G = x; B = cc; } else if (sector === 4) { R = x; B = cc; } else { R = cc; B = x; }
        d[i] = R + m; d[i + 1] = G + m; d[i + 2] = B + m;
      }
      g.putImageData(img, 0, 0);
      const out = new T.CanvasTexture(cv);
      out.flipY = false; out.encoding = T.sRGBEncoding; out.anisotropy = tex.anisotropy;
      return out;
    } catch (e) { console.warn('repaint failed', e); return null; }
  }

  // ---- drivers: rigged A-pose models, arms lowered by aiming bones in world space.
  function bone(root, name) { let b = null; root.traverse((o) => { if (o.isBone && o.name === name) b = o; }); return b; }

  function aim(root, b, child, dir) {
    root.updateMatrixWorld(true);
    const a = b.getWorldPosition(new T.Vector3()), c = child.getWorldPosition(new T.Vector3());
    const q = new T.Quaternion().setFromUnitVectors(c.sub(a).normalize(), dir.clone().normalize());
    const wq = b.getWorldQuaternion(new T.Quaternion());
    const pq = b.parent.getWorldQuaternion(new T.Quaternion());
    b.quaternion.copy(pq.invert().multiply(q.multiply(wq)));
  }

  function setupDriver(model) {
    const g = new T.Group();
    g.add(model);
    model.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    model.updateMatrixWorld(true);
    const head = bone(model, 'Head'), front = bone(model, 'headfront');
    const fwd = new T.Vector3(0, 0, 1);
    if (head && front) {
      const v = front.getWorldPosition(new T.Vector3()).sub(head.getWorldPosition(new T.Vector3()));
      v.y = 0;
      if (v.lengthSq() > 1e-8) fwd.copy(v.normalize());
    }
    // Face local +Z.
    model.rotation.y = -Math.atan2(fwd.x, fwd.z);
    model.updateMatrixWorld(true);
    ['Left', 'Right'].forEach((side) => {
      const arm = bone(model, side + 'Arm'), fore = bone(model, side + 'ForeArm'), hand = bone(model, side + 'Hand');
      if (!arm || !fore || !hand) return;
      const sx = Math.sign(fore.getWorldPosition(new T.Vector3()).x - arm.getWorldPosition(new T.Vector3()).x) || 1;
      aim(g, arm, fore, new T.Vector3(sx * 0.2, -1, 0.02));
      aim(g, fore, hand, new T.Vector3(sx * 0.12, -1, 0.18));
    });
    const spine = bone(model, 'Spine01'), neck = bone(model, 'Head');
    g.userData = { spine, head: neck, spineQ: spine && spine.quaternion.clone(), headQ: neck && neck.quaternion.clone() };
    g.visible = false;
    scene.add(g);
    return g;
  }

  function idleDriver(g, time) {
    const u = g.userData;
    if (u.head) turnWorld(u.head, u.headQ, Math.sin(time * 0.6) * 0.28);
    if (u.spine) turnWorld(u.spine, u.spineQ, Math.sin(time * 0.6 + 0.8) * 0.06);
  }

  // Rotate a bone about the world up axis, starting from its rest pose.
  const UP = new T.Vector3(0, 1, 0), _pq = new T.Quaternion(), _wq = new T.Quaternion();
  function turnWorld(b, rest, angle) {
    b.parent.getWorldQuaternion(_pq);
    _wq.setFromAxisAngle(UP, angle);
    b.quaternion.copy(_pq).invert().multiply(_wq).multiply(_pq).multiply(rest);
  }

  function currentDriver() { return drivers[DRIVERS[driverIdx].id]; }

  function showDriverBesideCar(show) {
    Object.values(drivers).forEach((g) => (g.visible = false));
    const g = currentDriver();
    car.padLeft = g && show ? 2.4 : 0; // rivals leave room for whoever stands there
    if (!g || !show) return;
    const f = new T.Vector3(Math.sin(car.h), 0, Math.cos(car.h));
    const left = new T.Vector3(Math.cos(car.h), 0, -Math.sin(car.h));
    g.position.set(car.x, 0, car.z).addScaledVector(left, 2.1).addScaledVector(f, -0.2);
    g.rotation.y = car.h + 2.5; // turned back toward the camera, which sits behind and to the left
    g.visible = true;
  }

  function placeCar() {
    if (carHolder) { carHolder.position.set(car.x, 0, car.z); carHolder.rotation.y = car.h; }
    rivals.forEach((r) => { const c = r.entry.car; r.holder.position.set(c.x, 0, c.z); r.holder.rotation.y = c.h; });
  }

  // --------------------------------------------------------------- input
  const KEYS = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', Space: 'brake', ShiftLeft: 'nitro', ShiftRight: 'nitro' };
  function bindInput() {
    addEventListener('keydown', (e) => {
      const k = KEYS[e.code];
      if (k) { input[k] = true; e.preventDefault(); return; }
      if (e.repeat) return;
      if (e.code === 'KeyC') cycleCamera();
      else if (e.code === 'KeyR' && state === 'race') { S.resetCar(car, track); toast('รีเซ็ตรถกลับเลน'); }
      else if (e.code === 'KeyM') Sound.toggle();
      else if (e.code === 'KeyB') toggleBloom();
      else if (e.code === 'Escape' && state === 'garage') closeGarage();
      else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
      else if (e.code === 'Enter' && state === 'select' && !(e.target && e.target.tagName === 'BUTTON')) beginRace();
    });
    addEventListener('keyup', (e) => { const k = KEYS[e.code]; if (k) { input[k] = false; e.preventDefault(); } });
    addEventListener('blur', () => Object.keys(input).forEach((k) => (input[k] = false)));
    document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'race') togglePause(); });
    document.querySelectorAll('[data-key]').forEach((btn) => {
      const k = btn.dataset.key;
      const on = (e) => { e.preventDefault(); input[k] = true; btn.classList.add('on'); try { btn.setPointerCapture(e.pointerId); } catch (_) {} };
      const off = (e) => { e.preventDefault(); if (k === 'up' && input.up) gasUpT = performance.now(); input[k] = false; btn.classList.remove('on'); };
      btn.addEventListener('pointerdown', on);
      btn.addEventListener('pointerup', off);
      btn.addEventListener('pointercancel', off);
      btn.addEventListener('lostpointercapture', off);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  function readInput() {
    const v = { throttle: input.up, reverse: input.down, brake: input.brake, nitro: input.nitro, steer: (input.left ? 1 : 0) - (input.right ? 1 : 0) };
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads && [...pads].find((p) => p && p.connected);
    if (gp) {
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.12) v.steer = -ax;
      if (gp.buttons[7] && gp.buttons[7].value > 0.2) v.throttle = true;
      if (gp.buttons[6] && gp.buttons[6].value > 0.2) v.reverse = true;
      if (gp.buttons[0] && gp.buttons[0].pressed) v.brake = true;
      if ((gp.buttons[1] && gp.buttons[1].pressed) || (gp.buttons[5] && gp.buttons[5].pressed)) v.nitro = true;
      if (gp.buttons[12] && gp.buttons[12].pressed) v.throttle = true;
      if (gp.buttons[13] && gp.buttons[13].pressed) v.reverse = true;
    }
    // Space on the throttle while steering hard at speed swings the tail out (S.stepCar); Space alone is a plain brake.
    // On a phone the right thumb leaves the gas pedal to tap the brake, so a gas pedal let go just now still counts.
    v.drift = v.brake && (v.throttle || performance.now() - gasUpT < 400);
    return v;
  }

  function cycleCamera() {
    camMode = (camMode + 1) % 3;
    toast(['กล้อง: ไล่หลัง', 'กล้อง: ไกล', 'กล้อง: ฝากระโปรง'][camMode]);
  }

  // --------------------------------------------------------------- sound
  const Sound = {
    ctx: null, on: true,
    init() {
      if (this.ctx) { this.ctx.resume && this.ctx.resume(); return; }
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = 0.45; this.master.connect(c.destination);
      this.o1 = c.createOscillator(); this.o1.type = 'sawtooth';
      this.o2 = c.createOscillator(); this.o2.type = 'square';
      this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 700;
      this.eg = c.createGain(); this.eg.gain.value = 0;
      const g2 = c.createGain(); g2.gain.value = 0.3;
      this.o1.connect(this.lp); this.o2.connect(g2); g2.connect(this.lp); this.lp.connect(this.eg); this.eg.connect(this.master);
      this.o1.start(); this.o2.start();
      const buf = c.createBuffer(1, c.sampleRate, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = c.createBufferSource(); this.noise.buffer = buf; this.noise.loop = true;
      this.bp = c.createBiquadFilter(); this.bp.type = 'bandpass'; this.bp.frequency.value = 2100; this.bp.Q.value = 2.5;
      this.sg = c.createGain(); this.sg.gain.value = 0;
      this.noise.connect(this.bp); this.bp.connect(this.sg); this.sg.connect(this.master); this.noise.start();
      this.nb = c.createBiquadFilter(); this.nb.type = 'bandpass'; this.nb.frequency.value = 800; this.nb.Q.value = 0.7;
      this.ng = c.createGain(); this.ng.gain.value = 0;
      this.noise.connect(this.nb); this.nb.connect(this.ng); this.ng.connect(this.master);
    },
    update(rpm, throttle, slip, active, boost = false) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime, f = (42 + rpm * 150) * (boost ? 1.08 : 1);
      this.o1.frequency.setTargetAtTime(f, now, 0.04);
      this.o2.frequency.setTargetAtTime(f * 0.5, now, 0.04);
      this.lp.frequency.setTargetAtTime(380 + rpm * (throttle ? 1500 : 700), now, 0.08);
      this.eg.gain.setTargetAtTime(active ? 0.07 + rpm * 0.07 : 0, now, 0.12);
      this.sg.gain.setTargetAtTime(active ? clamp((Math.abs(slip) - 2.2) * 0.03, 0, 0.11) : 0, now, 0.05);
      this.ng.gain.setTargetAtTime(active && boost ? 0.16 : 0, now, 0.06);
    },
    beep(freq, dur = 0.18, vol = 0.18) {
      if (!this.ctx) return;
      const c = this.ctx, o = c.createOscillator(), g = c.createGain();
      o.type = 'square'; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
      o.connect(g); g.connect(this.master); o.start(); o.stop(c.currentTime + dur + 0.02);
    },
    thump(v) {
      if (!this.ctx) return;
      const c = this.ctx, src = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
      src.buffer = this.noise.buffer; f.type = 'lowpass'; f.frequency.value = 400;
      g.gain.setValueAtTime(clamp(v / 15, 0.05, 0.5), c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.25);
      src.connect(f); f.connect(g); g.connect(this.master); src.start(); src.stop(c.currentTime + 0.3);
    },
    toggle() {
      this.on = !this.on;
      if (this.master) this.master.gain.value = this.on ? 0.45 : 0;
      toast(this.on ? 'เสียง: เปิด' : 'เสียง: ปิด');
    }
  };

  // ------------------------------------------------------------------ UI
  function buildUI() {
    $('lapsInfo').textContent = `${LAPS} รอบ · ${(track.length / 1000).toFixed(2)} กม.`;
    $('startBtn').addEventListener('click', beginRace);
    $('againBtn').addEventListener('click', () => { hideResults(); restartRace(); });
    $('changeBtn').addEventListener('click', () => { hideResults(); toSelect(); });
    $('resumeBtn').addEventListener('click', togglePause);
    $('restartBtn').addEventListener('click', () => { togglePause(); restartRace(); });
    $('quitBtn').addEventListener('click', () => { togglePause(); toSelect(); });
    $('pauseBtn').addEventListener('click', togglePause);
    $('retryBtn').addEventListener('click', () => location.reload());
    document.body.classList.toggle('touch', isTouch);
    const ri = $('rivalInfo');
    ri.textContent = `คู่แข่ง AI ${S.AI_PROFILES.length} คัน`;
    field.entries.forEach((e) => {
      if (e.isPlayer) return;
      const tag = document.createElement('span'), dot = document.createElement('i');
      dot.style.background = paintOf(e);
      tag.append(dot, e.name);
      ri.append(tag);
    });
    setText('posOf', '/' + field.entries.length);
    const lw = $('levels');
    lw.textContent = '';
    Object.keys(S.LEVELS).forEach((k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = S.LEVELS[k].th;
      b.dataset.level = k;
      b.addEventListener('click', () => setLevel(k));
      lw.append(b);
      levelBtns.push(b);
    });
    setLevel(level);
    updateBestText();
    buildGarage();
  }

  // The grid is rebuilt with this level at the next start (restartRace).
  function setLevel(k) {
    level = k;
    levelBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.level === k)));
    $('levelNote').textContent = S.LEVELS[k].note;
    try { localStorage.setItem('roadred.level', k); } catch (e) { /* storage off */ }
  }

  function fillDriverCards() {
    const wrap = $('drivers');
    wrap.textContent = '';
    DRIVERS.forEach((d, k) => {
      const b = document.createElement('button');
      b.className = 'card';
      b.type = 'button';
      b.setAttribute('aria-pressed', String(k === driverIdx));
      const img = document.createElement('img');
      img.className = 'full'; img.src = d.cardURL; img.alt = '';
      const face = document.createElement('img');
      face.className = 'face'; face.src = d.portraitURL; face.alt = '';
      const meta = document.createElement('span');
      meta.className = 'meta';
      const nm = document.createElement('b'); nm.textContent = d.name;
      const tg = document.createElement('small'); tg.textContent = d.note;
      meta.append(nm, tg);
      b.append(img, face, meta);
      b.addEventListener('click', () => { driverIdx = k; fillDriverCards(); showDriverBesideCar(true); updateHudDriver(); });
      wrap.append(b);
    });
    updateHudDriver();
  }

  function updateHudDriver() {
    const d = DRIVERS[driverIdx];
    if (d.portraitURL) $('hudFace').src = d.portraitURL;
    $('hudName').textContent = d.name;
  }

  function updateBestText() {
    const b = bestEver();
    $('bestInfo').textContent = b != null ? `สถิติรอบดีที่สุด ${S.formatTime(b)}` : 'ยังไม่มีสถิติ ลองทำเวลาดูเลย';
  }

  function bestEver() {
    const a = saved.best, b = race && race.best;
    if (a == null) return b ?? null;
    if (b == null) return a;
    return Math.min(a, b);
  }

  let toastTimer = 0;
  function toast(msg, big) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.toggle('big', !!big);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), big ? 2200 : 1400);
  }

  function setState(s) {
    state = s;
    document.body.dataset.state = s;
    $('loading').hidden = s !== 'loading';
    $('select').hidden = s !== 'select';
    $('garage').hidden = s !== 'garage';
    const nos = garage.parts.nitro > 0;
    $('nosBox').hidden = !nos;
    $('nitroPad').hidden = !nos;
    $('hud').hidden = !(s === 'race' || s === 'countdown' || s === 'paused' || s === 'finish');
    $('touch').hidden = !(isTouch && (s === 'race' || s === 'countdown'));
    if (s === 'select') { showDriverBesideCar(true); updateBestText(); updateMoney(); snapOrbit(); }
    if (s === 'garage') showDriverBesideCar(false);
  }

  function beginRace() {
    if (state !== 'select') return;
    Sound.init();
    restartRace();
  }

  function restartRace() {
    newField();
    placeCar();
    showDriverBesideCar(false);
    lastDistrict = null;
    countdownT = 0; lightsOut = 2.9 + Math.random() * 0.6; hudCache.lights = -1; acc = 0; prevSpeed = 0;
    setStartLights(0);
    $('cdLights').querySelectorAll('i').forEach((i) => i.className = '');
    $('countdown').hidden = false;
    snapCamera();
    setState('countdown');
  }

  function toSelect() {
    newField();
    placeCar();
    setStartLights(0);
    $('countdown').hidden = true;
    setState('select');
  }

  function togglePause() {
    if (state === 'race' || state === 'countdown') { state = 'paused'; $('pause').hidden = false; $('touch').hidden = true; Sound.update(0, false, 0, false); }
    else if (state === 'paused') { $('pause').hidden = true; setState(race.time > 0 ? 'race' : 'countdown'); }
  }

  function showResults() {
    const best = race.best;
    const record = saved.best != null && best != null && best < saved.best; // beat an earlier best lap
    S.bankDrift(car); car.driftEv = null; // a slide still running at the flag counts
    const prize = S.prizeFor(field.player.place, field.level, record, car.driftBank);
    garage.money += prize.total;
    saveGarage();
    updateMoney();
    $('resPrize').textContent = '+' + baht(prize.total);
    $('resPrizeNote').textContent = `อันดับ ${field.player.place} ระดับ${S.LEVELS[field.level].th} ${baht(prize.place)}` + (prize.record ? ` · สถิติรอบใหม่ +${baht(prize.record)}` : '') + (car.driftBank ? ` · ดริฟต์ ${pts(car.driftBank)} คะแนน` + (prize.drift ? ` +${baht(prize.drift)}` : '') : '') + ` · มี ${baht(garage.money)}`;
    try {
      if (saved.best == null || best < saved.best) { saved.best = best; localStorage.setItem('roadred.best', JSON.stringify(best)); }
    } catch (e) { /* storage off */ }
    const total = race.lapTimes.reduce((a, b) => a + b, 0);
    $('resTotal').textContent = S.formatTime(total);
    const list = $('resLaps');
    list.textContent = '';
    race.lapTimes.forEach((lt, k) => {
      const li = document.createElement('li');
      const a = document.createElement('span'); a.textContent = `รอบ ${k + 1}`;
      const b = document.createElement('b'); b.textContent = S.formatTime(lt);
      if (lt === best) li.className = 'best';
      li.append(a, b);
      list.append(li);
    });
    $('resDriver').textContent = `${DRIVERS[driverIdx].name} · ระดับ${S.LEVELS[field.level].th}`;
    $('resFace').src = DRIVERS[driverIdx].portraitURL || '';
    orderKey = '';
    renderOrder();
    $('results').hidden = false;
  }
  function hideResults() { $('results').hidden = true; }

  // Finishing order. Rivals still on track are listed as running and filled in when they cross the line.
  let orderKey = '';
  function renderOrder() {
    const order = S.standings(field);
    const key = order.map((e) => e.id + (e.race.finished ? '*' : '')).join();
    if (key === orderKey) return;
    orderKey = key;
    const me = field.player, lead = order[0].race.finishTime;
    $('resTitle').textContent = me.place === 1 ? 'ชนะเลิศ!' : `อันดับ ${me.place} จาก ${order.length}`;
    const list = $('resOrder');
    list.textContent = '';
    order.forEach((e) => {
      const li = document.createElement('li');
      if (e.isPlayer) li.className = 'me';
      const n = document.createElement('span'); n.className = 'n'; n.textContent = String(e.place);
      const dot = document.createElement('i'); dot.style.background = paintOf(e);
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = e.isPlayer ? `${DRIVERS[driverIdx].name} (คุณ)` : e.name;
      const tm = document.createElement('b');
      tm.textContent = !e.race.finished ? 'ยังวิ่งอยู่' : e.place === 1 ? S.formatTime(e.race.finishTime) : '+' + (e.race.finishTime - lead).toFixed(2);
      li.append(n, dot, nm, tm);
      list.append(li);
    });
  }

  // -------------------------------------------------------------- garage
  const baht = (n) => '฿' + Math.round(n).toLocaleString('en-US');
  function saveGarage() { try { localStorage.setItem('roadred.garage', JSON.stringify(garage)); } catch (e) { /* storage off */ } }
  function updateMoney() { $('selMoney').textContent = baht(garage.money); $('gMoney').textContent = baht(garage.money); }

  function buildGarage() {
    $('garageBtn').addEventListener('click', openGarage);
    $('resGarageBtn').addEventListener('click', () => { hideResults(); toSelect(); openGarage(); });
    $('gDone').addEventListener('click', closeGarage);
    $('gTabPower').addEventListener('click', () => showTab('power'));
    $('gTabLooks').addEventListener('click', () => showTab('looks'));
    $('gBuyBtn').addEventListener('click', buyTrial);
    // Drag across the scene to turn the car round.
    $('view').addEventListener('pointerdown', (e) => { if (state === 'garage') dragX = e.clientX; });
    addEventListener('pointermove', (e) => { if (dragX !== null) { garageYaw -= (e.clientX - dragX) * 0.008; dragX = e.clientX; } });
    addEventListener('pointerup', () => (dragX = null));
    addEventListener('pointercancel', () => (dragX = null));
    updateMoney();
  }

  function openGarage() {
    if (state !== 'select') return;
    Sound.init();
    trial = null;
    setState('garage');
    showTab(gTab);
  }
  function closeGarage() {
    if (state !== 'garage') return;
    trial = null;
    applyLooks();
    setState('select');
  }
  function showTab(k) {
    gTab = k;
    $('gTabPower').setAttribute('aria-selected', String(k === 'power'));
    $('gTabLooks').setAttribute('aria-selected', String(k === 'looks'));
    $('gPower').hidden = k !== 'power';
    $('gLooks').hidden = k !== 'looks';
    if (k !== 'looks' && trial) { trial = null; applyLooks(); }
    renderGarage();
  }
  function renderGarage() {
    updateMoney();
    renderStats();
    renderParts();
    renderLooks();
    const bar = $('gBuy');
    bar.hidden = !trial;
    if (trial) {
      const it = S.lookItem(trial.kind, trial.id), ok = garage.money >= it.cost;
      $('gBuyName').textContent = `ลอง${S.LOOKS[trial.kind].th}: ${it.th}`;
      const b = $('gBuyBtn');
      b.textContent = ok ? `ซื้อ ${baht(it.cost)}` : `เงินไม่พอ (${baht(it.cost)})`;
      b.disabled = !ok;
    }
  }

  // Figures for the car as it is now, against a fully built one.
  function renderStats() {
    const now = S.perfOf(S.specFor(garage.parts)), stock = S.perfOf(S.CAR), top = S.perfOf(S.specFor({ engine: 3, tires: 3, brakes: 3, nitro: 3, diff: 3 }));
    // 25 % for stock, full for the top build; times and distances: shorter is better.
    const share = (v, a, b) => 0.25 + 0.75 * clamp((v - a) / (b - a), 0, 1);
    const rows = [
      ['ความเร็วสูงสุด', `${Math.round(now.top)} กม./ชม.`, share(now.top, stock.top, top.top)],
      ['0–100 กม./ชม.', `${now.t100.toFixed(2)} วิ`, share(1 / now.t100, 1 / stock.t100, 1 / top.t100)],
      ['การเกาะถนน', `${Math.round(now.grip * 100)}%`, share(now.grip, stock.grip, top.grip)],
      ['ระยะเบรก 100–0', `${now.stop.toFixed(1)} ม.`, share(1 / now.stop, 1 / stock.stop, 1 / top.stop)],
      ['ไนตรัส', now.nitro ? `${now.nitro.toFixed(1)} วิ · ${Math.round(now.nitroTop)} กม./ชม.` : 'ไม่มี', now.nitro / top.nitro],
      ['ดริฟต์ 2 วิ', `140→${Math.round(now.driftKeep * 140)} กม./ชม.`, share(now.driftKeep, stock.driftKeep, top.driftKeep)]
    ];
    const wrap = $('gStats');
    wrap.textContent = '';
    rows.forEach(([label, val, f]) => {
      const a = document.createElement('span'); a.textContent = label;
      const m = document.createElement('span'); m.className = 'meter';
      const i = document.createElement('i'); i.style.width = (f * 100).toFixed(0) + '%';
      m.append(i);
      const b = document.createElement('b'); b.textContent = val;
      wrap.append(a, m, b);
    });
  }

  // What the next step of a part changes, in the figures above.
  function nextStepText(k) {
    if (S.partCost(garage, k) === null) return 'ติดตั้งครบ 3 ขั้นแล้ว';
    const a = S.perfOf(S.specFor(garage.parts)), b = S.perfOf(S.specFor(Object.assign({}, garage.parts, { [k]: garage.parts[k] + 1 })));
    if (k === 'engine') return `ขั้นถัดไป: เร็วสุด ${Math.round(b.top)} กม./ชม., 0–100 ใน ${b.t100.toFixed(2)} วิ`;
    if (k === 'tires') return `ขั้นถัดไป: เกาะถนน ${Math.round(b.grip * 100)}%`;
    if (k === 'brakes') return `ขั้นถัดไป: เบรกจาก 100 ใน ${b.stop.toFixed(1)} ม.`;
    if (k === 'diff') return `ขั้นถัดไป: ดริฟต์ 2 วิ จาก 140 เหลือ ${Math.round(b.driftKeep * 140)} กม./ชม., เติม N2O ${Math.round(b.driftNos * 100)}%/วิ ขณะดริฟต์` + (garage.parts.diff ? '' : ' (เร่ง + เลี้ยว + แตะ Space)');
    return `ขั้นถัดไป: ถัง ${b.nitro.toFixed(1)} วิ, เร็วสุดขณะกด ${Math.round(b.nitroTop)} กม./ชม.` + (a.nitro ? '' : ' (กด Shift หรือปุ่ม N2O)');
  }
  function renderParts() {
    const wrap = $('gParts');
    wrap.textContent = '';
    Object.keys(S.PARTS).forEach((k) => {
      const p = S.PARTS[k], n = garage.parts[k], cost = S.partCost(garage, k);
      const card = document.createElement('div'); card.className = 'part';
      const nm = document.createElement('span'); nm.className = 'nm';
      const pips = document.createElement('span'); pips.className = 'pips';
      pips.setAttribute('aria-label', `ขั้น ${n} จาก ${p.cost.length}`);
      for (let i = 0; i < p.cost.length; i++) { const d = document.createElement('i'); if (i < n) d.className = 'on'; pips.append(d); }
      nm.append(p.th, pips);
      const note = document.createElement('small'); note.textContent = `${p.note} · ${nextStepText(k)}`;
      let act;
      if (cost === null) { act = document.createElement('span'); act.className = 'full'; act.textContent = 'สุดแล้ว'; }
      else {
        act = document.createElement('button'); act.type = 'button'; act.className = 'buy'; act.dataset.part = k;
        const ok = garage.money >= cost;
        const top = document.createElement('span'); top.textContent = ok ? `อัปเกรดขั้น ${n + 1}` : 'เงินไม่พอ';
        const pr = document.createElement('b'); pr.textContent = baht(cost);
        act.append(top, pr);
        act.disabled = !ok;
        act.addEventListener('click', () => buyPart(k));
      }
      card.append(nm, act, note);
      wrap.append(card);
    });
  }
  function buyPart(k) {
    const name = S.PARTS[k].th;
    if (!S.buyPart(garage, k)) return;
    saveGarage();
    car.spec = S.specFor(garage.parts); // the parked car too; the next grid is built with it anyway
    Sound.beep(660, 0.12, 0.14); setTimeout(() => Sound.beep(990, 0.2, 0.14), 110);
    toast(`${name} ขั้น ${garage.parts[k]} ติดตั้งแล้ว`);
    if (k === 'nitro') flameDemo = 1.4;
    setState('garage'); // nitro button and gauge may need to appear
    renderGarage();
  }

  function renderLooks() {
    const wrap = $('gLooks');
    wrap.textContent = '';
    const shown = shownLook();
    Object.keys(S.LOOKS).forEach((kind) => {
      const grp = document.createElement('div'); grp.className = 'lookGroup';
      const title = document.createElement('p'); title.textContent = S.LOOKS[kind].th;
      const row = document.createElement('div'); row.className = 'swatches';
      S.LOOKS[kind].items.forEach((it) => {
        const own = garage.owned[kind].includes(it.id), worn = garage.look[kind] === it.id, trying = !!trial && trial.kind === kind && trial.id === it.id;
        const b = document.createElement('button'); b.type = 'button'; b.className = 'sw';
        b.dataset.kind = kind; b.dataset.id = it.id;
        if (own) b.classList.add('own');
        if (trying) b.classList.add('try');
        b.setAttribute('aria-pressed', String(shown[kind] === it.id));
        const dot = document.createElement('i');
        if (kind === 'finish') dot.className = 'f-' + it.id;
        else if (it.css) dot.style.background = it.css;
        else dot.className = 'none';
        const txt = document.createElement('span');
        const nm = document.createElement('b'); nm.textContent = it.th;
        const st = document.createElement('small'); st.textContent = worn ? 'ใช้อยู่' : own ? 'มีแล้ว' : baht(it.cost);
        txt.append(nm, st);
        b.append(dot, txt);
        b.addEventListener('click', () => pickLook(kind, it.id));
        row.append(b);
      });
      grp.append(title, row);
      wrap.append(grp);
    });
  }
  // Owned: put it on. Not owned: try it on the car, with the buy bar underneath.
  function pickLook(kind, id) {
    if (garage.owned[kind].includes(id)) { trial = null; S.setLook(garage, kind, id); saveGarage(); }
    else trial = trial && trial.kind === kind && trial.id === id ? null : { kind, id };
    applyLooks();
    renderGarage();
  }
  function buyTrial() {
    if (!trial) return;
    const it = S.lookItem(trial.kind, trial.id), kind = trial.kind;
    if (S.setLook(garage, kind, trial.id) !== 'bought') return;
    trial = null;
    saveGarage();
    Sound.beep(660, 0.12, 0.14); setTimeout(() => Sound.beep(990, 0.2, 0.14), 110);
    toast(`ซื้อ${S.LOOKS[kind].th} ${it.th} แล้ว`);
    applyLooks();
    renderGarage();
  }

  // ------------------------------------------------------------- minimap
  function makeMinimap() {
    const cv = $('minimap'), size = 180, dpr = Math.min(2, devicePixelRatio || 1);
    cv.width = size * dpr; cv.height = size * dpr;
    let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
    for (let i = 0; i < track.count; i++) {
      minx = Math.min(minx, track.x[i]); maxx = Math.max(maxx, track.x[i]);
      minz = Math.min(minz, track.z[i]); maxz = Math.max(maxz, track.z[i]);
    }
    const sc = (size - 24) / Math.max(maxx - minx, maxz - minz);
    const ox = (size - (maxx - minx) * sc) / 2, oz = (size - (maxz - minz) * sc) / 2;
    // Map so that the view matches the chase direction at the start (north = +z up).
    const P = (x, z) => [(ox + (maxx - x) * sc) * dpr, (oz + (maxz - z) * sc) * dpr];
    const bg = document.createElement('canvas');
    bg.width = cv.width; bg.height = cv.height;
    const g = bg.getContext('2d');
    g.lineJoin = 'round';
    const path = () => { g.beginPath(); for (let i = 0; i <= track.count; i++) { const [x, y] = P(track.x[i % track.count], track.z[i % track.count]); i ? g.lineTo(x, y) : g.moveTo(x, y); } };
    path(); g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 9 * dpr; g.stroke();
    path(); g.strokeStyle = '#f2f2f5'; g.lineWidth = 3 * dpr; g.stroke();
    const [sx, sy] = P(track.x[0], track.z[0]);
    g.fillStyle = '#ffd54a'; g.fillRect(sx - 4 * dpr, sy - 4 * dpr, 8 * dpr, 8 * dpr);
    const ctx = cv.getContext('2d');
    return { draw() {
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(bg, 0, 0);
      field.entries.forEach((e) => {
        if (e.isPlayer) return;
        const [rx, ry] = P(e.car.x, e.car.z);
        ctx.beginPath(); ctx.arc(rx, ry, 4.4 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = paintOf(e); ctx.fill();
        ctx.strokeStyle = 'rgba(8,7,12,.75)'; ctx.lineWidth = 1.2 * dpr; ctx.stroke();
      });
      const [x, y] = P(car.x, car.z);
      ctx.save(); ctx.translate(x, y); ctx.rotate(-car.h);
      ctx.fillStyle = playerCss; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.moveTo(0, -8 * dpr); ctx.lineTo(6 * dpr, 6 * dpr); ctx.lineTo(-6 * dpr, 6 * dpr); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    } };
  }

  // ------------------------------------------------------------ cameras
  const tmpV = new T.Vector3();
  function chaseTarget(out, look) {
    const ch = camMode === 2 ? car.h : car.h - (car.driftAngle || 0) * 0.7; // in a slide, follow the path more than the nose
    const f = tmpV.set(Math.sin(ch), 0, Math.cos(ch));
    const sp = Math.max(0, car.speed);
    if (camMode === 2) {
      out.set(car.x, 1.32, car.z).addScaledVector(f, 0.6); // f follows the nose here
      look.set(car.x, 1.0, car.z).addScaledVector(f, 25);
      return;
    }
    const back = camMode === 1 ? 11 : 6.8, up = camMode === 1 ? 4.4 : 2.45;
    out.set(car.x, up + sp * 0.004, car.z).addScaledVector(f, -(back + sp * 0.03));
    look.set(car.x, 1.15, car.z).addScaledVector(f, 5);
  }

  function snapCamera() { chaseTarget(camPos, camLook); camera.position.copy(camPos); camera.lookAt(camLook); }

  const want = new T.Vector3(), wantLook = new T.Vector3();
  // Slow sweep behind and to the left of the parked car: the driver in front of it, the grid ahead.
  function orbitTarget(out, look) {
    if (state === 'garage') {
      // Closer and all the way round; dragging turns it.
      const a = car.h + garageYaw, r = 6.3;
      out.set(car.x + Math.sin(a) * r, 1.7, car.z + Math.cos(a) * r);
      const n = S.nearest(track, out.x, out.z, car.hint), lim = track.wallOffset - 1.2;
      if (Math.abs(n.offset) > lim) { const d = Math.sign(n.offset) * lim - n.offset; out.x += n.nx * d; out.z += n.nz * d; }
      look.set(car.x, 0.7, car.z);
      return;
    }
    const a = car.h + 2.5 + Math.sin(t * 0.18) * 0.4;
    const after = state === 'finish'; // results: stand further back, the free part of the screen is narrower
    const r = after ? 10 : 7.8, ahead = after ? 0.2 : 1.6;
    out.set(car.x + Math.sin(a) * r, 2.2 + Math.sin(t * 0.3) * 0.3, car.z + Math.cos(a) * r);
    // Stay on the road side of the walls wherever the car has stopped.
    const n = S.nearest(track, out.x, out.z, car.hint), lim = track.wallOffset - 1.4;
    if (Math.abs(n.offset) > lim) { const d = Math.sign(n.offset) * lim - n.offset; out.x += n.nx * d; out.z += n.nz * d; }
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    look.set(car.x + fz * 0.9 + fx * ahead, 1.0, car.z - fx * 0.9 + fz * ahead);
  }
  function snapOrbit() { orbitTarget(camPos, camLook); camera.fov = 50; }

  const lastCar = { x: 0, z: 0 }, viewShift = { x: 0, y: 0 };
  function updateCamera(dt) {
    const resultsUp = state === 'finish' && !$('results').hidden;
    if (state === 'select' || state === 'garage' || state === 'loading' || resultsUp) {
      orbitTarget(want, wantLook);
      camPos.lerp(want, 1 - Math.exp(-dt * 2.2));
      camLook.lerp(wantLook, 1 - Math.exp(-dt * 3));
      camera.fov += (50 - camera.fov) * (1 - Math.exp(-dt * 3));
    } else {
      chaseTarget(want, wantLook);
      // Ride along with the car, so only the swing of the camera is smoothed and it never falls behind at speed.
      const dx = car.x - lastCar.x, dz = car.z - lastCar.z;
      if (dx * dx + dz * dz < 100) { camPos.x += dx; camPos.z += dz; camLook.x += dx; camLook.z += dz; }
      const k = camMode === 2 ? 1 : 1 - Math.exp(-dt * 7);
      camPos.lerp(want, k);
      camLook.lerp(wantLook, camMode === 2 ? 1 : 1 - Math.exp(-dt * 10));
      const fov = 62 + clamp(car.speed / S.CAR.maxSpeed, 0, 1) * 14 + (car.boosting ? 7 : 0);
      camera.fov += (fov - camera.fov) * (1 - Math.exp(-dt * 4));
    }
    camera.position.copy(camPos);
    if (shake > 0.01) {
      camera.position.x += (Math.random() - 0.5) * shake;
      camera.position.y += (Math.random() - 0.5) * shake;
      shake *= Math.exp(-dt * 8);
    }
    camera.lookAt(camLook);
    lastCar.x = car.x; lastCar.z = car.z;
    // Slide the picture clear of whatever panel is open, so the car stays in the free part of the screen.
    const w = innerWidth, h = innerHeight;
    let ox = 0, oy = 0;
    if (state === 'select' || state === 'garage') { if (w > 700) ox = -Math.min(430, w * 0.44) / 2; else oy = h * 0.27; } // panel on the left / sheet at the bottom
    else if (resultsUp && w >= 1000) ox = -(Math.min(620, w * 0.54) + 28) / 2;                    // results docked on the left
    const ease = 1 - Math.exp(-dt * 5);
    viewShift.x += (ox - viewShift.x) * ease; viewShift.y += (oy - viewShift.y) * ease;
    if (Math.abs(viewShift.x) > 0.5 || Math.abs(viewShift.y) > 0.5) camera.setViewOffset(w, h, viewShift.x, viewShift.y, w, h);
    else if (camera.view && camera.view.enabled) camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- loop
  let hudCache = {};
  function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }

  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, clock.getDelta());
    t += dt;
    if (state !== 'paused') update(dt);
    if (composer) composer.render(); else renderer.render(scene, camera);
  }

  function update(dt) {
    if (water) water.uniforms.time.value += dt;
    if (train) {
      train.u += (dt * 14 * train.dir) / train.len;
      if (train.u > 1 || train.u < 0) { train.dir *= -1; train.u = clamp(train.u, 0, 1); }
      train.cars.forEach((m, k) => {
        const u = clamp(train.u - (k * 20 * train.dir) / train.len, 0, 1);
        const p = train.curve.getPointAt(u), tn = train.curve.getTangentAt(u);
        m.position.set(p.x, p.y + 1.7, p.z);
        m.rotation.y = Math.atan2(tn.x, tn.z);
      });
    }
    Object.values(drivers).forEach((g) => g.visible && idleDriver(g, t));
    if (state === 'garage' && dragX === null && garageSpin) garageYaw += dt * 0.22;

    let inp = { throttle: false, reverse: false, brake: false, steer: 0 };
    if (state === 'countdown') {
      countdownT += dt;
      const n = Math.min(5, Math.floor(countdownT / 0.55));
      if (n !== hudCache.lights) {
        hudCache.lights = n;
        setStartLights(n);
        $('cdLights').querySelectorAll('i').forEach((el, k) => (el.className = k < n ? 'red' : ''));
        if (n > 0) Sound.beep(440);
      }
      if (countdownT >= lightsOut) {
        setStartLights(5, true);
        $('cdLights').querySelectorAll('i').forEach((el) => (el.className = 'green'));
        Sound.beep(880, 0.4, 0.22);
        toast('ไป!', true);
        setTimeout(() => { $('countdown').hidden = true; setStartLights(0); }, 900);
        hudCache.lights = -1;
        setState('race');
      }
    } else if (state === 'race') {
      inp = readInput();
    } else if (state === 'finish') {
      finishT += dt;
      inp = { throttle: false, reverse: false, brake: finishT > 0.8, steer: clamp(-car.offset * 0.08, -0.4, 0.4) };
    }

    if (state === 'race' || state === 'finish' || state === 'countdown') {
      acc += dt;
      const step = 1 / 120;
      while (acc >= step) {
        acc -= step;
        const res = S.stepField(field, track, inp, step, state !== 'countdown');
        const bump = Math.max(car.hit, res.contact);
        if (bump > 3) { shake = Math.min(0.6, bump * 0.04); Sound.thump(bump); }
        if (state === 'race') {
          const ev = res.player;
          if (ev === 'finish') { state = 'finish'; finishT = 0; toast(field.player.place === 1 ? 'ชนะเลิศ!' : `เข้าเส้นชัย อันดับ ${field.player.place}`, true); setState('finish'); }
          else if (ev === 'best') toast(`รอบเร็วสุด ${S.formatTime(race.best)}`, true);
          else if (ev === 'lap') toast(race.lap === race.laps ? 'รอบสุดท้าย!' : `รอบ ${race.lap}/${race.laps}`, true);
        }
      }
      if (state === 'finish' && finishT > 1.2 && Math.abs(car.speed) < 0.6 && $('results').hidden) {
        showDriverBesideCar(true);
        showResults();
      }
      if (state === 'finish' && !$('results').hidden) renderOrder();
    }

    // Car visuals
    if (carHolder) {
      placeCar();
      const longA = (car.speed - prevSpeed) / Math.max(dt, 1e-3);
      prevSpeed = car.speed;
      const roll = clamp(car.yawRate * car.speed * 0.0035, -0.05, 0.05);
      const pitch = clamp(-longA * 0.0035, -0.035, 0.035);
      carBody.rotation.z += (roll - carBody.rotation.z) * (1 - Math.exp(-dt * 6));
      carBody.rotation.x += (pitch - carBody.rotation.x) * (1 - Math.exp(-dt * 6));
      const brakeOn = car.braking || (state === 'finish');
      carLights.tail.forEach((s) => { s.material.color.setRGB(brakeOn ? 3 : 1.1, 0.04, 0.06); s.scale.setScalar(brakeOn ? 0.55 : 0.34); });
      // Nitro flames (and a short burst in the garage when the kit is fitted).
      flameDemo = Math.max(0, flameDemo - dt);
      const burn = (car.boosting && state !== 'garage') || flameDemo > 0;
      flameLevel += ((burn ? 1 : 0) - flameLevel) * (1 - Math.exp(-dt * 14));
      flames.forEach((f) => {
        f.visible = flameLevel > 0.02;
        if (f.visible) { const w = 0.75 + 0.35 * flameLevel; f.scale.set(w, w, flameLevel * (0.8 + Math.random() * 0.45)); }
      });
      if (underglow && underglow.visible) underglow.material.opacity = 0.88 + 0.12 * Math.sin(t * 2.6);
      const ease = 1 - Math.exp(-dt * 6);
      rivals.forEach((r) => {
        const c = r.entry.car;
        const la = (c.speed - r.prev) / Math.max(dt, 1e-3);
        r.prev = c.speed;
        r.body.rotation.z += (clamp(c.yawRate * c.speed * 0.0035, -0.05, 0.05) - r.body.rotation.z) * ease;
        r.body.rotation.x += (clamp(-la * 0.0035, -0.035, 0.035) - r.body.rotation.x) * ease;
        r.tail.forEach((s) => { s.material.color.setRGB(c.braking ? 3 : 1.1, 0.04, 0.06); s.scale.setScalar(c.braking ? 0.55 : 0.34); });
      });
    }

    // HUD
    if (state === 'race' || state === 'countdown' || state === 'finish') {
      const kmh = Math.round(Math.abs(car.speed) * 3.6);
      setText('spd', String(kmh));
      const gi = S.gearInfo(car.speed, car.spec || S.CAR);
      setText('gear', String(gi.gear));
      $('rpm').style.width = (gi.rpm * 100).toFixed(0) + '%';
      if (garage.parts.nitro > 0) {
        const box = $('nosBox');
        $('nos').style.width = (car.nitro * 100).toFixed(0) + '%';
        box.classList.toggle('burn', !!car.boosting);
        box.classList.toggle('low', !car.boosting && car.nitro < 0.15);
      }
      updateDriftHud(dt);
      setText('lap', `${Math.min(race.lap, race.laps)}/${race.laps}`);
      const place = field.player.place;
      if (hudCache.pos !== String(place)) {
        // Flash green when a place is gained, red when one is lost.
        const el = $('pos'), was = Number(hudCache.pos);
        el.classList.remove('up', 'down');
        if (state === 'race' && was) { void el.offsetWidth; el.classList.add(place < was ? 'up' : 'down'); }
        setText('pos', String(place));
      }
      setText('lapTime', S.formatTime(race.time - race.lapStart));
      setText('bestLap', S.formatTime(race.best ?? bestEver()));
      setText('totalTime', S.formatTime(race.time));
      $('wrong').hidden = !race.wrongWay;
      const d = S.districtAt(track, car.s);
      if (state === 'race' && d.key !== lastDistrict) { if (lastDistrict) toast(`${d.th} · ${d.en}`); lastDistrict = d.key; }
      if (minimap) minimap.draw();
      Sound.update(gi.rpm, inputActive(), car.slip, state !== 'select', car.boosting);
    } else {
      Sound.update(0.2, false, 0, false);
    }
    updateCamera(dt);
    updateTrail(dt);
    updateDriftFx(dt);
  }

  function inputActive() { return input.up || input.down; }

  const pts = (n) => Math.round(n).toLocaleString('en-US');
  function updateDriftHud(dt) {
    if (car.driftEv) {
      driftFlash = { kind: car.driftEv, n: car.driftLast, t: 1.4 };
      if (car.driftEv === 'bank' && state === 'race') Sound.beep(1180, 0.1, 0.08);
      car.driftEv = null;
    }
    let show = false, cls = '';
    if (state === 'race' && (car.drifting || car.driftChain > 0)) {
      show = true;
      setText('driftLabel', 'ดริฟต์');
      setText('driftPts', pts(car.driftChain));
      setText('driftMult', car.driftMult > 1 ? `×${car.driftMult}` : '');
    } else if (driftFlash && driftFlash.t > 0) {
      driftFlash.t -= dt;
      show = true;
      cls = driftFlash.kind;
      setText('driftLabel', driftFlash.kind === 'bank' ? 'เก็บคะแนนดริฟต์' : 'ชนกำแพง');
      setText('driftPts', driftFlash.kind === 'bank' ? '+' + pts(driftFlash.n) : 'คะแนนหาย');
      setText('driftMult', '');
    }
    setText('driftTotal', car.driftBank > 0 ? `รวม ${pts(car.driftBank)}` : '');
    if (hudCache.driftShow !== show) { hudCache.driftShow = show; $('drift').hidden = !show; }
    if (hudCache.driftCls !== cls) { hudCache.driftCls = cls; $('drift').className = cls; }
  }

  // Debug handle (read-only views) for testing from the console.
  window.__roadred = { get car() { return car; }, get race() { return race; }, get field() { return field; }, get level() { return level; }, get garage() { return garage; }, get trial() { return trial; }, get playerMap() { return playerMat && playerMat.map; }, view(yaw) { garageYaw = yaw; garageSpin = false; }, get scenery() { return Object.keys(scn); }, get facades() { return Object.keys(fac); }, get state() { return state; }, get track() { return track; }, input, snap() { placeCar(); snapCamera(); } };

  // ---------------------------------------------------------------- go
  const boot = window.claude?.hot?.ready ? (fn) => window.claude.hot.ready(fn) : (fn) => fn(window.claude?.hot?.data ?? {});
  boot(start);
})();
