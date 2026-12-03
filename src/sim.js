/* RoadRed — pure simulation: track, car physics, laps. No three.js here, so it
   runs in the browser (window.RoadRedSim) and in node tests (require). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RoadRedSim = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Bangkok street circuit, stylised. Control points (x, z) in metres, driven in order.
  const CONTROL = [
    [-250, 0], [-60, 0], [140, 0],            // Ratchadamnoen straight (start/finish)
    [300, 30], [380, 140], [360, 270],         // sweep along the palace wall
    [285, 330], [195, 300], [100, 340],        // Yaowarat S-curves
    [10, 320], [-60, 370],                     // Chinatown exit
    [-160, 420], [-300, 400],                  // riverside
    [-420, 320], [-470, 190],                  // expressway long curve
    [-450, 80], [-380, 20]                     // park edge + Sukhumvit kink
  ];

  // District bands by lap fraction (start line = 0).
  const DISTRICTS = [
    { key: 'royal', from: 0.00, to: 0.17, th: 'ราชดำเนิน', en: 'Ratchadamnoen' },
    { key: 'palace', from: 0.17, to: 0.33, th: 'กำแพงวัง', en: 'Palace Wall' },
    { key: 'chinatown', from: 0.33, to: 0.52, th: 'เยาวราช', en: 'Yaowarat' },
    { key: 'river', from: 0.52, to: 0.66, th: 'ริมเจ้าพระยา', en: 'Riverside' },
    { key: 'express', from: 0.66, to: 0.80, th: 'ทางด่วนสีลม', en: 'Silom Expressway' },
    { key: 'park', from: 0.80, to: 0.90, th: 'สวนลุมพินี', en: 'Lumpini Park' },
    { key: 'sukhumvit', from: 0.90, to: 1.00, th: 'สุขุมวิท', en: 'Sukhumvit' }
  ];

  const TRACK = { halfWidth: 7, curb: 1.4, wallOffset: 10.5, spacing: 2 };

  function centripetal(p0, p1, p2, p3, u) {
    const k = (a, b) => Math.max(Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5), 1e-4);
    const t0 = 0, t1 = t0 + k(p0, p1), t2 = t1 + k(p1, p2), t3 = t2 + k(p2, p3);
    const t = t1 + (t2 - t1) * u;
    const mix = (a, b, ta, tb) => [
      ((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta),
      ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta)
    ];
    const a1 = mix(p0, p1, t0, t1), a2 = mix(p1, p2, t1, t2), a3 = mix(p2, p3, t2, t3);
    const b1 = mix(a1, a2, t0, t2), b2 = mix(a2, a3, t1, t3);
    return mix(b1, b2, t1, t2);
  }

  function buildTrack(control = CONTROL, opts = {}) {
    const cfg = Object.assign({}, TRACK, opts);
    const n = control.length;
    // Dense polyline through the closed spline.
    const dense = [];
    for (let i = 0; i < n; i++) {
      const p0 = control[(i - 1 + n) % n], p1 = control[i], p2 = control[(i + 1) % n], p3 = control[(i + 2) % n];
      for (let j = 0; j < 60; j++) dense.push(centripetal(p0, p1, p2, p3, j / 60));
    }
    const cum = [0];
    for (let i = 1; i <= dense.length; i++) {
      const a = dense[i - 1], b = dense[i % dense.length];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const length = cum[dense.length];
    const count = Math.round(length / cfg.spacing);
    const step = length / count;
    const x = new Float64Array(count), z = new Float64Array(count);
    let seg = 0;
    for (let i = 0; i < count; i++) {
      const s = i * step;
      while (cum[seg + 1] < s) seg++;
      const a = dense[seg], b = dense[(seg + 1) % dense.length];
      const f = (s - cum[seg]) / (cum[seg + 1] - cum[seg] || 1);
      x[i] = a[0] + (b[0] - a[0]) * f;
      z[i] = a[1] + (b[1] - a[1]) * f;
    }
    const tx = new Float64Array(count), tz = new Float64Array(count);
    const nx = new Float64Array(count), nz = new Float64Array(count), curv = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const p = (i - 1 + count) % count, q = (i + 1) % count;
      let dx = x[q] - x[p], dz = z[q] - z[p];
      const l = Math.hypot(dx, dz) || 1;
      tx[i] = dx / l; tz[i] = dz / l;
      nx[i] = tz[i]; nz[i] = -tx[i]; // left normal
    }
    for (let i = 0; i < count; i++) {
      const p = (i - 1 + count) % count, q = (i + 1) % count;
      const a1 = Math.atan2(tx[p], tz[p]), a2 = Math.atan2(tx[q], tz[q]);
      let d = a2 - a1;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      curv[i] = d / (2 * step); // + = turning left
    }
    return Object.assign({}, cfg, { x, z, tx, tz, nx, nz, curv, count, step, length });
  }

  function districtAt(track, s) {
    const f = ((s % track.length) + track.length) % track.length / track.length;
    return DISTRICTS.find(d => f >= d.from && f < d.to) || DISTRICTS[0];
  }

  // Closest point on the centre line. hint = last sample index (-1 = full search).
  function nearest(track, px, pz, hint = -1) {
    const { x, z, count } = track;
    let best = -1, bestD = Infinity;
    const scan = (i) => {
      const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    };
    if (hint < 0) for (let i = 0; i < count; i++) scan(i);
    else for (let k = -30; k <= 30; k++) scan((hint + k + count) % count);
    // Refine on the two neighbouring segments.
    let out = null;
    for (const [a, b] of [[(best - 1 + count) % count, best], [best, (best + 1) % count]]) {
      const ex = x[b] - x[a], ez = z[b] - z[a];
      const l2 = ex * ex + ez * ez || 1;
      const t = Math.max(0, Math.min(1, ((px - x[a]) * ex + (pz - z[a]) * ez) / l2));
      const cx = x[a] + ex * t, cz = z[a] + ez * t;
      const d2 = (px - cx) ** 2 + (pz - cz) ** 2;
      if (!out || d2 < out.d2) out = { a, t, cx, cz, d2 };
    }
    const i = out.a, j = (i + 1) % count;
    const tnx = track.tx[i] + (track.tx[j] - track.tx[i]) * out.t;
    const tnz = track.tz[i] + (track.tz[j] - track.tz[i]) * out.t;
    const l = Math.hypot(tnx, tnz) || 1;
    const ux = tnx / l, uz = tnz / l;
    const offset = (px - out.cx) * uz + (pz - out.cz) * -ux; // + = left of centre
    return { i: best, s: (i + out.t) * track.step, cx: out.cx, cz: out.cz, tx: ux, tz: uz, nx: uz, nz: -ux, offset };
  }

  function pointAt(track, s) {
    const L = track.length;
    const f = (((s % L) + L) % L) / track.step;
    const i = Math.floor(f) % track.count, j = (i + 1) % track.count, t = f - Math.floor(f);
    const ux = track.tx[i] + (track.tx[j] - track.tx[i]) * t, uz = track.tz[i] + (track.tz[j] - track.tz[i]) * t;
    const l = Math.hypot(ux, uz) || 1;
    return {
      x: track.x[i] + (track.x[j] - track.x[i]) * t,
      z: track.z[i] + (track.z[j] - track.z[i]) * t,
      tx: ux / l, tz: uz / l, nx: uz / l, nz: -ux / l,
      heading: Math.atan2(ux, uz)
    };
  }

  // ---- Car -------------------------------------------------------------
  const CAR = {
    maxSpeed: 72,        // m/s  (~260 km/h)
    accel: 13,           // m/s² at standstill
    reverseMax: 13,      // m/s
    reverseAccel: 6,
    brake: 26,           // Space
    footBrake: 20,       // ↓ while rolling forward
    roll: 0.35, drag: 0.00045,
    wheelBase: 2.65,
    grip: 26,            // lateral m/s²
    halfWidth: 1.05, halfLength: 2.3,
    // drifting: scrub (share of grip lost as drag at 90°), how fast the angle follows the steering (1/s),
    // share of grip that still bends the path, nitro tank refilled per second of full slide
    driftLoss: 0.6, driftCtrl: 3, driftGrip: 0.82, driftNos: 0.08,
    gears: [0, 15, 27, 39, 51, 62]
  };

  function createCar(track, s = 6, offset = 0) {
    const p = pointAt(track, s);
    return {
      x: p.x + p.nx * offset, z: p.z + p.nz * offset, h: p.heading,
      vx: 0, vz: 0, steer: 0, speed: 0, slip: 0, yawRate: 0,
      hint: -1, s, offset, offTrack: false, hit: 0, braking: false,
      nitro: 1, boosting: false,  // tank (0..1) and whether it is burning; only cars with a nitro kit use them
      drifting: false, driftAngle: 0, driftKick: 0, driftSide: 1,
      driftChain: 0, driftMult: 1, driftGrace: 0, driftBank: 0, driftLast: 0, driftEv: null // score: running chain, banked total
    };
  }

  // Back to the middle of the road, standing still. The tuning (car.spec), what is left in the tank and the
  // banked drift score stay; a drift chain still running is lost.
  function resetCar(car, track) {
    const near = nearest(track, car.x, car.z, car.hint);
    const fresh = createCar(track, near.s, 0);
    Object.assign(car, fresh, { hint: near.i, nitro: car.nitro, driftBank: car.driftBank });
  }

  const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);

  // Drift rules. Angles in radians, speeds in m/s. points: score per second per (m/s x rad).
  const DRIFT = {
    minSpeed: 12, kick: 0.3, kickAngle: 0.55, min: 0.18, max: 0.8, exitAngle: 0.06,
    crash: 4, grace: 1.2, maxMult: 3, points: 15,
    payRate: 0.02, payCap: 300 // baht per point at the finish, and the most it pays
  };

  // Engine push (m/s²) at forward speed v, fading out toward the top speed. Shared by stepCar and perfOf.
  function enginePush(P, v, top) { return P.accel * Math.pow(Math.max(0, 1 - Math.max(v, 0) / top), 0.55); }

  // input: {throttle, reverse, brake, steer (-1..1, + = left), nitro}
  // car.spec (see specFor) replaces the stock numbers in CAR for a tuned car.
  function stepCar(car, input, dt, track) {
    const P = car.spec || CAR;
    const fx = Math.sin(car.h), fz = Math.cos(car.h);
    const lx = Math.cos(car.h), lz = -Math.sin(car.h);
    const vF = car.vx * fx + car.vz * fz;
    const vL = car.vx * lx + car.vz * lz;

    // Nitro: burns while the button and the throttle are held, refills on its own once the button is up.
    // An emptied tank has to recover a little before it lights again.
    let top = P.maxSpeed, boost = false;
    if (P.nitroTime > 0) {
      const ready = car.boosting ? car.nitro > 0 : car.nitro >= 0.15;
      if (input.nitro && input.throttle && ready && vF > 2) {
        boost = true;
        car.nitro = Math.max(0, car.nitro - dt / P.nitroTime);
        top *= P.nitroTop;
      } else if (!input.nitro) car.nitro = Math.min(1, car.nitro + dt / P.nitroFill);
    }
    car.boosting = boost;

    // Drift: only the player's input carries `drift` (the game sets it for Space on the throttle). Steering hard
    // at speed, it swings the tail out; from then on the car slides at an angle until it straightens up.
    const steerIn = Math.max(-1, Math.min(1, input.steer || 0));
    if (car.drifting) car.driftAngle = car.driftAngle || 0;
    else if (input.drift && Math.abs(steerIn) > 0.35 && vF > DRIFT.minSpeed && !car.offTrack) {
      car.drifting = true;
      car.driftAngle = Math.atan2(vL, Math.max(vF, 1)) * -1;
      car.driftKick = DRIFT.kick;
      car.driftSide = sgn(steerIn);
      if (car.driftChain > 0 && car.driftGrace > 0) car.driftMult = Math.min(DRIFT.maxMult, car.driftMult + 0.5); // linked drifts
    }
    if (car.drifting) driftStep(car, input, dt, P, top, boost, steerIn);
    else gripStep(car, input, dt, P, top, boost, steerIn, vF, vL);
    scoreDrift(car, dt, P, boost);

    car.x += car.vx * dt;
    car.z += car.vz * dt;

    // Track position and walls.
    let near = nearest(track, car.x, car.z, car.hint);
    car.hint = near.i;
    car.hit = 0;
    const limit = track.wallOffset - P.halfWidth;
    if (Math.abs(near.offset) > limit) {
      const side = sgn(near.offset);
      const push = Math.abs(near.offset) - limit;
      car.x -= near.nx * side * push;
      car.z -= near.nz * side * push;
      const vn = (car.vx * near.nx + car.vz * near.nz) * side; // outward speed
      if (vn > 0) {
        car.vx -= near.nx * side * vn * 1.3;
        car.vz -= near.nz * side * vn * 1.3;
        const scrape = 1 - 0.3 * Math.min(1, vn / 12);
        car.vx *= scrape; car.vz *= scrape;
        car.hit = vn;
        // Nudge the nose back toward the road direction.
        const along = Math.atan2(near.tx, near.tz);
        const fwd = car.vx * near.tx + car.vz * near.tz >= 0 ? along : along + Math.PI;
        let d = fwd - car.h;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        car.h += d * 0.25;
        if (vn > DRIFT.crash) endDrift(car, true);
      }
      near = nearest(track, car.x, car.z, car.hint);
    }
    car.offTrack = Math.abs(near.offset) > track.halfWidth + track.curb;
    car.s = near.s;
    car.offset = near.offset;
    car.speed = car.vx * Math.sin(car.h) + car.vz * Math.cos(car.h);
    car.slip = car.vx * Math.cos(car.h) - car.vz * Math.sin(car.h);
    car.trackDir = car.vx * near.tx + car.vz * near.tz;
    return car;
  }

  // Normal driving: the heading follows the steering within the grip, the sideways slip dies away.
  function gripStep(car, input, dt, P, top, boost, steerIn, vF, vL) {
    let fx, fz, lx, lz;
    // Longitudinal: driving force, then resistance that can only slow the car.
    let drive = 0, resist = 0;
    if (input.throttle) {
      if (vF < -0.5) resist += P.footBrake;
      else {
        drive += enginePush(P, vF, top);
        if (boost) drive += P.nitroAccel * Math.max(0, Math.min(1, (top - vF) / 4));
      }
    }
    if (input.reverse) {
      if (vF > 0.5) resist += P.footBrake;
      else drive -= P.reverseAccel * Math.max(0, 1 - Math.max(-vF, 0) / P.reverseMax);
    }
    if (input.brake) resist += P.brake;
    resist += P.roll + P.drag * vF * vF;
    if (car.offTrack) resist += 2.5 + 0.004 * vF * vF;
    vF += drive * dt;
    const dv = resist * dt;
    vF = Math.abs(vF) <= dv && !drive ? 0 : vF - sgn(vF) * Math.min(dv, Math.abs(vF));
    car.braking = !!(input.brake || (input.reverse && vF > 0.5) || (input.throttle && vF < -0.5));

    // Steering (less lock at speed), yaw limited by grip.
    const maxSteer = 0.1 + 0.45 / (1 + (Math.abs(vF) / 16) ** 2);
    const target = steerIn * maxSteer;
    car.steer += (target - car.steer) * Math.min(1, dt * 9);
    let yaw = vF * Math.tan(car.steer) / P.wheelBase;
    const grip = P.grip * (input.brake ? 0.7 : 1) * (car.offTrack ? 0.75 : 1);
    const maxYaw = grip / Math.max(Math.abs(vF), 1);
    yaw = Math.max(-maxYaw, Math.min(maxYaw, yaw));
    car.h += yaw * dt;
    car.yawRate = yaw;

    // Lateral slip: builds with cornering load, decays with grip.
    const k = input.brake ? 3.5 : car.offTrack ? 5 : 9;
    vL = vL * Math.exp(-k * dt) - yaw * vF * dt * (input.brake ? 0.45 : 0.12);

    fx = Math.sin(car.h); fz = Math.cos(car.h);
    lx = Math.cos(car.h); lz = -Math.sin(car.h);
    car.vx = fx * vF + lx * vL;
    car.vz = fz * vF + lz * vL;
  }

  // Sliding: the car travels one way and points another. driftAngle (rad, + = nose turned left of the
  // direction of travel) follows the steering: into the turn = wider, counter-steer = narrower, off the
  // throttle = it straightens up. The tyres still bend the path round, a little less than with grip.
  function driftStep(car, input, dt, P, top, boost, steerIn) {
    const side = car.driftSide;
    const into = steerIn * side; // +1 steering into the slide, -1 full counter-steer
    let V = Math.hypot(car.vx, car.vz), dir = Math.atan2(car.vx, car.vz);
    let target;
    if (car.driftKick > 0) { car.driftKick -= dt; target = DRIFT.kickAngle; }
    else {
      target = DRIFT.min + (DRIFT.max - DRIFT.min) * Math.max(0, Math.min(1, (into + 1) / 2));
      if (!input.throttle) target = input.drift ? 0.35 : 0; // off the gas the rear grips again, unless the handbrake is up
      else if (input.drift) target += 0.12;
      if (into < -0.5) target = 0;
    }
    car.driftAngle += (side * target - car.driftAngle) * Math.min(1, P.driftCtrl * dt);
    const b = Math.abs(car.driftAngle);

    // Speed along the path: engine (less of it while sideways), scrub of the sliding tyres, handbrake.
    let acc = -(P.roll + P.drag * V * V) - P.grip * P.driftLoss * Math.sin(b);
    if (input.throttle) {
      acc += enginePush(P, V, top) * (0.55 + 0.45 * Math.cos(b));
      if (boost) acc += P.nitroAccel * Math.max(0, Math.min(1, (top - V) / 4));
    }
    if (input.drift) acc -= P.brake * 0.3;
    if (input.reverse) acc -= P.footBrake * 0.8;
    if (car.offTrack) acc -= 2.5 + 0.004 * V * V;
    V = Math.max(0, V + acc * dt);

    // Path bends toward the slide; a deeper angle turns tighter, counter-steer opens the line out.
    const lat = P.grip * P.driftGrip * (car.offTrack ? 0.75 : 1) * Math.min(1, 0.35 + 1.3 * b) * (into < 0 ? 1 + 0.85 * into : 1);
    dir += side * (lat / Math.max(V, 3)) * dt;
    const h0 = car.h;
    car.h = dir + car.driftAngle;
    car.yawRate = (car.h - h0) / dt;
    car.steer += (-side * 0.25 * Math.max(0, -into) - car.steer) * Math.min(1, dt * 9);
    car.vx = Math.sin(dir) * V;
    car.vz = Math.cos(dir) * V;
    car.braking = !!(input.drift || input.reverse);
    if ((b < DRIFT.exitAngle && car.driftKick <= 0) || V < DRIFT.minSpeed * 0.6) endDrift(car, false);
  }

  function endDrift(car, crashed) {
    if (crashed && (car.drifting || car.driftChain > 0)) { car.driftChain = 0; car.driftMult = 1; car.driftGrace = 0; car.driftEv = 'crash'; }
    car.drifting = false;
    car.driftAngle = 0;
    car.driftKick = 0;
  }

  // Points for sliding: speed x angle, times the chain multiplier. A chain banks once the car has been
  // straight for DRIFT.grace seconds; a wall hit loses it. Sliding also tops the nitro tank up.
  function scoreDrift(car, dt, P, boost) {
    if (car.drifting) {
      const V = Math.hypot(car.vx, car.vz), b = Math.abs(car.driftAngle);
      car.driftChain += V * b * dt * DRIFT.points * car.driftMult;
      car.driftGrace = DRIFT.grace;
      if (P.nitroTime > 0 && !boost) car.nitro = Math.min(1, car.nitro + dt * P.driftNos * Math.min(1, b / 0.4));
    } else if (car.driftChain > 0) {
      car.driftGrace -= dt;
      if (car.driftGrace <= 0) bankDrift(car);
    }
  }
  function bankDrift(car) {
    if (car.driftChain <= 0) return 0;
    const n = Math.round(car.driftChain);
    car.driftBank += n;
    car.driftChain = 0; car.driftMult = 1; car.driftGrace = 0;
    car.driftEv = 'bank';
    car.driftLast = n;
    return n;
  }

  function gearInfo(speed, P = CAR) {
    const v = Math.abs(speed), g = P.gears;
    let gear = 1;
    for (let i = 1; i < g.length; i++) if (v >= g[i]) gear = i + 1;
    const lo = g[gear - 1], hi = gear < g.length ? g[gear] : P.maxSpeed;
    const rpm = Math.min(1, 0.25 + 0.75 * (v - lo) / Math.max(1, hi - lo));
    return { gear: speed < -0.5 ? 'R' : gear, rpm };
  }

  // ---- Race / laps -------------------------------------------------------
  function createRace(laps = 3) {
    return { laps, lap: 1, time: 0, lapStart: 0, lapTimes: [], best: null, cps: 0, lastS: null, finished: false, finishTime: null, dist: 0, wrongWay: false, wrongT: 0 };
  }

  // Returns an event string or null: 'lap', 'best', 'finish'.
  function updateRace(race, car, track, dt) {
    if (race.finished) return null;
    race.time += dt;
    const L = track.length, s = car.s;
    let ev = null;
    if (race.lastS !== null) {
      let ds = s - race.lastS;
      if (ds > L / 2) ds -= L; else if (ds < -L / 2) ds += L;
      race.dist += ds;
      // Checkpoints at 25/50/75 %.
      [0.25, 0.5, 0.75].forEach((f, k) => {
        const c = f * L;
        if (race.lastS < c && s >= c && s - race.lastS < 50) race.cps |= 1 << k;
      });
      const crossed = race.lastS > L * 0.9 && s < L * 0.1;
      if (crossed && race.cps === 7) {
        const t = race.time - race.lapStart;
        race.lapTimes.push(t);
        const isBest = race.best === null || t < race.best;
        if (isBest) race.best = t;
        race.lapStart = race.time;
        race.cps = 0;
        if (race.lap >= race.laps) { race.finished = true; race.finishTime = race.time; ev = 'finish'; }
        else { race.lap++; ev = isBest && race.lapTimes.length > 1 ? 'best' : 'lap'; }
      }
    }
    race.lastS = s;
    const wrong = car.trackDir < -3;
    race.wrongT = wrong ? race.wrongT + dt : 0;
    race.wrongWay = race.wrongT > 0.6;
    return ev;
  }

  // ---- AI drivers --------------------------------------------------------
  // grip/top: share of the car's limits the driver uses. lane: preferred offset from the centre line.
  const AI_PROFILES = [
    { id: 'mek', name: 'เมฆ', hue: 215, grip: 0.50, top: 0.96, lane: -2.4, delay: 0.12 },
    { id: 'tawan', name: 'ตะวัน', hue: 46, grip: 0.45, top: 0.94, lane: 2.2, delay: 0.22 },
    { id: 'morakot', name: 'มรกต', hue: 150, grip: 0.40, top: 0.92, lane: -0.8, delay: 0.3 }
  ];
  // Difficulty. grip and top scale every rival's cornering and top speed; min..max is how far the
  // rubber band may slow a rival that is far ahead of the player, or speed up one that is far behind.
  const LEVELS = {
    easy: { th: 'ง่าย', note: 'คู่แข่งช้าลง และรอเมื่อคุณตามไม่ทัน', grip: 0.8, top: 0.92, min: 0.74, max: 1, pay: 0.7 },
    normal: { th: 'ปานกลาง', note: 'คู่แข่งวิ่งสูสี ผ่อนให้บ้างเมื่อนำไกล', grip: 1, top: 1, min: 0.78, max: 1.05, pay: 1 },
    hard: { th: 'ยาก', note: 'คู่แข่งเข้าโค้งเร็วขึ้นมาก และแทบไม่ผ่อนให้', grip: 1.4, top: 1.04, min: 0.95, max: 1.05, pay: 1.5 }
  };
  // Grid slots behind the line, pole first. The player takes the last one.
  const GRID = [{ back: 8, off: 3 }, { back: 15, off: -3 }, { back: 22, off: 3 }, { back: 29, off: -3 }];
  // Where finished AI cars pull up: past the player's stopping zone, on the edges of the straight.
  const PARK = [{ s: 302, off: -5.2 }, { s: 266, off: 5.2 }, { s: 230, off: -5.2 }];

  function wrapDelta(d, L) { return d > L / 2 ? d - L : d < -L / 2 ? d + L : d; }

  // Steering, throttle and brake for one AI car. boost scales its pace (rubber band).
  // ai.park = { s, off } makes it pull up and stop there (after its race is over).
  function aiControl(car, track, ai, others, dt, boost = 1) {
    const L = track.length, v = Math.max(car.speed, 0);
    const maxOff = track.halfWidth - 1.6, W = CAR.halfWidth;
    let lane = ai.park ? ai.park.off : ai.lane, slow = Infinity;
    for (const o of others) {
      if (o === car) continue;
      const ds = wrapDelta(o.s - car.s, L);
      // Look further ahead the faster this car is closing on the other one.
      if (ds <= 0 || ds > 12 + v * 0.5 + Math.max(0, v - Math.max(o.speed, 0)) * 0.9) continue;
      // The other car's footprint across the road (+ = left). padLeft: someone is standing beside it.
      const lo = o.offset - W, hi = o.offset + W + (o.padLeft || 0);
      if (car.offset + W + 0.6 < lo || car.offset - W - 0.6 > hi) continue; // already clear of it
      const right = lo - W - 1, left = hi + W + 1;
      let pass = car.offset <= (lo + hi) / 2 ? right : left;
      if (pass < -maxOff) pass = left;
      if (pass > maxOff) pass = right;
      lane = pass;
      if (car.offset + W > lo && car.offset - W < hi && ds < 6 + v * 0.12) slow = Math.min(slow, Math.max(o.speed, 0));
    }
    lane = Math.max(-maxOff, Math.min(maxOff, lane));
    ai.laneNow += (lane - ai.laneNow) * Math.min(1, dt * 1.6);
    const aim = pointAt(track, car.s + 9 + v * 0.5);
    let d = Math.atan2(aim.x + aim.nx * ai.laneNow - car.x, aim.z + aim.nz * ai.laneNow - car.z) - car.h;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    let target = CAR.maxSpeed * ai.top * boost;
    for (let ds = 0; ds < 40 + v * 2.2; ds += 4) {
      const i = Math.floor(((car.s + ds) % L) / track.step) % track.count;
      const k = Math.abs(track.curv[i]);
      if (k > 1e-4) target = Math.min(target, Math.sqrt((ai.grip * boost * CAR.grip) / k) + ds * 0.3);
    }
    if (slow < Infinity) target = Math.min(target, Math.max(slow - 0.5, 4)); // match its speed instead of ramming
    let stop = false;
    if (ai.park) {
      const remain = ai.park.s - car.s;
      if (remain > 0 && car.s < L / 2) target = Math.min(target, Math.sqrt(14 * remain));
      else stop = true;
    }
    if (stop) return { steer: 0, throttle: false, brake: true, reverse: false };
    return { steer: Math.max(-1, Math.min(1, d * 3)), throttle: v < target - 1, brake: v > target + 4, reverse: false };
  }

  // Car-to-car contact: two circles per car, pushed apart with a soft bounce.
  function collideCars(cars) {
    const hits = [], R = 1.08, AX = 1.15;
    for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      if ((a.x - b.x) ** 2 + (a.z - b.z) ** 2 > 36) continue;
      for (const sa of [AX, -AX]) for (const sb of [AX, -AX]) {
        const ax = a.x + Math.sin(a.h) * sa, az = a.z + Math.cos(a.h) * sa;
        const bx = b.x + Math.sin(b.h) * sb, bz = b.z + Math.cos(b.h) * sb;
        const dx = bx - ax, dz = bz - az, d = Math.hypot(dx, dz);
        if (d >= 2 * R || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, pen = 2 * R - d;
        a.x -= nx * pen / 2; a.z -= nz * pen / 2;
        b.x += nx * pen / 2; b.z += nz * pen / 2;
        const vrel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
        if (vrel < 0) {
          const imp = -1.25 * vrel / 2;
          a.vx -= nx * imp; a.vz -= nz * imp;
          b.vx += nx * imp; b.vz += nz * imp;
          hits.push({ a: i, b: j, impact: -vrel });
        }
      }
    }
    return hits;
  }

  // Everyone on the grid: AI in the front slots, the player last.
  // spec: the player's tuned car (specFor); rivals always drive the stock one.
  function createField(track, laps = 3, level = 'normal', profiles = AI_PROFILES, spec = null) {
    const L = track.length;
    if (!LEVELS[level]) level = 'normal';
    const lv = LEVELS[level];
    const entries = profiles.map((p, k) => ({ id: p.id, name: p.name, hue: p.hue, isPlayer: false, slot: GRID[k],
      ai: Object.assign({ laneNow: GRID[k].off, stuckT: 0, wait: p.delay }, p, { grip: p.grip * lv.grip, top: Math.min(1, p.top * lv.top) }) }));
    entries.push({ id: 'player', name: 'คุณ', hue: null, isPlayer: true, ai: null, slot: GRID[profiles.length] });
    entries.forEach((e) => {
      e.car = createCar(track, L - e.slot.back, e.slot.off);
      e.race = createRace(laps);
      e.race.dist = -e.slot.back;
      e.place = 0;
    });
    if (spec) entries[entries.length - 1].car.spec = spec;
    const field = { entries, player: entries[entries.length - 1], time: 0, level };
    standings(field);
    return field;
  }

  // Finished cars first (by finish time), then by distance covered.
  function standings(field) {
    const order = field.entries.slice().sort((a, b) => {
      if (a.race.finished !== b.race.finished) return a.race.finished ? -1 : 1;
      if (a.race.finished) return a.race.finishTime - b.race.finishTime;
      return b.race.dist - a.race.dist;
    });
    order.forEach((e, k) => (e.place = k + 1));
    return order;
  }

  // One physics step for the whole field. racing = false holds the AI on the grid.
  // Returns { player: race event or null, contact: hardest car-to-car hit on the player }.
  function stepField(field, track, playerInput, dt, racing) {
    const cars = field.entries.map((e) => e.car);
    const pd = field.player.race.dist;
    const idle = { throttle: false, reverse: false, brake: true, steer: 0 };
    const lv = LEVELS[field.level];
    let playerEv = null;
    if (racing) field.time += dt;
    for (const e of field.entries) {
      let inp = playerInput;
      if (!e.isPlayer) {
        if (!racing) inp = idle;
        else if (e.ai.wait > 0) { e.ai.wait -= dt; inp = idle; }
        else {
          // Rubber band: ease off when far ahead of the player, push when far behind.
          const boost = e.ai.park ? 1 : Math.max(lv.min, Math.min(lv.max, 1 - (e.race.dist - pd) / 1400));
          inp = aiControl(e.car, track, e.ai, cars, dt, boost);
          e.ai.stuckT = !e.ai.park && Math.abs(e.car.speed) < 1.5 ? e.ai.stuckT + dt : 0;
          if (e.ai.stuckT > 2.5) { resetCar(e.car, track); e.ai.stuckT = 0; }
        }
      }
      stepCar(e.car, inp, dt, track);
    }
    let contact = 0;
    const pi = field.entries.indexOf(field.player);
    for (const h of collideCars(cars)) if (h.a === pi || h.b === pi) contact = Math.max(contact, h.impact);
    if (racing) {
      for (const e of field.entries) {
        const ev = updateRace(e.race, e.car, track, dt);
        if (e.isPlayer) playerEv = ev;
        else if (ev === 'finish') e.ai.park = PARK[field.entries.filter((x) => x.ai && x.ai.park).length % PARK.length];
      }
    }
    standings(field);
    return { player: playerEv, contact };
  }

  function formatTime(t) {
    if (t === null || t === undefined || !isFinite(t)) return '--:--.--';
    const m = Math.floor(t / 60), s = t - m * 60;
    return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
  }

  // ---- Garage: tuning, looks and prize money -------------------------------
  // Tuning parts. cost[n] is the price of step n + 1; a part starts at step 0 (stock).
  const PARTS = {
    engine: { th: 'เครื่องยนต์', note: 'อัตราเร่งและความเร็วสูงสุด', cost: [500, 900, 1500] },
    tires: { th: 'ยาง', note: 'เกาะถนน เข้าโค้งได้เร็วขึ้น', cost: [400, 800, 1300] },
    brakes: { th: 'เบรก', note: 'ระยะเบรกสั้นลง', cost: [300, 600, 1000] },
    nitro: { th: 'ไนตรัส', note: 'กดค้างเพื่อเร่งพิเศษ ถังเติมเองเมื่อปล่อย', cost: [600, 900, 1400] },
    diff: { th: 'เฟืองท้าย LSD', note: 'ดริฟต์คุมง่าย เสียความเร็วน้อยลง ได้ไนตรัสคืนมากขึ้น', cost: [400, 750, 1200] }
  };
  // Nitro by step: seconds of burn in a full tank, extra push (m/s²), top speed while burning, seconds to refill.
  const NITRO = { time: [0, 2.2, 3.0, 3.8], accel: [0, 7, 8.5, 10], top: [1, 1.08, 1.1, 1.12], fill: [0, 18, 16, 14] };

  // The numbers stepCar drives with, for a car with these part steps ({ engine: 2, tires: 1, ... }).
  function specFor(parts = {}) {
    const lv = (k) => Math.max(0, Math.min(PARTS[k].cost.length, Math.floor(Number(parts[k]) || 0)));
    const e = lv('engine'), t = lv('tires'), b = lv('brakes'), n = lv('nitro'), d = lv('diff');
    return Object.assign({}, CAR, {
      maxSpeed: CAR.maxSpeed * (1 + 0.04 * e), accel: CAR.accel * (1 + 0.09 * e),
      grip: CAR.grip * (1 + 0.07 * t),
      brake: CAR.brake * (1 + 0.14 * b), footBrake: CAR.footBrake * (1 + 0.14 * b),
      nitroTime: NITRO.time[n], nitroAccel: NITRO.accel[n], nitroTop: NITRO.top[n], nitroFill: NITRO.fill[n],
      driftLoss: CAR.driftLoss * (1 - 0.18 * d), driftCtrl: CAR.driftCtrl * (1 + 0.3 * d),
      driftGrip: CAR.driftGrip + 0.05 * d, driftNos: CAR.driftNos + 0.05 * d
    });
  }

  // Figures for the garage, worked out with the same forces as stepCar on a flat straight:
  // top speed and nitro top speed (km/h), 0-100 km/h (s), grip against stock, stopping distance from 100 km/h
  // on the Space brake (m), seconds of nitro in a full tank, and for a drift: the speed kept after 2 s
  // sideways at 35° from 140 km/h on the throttle (share), and nitro won back per second of sliding (share of a tank).
  function perfOf(P = CAR) {
    const dt = 1 / 240, v100 = 100 / 3.6;
    let v = 0, t = 0;
    while (v < v100 && t < 60) { v += (enginePush(P, v, P.maxSpeed) - P.roll - P.drag * v * v) * dt; t += dt; }
    let u = v100, d = 0;
    while (u > 0) { d += u * dt; u -= (P.brake + P.roll + P.drag * u * u) * dt; }
    const b = 0.6;
    let w = 140 / 3.6;
    for (let k = 0; k < 2 * 240; k++) w += (enginePush(P, w, P.maxSpeed) * (0.55 + 0.45 * Math.cos(b)) - P.roll - P.drag * w * w - P.grip * P.driftLoss * Math.sin(b)) * dt;
    return { top: P.maxSpeed * 3.6, t100: t, grip: P.grip / CAR.grip, stop: d, nitro: P.nitroTime || 0, nitroTop: P.maxSpeed * (P.nitroTop || 1) * 3.6,
      driftKeep: w / (140 / 3.6), driftNos: P.driftNos };
  }

  // Looks. The first item of each kind is what the car leaves the factory with (free, always owned).
  // paint: hue/sat/gain say where the crimson of the body texture goes; css is the colour for buttons and the HUD.
  // finish: roughness and metalness of the painted panels, env = how strongly they mirror the street.
  const LOOKS = {
    paint: { th: 'สีตัวถัง', items: [
      { id: 'crimson', th: 'แดงเพลิง', cost: 0, css: '#ff2a45' },
      { id: 'orange', th: 'ส้มลาวา', cost: 250, css: '#ff7a1a', hue: 22, sat: 1, gain: 1.25 },
      { id: 'pink', th: 'ชมพูนีออน', cost: 250, css: '#ff3fa8', hue: 325, sat: 0.9, gain: 1.3 },
      { id: 'purple', th: 'ม่วงราตรี', cost: 250, css: '#8a3dff', hue: 272, sat: 1, gain: 1.15 },
      { id: 'cyan', th: 'ฟ้าน้ำแข็ง', cost: 250, css: '#2fd3e6', hue: 186, sat: 0.95, gain: 1.3 },
      { id: 'white', th: 'ขาวมุก', cost: 350, css: '#f1eef5', hue: 250, sat: 0.05, gain: 1.75 },
      { id: 'black', th: 'ดำเงา', cost: 350, css: '#2b2932', hue: 250, sat: 0.2, gain: 0.3 },
      { id: 'gold', th: 'ทองคำ', cost: 500, css: '#e8b422', hue: 42, sat: 0.9, gain: 1.4 }
    ] },
    finish: { th: 'ผิวสี', items: [
      { id: 'gloss', th: 'เงา', cost: 0 },
      { id: 'matte', th: 'ด้าน', cost: 250, rough: 0.82, metal: 0, env: 0.8 },
      { id: 'metal', th: 'เมทัลลิก', cost: 400, rough: 0.3, metal: 0.6, env: 1.7 },
      { id: 'chrome', th: 'โครเมียม', cost: 700, rough: 0.12, metal: 0.9, env: 2.4 }
    ] },
    glow: { th: 'ไฟใต้ท้องรถ', items: [
      { id: 'off', th: 'ไม่ติด', cost: 0 },
      { id: 'red', th: 'แดง', cost: 250, css: '#ff2a45' },
      { id: 'ice', th: 'ฟ้า', cost: 250, css: '#35c8ff' },
      { id: 'violet', th: 'ม่วง', cost: 250, css: '#a45bff' },
      { id: 'lime', th: 'เขียว', cost: 250, css: '#6dff4a' },
      { id: 'gold', th: 'ทอง', cost: 250, css: '#ffc93a' }
    ] },
    trail: { th: 'เส้นแสงไฟท้าย', items: [
      { id: 'off', th: 'ไม่ติด', cost: 0 },
      { id: 'red', th: 'แดง', cost: 300, css: '#ff2a45' },
      { id: 'ice', th: 'ฟ้า', cost: 300, css: '#35c8ff' },
      { id: 'violet', th: 'ม่วง', cost: 300, css: '#a45bff' },
      { id: 'gold', th: 'ทอง', cost: 300, css: '#ffc93a' }
    ] }
  };
  const lookItem = (kind, id) => (LOOKS[kind] && LOOKS[kind].items.find((i) => i.id === id)) || null;

  const START_MONEY = 500;
  const PRIZE = [1000, 650, 450, 300]; // by finishing place, times the level's pay
  const RECORD_BONUS = 150;            // for beating your own best lap

  // What a new player owns: the stock car and a little money for a first purchase.
  function newGarage() {
    const g = { money: START_MONEY, parts: {}, owned: {}, look: {} };
    for (const k in PARTS) g.parts[k] = 0;
    for (const k in LOOKS) { const stock = LOOKS[k].items[0].id; g.owned[k] = [stock]; g.look[k] = stock; }
    return g;
  }

  // A garage read back from storage: unknown ids, impossible steps and broken shapes fall back to stock.
  function loadGarage(raw) {
    const g = newGarage();
    if (!raw || typeof raw !== 'object') return g;
    if (Number.isFinite(raw.money)) g.money = Math.max(0, Math.floor(raw.money));
    for (const k in PARTS) {
      const n = raw.parts && raw.parts[k];
      if (Number.isInteger(n)) g.parts[k] = Math.max(0, Math.min(PARTS[k].cost.length, n));
    }
    for (const k in LOOKS) {
      const ids = LOOKS[k].items.map((i) => i.id);
      const own = raw.owned && Array.isArray(raw.owned[k]) ? raw.owned[k] : [];
      g.owned[k] = ids.filter((id, n) => n === 0 || own.includes(id));
      const sel = raw.look && raw.look[k];
      if (g.owned[k].includes(sel)) g.look[k] = sel;
    }
    return g;
  }

  // Price of the next step of a part, or null when it is already at the top.
  function partCost(g, part) {
    const p = PARTS[part];
    return p && g.parts[part] < p.cost.length ? p.cost[g.parts[part]] : null;
  }
  function buyPart(g, part) {
    const c = partCost(g, part);
    if (c === null || g.money < c) return false;
    g.money -= c;
    g.parts[part]++;
    return true;
  }

  // Put a look on the car, paying for it first if it is not owned yet.
  // Returns 'equipped', 'bought', or null (no such item, or not enough money).
  function setLook(g, kind, id) {
    const it = lookItem(kind, id);
    if (!it) return null;
    if (g.owned[kind].includes(id)) { g.look[kind] = id; return 'equipped'; }
    if (g.money < it.cost) return null;
    g.money -= it.cost;
    g.owned[kind].push(id);
    g.look[kind] = id;
    return 'bought';
  }

  // Money for a finished race: by place and level, a bonus for a new personal best lap, and drift points.
  function prizeFor(place, level, record, driftPoints = 0) {
    const lv = LEVELS[level] || LEVELS.normal;
    const base = Math.round(((PRIZE[place - 1] || 0) * lv.pay) / 10) * 10;
    const bonus = record ? RECORD_BONUS : 0;
    const drift = Math.min(DRIFT.payCap, Math.floor((Math.max(0, driftPoints) * DRIFT.payRate) / 10) * 10);
    return { place: base, record: bonus, drift, total: base + bonus + drift };
  }

  return { CONTROL, DISTRICTS, TRACK, CAR, AI_PROFILES, LEVELS, GRID, PARK, buildTrack, nearest, pointAt, districtAt, createCar, resetCar, stepCar, gearInfo,
    createRace, updateRace, formatTime, aiControl, collideCars, createField, standings, stepField,
    DRIFT, bankDrift, PARTS, NITRO, LOOKS, START_MONEY, PRIZE, RECORD_BONUS, specFor, perfOf, lookItem, newGarage, loadGarage, partCost, buyPart, setLook, prizeFor };
});
