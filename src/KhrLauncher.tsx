import { HeldItem, type BodySocketId, type HeldItemHandle, type KhrBodyHandle } from "@khr3/body/react";
import { disposeKhrBundle, type KhrAssetBundle } from "@khr3/core";
import { useFrame } from "@react-three/fiber";
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import * as THREE from "three";
import { audioSynth } from "./armory/engine/audioSynth.js";
import {
  advanceFixedSimulation,
  createEmptySimEvents,
  createInitialSimState,
  triggerSimFire,
  triggerSimRack,
  triggerSimReload,
  type FixedArmorySimState,
  type ShotSpawnOrigin,
} from "./armory/engine/simSolver.js";
import { DEFAULT_LOADOUT, DEFAULT_TUNING, WEAPON_ARCHETYPES } from "./armory/engine/weaponSpecs.js";
import type {
  ExportForwardAxis,
  ModularLoadout,
  PhysicsTuning,
  WeaponArchetypeId,
  WeaponSemanticRole,
} from "./armory/types/physicsSchema.js";
import { loadArmoryLauncherBundle } from "./three.js";

const NO_RAYCAST = () => null;
const DRIVEN_ROLES: readonly WeaponSemanticRole[] = [
  "slide_blowback",
  "pump_action",
  "trigger",
  "trigger_bar",
  "sear",
  "chamber_breech",
  "magazine_well",
  "hammer",
];

const _muzzleWorldPos = new THREE.Vector3();
const _muzzleWorldQuat = new THREE.Quaternion();
const _muzzleForward = new THREE.Vector3();

export interface KhrLauncherShotInfo {
  readonly archetypeId: WeaponArchetypeId;
  readonly shotsFired: number;
  readonly magAmmo: number;
  readonly magCapacity: number;
  readonly muzzleOrigin: readonly [number, number, number];
  readonly muzzleDirection: readonly [number, number, number];
}

export interface KhrLauncherHandle {
  readonly archetypeId: WeaponArchetypeId;
  readonly bundle: KhrAssetBundle | null;
  readonly heldItem: HeldItemHandle | null;
  readonly simState: FixedArmorySimState;
  readonly offsetGroup: THREE.Group;
  fireOnce(): boolean;
  setFullAuto(active: boolean): void;
  rack(): void;
  reload(): boolean;
  setAds(ads: boolean): void;
  getMuzzleWorldRay(originOut: THREE.Vector3, directionOut: THREE.Vector3): boolean;
}

export interface KhrLauncherProps {
  readonly ref?: Ref<KhrLauncherHandle>;
  readonly archetypeId?: WeaponArchetypeId;
  /** Optional pre-loaded `@khr3/core` bundle; when omitted, synthesizes `archetypeId` procedurally. */
  readonly bundle?: KhrAssetBundle | null;
  readonly loadout?: Partial<ModularLoadout>;
  readonly tuning?: Partial<PhysicsTuning>;
  readonly socket?: BodySocketId;
  readonly bodyRef?: RefObject<KhrBodyHandle | null>;
  readonly parentSocketObject?: THREE.Object3D | null;
  readonly forwardAxis?: ExportForwardAxis;
  readonly ads?: boolean;
  readonly sound?: boolean;
  readonly enableSway?: boolean;
  readonly visible?: boolean;
  readonly onFire?: (shot: KhrLauncherShotInfo) => void;
  readonly onBundleReady?: (bundle: KhrAssetBundle) => void;
}

export function KhrLauncher({
  ref,
  archetypeId = "pistol",
  bundle: externalBundle,
  loadout: loadoutPatch,
  tuning: tuningPatch,
  socket = "Socket_Hand_R",
  bodyRef,
  parentSocketObject,
  forwardAxis = "-Z",
  ads = false,
  sound = false,
  enableSway = true,
  visible = true,
  onFire,
  onBundleReady,
}: KhrLauncherProps) {
  const heldRef = useRef<HeldItemHandle | null>(null);
  const [generatedBundle, setGeneratedBundle] = useState<KhrAssetBundle | null>(null);

  // Imperative Three.js offset & muzzle-flash rig (exists synchronously on frame 0, zero R3F JSX reconciler churn)
  const { offsetGroup, muzzleFlash, disposeVisuals } = useMemo(() => {
    const grp = new THREE.Group();
    grp.name = `KhrLauncher_Offset_${socket}`;
    const flashGeo = new THREE.OctahedronGeometry(0.036, 0);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const flash = new THREE.Mesh(flashGeo, flashMat);
    flash.name = "KhrLauncher_MuzzleFlash";
    flash.visible = false;
    flash.frustumCulled = false;
    flash.raycast = NO_RAYCAST;
    grp.add(flash);
    return {
      offsetGroup: grp,
      muzzleFlash: flash,
      disposeVisuals: () => {
        if (grp.parent) grp.parent.remove(grp);
        flashGeo.dispose();
        flashMat.dispose();
      },
    };
  }, [socket]);
  useEffect(() => disposeVisuals, [disposeVisuals]);

  const loadout = useMemo<ModularLoadout>(() => ({ ...DEFAULT_LOADOUT, ...loadoutPatch }), [loadoutPatch]);
  const tuning = useMemo<PhysicsTuning>(() => ({ ...DEFAULT_TUNING, ...tuningPatch }), [tuningPatch]);
  const loadoutRef = useRef(loadout);
  loadoutRef.current = loadout;
  const tuningRef = useRef(tuning);
  tuningRef.current = tuning;
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const onFireRef = useRef(onFire);
  onFireRef.current = onFire;
  const onReadyRef = useRef(onBundleReady);
  onReadyRef.current = onBundleReady;

  const adsRef = useRef(ads);
  adsRef.current = ads;
  const adsBlendRef = useRef(ads ? 1 : 0);
  const recoilRef = useRef(0);
  const bobPhaseRef = useRef(0);
  const flashTimerRef = useRef(0);
  const eventsScratchRef = useRef(createEmptySimEvents());
  const shotOriginRef = useRef<ShotSpawnOrigin>({
    muzzlePos: [0, 0.022, forwardAxis === "-Z" ? -0.2 : 0.2],
    muzzleDir: [0, 0, forwardAxis === "-Z" ? -1 : 1],
  });

  const simStateRef = useRef<FixedArmorySimState>(createInitialSimState(archetypeId, loadout));
  useEffect(() => {
    simStateRef.current = createInitialSimState(archetypeId, loadout);
  }, [archetypeId, loadout]);

  const loadoutKey = JSON.stringify(loadout);
  useEffect(() => {
    if (externalBundle !== undefined) {
      setGeneratedBundle((prev) => {
        if (prev) disposeKhrBundle(prev);
        return null;
      });
      return;
    }
    let cancelled = false;
    loadArmoryLauncherBundle(archetypeId, { loadout, tuning, forwardAxis })
      .then((res) => {
        if (cancelled) {
          disposeKhrBundle(res.bundle);
          return;
        }
        res.bundle.scene.traverse((obj) => {
          obj.frustumCulled = false;
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).raycast = NO_RAYCAST;
          }
        });
        setGeneratedBundle((prev) => {
          if (prev) disposeKhrBundle(prev);
          return res.bundle;
        });
        onReadyRef.current?.(res.bundle);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [archetypeId, externalBundle, forwardAxis, loadoutKey]);

  useEffect(() => {
    return () => {
      setGeneratedBundle((prev) => {
        if (prev) disposeKhrBundle(prev);
        return null;
      });
    };
  }, []);

  const activeBundle = externalBundle !== undefined ? externalBundle : generatedBundle;

  const availableRoles = useMemo(() => {
    const roles = new Set<string>();
    if (!activeBundle) return roles;
    for (const b of activeBundle.bodies) {
      const r = b.joint?.role ?? b.role;
      if (r && b.joint?.drive?.stiffness !== undefined) roles.add(r);
    }
    return roles;
  }, [activeBundle]);

  const muzzleNodeRef = useRef<THREE.Object3D | null>(null);
  useLayoutEffect(() => {
    muzzleNodeRef.current = activeBundle?.scene.getObjectByName("Socket_Muzzle") ?? null;
  }, [activeBundle]);

  useLayoutEffect(() => {
    const host = parentSocketObject ?? bodyRef?.current?.socket(socket) ?? null;
    if (host && offsetGroup.parent !== host) host.add(offsetGroup);
    return () => {
      if (host && offsetGroup.parent === host) host.remove(offsetGroup);
    };
  }, [activeBundle, bodyRef, offsetGroup, parentSocketObject, socket]);

  const computeMuzzleWorldRay = (originOut: THREE.Vector3, dirOut: THREE.Vector3): boolean => {
    const mNode = muzzleNodeRef.current;
    const bScene = activeBundle?.scene;
    if (!bScene) return false;
    if (mNode) {
      mNode.getWorldPosition(originOut);
      bScene.getWorldQuaternion(_muzzleWorldQuat);
    } else {
      bScene.getWorldPosition(originOut);
      bScene.getWorldQuaternion(_muzzleWorldQuat);
    }
    dirOut.set(0, 0, forwardAxis === "-Z" ? -1 : 1).applyQuaternion(_muzzleWorldQuat).normalize();
    return true;
  };

  useImperativeHandle(
    ref,
    () => ({
      archetypeId,
      offsetGroup,
      get bundle() {
        return activeBundle ?? null;
      },
      get heldItem() {
        return heldRef.current;
      },
      get simState() {
        return simStateRef.current;
      },
      fireOnce(): boolean {
        const origin = shotOriginRef.current;
        if (computeMuzzleWorldRay(_muzzleWorldPos, _muzzleForward)) {
          origin.muzzlePos = [_muzzleWorldPos.x, _muzzleWorldPos.y, _muzzleWorldPos.z];
          origin.muzzleDir = [_muzzleForward.x, _muzzleForward.y, _muzzleForward.z];
        }
        const events = eventsScratchRef.current;
        const fired = triggerSimFire(simStateRef.current, tuningRef.current, origin, events, loadoutRef.current);
        if (fired) {
          recoilRef.current = Math.min(1.6, recoilRef.current + 1.0);
          flashTimerRef.current = loadoutRef.current.muzzle === "suppressor" ? 0.018 : 0.042;
          if (soundRef.current) audioSynth.playFire(archetypeId, tuningRef.current.timeScale);
          onFireRef.current?.({
            archetypeId,
            shotsFired: 1,
            magAmmo: simStateRef.current.magAmmo,
            magCapacity: simStateRef.current.magCapacity,
            muzzleOrigin: origin.muzzlePos,
            muzzleDirection: origin.muzzleDir,
          });
        } else if (soundRef.current) {
          audioSynth.playDryClick();
        }
        return fired;
      },
      setFullAuto(active: boolean): void {
        simStateRef.current.fullAutoHeld = active;
      },
      rack(): void {
        triggerSimRack(simStateRef.current);
        if (soundRef.current) audioSynth.playMechanicalRack(archetypeId === "shotgun");
      },
      reload(): boolean {
        const started = triggerSimReload(simStateRef.current);
        if (started && soundRef.current) audioSynth.playMagAction(false);
        return started;
      },
      setAds(nextAds: boolean): void {
        adsRef.current = nextAds;
      },
      getMuzzleWorldRay: computeMuzzleWorldRay,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeBundle, archetypeId, forwardAxis, offsetGroup],
  );

  useFrame((_, rawDt) => {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    offsetGroup.visible = visible;
    const host = parentSocketObject ?? bodyRef?.current?.socket(socket) ?? null;
    if (host && offsetGroup.parent !== host) host.add(offsetGroup);

    const origin = shotOriginRef.current;
    if (computeMuzzleWorldRay(_muzzleWorldPos, _muzzleForward)) {
      origin.muzzlePos[0] = _muzzleWorldPos.x;
      origin.muzzlePos[1] = _muzzleWorldPos.y;
      origin.muzzlePos[2] = _muzzleWorldPos.z;
      origin.muzzleDir[0] = _muzzleForward.x;
      origin.muzzleDir[1] = _muzzleForward.y;
      origin.muzzleDir[2] = _muzzleForward.z;
    }

    const events = advanceFixedSimulation(
      simStateRef.current,
      dt,
      tuningRef.current,
      loadoutRef.current,
      origin,
      eventsScratchRef.current,
    );

    if (events.shotsFired > 0) {
      recoilRef.current = Math.min(1.6, recoilRef.current + events.shotsFired * 0.9);
      flashTimerRef.current = loadoutRef.current.muzzle === "suppressor" ? 0.018 : 0.042;
      if (soundRef.current) audioSynth.playFire(archetypeId, tuningRef.current.timeScale);
      onFireRef.current?.({
        archetypeId,
        shotsFired: events.shotsFired,
        magAmmo: simStateRef.current.magAmmo,
        magCapacity: simStateRef.current.magCapacity,
        muzzleOrigin: [origin.muzzlePos[0], origin.muzzlePos[1], origin.muzzlePos[2]],
        muzzleDirection: [origin.muzzleDir[0], origin.muzzleDir[1], origin.muzzleDir[2]],
      });
    }

    const held = heldRef.current;
    if (held && availableRoles.size > 0) {
      for (const role of DRIVEN_ROLES) {
        if (!availableRoles.has(role)) continue;
        const jState = simStateRef.current.joints[role];
        if (!jState) continue;
        held.setRoleTarget(role, jState.pos);
      }
    }

    if (dt > 0) {
      const targetAds = adsRef.current ? 1 : 0;
      const adsAlpha = 1 - Math.exp(-16 * dt);
      adsBlendRef.current += (targetAds - adsBlendRef.current) * adsAlpha;
      recoilRef.current = Math.max(0, recoilRef.current - dt * 9.5);

      let bobX = 0;
      let bobY = 0;
      const ctrl = bodyRef?.current?.ecctrl;
      if (enableSway && ctrl) {
        const speed = ctrl.moveSpeed;
        if (ctrl.isOnGround && speed > 0.15) {
          bobPhaseRef.current += dt * (4.5 + speed * 1.15);
          const amp = (1 - adsBlendRef.current * 0.78) * Math.min(1, speed / 6) * 0.008;
          bobX = Math.cos(bobPhaseRef.current * 0.5) * amp;
          bobY = Math.abs(Math.sin(bobPhaseRef.current)) * amp * 0.85;
        }
      }

      let adsDx = 0;
      let adsDy = 0;
      let adsDz = 0;
      if (activeBundle && parentSocketObject === undefined && bodyRef?.current) {
        const sockNode = bodyRef.current.socket(socket);
        const grip = activeBundle.sockets.grip_primary ?? activeBundle.sockets.IK_Palm_Primary;
        const adsSock = activeBundle.sockets.Socket_AdsEye;
        if (sockNode && grip && adsSock) {
          const eyeInCamX = sockNode.position.x - grip[0] + adsSock[0];
          const eyeInCamY = sockNode.position.y - grip[1] + adsSock[1];
          adsDx = -eyeInCamX * adsBlendRef.current;
          adsDy = -eyeInCamY * adsBlendRef.current;
          adsDz = 0.08 * adsBlendRef.current;
        }
      }

      const cfg = WEAPON_ARCHETYPES[archetypeId];
      const kickScale = Math.min(0.045, cfg.defaultBlowbackImpulse * 0.0042) * (1 - adsBlendRef.current * 0.35);
      const kickZ = recoilRef.current * kickScale * (forwardAxis === "-Z" ? 1 : -1);
      const kickPitch = recoilRef.current * kickScale * 2.4 * (forwardAxis === "-Z" ? 1 : -1);

      offsetGroup.position.set(adsDx + bobX, adsDy - bobY + recoilRef.current * kickScale * 0.2, adsDz + kickZ);
      offsetGroup.rotation.set(kickPitch, 0, 0);
    }

    flashTimerRef.current = Math.max(0, flashTimerRef.current - dt);
    muzzleFlash.visible = visible && flashTimerRef.current > 0;
    if (muzzleFlash.visible && muzzleNodeRef.current && activeBundle) {
      muzzleFlash.position.copy(activeBundle.scene.position).add(muzzleNodeRef.current.position);
      muzzleFlash.rotation.z += dt * 42;
    }
  });

  if (!activeBundle) return null;
  return (
    <HeldItem
      ref={heldRef}
      bundle={activeBundle}
      socket={socket}
      parentSocketObject={offsetGroup}
      bodyRef={bodyRef}
    />
  );
}
