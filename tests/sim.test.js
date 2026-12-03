// node --test game/tests
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/sim.js');

const track = S.buildTrack();
const DT = 1 / 120;

function run(car, input, seconds) {
  for (let t = 0; t < seconds; t += DT) S.stepCar(car, input, DT, track);
  return car;
}

// Simple driver that follows the centre line; used to prove the track is drivable.
// grip: share of the tyres' limit it uses in corners (0.8 is quick, 0.45 is cautious).
function autopilot(car, grip = 0.8, nitro = false) {
  const P = car.spec || S.CAR;
  const v = Math.max(car.speed, 0);
  const aim = S.pointAt(track, car.s + 8 + v * 0.5);
  let d = Math.atan2(aim.x - car.x, aim.z - car.z) - car.h;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  let target = P.maxSpeed * (nitro ? 1.2 : 1);
  for (let ds = 0; ds < 40 + v * 2.2; ds += 4) {
    const i = Math.floor(((car.s + ds) % track.length) / track.step) % track.count;
    const k = Math.abs(track.curv[i]);
    if (k > 1e-4) target = Math.min(target, Math.sqrt((grip * P.grip) / k) + ds * 0.35);
  }
  // nitro: only when there is a lot of speed still to gain and the car is pointing straight
  return { steer: Math.max(-1, Math.min(1, d * 3)), throttle: v < target - 1, brake: v > target + 4, reverse: false, nitro: nitro && v < target - 8 && Math.abs(d) < 0.08 };
}

test('track: closed loop of sensible size', () => {
  assert.ok(track.length > 2000 && track.length < 4000, `length ${track.length}`);
  const last = track.count - 1;
  assert.ok(Math.hypot(track.x[last] - track.x[0], track.z[last] - track.z[0]) < track.step * 1.5);
});

test('track: corners are not too tight', () => {
  let minR = Infinity, at = 0;
  for (let i = 0; i < track.count; i++) {
    const r = 1 / Math.max(Math.abs(track.curv[i]), 1e-9);
    if (r < minR) { minR = r; at = i; }
  }
  assert.ok(minR > 22, `min radius ${minR.toFixed(1)} m at s=${(at * track.step).toFixed(0)}`);
});

test('track: separate parts of the loop never overlap', () => {
  const clear = 2 * track.wallOffset + 8;
  let worst = Infinity;
  for (let i = 0; i < track.count; i += 2) {
    for (let j = 0; j < track.count; j += 2) {
      let gap = Math.abs(i - j);
      gap = Math.min(gap, track.count - gap) * track.step;
      if (gap < 120) continue;
      const d = Math.hypot(track.x[i] - track.x[j], track.z[i] - track.z[j]);
      worst = Math.min(worst, d);
    }
  }
  assert.ok(worst > clear, `closest approach ${worst.toFixed(1)} m (need ${clear})`);
});

test('car: accelerates to a believable top speed', () => {
  const car = S.createCar(track, 0);
  // Drive on a long imaginary straight: ignore walls by using the real track but short time first.
  run(car, { throttle: true, steer: 0 }, 3.2);
  const kmh = car.speed * 3.6;
  assert.ok(kmh > 80 && kmh < 130, `0-3.2s reached ${kmh.toFixed(0)} km/h`);
});

test('car: Space brake stops from speed quickly and does not roll backwards', () => {
  const car = S.createCar(track, 0);
  run(car, { throttle: true, steer: 0 }, 3);
  run(car, { brake: true, steer: 0 }, 3);
  assert.ok(Math.abs(car.speed) < 0.01, `speed after brake ${car.speed}`);
});

test('car: down arrow brakes first, then reverses', () => {
  const car = S.createCar(track, 0);
  run(car, { throttle: true, steer: 0 }, 2);
  run(car, { reverse: true, steer: 0 }, 1.0);
  assert.ok(car.speed >= 0, 'still braking forward motion');
  run(car, { reverse: true, steer: 0 }, 4);
  assert.ok(car.speed < -5, `reversing at ${car.speed.toFixed(1)} m/s`);
  assert.ok(car.speed >= -S.CAR.reverseMax - 0.01);
});

test('car: steering left turns left, right turns right', () => {
  const a = S.createCar(track, 0), b = S.createCar(track, 0);
  run(a, { throttle: true, steer: 1 }, 1);
  run(b, { throttle: true, steer: -1 }, 1);
  assert.ok(a.h > b.h, 'left steer increases heading');
  assert.ok(a.offset > 0 && b.offset < 0, `offsets ${a.offset.toFixed(2)} / ${b.offset.toFixed(2)}`);
});

test('car: walls keep the car on the circuit', () => {
  const car = S.createCar(track, 0);
  run(car, { throttle: true, steer: 1 }, 8);
  assert.ok(Math.abs(car.offset) <= track.wallOffset - S.CAR.halfWidth + 0.01, `offset ${car.offset}`);
});

test('race: autopilot completes 3 laps with sane lap times', () => {
  const car = S.createCar(track, 6);
  const race = S.createRace(3);
  let hits = 0;
  for (let t = 0; t < 600 && !race.finished; t += DT) {
    S.stepCar(car, autopilot(car), DT, track);
    if (car.hit > 2) hits++;
    S.updateRace(race, car, track, DT);
  }
  assert.ok(race.finished, `finished laps ${race.lapTimes.length}, s=${car.s.toFixed(0)}`);
  const lap = race.lapTimes[1];
  console.log('lap times', race.lapTimes.map(S.formatTime).join(' / '), 'length', track.length.toFixed(0), 'm', 'wall hits', hits);
  assert.ok(lap > 40 && lap < 140, `lap ${lap}`);
  assert.ok(hits < 5, `autopilot hit walls ${hits} times`);
});

test('race: reversing across the line does not count a lap', () => {
  const car = S.createCar(track, 30);
  const race = S.createRace(3);
  for (let t = 0; t < 12; t += DT) {
    S.stepCar(car, { reverse: true, steer: 0 }, DT, track);
    S.updateRace(race, car, track, DT);
  }
  assert.strictEqual(race.lapTimes.length, 0);
  assert.strictEqual(race.lap, 1);
});

test('formatTime', () => {
  assert.strictEqual(S.formatTime(83.456), '1:23.46');
  assert.strictEqual(S.formatTime(null), '--:--.--');
});

// ---- AI rivals -----------------------------------------------------------
const IDLE = { throttle: false, reverse: false, brake: true, steer: 0 };

// A full race. player(car) returns the player's input each step.
function runField(player, maxSeconds = 420, level = 'normal', spec = null) {
  const field = S.createField(track, 3, level, S.AI_PROFILES, spec);
  const log = { contact: 0, wall: 0, parked: null };
  for (let t = 0; t < 1; t += DT) S.stepField(field, track, IDLE, DT, false);
  log.parked = field.entries.map((e) => Math.abs(e.car.speed));
  for (let t = 0; t < maxSeconds; t += DT) {
    const ev = S.stepField(field, track, player(field.player.car), DT, true);
    if (ev.contact > 0) log.contact++;
    for (const e of field.entries) if (!e.isPlayer && e.car.hit > 2) log.wall++;
    if (field.entries.every((e) => e.race.finished || (e.isPlayer && player === parked))) break;
  }
  return { field, log };
}
const parked = () => IDLE;

test('ai: every rival laps the circuit alone without touching a wall', () => {
  for (const p of S.AI_PROFILES) {
    const car = S.createCar(track, track.length - 14);
    const race = S.createRace(3);
    const ai = Object.assign({ laneNow: 0, stuckT: 0, wait: 0 }, p);
    let hits = 0;
    for (let t = 0; t < 400 && !race.finished; t += DT) {
      S.stepCar(car, S.aiControl(car, track, ai, [car], DT), DT, track);
      if (car.hit > 0) hits++;
      S.updateRace(race, car, track, DT);
    }
    assert.ok(race.finished, `${p.id} finished`);
    assert.strictEqual(hits, 0, `${p.id} wall hits`);
    assert.ok(race.lapTimes[1] > 42 && race.lapTimes[1] < 56, `${p.id} lap ${race.lapTimes[1]}`);
  }
});

test('field: four cars on the grid, player last, nobody overlapping', () => {
  const field = S.createField(track, 3);
  assert.strictEqual(field.entries.length, S.AI_PROFILES.length + 1);
  assert.ok(field.player.isPlayer);
  assert.strictEqual(field.player.place, field.entries.length);
  assert.deepStrictEqual(field.entries.map((e) => e.place), [1, 2, 3, 4]);
  assert.strictEqual(S.collideCars(field.entries.map((e) => e.car)).length, 0);
  for (const e of field.entries) assert.ok(Math.abs(e.car.offset) < track.halfWidth - S.CAR.halfWidth, `${e.id} on the road`);
});

test('field: rivals hold the grid until the lights go out', () => {
  const field = S.createField(track, 3);
  const before = field.entries.map((e) => e.car.s);
  for (let t = 0; t < 3; t += DT) S.stepField(field, track, IDLE, DT, false);
  field.entries.forEach((e, k) => assert.ok(Math.abs(e.car.s - before[k]) < 0.01, `${e.id} moved`));
  assert.strictEqual(field.time, 0);
});

test('collideCars: overlapping cars are pushed apart and exchange speed', () => {
  const a = S.createCar(track, 100, 0), b = S.createCar(track, 103, 0.4);
  const fwd = { x: Math.sin(a.h), z: Math.cos(a.h) };
  a.vx = fwd.x * 20; a.vz = fwd.z * 20; a.speed = 20;
  const hits = S.collideCars([a, b]);
  assert.ok(hits.length > 0 && hits[0].impact > 10, 'contact reported');
  assert.ok(b.vx * fwd.x + b.vz * fwd.z > 5, 'car in front is shoved forward');
  assert.ok(a.vx * fwd.x + a.vz * fwd.z < 20, 'car behind loses speed');
  for (let k = 0; k < 20; k++) S.collideCars([a, b]);
  assert.strictEqual(S.collideCars([a, b]).length, 0, 'no longer touching');
});

test('race vs AI: a quick driver starting last wins; order follows finish times', () => {
  const { field, log } = runField((car) => autopilot(car));
  const order = S.standings(field);
  console.log('quick driver:', order.map((e) => `${e.place}.${e.id} ${S.formatTime(e.race.finishTime)}`).join('  '), '| contact steps', log.contact);
  assert.ok(order.every((e) => e.race.finished), 'everyone finishes');
  assert.strictEqual(order[0].id, 'player');
  for (let k = 1; k < order.length; k++) assert.ok(order[k].race.finishTime >= order[k - 1].race.finishTime);
  assert.strictEqual(log.wall, 0, 'rivals stay off the walls');
  assert.ok(log.parked.every((v) => v < 0.01), 'grid stays still during the countdown');
});

test('race vs AI: rivals finish and pull up when the player never moves', () => {
  const { field, log } = runField(parked);
  const ai = field.entries.filter((e) => !e.isPlayer);
  assert.ok(ai.every((e) => e.race.finished), 'all rivals finish');
  assert.strictEqual(field.player.place, 4);
  assert.ok(log.contact < 30, `rivals drive round the parked car (contact steps ${log.contact})`);
  // Let them roll to their parking spots.
  for (let t = 0; t < 25; t += DT) S.stepField(field, track, IDLE, DT, true);
  for (const e of ai) {
    assert.ok(Math.abs(e.car.speed) < 0.2, `${e.id} stopped (${e.car.speed.toFixed(2)} m/s)`);
    assert.ok(e.car.s > 200 && e.car.s < 330 && Math.abs(e.car.offset) > 3.5, `${e.id} parked at the edge (s=${e.car.s.toFixed(0)}, off=${e.car.offset.toFixed(1)})`);
  }
});

test('ai: gives room to someone standing on the left of a parked car', () => {
  // Player parked mid-road past the line with the driver standing 2.1 m to the left.
  for (const laneOff of [-4, 0, 4]) {
    const obstacle = S.createCar(track, 150, 0);
    obstacle.padLeft = 2.4;
    const car = S.createCar(track, track.length - 250, laneOff);
    const ai = Object.assign({ laneNow: laneOff, stuckT: 0, wait: 0 }, S.AI_PROFILES[0], { lane: laneOff });
    let closest = Infinity;
    for (let t = 0; t < 14; t += DT) {
      S.stepCar(car, S.aiControl(car, track, ai, [car, obstacle], DT), DT, track);
      S.stepCar(obstacle, IDLE, DT, track);
      const ds = car.s - obstacle.s;
      // Standing spot: 2.1 m left of the parked car, level with it.
      if (Math.abs(ds) < 3) closest = Math.min(closest, Math.abs(car.offset - 2.1) - S.CAR.halfWidth);
    }
    assert.ok(closest > 0.5, `from lane ${laneOff}: passes ${closest.toFixed(2)} m from the driver`);
  }
});

// ---- difficulty levels -----------------------------------------------------
test('levels: easy, normal and hard exist; an unknown level falls back to normal', () => {
  assert.deepStrictEqual(Object.keys(S.LEVELS), ['easy', 'normal', 'hard']);
  assert.strictEqual(S.createField(track, 3).level, 'normal');
  assert.strictEqual(S.createField(track, 3, 'nonsense').level, 'normal');
  const grip = (level) => S.createField(track, 3, level).entries[0].ai.grip;
  assert.ok(grip('easy') < grip('normal') && grip('normal') < grip('hard'));
});

test('levels: rivals get quicker from easy to hard and stay off the walls flat out', () => {
  const lap = {};
  for (const level of Object.keys(S.LEVELS)) {
    const lv = S.LEVELS[level];
    lap[level] = S.createField(track, 3, level).entries.filter((e) => !e.isPlayer).map((e) => {
      // Worst case for the walls: the rubber band at its maximum, on the outermost lane.
      [[e.ai.lane, 1], [-5.4, lv.max], [5.4, lv.max]].forEach(([lane, boost], n) => {
        const car = S.createCar(track, track.length - 14, lane), race = S.createRace(2);
        const ai = Object.assign({}, e.ai, { laneNow: lane, lane, wait: 0 });
        let hits = 0;
        for (let t = 0; t < 300 && !race.finished; t += DT) {
          S.stepCar(car, S.aiControl(car, track, ai, [car], DT, boost), DT, track);
          if (car.hit > 0) hits++;
          S.updateRace(race, car, track, DT);
        }
        assert.ok(race.finished && hits === 0, `${level} ${e.id} lane ${lane}: finished ${race.finished}, wall hits ${hits}`);
        if (n === 0) e.lap = race.lapTimes[1]; // its own lane at normal effort
      });
      return e.lap;
    });
  }
  console.log('flying laps (เมฆ/ตะวัน/มรกต):', Object.entries(lap).map(([k, v]) => `${k} ${v.map((x) => x.toFixed(1)).join('/')}`).join('  '));
  for (let k = 0; k < 3; k++) assert.ok(lap.easy[k] > lap.normal[k] + 2 && lap.normal[k] > lap.hard[k] + 2, `rival ${k}: ${lap.easy[k]} > ${lap.normal[k]} > ${lap.hard[k]}`);
});

test('levels: the same driver places lower as the level goes up', () => {
  const place = (grip, level) => runField((car) => autopilot(car, grip), 420, level).field.player.place;
  const cautious = { easy: place(0.45, 'easy'), normal: place(0.45, 'normal'), hard: place(0.45, 'hard') };
  const quick = { normal: place(0.65, 'normal'), hard: place(0.65, 'hard') };
  const expert = place(0.8, 'hard');
  console.log('cautious driver (48 s laps):', JSON.stringify(cautious), '| quick driver (43 s laps):', JSON.stringify(quick), '| expert (40.6 s laps) on hard: P' + expert);
  assert.strictEqual(cautious.easy, 1, 'a cautious driver can win on easy');
  assert.ok(cautious.normal > cautious.easy && cautious.hard > cautious.normal, 'and drops back on normal, then hard');
  assert.strictEqual(quick.normal, 1, 'a quick driver wins on normal');
  assert.ok(quick.hard > 1, 'but not on hard');
  assert.strictEqual(expert, 1, 'hard can still be won by driving at the limit');
});

// ---- Garage: tuning, nitro, money --------------------------------------------
const GO = { throttle: true, reverse: false, brake: false, steer: 0 };
const MAXED = { engine: 3, tires: 3, brakes: 3, nitro: 3, diff: 3 };
// A car on the start line (about 480 m of straight ahead) with these parts fitted, already rolling at v m/s.
function tuned(parts, v = 0) {
  const car = S.createCar(track, 0, 0);
  car.spec = S.specFor(parts);
  car.vx = Math.sin(car.h) * v; car.vz = Math.cos(car.h) * v; car.speed = v;
  return car;
}
// Seconds until the car reaches v m/s with this input, and how far it went.
function sprint(car, input, v, limit = 20) {
  const x0 = car.x, z0 = car.z;
  let t = 0;
  for (; t < limit && car.speed < v; t += DT) S.stepCar(car, input, DT, track);
  return { t, dist: Math.hypot(car.x - x0, car.z - z0) };
}

test('tuning: a car with no parts drives exactly like the stock one', () => {
  const spec = S.specFor({});
  for (const k of Object.keys(S.CAR)) assert.deepStrictEqual(spec[k], S.CAR[k], k);
  assert.strictEqual(spec.nitroTime, 0);
  const a = S.createCar(track, 0), b = S.createCar(track, 0);
  b.spec = spec;
  const inp = { throttle: true, steer: 0.3, nitro: true };
  run(a, inp, 6); run(b, inp, 6);
  assert.deepStrictEqual([b.x, b.z, b.speed, b.nitro], [a.x, a.z, a.speed, a.nitro]);
  assert.strictEqual(a.boosting, false, 'the nitro button does nothing without the kit');
});

test('tuning: each part raises its own numbers step by step, and nothing else', () => {
  const touches = { engine: ['maxSpeed', 'accel'], tires: ['grip'], brakes: ['brake', 'footBrake'], nitro: ['nitroTime', 'nitroAccel', 'nitroTop'], diff: ['driftCtrl', 'driftGrip', 'driftNos', '-driftLoss'] };
  assert.deepStrictEqual(Object.keys(S.PARTS), Object.keys(touches));
  for (const part of Object.keys(touches)) {
    assert.strictEqual(S.PARTS[part].cost.length, 3, part + ' has three steps');
    let prev = S.specFor({});
    for (let n = 1; n <= 3; n++) {
      const spec = S.specFor({ [part]: n });
      for (const k of Object.keys(spec)) {
        if (touches[part].includes(k)) assert.ok(spec[k] > prev[k], `${part} step ${n}: ${k} ${prev[k]} -> ${spec[k]}`);
        else if (touches[part].includes('-' + k)) assert.ok(spec[k] < prev[k], `${part} step ${n}: ${k} ${prev[k]} -> ${spec[k]} (lower is better)`);
        else if (k !== 'nitroFill') assert.deepStrictEqual(spec[k], S.specFor({})[k], `${part} step ${n} leaves ${k} alone`);
      }
      prev = spec;
    }
  }
  assert.deepStrictEqual(S.specFor({ engine: 99, tires: -2, brakes: 'x', nitro: 1.9 }), S.specFor({ engine: 3, nitro: 1 }), 'silly steps are clamped');
});

test('tuning: the engine pulls harder, brakes stop shorter, tyres turn harder', () => {
  const stock = sprint(tuned({}), GO, 50), eng = sprint(tuned({ engine: 3 }), GO, 50);
  assert.ok(eng.t < stock.t * 0.88, `0-180 km/h: stock ${stock.t.toFixed(2)} s, engine step 3 ${eng.t.toFixed(2)} s`);
  const fast = tuned({ engine: 3 }), slow = tuned({});
  run(fast, GO, 9); run(slow, GO, 9);
  assert.ok(fast.speed > slow.speed + 3, `after 9 s: ${(slow.speed * 3.6).toFixed(0)} vs ${(fast.speed * 3.6).toFixed(0)} km/h`);

  const stop = (parts) => {
    const car = tuned(parts, 45);
    const x = car.x, z = car.z;
    run(car, { brake: true, steer: 0 }, 5);
    assert.ok(Math.abs(car.speed) < 0.01);
    return Math.hypot(car.x - x, car.z - z);
  };
  const d0 = stop({}), d3 = stop({ brakes: 3 });
  assert.ok(d3 < d0 * 0.78, `stopping from 162 km/h: stock ${d0.toFixed(1)} m, brakes step 3 ${d3.toFixed(1)} m`);

  const turn = (parts) => {
    const car = tuned(parts, 40);
    const h = car.h;
    run(car, { throttle: true, steer: 1 }, 0.5);
    return car.h - h;
  };
  const t0 = turn({}), t3 = turn({ tires: 3 });
  assert.ok(t3 > t0 * 1.12, `heading change in 0.5 s at 144 km/h: stock ${t0.toFixed(3)}, tyres step 3 ${t3.toFixed(3)} rad`);
});

test('nitro: pushes the car harder and past its normal top speed', () => {
  const NOS = Object.assign({}, GO, { nitro: true });
  const a = tuned({ nitro: 1 }, 40), b = tuned({ nitro: 1 }, 40);
  run(a, GO, 1.5); run(b, NOS, 1.5);
  assert.ok(b.speed > a.speed + 5, `1.5 s later: ${(a.speed * 3.6).toFixed(0)} km/h without, ${(b.speed * 3.6).toFixed(0)} km/h with nitro`);
  // Top speed: already near the stock limit, three seconds flat out with the tank kept full.
  const c = tuned({ nitro: 3 }, 70), plain = tuned({ nitro: 3 }, 70);
  const steered = (car, inp) => Object.assign({}, inp, { steer: autopilot(car).steer }); // the straight is not perfectly straight
  for (let t = 0; t < 3; t += DT) { c.nitro = 1; S.stepCar(c, steered(c, NOS), DT, track); S.stepCar(plain, steered(plain, GO), DT, track); }
  assert.ok(plain.speed <= S.CAR.maxSpeed + 0.01, 'without the button the car stays under its normal top speed');
  assert.ok(c.hit === 0 && c.speed > S.CAR.maxSpeed * 1.07 && c.speed <= c.spec.maxSpeed * c.spec.nitroTop + 0.01, `nitro top speed ${(c.speed * 3.6).toFixed(0)} km/h (normal top ${(S.CAR.maxSpeed * 3.6).toFixed(0)})`);
  // Standing still it does not light.
  const d = tuned({ nitro: 3 });
  S.stepCar(d, { throttle: false, nitro: true }, DT, track);
  assert.strictEqual(d.boosting, false);
});

test('nitro: the tank empties in its burn time, cuts out, and refills only after the button is released', () => {
  const NOS = Object.assign({}, GO, { nitro: true });
  for (const n of [1, 2, 3]) {
    const car = tuned({ nitro: n }, 30);
    let burn = 0;
    for (; burn < 10 && (car.boosting || burn === 0); burn += DT) S.stepCar(car, NOS, DT, track);
    assert.ok(Math.abs(burn - S.NITRO.time[n]) < 0.05, `step ${n}: burned for ${burn.toFixed(2)} s (tank holds ${S.NITRO.time[n]} s)`);
    assert.strictEqual(car.nitro, 0);
    run(car, NOS, 0.5);
    assert.ok(car.nitro === 0 && !car.boosting, 'holding the button on an empty tank neither burns nor refills');
    run(car, { brake: true, steer: 0 }, 1);
    assert.ok(car.nitro > 0 && car.nitro < 0.15);
    S.stepCar(car, NOS, DT, track);
    assert.strictEqual(car.boosting, false, 'needs a little in the tank before it lights again');
    run(car, { brake: true, steer: 0 }, S.NITRO.fill[n]);
    assert.strictEqual(car.nitro, 1, `full again within ${S.NITRO.fill[n]} s`);
  }
});

test('nitro: resetting the car keeps the tuning and does not refill the tank', () => {
  const car = tuned(MAXED, 30);
  run(car, Object.assign({}, GO, { nitro: true }), 1);
  const left = car.nitro;
  assert.ok(left < 0.8);
  S.resetCar(car, track);
  assert.strictEqual(car.nitro, left);
  assert.strictEqual(car.spec.maxSpeed, S.specFor(MAXED).maxSpeed);
  assert.strictEqual(car.speed, 0);
});

test('garage: a new player has the stock car and money for a first part', () => {
  const g = S.newGarage();
  assert.strictEqual(g.money, S.START_MONEY);
  assert.deepStrictEqual(g.parts, { engine: 0, tires: 0, brakes: 0, nitro: 0, diff: 0 });
  assert.deepStrictEqual(g.look, { paint: 'crimson', finish: 'gloss', glow: 'off', trail: 'off' });
  for (const k of Object.keys(S.LOOKS)) {
    assert.deepStrictEqual(g.owned[k], [S.LOOKS[k].items[0].id]);
    assert.strictEqual(S.LOOKS[k].items[0].cost, 0, 'the stock ' + k + ' is free');
    assert.ok(S.LOOKS[k].items.slice(1).every((i) => i.cost > 0 && i.th), 'everything else has a price and a name');
    assert.strictEqual(new Set(S.LOOKS[k].items.map((i) => i.id)).size, S.LOOKS[k].items.length, 'ids are unique');
  }
  const cheapest = Math.min(...Object.values(S.PARTS).map((p) => p.cost[0]));
  assert.ok(g.money >= cheapest, 'can afford something straight away');
});

test('garage: buying a part costs its price, steps up, and stops at the top or when money runs out', () => {
  const g = S.newGarage();
  g.money = 700;
  assert.strictEqual(S.partCost(g, 'brakes'), 300);
  assert.strictEqual(S.buyPart(g, 'brakes'), true);
  assert.deepStrictEqual([g.money, g.parts.brakes, S.partCost(g, 'brakes')], [400, 1, 600]);
  assert.strictEqual(S.buyPart(g, 'brakes'), false, 'not enough for step 2');
  assert.deepStrictEqual([g.money, g.parts.brakes], [400, 1]);
  g.money = 5000;
  assert.ok(S.buyPart(g, 'brakes') && S.buyPart(g, 'brakes'));
  assert.deepStrictEqual([g.parts.brakes, S.partCost(g, 'brakes'), g.money], [3, null, 3400]);
  assert.strictEqual(S.buyPart(g, 'brakes'), false, 'already at the top');
  assert.strictEqual(S.buyPart(g, 'wings'), false, 'no such part');
  assert.strictEqual(g.money, 3400);
  assert.ok(Object.values(S.PARTS).every((p) => p.cost[0] < p.cost[1] && p.cost[1] < p.cost[2]), 'each step costs more than the last');
});

test('garage: a look is paid for once, then swaps freely', () => {
  const g = S.newGarage();
  g.money = 300;
  assert.strictEqual(S.setLook(g, 'paint', 'purple'), 'bought');
  assert.deepStrictEqual([g.money, g.look.paint, g.owned.paint], [50, 'purple', ['crimson', 'purple']]);
  assert.strictEqual(S.setLook(g, 'paint', 'gold'), null, 'cannot afford gold');
  assert.deepStrictEqual([g.money, g.look.paint], [50, 'purple']);
  assert.strictEqual(S.setLook(g, 'paint', 'crimson'), 'equipped');
  assert.strictEqual(S.setLook(g, 'paint', 'purple'), 'equipped');
  assert.deepStrictEqual([g.money, g.look.paint], [50, 'purple'], 'owned paint costs nothing to put back on');
  assert.strictEqual(S.setLook(g, 'paint', 'tartan'), null);
  assert.strictEqual(S.setLook(g, 'hat', 'red'), null);
});

test('garage: a saved garage survives a round trip, and junk in it loads as something valid', () => {
  const g = S.newGarage();
  g.money = 4321; S.buyPart(g, 'engine'); S.setLook(g, 'glow', 'ice'); S.setLook(g, 'paint', 'cyan'); S.setLook(g, 'paint', 'crimson');
  assert.deepStrictEqual(S.loadGarage(JSON.parse(JSON.stringify(g))), g);
  for (const junk of [null, undefined, 7, 'x', [], {}, { money: 'lots', parts: 5, owned: 'all', look: [] }]) assert.deepStrictEqual(S.loadGarage(junk), S.newGarage());
  const odd = S.loadGarage({ money: -50.7, parts: { engine: 9, tires: 1.5, nitro: 2, turbo: 3 }, owned: { paint: ['gold', 'tartan'], glow: ['ice'] }, look: { paint: 'gold', glow: 'red', finish: 'chrome', trail: 'nope' } });
  assert.deepStrictEqual(odd, { money: 0, parts: { engine: 3, tires: 0, brakes: 0, nitro: 2, diff: 0 },
    owned: { paint: ['crimson', 'gold'], finish: ['gloss'], glow: ['off', 'ice'], trail: ['off'] },
    look: { paint: 'gold', finish: 'gloss', glow: 'off', trail: 'off' } });
});

test('prize: better places and harder levels pay more; a record lap adds a bonus', () => {
  for (const level of Object.keys(S.LEVELS)) {
    const pay = [1, 2, 3, 4].map((p) => S.prizeFor(p, level, false).total);
    assert.ok(pay[0] > pay[1] && pay[1] > pay[2] && pay[2] > pay[3] && pay[3] > 0, `${level}: ${pay}`);
    assert.ok(pay.every((v) => v % 10 === 0));
  }
  assert.ok(S.prizeFor(1, 'easy').total < S.prizeFor(1, 'normal').total && S.prizeFor(1, 'normal').total < S.prizeFor(1, 'hard').total);
  assert.deepStrictEqual(S.prizeFor(2, 'normal', true), { place: 650, record: S.RECORD_BONUS, drift: 0, total: 650 + S.RECORD_BONUS });
  assert.deepStrictEqual(S.prizeFor(1, 'hard', false), { place: 1500, record: 0, drift: 0, total: 1500 });
  // Drift points: paid in steps of ฿10, capped.
  assert.strictEqual(S.prizeFor(3, 'normal', false, 5200).drift, 100);
  assert.strictEqual(S.prizeFor(3, 'normal', false, 5200).total, 450 + 100);
  assert.strictEqual(S.prizeFor(3, 'normal', false, 1e7).drift, S.DRIFT.payCap);
  assert.strictEqual(S.prizeFor(3, 'normal', false, -5).drift, 0);
  // Last place on easy still buys something eventually; a win on hard does not buy the whole shop.
  const shop = Object.values(S.PARTS).reduce((a, p) => a + p.cost.reduce((x, y) => x + y, 0), 0);
  console.log(`all parts cost ${shop}; prizes: easy ${[1, 2, 3, 4].map((p) => S.prizeFor(p, 'easy').total)}, normal ${[1, 2, 3, 4].map((p) => S.prizeFor(p, 'normal').total)}, hard ${[1, 2, 3, 4].map((p) => S.prizeFor(p, 'hard').total)}`);
  assert.ok(shop > S.prizeFor(1, 'hard', true).total * 4 && shop < S.prizeFor(2, 'normal').total * 20);
});

test('field: only the player gets the tuned car', () => {
  const spec = S.specFor(MAXED);
  const field = S.createField(track, 3, 'normal', S.AI_PROFILES, spec);
  assert.strictEqual(field.player.car.spec, spec);
  assert.ok(field.entries.filter((e) => !e.isPlayer).every((e) => e.car.spec === undefined));
  assert.strictEqual(S.createField(track, 3).player.car.spec, undefined);
});

test('tuned car: the same cautious driver laps faster and gains places', () => {
  const lap = (parts) => {
    const car = S.createCar(track, track.length - 14, 0), race = S.createRace(3);
    car.spec = S.specFor(parts);
    let hits = 0;
    for (let t = 0; t < 400 && !race.finished; t += DT) {
      S.stepCar(car, autopilot(car, 0.45, true), DT, track);
      if (car.hit > 0) hits++;
      S.updateRace(race, car, track, DT);
    }
    assert.ok(race.finished && hits === 0, `finished ${race.finished}, wall hits ${hits}`);
    return Math.min(...race.lapTimes.slice(1));
  };
  const all = (n) => ({ engine: n, tires: n, brakes: n, nitro: n });
  const laps = [0, 1, 2, 3].map((n) => lap(all(n)));
  const place = (parts, level) => runField((car) => autopilot(car, 0.45, true), 420, level, S.specFor(parts)).field.player.place;
  const normal = [place(all(0), 'normal'), place(all(1), 'normal')];
  const hard = [place(all(0), 'hard'), place(all(3), 'hard')];
  console.log('cautious driver, all parts at step 0-3:', laps.map((t) => t.toFixed(1)).join(' / '), 's | normal: P' + normal.join(' -> P'), '| hard: P' + hard.join(' -> P'));
  for (let n = 1; n < 4; n++) assert.ok(laps[n] < laps[n - 1] - 1, `step ${n} is over a second a lap quicker (${laps[n - 1].toFixed(1)} -> ${laps[n].toFixed(1)})`);
  assert.ok(laps[0] - laps[3] < 9, 'but a full build does not turn the car into a rocket');
  assert.ok(normal[1] < normal[0], 'one round of parts moves this driver up on normal');
  assert.ok(hard[1] < hard[0], 'and a full build moves them up on hard');
});

test('garage figures: perfOf matches the car on the road and improves with every part', () => {
  const p0 = S.perfOf(S.specFor({}));
  // Same numbers as driving it: 0-100 and the stop from 100 on the start straight.
  const car = tuned({}), go = sprint(car, GO, 100 / 3.6);
  assert.ok(Math.abs(go.t - p0.t100) < 0.05, `0-100: road ${go.t.toFixed(2)} s, perfOf ${p0.t100.toFixed(2)} s`);
  const b = tuned({}, 100 / 3.6), x = b.x, z = b.z;
  run(b, { brake: true, steer: 0 }, 4);
  const stop = Math.hypot(b.x - x, b.z - z);
  assert.ok(Math.abs(stop - p0.stop) < 0.3, `100-0: road ${stop.toFixed(2)} m, perfOf ${p0.stop.toFixed(2)} m`);
  assert.deepStrictEqual([Math.round(p0.top), p0.grip, p0.nitro], [Math.round(S.CAR.maxSpeed * 3.6), 1, 0]);
  const p3 = S.perfOf(S.specFor(MAXED));
  console.log('stock:', JSON.stringify(p0, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)), '| full build:', JSON.stringify(p3, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)));
  assert.ok(p3.top > p0.top && p3.t100 < p0.t100 && p3.grip > p0.grip && p3.stop < p0.stop && p3.nitro > 0 && p3.nitroTop > p3.top);
  assert.ok(p3.driftKeep > p0.driftKeep && p3.driftNos > p0.driftNos);
});

// ---- Drift -----------------------------------------------------------------------
// Angle between where the nose points and where the car is going (+ = nose left of the path).
const slideAngle = (car) => {
  let d = car.h - Math.atan2(car.vx, car.vz);
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
};
const DRIFT_IN = (steer) => ({ throttle: true, brake: true, drift: true, steer });
const HOLD = (steer) => ({ throttle: true, steer });
// A skid pad: a 250 m circle with 120 m of tarmac either side, so a slide can run without meeting a wall.
const PAD = S.buildTrack(Array.from({ length: 16 }, (_, k) => [Math.cos((k / 16) * 2 * Math.PI) * 250, Math.sin((k / 16) * 2 * Math.PI) * 250]), { halfWidth: 120, curb: 1, wallOffset: 130 });
function padCar(parts, v) {
  const car = S.createCar(PAD, 0, 0);
  car.spec = S.specFor(parts);
  car.vx = Math.sin(car.h) * v; car.vz = Math.cos(car.h) * v; car.speed = v;
  return car;
}
function pad(car, input, seconds) {
  for (let t = 0; t < seconds; t += DT) { S.stepCar(car, input, DT, PAD); assert.strictEqual(car.hit, 0, 'no wall on the pad'); }
  return car;
}
function padUntil(car, input, seconds, done) {
  let t = 0;
  for (; t < seconds && !done(car); t += DT) S.stepCar(car, input, DT, PAD);
  return t;
}

test('drift: Space while steering at speed kicks the tail out; steering holds it; counter-steer ends it', () => {
  const car = padCar({}, 30);
  pad(car, DRIFT_IN(1), 0.15);
  assert.ok(car.drifting && car.driftSide === 1, 'the slide starts toward the steering');
  pad(car, HOLD(0), 0.5);
  const a = slideAngle(car);
  assert.ok(car.drifting && a > 0.25 && a < 0.9, `holding the throttle, the nose stays turned into the bend: ${(a * 57.3).toFixed(0)}°`);
  assert.ok(Math.abs(a - car.driftAngle) < 1e-6, 'driftAngle is the real angle between nose and path');
  const wide = padCar({}, 30), tight = padCar({}, 30);
  pad(wide, DRIFT_IN(1), 0.15); pad(tight, DRIFT_IN(1), 0.15);
  pad(wide, HOLD(1), 0.6); pad(tight, HOLD(-0.3), 0.6);
  assert.ok(slideAngle(wide) > slideAngle(tight) + 0.15, `steering into the slide opens the angle (${(slideAngle(wide) * 57.3).toFixed(0)}° vs ${(slideAngle(tight) * 57.3).toFixed(0)}°)`);
  const t = padUntil(car, HOLD(-1), 2, (c) => !c.drifting);
  assert.ok(!car.drifting && t < 1.2 && car.hit === 0, `full counter-steer straightens the car in ${t.toFixed(2)} s`);
  assert.ok(car.speed > 20, `and it drives on (${(car.speed * 3.6).toFixed(0)} km/h)`);
});

test('drift: lifting off the throttle lets the rear grip again', () => {
  const car = padCar({}, 30);
  pad(car, DRIFT_IN(1), 0.15);
  pad(car, HOLD(0), 0.3);
  const t = padUntil(car, { steer: 0 }, 3, (c) => !c.drifting);
  assert.ok(!car.drifting && t < 1.5, `off the gas the slide ends in ${t.toFixed(2)} s`);
});

test('drift: never starts by itself: slow, straight, or without the drift key (rivals, the plain brake)', () => {
  for (const [v, inp, why] of [[8, DRIFT_IN(1), 'too slow'], [30, DRIFT_IN(0.2), 'barely steering'], [30, { throttle: true, brake: true, steer: 1 }, 'brake without the drift key'], [30, { throttle: true, steer: 1 }, 'just steering'],
    [30, { brake: true, steer: 1 }, 'braking into a bend without the drift key']]) {
    const car = tuned({}, v);
    run(car, inp, 0.5);
    assert.ok(!car.drifting, why);
  }
});

test('drift: points grow with speed and angle, bank after a straight moment, and linked slides multiply', () => {
  const car = padCar({}, 30);
  pad(car, DRIFT_IN(1), 0.15);
  pad(car, HOLD(0), 0.6);
  const chain = car.driftChain;
  assert.ok(chain > 20 && car.driftBank === 0, `running chain ${chain.toFixed(0)}`);
  padUntil(car, HOLD(-1), 2, (c) => !c.drifting);
  car.driftEv = null;
  pad(car, HOLD(0), 0.4);
  assert.ok(car.driftChain > 0 && car.driftBank === 0, 'not banked while a new slide could still link');
  pad(car, DRIFT_IN(-1), 0.15);
  assert.strictEqual(car.driftMult, 1.5, 'a slide started within the grace time links: x1.5');
  pad(car, HOLD(0), 0.3);
  padUntil(car, HOLD(1), 2, (c) => !c.drifting);
  const before = car.driftChain;
  pad(car, HOLD(0), S.DRIFT.grace + 0.1);
  assert.ok(car.driftEv === 'bank' && car.driftBank === Math.round(before) && car.driftChain === 0 && car.driftMult === 1, `banked ${car.driftBank}`);
});

test('drift: hitting a wall while sliding loses the chain', () => {
  const car = tuned({}, 30);
  run(car, DRIFT_IN(1), 0.15);
  run(car, HOLD(0), 0.4);
  assert.ok(car.drifting && car.driftChain > 0);
  // Put it right at the left wall, still moving fast toward it.
  const p = S.pointAt(track, car.s), off = track.wallOffset - S.CAR.halfWidth - 0.05;
  car.x = p.x + p.nx * off; car.z = p.z + p.nz * off;
  car.vx = p.nx * 10 + p.tx * 25; car.vz = p.nz * 10 + p.tz * 25;
  car.h = Math.atan2(car.vx, car.vz) + car.driftAngle;
  S.stepCar(car, HOLD(0), DT, track);
  assert.ok(car.hit > S.DRIFT.crash && car.driftEv === 'crash' && car.driftChain === 0 && !car.drifting && car.driftBank === 0, `hit at ${car.hit.toFixed(1)} m/s`);
});

test('drift: the LSD keeps more speed in a slide and wins back more nitro', () => {
  const slide = (parts) => {
    const car = padCar(Object.assign({ nitro: 1 }, parts), 36);
    car.nitro = 0.2;
    pad(car, DRIFT_IN(1), 0.15);
    pad(car, HOLD(0.2), 1.2);
    return { v: Math.hypot(car.vx, car.vz), nos: car.nitro, on: car.drifting };
  };
  const a = slide({}), b = slide({ diff: 3 });
  console.log(`1.35 s slide from 130 km/h: stock ${(a.v * 3.6).toFixed(0)} km/h, tank ${(a.nos * 100).toFixed(0)}% | LSD 3 ${(b.v * 3.6).toFixed(0)} km/h, tank ${(b.nos * 100).toFixed(0)}%`);
  assert.ok(a.on && b.on, 'both still sliding');
  assert.ok(b.v > a.v + 1, 'LSD keeps more speed');
  assert.ok(a.nos > 0.2 && b.nos > a.nos + 0.03, 'sliding refills nitro, more with the LSD');
});

test('drift: a sliding driver gets round a whole lap without touching a wall', () => {
  // Drives like autopilot on the straights; in bends it slides, steering the path with the angle.
  const car = S.createCar(track, track.length - 14, 0), race = S.createRace(1);
  car.spec = S.specFor({});
  let hits = 0, slid = 0, entries = 0;
  for (let t = 0; t < 200 && !race.finished; t += DT) {
    const ap = autopilot(car, 0.45);
    let inp = ap;
    const curvAt = (ds) => track.curv[Math.floor(((car.s + ds) % track.length) / track.step) % track.count];
    const k = curvAt(18);
    if (car.drifting) {
      // aim the path (not the nose) at a point ahead; straighten up once the bend is done
      const aim = S.pointAt(track, car.s + 10 + car.speed * 0.4);
      let d = Math.atan2(aim.x - car.x, aim.z - car.z) - Math.atan2(car.vx, car.vz);
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      const into = d * car.driftSide;
      const over = Math.abs(curvAt(8)) < 1 / 150 && Math.abs(d) < 0.12;
      inp = { throttle: true, steer: car.driftSide * (over || into < -0.12 ? -1 : into > 0.06 ? 1 : 0) };
      slid += DT;
    } else if (Math.abs(k) > 1 / 60 && car.speed > 15) {
      inp = Object.assign({}, ap, { throttle: true, drift: true, brake: true, steer: Math.sign(k) });
      entries++;
    }
    S.stepCar(car, inp, DT, track);
    if (car.hit > 0) hits++;
    S.updateRace(race, car, track, DT);
  }
  console.log(`drift lap: ${S.formatTime(race.lapTimes[0])}, ${entries} slides started, ${slid.toFixed(1)} s sideways, ${car.driftBank + Math.round(car.driftChain)} points`);
  assert.ok(race.finished, 'finished the lap');
  assert.ok(slid > 3, 'spent real time sliding');
  assert.strictEqual(hits, 0, 'no wall contact');
});
