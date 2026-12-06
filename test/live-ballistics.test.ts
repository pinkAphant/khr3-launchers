import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_LOADOUT,
  DEFAULT_TUNING,
  FIXED_DT,
  KOLMOGOROV_CARBINE,
  advanceFixedSimulation,
  computeProjectileMuzzleSpeed,
  createInitialSimState,
  getZeroTargetBullseye,
  getZeroTargetIndex,
  triggerSimFire,
  type FixedArmorySimState,
  type ProjectileSweepHit,
  type ShotSpawnOrigin,
} from '../src/index.js';
import { solveBallisticZero, type Vec3Tuple } from '../src/armory/engine/ballistics.js';

const ZERO_DISTANCE_M = 50;
const FIXED_TICK_COUNT = 40;
const TIME_TOLERANCE_SEC = 1e-10;
const ACCUMULATOR_RESIDUE_TOLERANCE_SEC = 64 * Number.EPSILON * FIXED_DT;

const RENDER_SCHEDULES = {
  '240Hz': Array.from({ length: 40 }, () => FIXED_DT),
  '60Hz': Array.from({ length: 10 }, () => 4 * FIXED_DT),
  '30Hz': Array.from({ length: 5 }, () => 8 * FIXED_DT),
  irregular: [3, 1, 7, 2, 9, 4, 6, 8].map((ticks) => ticks * FIXED_DT),
} as const;

interface ReplayResult {
  state: FixedArmorySimState;
  impacts: ProjectileSweepHit[];
  impactFixedStep: number;
  impactTimeSec: number;
  expectedImpactFixedStep: number;
  solvedTimeOfFlightSec: number;
}

function assertFiniteNumbers(value: unknown, path = 'state'): void {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `${path} must be finite, received ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertFiniteNumbers(entry, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      assertFiniteNumbers(entry, `${path}.${key}`);
    }
  }
}

function runLiveReplay(renderSchedule: readonly number[]): ReplayResult {
  // This recipe deliberately exercises the production bolt-rifle path, not a 5.56 semi-auto model.
  const archetypeId = KOLMOGOROV_CARBINE.armoryArchetype;
  assert.equal(archetypeId, 'bolt-rifle');

  const loadout = { ...DEFAULT_LOADOUT };
  const tuning = { ...DEFAULT_TUNING };
  const muzzleSocket = KOLMOGOROV_CARBINE.spec.sockets.muzzle;
  assert.ok(muzzleSocket, 'KOLMOGOROV_CARBINE must provide its production muzzle socket');
  const muzzlePos: Vec3Tuple = [muzzleSocket[0], muzzleSocket[1], muzzleSocket[2]];
  const bullseye = getZeroTargetBullseye(ZERO_DISTANCE_M);
  const sightPos: Vec3Tuple = [bullseye[0], bullseye[1], bullseye[2] - ZERO_DISTANCE_M];
  const muzzleSpeedMps = computeProjectileMuzzleSpeed(archetypeId, loadout);
  const zero = solveBallisticZero({
    sightPos,
    sightForward: [0, 0, 1],
    muzzlePos,
    muzzleSpeedMps,
    zeroDistanceM: ZERO_DISTANCE_M,
    elevationMoa: loadout.zeroElevationMoa,
    windageMoa: loadout.zeroWindageMoa,
  });
  assert.deepEqual(zero.poaWorld, bullseye);

  const origin: ShotSpawnOrigin = { muzzlePos, muzzleDir: zero.muzzleDir };
  const state = createInitialSimState(archetypeId, loadout);
  assert.equal(triggerSimFire(state, tuning, origin, undefined, loadout), true);
  const firedProjectile = state.projectiles.find((projectile) => projectile.active);
  assert.ok(firedProjectile, 'triggerSimFire must spawn a live production projectile');

  const impacts: ProjectileSweepHit[] = [];
  for (const wallDeltaSec of renderSchedule) {
    const events = advanceFixedSimulation(state, wallDeltaSec, tuning, loadout, origin);
    impacts.push(...events.impacts);
  }

  assert.equal(impacts.length, 1, 'exactly one swept impact must be produced');
  const impactFixedStep = Math.round(firedProjectile.age / FIXED_DT) + 1;
  const impactTimeSec = firedProjectile.age + impacts[0].t * FIXED_DT;

  return {
    state,
    impacts,
    impactFixedStep,
    impactTimeSec,
    expectedImpactFixedStep: Math.ceil(zero.timeOfFlightSec / FIXED_DT),
    solvedTimeOfFlightSec: zero.timeOfFlightSec,
  };
}

test('live 50m bolt-rifle bullseye replay is exact across render partitions', (t) => {
  const targetIndex = getZeroTargetIndex(ZERO_DISTANCE_M);
  const replays = Object.entries(RENDER_SCHEDULES).map(([name, schedule]) => {
    assert.equal(
      schedule.reduce((total, delta) => total + delta / FIXED_DT, 0),
      FIXED_TICK_COUNT,
      `${name} schedule must request exactly ${FIXED_TICK_COUNT} fixed ticks`,
    );
    return [name, runLiveReplay(schedule)] as const;
  });

  for (const [name, replay] of replays) {
    const { state, impacts } = replay;
    const [impact] = impacts;

    assert.equal(impact.kind, 'target', `${name}: impact kind`);
    assert.equal(impact.targetIndex, targetIndex, `${name}: 50m target index`);
    assert.equal(impact.targetDistM, ZERO_DISTANCE_M, `${name}: target distance`);
    assert.equal(impact.material, 'steel', `${name}: target material`);
    assert.equal(impact.bullseye, true, `${name}: swept bullseye`);
    assert.ok(state.targets[targetIndex].kickAngle > 0, `${name}: target kickback`);
    assert.equal(
      state.projectiles.some((projectile) => projectile.active),
      false,
      `${name}: projectile consumed`,
    );
    assert.equal(state.totalSteps, FIXED_TICK_COUNT, `${name}: fixed steps`);
    assert.equal(state.totalFired, 1, `${name}: shots fired`);
    assert.equal(state.hitsScored, 1, `${name}: hits scored`);
    assertFiniteNumbers(state, name);
    assert.ok(
      Math.abs(state.accumulator) <= ACCUMULATOR_RESIDUE_TOLERANCE_SEC,
      `${name}: accumulator residue ${state.accumulator}s exceeds floating-point bound`,
    );

    assert.equal(
      replay.impactFixedStep,
      replay.expectedImpactFixedStep,
      `${name}: impact fixed step must agree with solveBallisticZero`,
    );
    assert.ok(
      Math.abs(replay.impactTimeSec - replay.solvedTimeOfFlightSec) <= TIME_TOLERANCE_SEC,
      `${name}: impact time ${replay.impactTimeSec}s must agree with solved flight time ${replay.solvedTimeOfFlightSec}s`,
    );
  }

  const [baselineName, baseline] = replays[0];
  for (const [name, replay] of replays.slice(1)) {
    assert.deepEqual(replay.impacts, baseline.impacts, `${name} impacts must deeply equal ${baselineName}`);
    assert.deepEqual(
      replay.state,
      baseline.state,
      `${name} complete FixedArmorySimState must deeply equal ${baselineName}`,
    );
  }

  const finalAccumulators = replays.map(([name, replay]) => `${name}=${replay.state.accumulator}`);
  for (const [name, replay] of replays) {
    advanceFixedSimulation(replay.state, FIXED_DT, { ...DEFAULT_TUNING }, { ...DEFAULT_LOADOUT });
    assert.equal(replay.state.totalSteps, FIXED_TICK_COUNT + 1, `${name}: subsequent fixed tick`);
    assert.equal(replay.state.accumulator, 0, `${name}: subsequent-tick accumulator`);
  }
  for (const [name, replay] of replays.slice(1)) {
    assert.deepEqual(
      replay.state,
      baseline.state,
      `${name} complete state after a subsequent tick must deeply equal ${baselineName}`,
    );
  }

  t.diagnostic(
    `50m steel bullseye: fixed step ${baseline.impactFixedStep}, ` +
      `impact ${baseline.impactTimeSec.toFixed(12)}s, ` +
      `solveBallisticZero ${baseline.solvedTimeOfFlightSec.toFixed(12)}s; ` +
      `accumulators ${finalAccumulators.join(', ')}`,
  );
});

test('advanceFixedSimulation preserves legitimate nonzero sub-tick time', () => {
  const state = createInitialSimState('bolt-rifle', { ...DEFAULT_LOADOUT });
  const tuning = { ...DEFAULT_TUNING };
  const loadout = { ...DEFAULT_LOADOUT };

  advanceFixedSimulation(state, 1.5 * FIXED_DT, tuning, loadout);
  assert.equal(state.totalSteps, 1);
  assert.ok(state.accumulator > ACCUMULATOR_RESIDUE_TOLERANCE_SEC);
  assert.ok(Math.abs(state.accumulator - 0.5 * FIXED_DT) <= ACCUMULATOR_RESIDUE_TOLERANCE_SEC);

  advanceFixedSimulation(state, 0.25 * FIXED_DT, tuning, loadout);
  assert.equal(state.totalSteps, 1);
  assert.ok(state.accumulator > 0.5 * FIXED_DT);
  assert.ok(Math.abs(state.accumulator - 0.75 * FIXED_DT) <= ACCUMULATOR_RESIDUE_TOLERANCE_SEC);
});
