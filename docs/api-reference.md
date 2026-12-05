# `@khr3/launchers` API and Configuration Guide

`@khr3/launchers` unifies the zero-dependency KHR launcher planner and 240Hz mechanism/ballistics solver (`@khr3/launchers`) with the procedural 3D armory `.glb` generator (`@khr3/launchers/three`) and React Three Fiber `<KhrLauncher>` rig (`@khr3/launchers/react`).

---

## Import Paths

```ts
// 1. Zero-dependency pure TypeScript planner, recipes, ballistics & 240Hz mechanism solver
import {
  LAUNCHER_PART_ROLES,
  LAUNCHER_SOCKETS,
  RAIL_SOCKETS,
  CHARACTER_SOCKETS,
  DEFAULT_AMMO_CATALOG,
  PISTOL_9MM,
  REVOLVER_44,
  SMG_9MM,
  CARBINE_556,
  BOLT_RIFLE_762,
  SHOTGUN_12G,
  ROTARY_GL_40MM,
  RPG_LAUNCHER,
  LAUNCHER_RECIPES,
  findLauncherRecipe,
  validateLauncherSpec,
  createLauncherState,
  stepLauncher,
  attachModule,
  detachModule,
  planLauncher,
  diagonalizeInertiaTensor,
  sumLauncherBoxes,
  WEAPON_ARCHETYPES,
  WEAPON_CATALOG,
  DEFAULT_LOADOUT,
  DEFAULT_TUNING,
  createInitialSimState,
  triggerSimFire,
  triggerSimRack,
  triggerSimReload,
  advanceFixedSimulation,
  computeWeaponBarrelBallistics,
  sweepProjectileStep,
  audioSynth,
} from "@khr3/launchers";

// 2. Three.js procedural 3D armory rigs, multi-LOD ammo & @khr3/core KhrAssetBundle synthesis
import {
  buildArmoryWeaponRig,
  loadArmoryLauncherBundle,
  buildWeaponKhrGlbBuffer,
  buildAmmoLodChain,
  buildAmmoLodsGlbBuffer,
  createArmoryMaterials,
  buildTaggedExternalKhrGlbBuffer,
  captureWeaponSideBlueprint,
} from "@khr3/launchers/three";

// 3. React Three Fiber <KhrLauncher> HeldItem rig (priority-0 useFrame, zero impulse joints)
import {
  KhrLauncher,
  type KhrLauncherHandle,
  type KhrLauncherProps,
  type KhrLauncherShotInfo,
} from "@khr3/launchers/react";
```

---

## Coordinate Conventions

- **Actor / glTF Space (`forwardAxis: "+Z"`)**: `+Y` up, `+Z` muzzle forward, `-X` shooter right, `+X` shooter left, `[1, 1, 1]` SI metres. Use `"+Z"` when parenting onto a 3rd-person VRM/glTF character hand bone (`rightHand` / `Socket_Hand_R`).
- **Camera View-Model Space (`forwardAxis: "-Z"`, default for `<KhrLauncher>`)**: `+Y` up, `-Z` muzzle forward, `+X` right. Use `"-Z"` when mounting onto `<KhrBody>` `KhrBody_ViewModel` sockets (`Socket_Hand_R`), which track Three.js `camera.position` and `camera.quaternion`.

---

## `<KhrLauncher>` Frame & Physics Contract (`@khr3/launchers/react`)

1. Mount inside `@khr3/core` `<PhysicsWorld>` alongside `@khr3/body/react` `<KhrBody ref={bodyRef} />`.
2. Runs strictly at default `useFrame` priority `0` with zero `useBeforePhysicsStep` calls, zero Rapier impulse joints, and zero per-frame heap allocations (`resetSimEvents` reuses pre-allocated scratch state).
3. Drives `<HeldItem>` articulated KHR joints (`slide_blowback`, `pump_action`, `trigger`, `trigger_bar`, `sear`, `chamber_breech`, `hammer`, `magazine_well`) via `JointRegistryContext` and aligns `Socket_AdsEye` with the camera optical axis when `ads` is active.
