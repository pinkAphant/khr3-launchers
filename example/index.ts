import {
  CARBINE_556,
  DEFAULT_AMMO_CATALOG,
  DEFAULT_LOADOUT,
  DEFAULT_TUNING,
  WEAPON_ARCHETYPES,
  advanceFixedSimulation,
  attachModule,
  createInitialSimState,
  createLauncherState,
  planLauncher,
  stepLauncher,
  triggerSimFire,
} from "../src/index.js";

const equipped = {
  ...CARBINE_556,
  spec: attachModule(CARBINE_556.spec, { id: "optic_1x", rail: "rail_top", massKg: 0.14 }),
};

const plan = planLauncher(equipped);
const state = createLauncherState(equipped.spec);
const ev = stepLauncher(state, { trigger: true, reload: false }, 1 / 60);

const sim = createInitialSimState("pistol", DEFAULT_LOADOUT);
triggerSimFire(sim, DEFAULT_TUNING);
advanceFixedSimulation(sim, 1 / 60, DEFAULT_TUNING, DEFAULT_LOADOUT);

console.log(
  `Planned ${plan.recipeId} (${plan.totalMassKg.toFixed(2)} kg), ammo=${ev ? DEFAULT_AMMO_CATALOG[ev.ammoId].muzzleSpeedMs : 0} m/s, armoryArchetypes=${Object.keys(WEAPON_ARCHETYPES).length}`,
);
