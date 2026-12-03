# `@khr3/launchers`

Zero-dependency KHR articulated launcher planner & 240Hz mechanism/ballistics solver (`@khr3/launchers`), procedural 3D armory `.glb` & multi-LOD ammo synthesizer (`@khr3/launchers/three`), and React Three Fiber `<KhrLauncher>` view-model / socket rig (`@khr3/launchers/react`) layered directly on `@khr3/core`, `@khr3/body`, and `@pinkaphant/ecctrl`.

## Subpath Exports

| Path | Main Exports |
| --- | --- |
| `@khr3/launchers` | **Zero-dependency pure TypeScript**: `LAUNCHER_RECIPES` (`PISTOL_9MM`, `REVOLVER_44`, `SMG_9MM`, `CARBINE_556`, `BOLT_RIFLE_762`, `SHOTGUN_12G`, `ROTARY_GL_40MM`, `RPG_LAUNCHER`), `DEFAULT_AMMO_CATALOG`, `planLauncher`, `createLauncherState`, `stepLauncher`, `WEAPON_ARCHETYPES`, `WEAPON_CATALOG`, `DEFAULT_LOADOUT`, `DEFAULT_TUNING`, 240Hz `advanceFixedSimulation`, `sweepProjectileStep`, and `audioSynth`. |
| `@khr3/launchers/three` | **Procedural 3D Armory & KHR `.glb` Bundles** (`three` + `@khr3/core`): `buildArmoryWeaponRig`, `loadArmoryLauncherBundle` (`+Z` actor hand or `-Z` 1st-person camera space), `buildWeaponKhrGlbBuffer`, `buildAmmoLodChain` (`20-gon -> 2-gon`), `createArmoryMaterials`, `buildTaggedExternalKhrGlbBuffer`, and `captureWeaponSideBlueprint`. |
| `@khr3/launchers/react` | **R3F `<KhrLauncher>` HeldItem Rig** (`@khr3/body/react` + `@khr3/core`): Priority-`0` `useFrame` ref-driven launcher mounting onto `<KhrBody>` (`Socket_Hand_R`), driving articulated slide/bolt/pump/trigger/hammer joints via `JointRegistryContext` with zero Rapier impulse joints, `Socket_AdsEye` sight alignment, locomotion sway, and recoil kick. |

## Quick Start

### 1. Zero-Dependency Planner & Cycle Solver (`@khr3/launchers`)

```ts
import { CARBINE_556, DEFAULT_AMMO_CATALOG, attachModule, createLauncherState, planLauncher, stepLauncher } from "@khr3/launchers";

const equipped = {
  ...CARBINE_556,
  spec: attachModule(CARBINE_556.spec, { id: "optic_1x", rail: "rail_top", massKg: 0.14 }),
};

const plan = planLauncher(equipped);
const state = createLauncherState(equipped.spec);
const ev = stepLauncher(state, { trigger: true, reload: false }, 1 / 60);
```

### 2. Procedural 3D Armory `.glb` Bundle (`@khr3/launchers/three`)

```ts
import { loadArmoryLauncherBundle } from "@khr3/launchers/three";

const { bundle, validation } = await loadArmoryLauncherBundle("shotgun", {
  loadout: { optic: "red-dot", underbarrel: "laser-lam" },
  forwardAxis: "-Z",
});
```

### 3. Embodied R3F First-Person Body + Launcher (`@khr3/launchers/react`)

```tsx
import { PhysicsWorld } from "@khr3/core";
import { KhrBody, type KhrBodyHandle } from "@khr3/body/react";
import { KhrLauncher, type KhrLauncherHandle } from "@khr3/launchers/react";
import { useRef } from "react";

export function PlayerWithLauncher() {
  const bodyRef = useRef<KhrBodyHandle>(null);
  const launcherRef = useRef<KhrLauncherHandle>(null);

  return (
    <PhysicsWorld>
      <KhrBody ref={bodyRef} />
      <KhrLauncher ref={launcherRef} archetypeId="smg" bodyRef={bodyRef} sound />
    </PhysicsWorld>
  );
}
```

- Full API Reference: [docs/api-reference.md](./docs/api-reference.md)
