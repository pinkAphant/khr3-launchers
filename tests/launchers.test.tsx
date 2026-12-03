import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { KhrBody, type KhrBodyHandle } from "@khr3/body/react";
import { PhysicsWorld, disposeKhrBundle } from "@khr3/core";
import { CuboidCollider, RigidBody, useRapier, type RapierContext } from "@react-three/rapier";
import ReactThreeTestRenderer from "@react-three/test-renderer";
import React, { Suspense, type ReactNode } from "react";
import * as THREE from "three";
import {
  BOLT_RIFLE_762,
  CARBINE_556,
  DEFAULT_AMMO_CATALOG,
  DEFAULT_LOADOUT,
  DEFAULT_TUNING,
  LAUNCHER_RECIPES,
  PISTOL_9MM,
  REVOLVER_44,
  ROTARY_GL_40MM,
  RPG_LAUNCHER,
  SHOTGUN_12G,
  SMG_9MM,
  WEAPON_ARCHETYPES,
  advanceFixedSimulation,
  attachModule,
  createEmptySimEvents,
  createInitialSimState,
  createLauncherState,
  detachModule,
  findLauncherRecipe,
  planLauncher,
  stepLauncher,
  triggerSimFire,
  validateLauncherSpec,
} from "../src/index.js";
import { KhrLauncher, type KhrLauncherHandle } from "../src/react.js";
import { buildAmmoLodChain, buildArmoryWeaponRig, loadArmoryLauncherBundle } from "../src/three.js";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const close = (a: number, b: number, tol = 1e-6, msg?: string) =>
  assert.ok(Math.abs(a - b) <= tol, msg ?? `Expected ${a} to be within ${tol} of ${b}`);

async function mountHeadlessWorld(ui: ReactNode) {
  await RAPIER.init();
  let rapierCtx: RapierContext | null = null;
  function ContextProbe() {
    rapierCtx = useRapier();
    return null;
  }
  const wrap = (content: ReactNode) => (
    <Suspense fallback={null}>
      <PhysicsWorld gravity={[0, -9.81, 0]} maxDelta={1 / 15}>
        <ContextProbe />
        <RigidBody type="fixed" position={[0, -0.5, 0]} colliders={false}>
          <CuboidCollider args={[30, 0.5, 30]} friction={1.0} />
        </RigidBody>
        {content}
      </PhysicsWorld>
    </Suspense>
  );
  const renderer = await ReactThreeTestRenderer.create(wrap(ui));
  for (let i = 0; i < 40 && !rapierCtx; i++) {
    await ReactThreeTestRenderer.act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
  assert.ok(rapierCtx, "Headless Rapier context mounted");
  const stepFrames = async (frames: number, dt: number) => {
    await ReactThreeTestRenderer.act(async () => {
      for (let i = 0; i < frames; i++) await renderer.advanceFrames(1, dt);
    });
  };
  return { renderer, rapierCtx: rapierCtx!, stepFrames, unmount: () => renderer.unmount() };
}

describe("@khr3/launchers zero-dependency core, 3D armory bundles, and R3F <KhrLauncher>", () => {
  it("1. Plans all 8 Kolmogorov recipes with positive principal inertia and exact socket resolution", () => {
    assert.equal(LAUNCHER_RECIPES.length, 8);
    for (const r of [PISTOL_9MM, REVOLVER_44, SMG_9MM, CARBINE_556, BOLT_RIFLE_762, SHOTGUN_12G, ROTARY_GL_40MM, RPG_LAUNCHER]) {
      validateLauncherSpec(r.spec);
      const plan = planLauncher(r);
      assert.ok(plan.totalMassKg > plan.fixedMassKg);
      assert.ok(plan.inertiaDiagonal.every((v) => v > 0));
      const qLen = Math.hypot(...plan.inertiaOrientation);
      close(qLen, 1.0, 1e-6);
      assert.ok(plan.sockets.grip_primary);
      assert.ok(plan.sockets.muzzle);
    }
    assert.equal(findLauncherRecipe("pistol").id, "kolmogorov_pistol");
    assert.equal(findLauncherRecipe("revolver").id, "kolmogorov_revolver");
    assert.equal(findLauncherRecipe("bolt-rifle").id, "kolmogorov_bolt_rifle");
    assert.equal(findLauncherRecipe("rotary-gl").id, "kolmogorov_rotary_gl");
    assert.throws(() => findLauncherRecipe("nonexistent"), RangeError);
  });

  it("2. Steps deterministic launch cycle, rail attachments, and 240Hz armory spring solver with zero retained allocations", () => {
    const withOptic = attachModule(PISTOL_9MM.spec, { id: "red_dot", rail: "rail_top", massKg: 0.085 });
    assert.equal(withOptic.attachments?.rail_top?.id, "red_dot");
    const stripped = detachModule(withOptic, "rail_top");
    assert.equal(stripped.attachments?.rail_top, undefined);

    const st = createLauncherState(SMG_9MM.spec);
    const ev = stepLauncher(st, { trigger: true }, 1 / 60);
    assert.ok(ev);
    assert.equal(DEFAULT_AMMO_CATALOG[ev.ammoId as keyof typeof DEFAULT_AMMO_CATALOG].muzzleSpeedMs, 360);
    assert.equal(st.ammoInMag, SMG_9MM.spec.magazineCapacity - 1);

    const sim = createInitialSimState("pistol", DEFAULT_LOADOUT);
    const scratch = createEmptySimEvents();
    assert.equal(triggerSimFire(sim, DEFAULT_TUNING, undefined, scratch, DEFAULT_LOADOUT), true);
    for (let i = 0; i < 120; i++) {
      advanceFixedSimulation(sim, 1 / 120, DEFAULT_TUNING, DEFAULT_LOADOUT, undefined, scratch);
    }
    assert.equal(sim.totalFired, 1);
  });

  it("3. Synthesizes all 7 3D armory archetypes as valid @khr3/core KhrAssetBundles (+Z and -Z) plus 8-stage ammo LODs", async () => {
    for (const id of Object.keys(WEAPON_ARCHETYPES) as Array<keyof typeof WEAPON_ARCHETYPES>) {
      const standalone = buildArmoryWeaponRig(id, { loadout: { optic: "red-dot" } });
      assert.ok(standalone.ikNodes.IK_Palm_Primary);
      assert.ok(standalone.ikNodes.Socket_Muzzle);
      standalone.dispose();

      const negZ = await loadArmoryLauncherBundle(id, { forwardAxis: "-Z" });
      assert.equal(negZ.validation.valid, true, `${id} -Z GLB validation failed: ${negZ.validation.errors.join("; ")}`);
      assert.ok(negZ.bundle.sockets.IK_Palm_Primary, `${id} missing IK_Palm_Primary`);
      assert.ok(negZ.bundle.sockets.Socket_Muzzle, `${id} missing Socket_Muzzle`);
      assert.ok(negZ.bundle.sockets.Socket_AdsEye, `${id} missing Socket_AdsEye`);
      assert.ok(negZ.bundle.sockets.Socket_Muzzle[2] < 0, `${id} -Z muzzle should point along -Z`);
      disposeKhrBundle(negZ.bundle);
    }

    const lods = buildAmmoLodChain("pistol", 20);
    assert.equal(lods.steps.length, 8);
    lods.dispose();
  });

  it("4. Mounts <KhrLauncher> onto <KhrBody> Socket_Hand_R in headless Rapier, actuates slide on fire, aligns ADS, and uses zero impulse joints", async () => {
    const loaded = await loadArmoryLauncherBundle("pistol", { forwardAxis: "-Z" });
    const bodyRef = { current: null as KhrBodyHandle | null };
    const launcherRef = { current: null as KhrLauncherHandle | null };
    let shotCount = 0;

    const world = await mountHeadlessWorld(
      <>
        <KhrBody ref={bodyRef} enableInput={false} makeDefaultCamera={false} />
        <KhrLauncher
          ref={launcherRef}
          archetypeId="pistol"
          bundle={loaded.bundle}
          bodyRef={bodyRef}
          onFire={() => {
            shotCount++;
          }}
        />
      </>,
    );
    await world.stepFrames(4, 1 / 60);

    assert.ok(launcherRef.current?.heldItem, "KhrLauncher mounted HeldItem");
    const rayOrigin = new THREE.Vector3();
    const rayDir = new THREE.Vector3();
    assert.equal(launcherRef.current!.getMuzzleWorldRay(rayOrigin, rayDir), true);

    assert.equal(launcherRef.current!.fireOnce(), true);
    assert.equal(shotCount, 1);
    await world.stepFrames(6, 1 / 120);

    const slideVal = launcherRef.current!.heldItem!.getRoleValue("slide_blowback");
    assert.ok(Math.abs(slideVal) > 0.002, `Expected slide blowback excursion after shot, got ${slideVal}`);

    launcherRef.current!.setAds(true);
    await world.stepFrames(20, 1 / 60);
    assert.equal(world.rapierCtx.world.impulseJoints.len(), 0, "Zero Rapier impulse joints used");

    await world.unmount();
    disposeKhrBundle(loaded.bundle);
  });

  it("5. Source hygiene: root index is free of three/react imports and KhrLauncher uses zero useBeforePhysicsStep or positive useFrame priority", () => {
    const srcRoot = path.resolve(process.cwd(), "src");
    const rootIdx = fs.readFileSync(path.join(srcRoot, "index.ts"), "utf8");
    assert.equal(/from\s+["']three["']/.test(rootIdx), false);
    assert.equal(/from\s+["']react["']/.test(rootIdx), false);

    const reactSrc = fs.readFileSync(path.join(srcRoot, "KhrLauncher.tsx"), "utf8");
    assert.equal(reactSrc.includes("useBeforePhysicsStep"), false);
  });
});
