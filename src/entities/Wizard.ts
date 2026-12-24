import * as THREE from 'three';
import { COMBAT, PHYSICS, VISUALS } from '../config/constants.ts';
import {
  ECONOMY,
  type ConsumableId,
  type DerivedCombatModifiers,
} from '../config/economy.ts';
import type { PhysicsBody } from '../core/Physics.ts';
import type { SimWizardState } from '../core/MatchSimulation.ts';
import { disposeObject } from '../render/disposeObject.ts';
import type { CastAnimStyle, WizardAnimInput, WizardColorPalette } from './models/WizardModelBuilder.ts';
import {
  buildVoxelWizardModel,
  resolveVoxelArchetype,
  type IWizardAnimRig,
  type VoxelWizardArchetype,
} from './models/VoxelWizardBuilder.ts';
import {
  createReflectBarrierMaterial,
  createSwapShieldMaterial,
} from '../effects/ArcaneGuardVfxShaders.ts';
import {
  createIceArmorAuraMaterial,
  createIceArmorShieldMaterial,
  createIceCrystalMaterial,
} from '../effects/FrostVfxShaders.ts';

export type { CastAnimStyle, WizardColorPalette } from './models/WizardModelBuilder.ts';
export type { VoxelWizardArchetype } from './models/VoxelWizardBuilder.ts';

export type WizardRole = 'player' | 'bot';
export type WizardModelStyle = 'voxel' | 'glb' | 'legacy';

/** Visual-only durations of grand-mage staff animations (do not affect gameplay timing). */
const CAST_SWEEP_DURATION = 0.44;
const CAST_OVERHEAD_DURATION = 0.7;
const HIT_FLASH_DURATION = 0.22;
const DEAD_GRAY = new THREE.Color(0x334155);

/** Normalized dimensions & facing alignment for imported external GLB character models. */
const GLB_TARGET_HEIGHT = 2.15;
const GLB_YAW_OFFSET = 0;
const GLB_FETCH_TIMEOUT_MS = 20000;

interface GltfBoneEntry {
  bone: THREE.Object3D;
  restQuat: THREE.Quaternion;
  parentWorld: THREE.Quaternion;
  parentWorldInv: THREE.Quaternion;
}

interface GltfBoneRig {
  hips?: GltfBoneEntry;
  spine?: GltfBoneEntry;
  chest?: GltfBoneEntry;
  head?: GltfBoneEntry;
  upperArmL?: GltfBoneEntry;
  forearmL?: GltfBoneEntry;
  upperArmR?: GltfBoneEntry;
  forearmR?: GltfBoneEntry;
  thighL?: GltfBoneEntry;
  shinL?: GltfBoneEntry;
  footL?: GltfBoneEntry;
  thighR?: GltfBoneEntry;
  shinR?: GltfBoneEntry;
  footR?: GltfBoneEntry;
  tail: GltfBoneEntry[];
  hairL: GltfBoneEntry[];
  hairR: GltfBoneEntry[];
  hairB: GltfBoneEntry[];
}

interface HairSwayUniforms {
  uHairTime: { value: number };
  uHairSpeed: { value: number };
  uHairLag: { value: THREE.Vector3 };
  uHairVertexGain: { value: number };
}

function attachHairSwayShader(mat: THREE.MeshStandardMaterial): HairSwayUniforms {
  const uniforms: HairSwayUniforms = {
    uHairTime: { value: 0 },
    uHairSpeed: { value: 0 },
    uHairLag: { value: new THREE.Vector3(0, 0, 0) },
    uHairVertexGain: { value: 1.0 },
  };
  mat.customProgramCacheKey = () => 'wizard_hair_sway_v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHairTime = uniforms.uHairTime;
    shader.uniforms.uHairSpeed = uniforms.uHairSpeed;
    shader.uniforms.uHairLag = uniforms.uHairLag;
    shader.uniforms.uHairVertexGain = uniforms.uHairVertexGain;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uHairTime;
        uniform float uHairSpeed;
        uniform vec3 uHairLag;
        uniform float uHairVertexGain;`,
      )
      .replace(
        '#include <skinning_vertex>',
        `#include <skinning_vertex>
        {
          // Bind-pose spatial mask: when real hair bones exist (uHairVertexGain < 0.25),
          // only subtle tip flutter + skirt hem cloth motion run here to avoid double displacement.
          float absX = abs(position.x);
          float wingX = smoothstep(0.32, 0.68, absX);
          float wingY = smoothstep(-0.44, -0.16, position.y) * (1.0 - smoothstep(0.42, 0.62, position.y));
          float handGuard = smoothstep(0.11, 0.25, length(vec3(absX - 0.41, position.y + 0.16, position.z - 0.02)));

          float backZ = smoothstep(-0.08, -0.24, position.z);
          float backY = smoothstep(-0.48, -0.20, position.y) * (1.0 - smoothstep(0.46, 0.64, position.y));
          float tipGain = mix(0.45, 1.0, 1.0 - smoothstep(-0.28, 0.42, position.y));

          float hairMask = max(wingX * wingY * handGuard, backZ * backY) * tipGain * uHairVertexGain;

          float skirtY = smoothstep(-0.68, -0.50, position.y) * (1.0 - smoothstep(-0.34, -0.20, position.y));
          float skirtR = smoothstep(0.18, 0.44, length(position.xz));
          float clothW = clamp(hairMask + skirtY * skirtR * 0.48, 0.0, 1.0);

          if (clothW > 0.001) {
            float wavePhase = uHairTime * (3.1 + uHairSpeed * 4.4) - position.y * 5.0 - absX * 3.8;
            float waveZ = sin(wavePhase) * (0.024 + uHairSpeed * 0.036);
            float waveX = cos(wavePhase * 0.74 + position.x * 3.4) * (0.018 + uHairSpeed * 0.028);
            transformed.x += (uHairLag.x + waveX) * clothW;
            transformed.y += (uHairLag.y + abs(waveZ) * 0.42) * clothW;
            transformed.z += (uHairLag.z + waveZ) * clothW;
          }
        }`,
      );
  };
  return uniforms;
}

const _boneDeltaQuat = new THREE.Quaternion();
const _boneEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _boneTmpQuat = new THREE.Quaternion();

function setBoneCharacterDelta(entry: GltfBoneEntry | undefined, rx: number, ry: number, rz: number): void {
  if (!entry) return;
  _boneEuler.set(rx, ry, rz, 'YXZ');
  _boneDeltaQuat.setFromEuler(_boneEuler);
  _boneTmpQuat
    .copy(entry.parentWorldInv)
    .multiply(_boneDeltaQuat)
    .multiply(entry.parentWorld)
    .multiply(entry.restQuat);
  entry.bone.quaternion.copy(_boneTmpQuat);
}

interface LoadedGltfTemplate {
  scene: THREE.Group;
  triangleCount: number;
  animations: THREE.AnimationClip[];
}

const gltfTemplateCache = new Map<string, Promise<LoadedGltfTemplate | null>>();

function countSceneTriangles(object: THREE.Object3D): number {
  let tris = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry) {
      const geo = child.geometry;
      if (geo.index) {
        tris += Math.floor(geo.index.count / 3);
      } else {
        const pos = geo.getAttribute('position');
        if (pos) tris += Math.floor(pos.count / 3);
      }
    }
  });
  return tris;
}

function loadGltfTemplate(url: string): Promise<LoadedGltfTemplate | null> {
  const existing = gltfTemplateCache.get(url);
  if (existing) return existing;

  const task = (async (): Promise<LoadedGltfTemplate | null> => {
    if (typeof window === 'undefined' || typeof fetch === 'undefined') return null;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), GLB_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal });
      const contentType = response.headers.get('content-type') ?? '';
      if (!response.ok || contentType.includes('text/html')) {
        throw new Error(`Invalid model response: ${response.status} ${contentType}`);
      }
      const buffer = await response.arrayBuffer();
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const loader = new GLTFLoader();
      const gltf = await loader.parseAsync(buffer, '');

      const wrapper = new THREE.Group();
      const rawScene = gltf.scene;
      rawScene.rotation.y += GLB_YAW_OFFSET;
      wrapper.add(rawScene);
      wrapper.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(wrapper);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (size.y > 0.001) {
        const scale = GLB_TARGET_HEIGHT / size.y;
        rawScene.scale.multiplyScalar(scale);
        wrapper.updateMatrixWorld(true);
        box.setFromObject(wrapper);
        const center = new THREE.Vector3();
        box.getCenter(center);
        rawScene.position.x -= center.x;
        rawScene.position.z -= center.z;
        rawScene.position.y -= box.min.y;
      }

      return {
        scene: wrapper,
        triangleCount: countSceneTriangles(rawScene),
        animations: gltf.animations ?? [],
      };
    } catch (err) {
      console.warn(`[Wizard] Failed to load GLTF from ${url}, keeping procedural fallback.`, err);
      return null;
    } finally {
      window.clearTimeout(timeoutId);
    }
  })();

  gltfTemplateCache.set(url, task);
  void task.then((model) => { if (!model) gltfTemplateCache.delete(url); });
  return task;
}

export interface WizardOptions {
  id: string;
  role: WizardRole;
  spawnX: number;
  spawnZ: number;
  palette: WizardColorPalette;
  label?: string;
  modelStyle?: WizardModelStyle;
  voxelArchetype?: VoxelWizardArchetype;
  gltfUrl?: string | null;
  gltfTintHex?: number;
  onModelLoaded?: () => void;
}

export class Wizard implements PhysicsBody {
  public readonly id: string;
  public readonly role: WizardRole;
  public readonly radius: number = PHYSICS.WIZARD_RADIUS;
  public maxHp: number = COMBAT.WIZARD_MAX_HP;

  public hp: number = COMBAT.WIZARD_MAX_HP;
  public alive = true;
  public inDangerZone = false;

  // Economy / Item / Consumable combat modifiers
  public moveSpeedMult = 1.0;
  public iceTurnMult = 1.0;
  public incomingKbMult = 1.0;
  public postKbSlowDurationMult = 1.0;
  public lavaDamageMult = 1.0;
  public outgoingKbMult = 1.0;
  public siphonHeal = 0;
  public siphonCooldown = 0;
  public consumableReady: ConsumableId | null = null;
  public frenzyScrollTimer = 0;
  public flamewalkTimer = 0;
  public flashScrollTimer = 0;
  public lastKnockedById: string | null = null;
  public lastKnockedTimer = 0;

  public readonly position: THREE.Vector3;
  public readonly prevPosition: THREE.Vector3;
  public readonly inputVelocity = new THREE.Vector3(0, 0, 0);
  public readonly knockbackVelocity = new THREE.Vector3(0, 0, 0);
  public readonly finalVelocity = new THREE.Vector3(0, 0, 0);
  public isKnockedBack = false;
  public applySlowAfterKnockback = true;
  public slowTimer = 0;
  public invulnTimer = 0;
  public blinkHasteTimer = 0;
  public shieldHp = 0;
  public shieldTimer = 0;
  public onIce = false;
  public inBlackHole = false;
  public blackHoleSlow = 0;
  public inBlizzard = false;
  public blizzardSlow = 0;
  public blizzardSlowAccum = 0;
  public inQuicksand = false;
  public reflectShieldTimer = 0;
  public iceArmorTimer = 0;
  public portalCooldown = 0;
  public chillStacks = 0;
  public chillTimer = 0;

  public facingAngle = 0;
  public readonly root = new THREE.Group();

  private readonly spawnX: number;
  private readonly spawnZ: number;
  public readonly displayLabel: string;
  private readonly palette: WizardColorPalette;
  public readonly voxelArchetype: VoxelWizardArchetype;
  private readonly defaultGltfUrl: string | null;
  public readonly accentHex: number;
  private readonly gltfTintHex?: number;
  private readonly visualPivot = new THREE.Group();
  private readonly bodyContainer = new THREE.Group();
  private readonly flashMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly baseMaterialColors: THREE.Color[] = [];

  private staffGroup: THREE.Group | null = null;
  private staffCrystalMat: THREE.MeshStandardMaterial | null = null;
  private modelRig: IWizardAnimRig | null = null;
  private activeModelStyle: WizardModelStyle = 'voxel';
  private modelLoadVersion = 0;
  private gltfBoneRig: GltfBoneRig | null = null;
  private gltfHairUniforms: HairSwayUniforms[] = [];
  private readonly hairLagPos = new THREE.Vector3(0, 0, 0);
  private readonly hairLagVel = new THREE.Vector3(0, 0, 0);
  private prevFacingAngle = 0;
  private gltfMixer: THREE.AnimationMixer | null = null;
  private gltfLoaded = false;
  private readonly onModelLoaded?: () => void;
  private modelTriangles = 0;
  private hasteGroup: THREE.Group | null = null;
  private readonly hasteMats: THREE.MeshBasicMaterial[] = [];
  private readonly hasteStreaks: THREE.Mesh[] = [];
  private chargeRingMesh: THREE.Mesh | null = null;
  private chargeRingMat: THREE.MeshBasicMaterial | null = null;
  private slowRingMesh: THREE.Mesh | null = null;
  private slowRingMat: THREE.MeshBasicMaterial | null = null;
  private reflectShieldGroup: THREE.Group | null = null;
  private reflectShieldShaderMat: THREE.ShaderMaterial | null = null;
  private readonly reflectHaloRings: THREE.Mesh[] = [];
  private swapShieldGroup: THREE.Group | null = null;
  private swapShieldShaderMat: THREE.ShaderMaterial | null = null;
  private iceArmorGroup: THREE.Group | null = null;
  private iceArmorShieldMat: THREE.ShaderMaterial | null = null;
  private iceArmorAuraMat: THREE.ShaderMaterial | null = null;
  private iceArmorCrystalMat: THREE.ShaderMaterial | null = null;
  private readonly iceArmorPrisms: THREE.Mesh[] = [];
  private groundRingMesh: THREE.Mesh | null = null;
  private chevronMesh: THREE.Mesh | null = null;

  // Dynamic overhead HP bar & label canvas sprite
  private hpCanvas: HTMLCanvasElement | null = null;
  private hpCtx: CanvasRenderingContext2D | null = null;
  private hpTexture: THREE.CanvasTexture | null = null;
  private overheadSprite: THREE.Sprite | null = null;
  private lastRenderedHp = -1;
  private lastRenderedAlive = true;

  private walkPhase = 0;
  private hitFlashTimer = 0;
  private castAnimTimer = 0;
  private castAnimDuration = CAST_SWEEP_DURATION;
  private castAnimStyle: CastAnimStyle = 'sweep';
  private chargeProgress = 0;
  private deathFallProgress = 0;
  private victoryActive = false;
  private victoryElapsed = 0;
  private readonly animInput: WizardAnimInput = {
    dt: 0, time: 0, alive: true, moveSpeed: 0, moveLocalX: 0, moveLocalZ: 0, walkPhase: 0,
    castProgress: 0, castStyle: 'sweep', castPulse: 0, chargeProgress: 0, hitPulse: 0,
    knockLocalX: 0, knockLocalZ: 0, deathProgress: 0,
  };

  constructor(options: WizardOptions) {
    this.id = options.id;
    this.role = options.role;
    this.spawnX = options.spawnX;
    this.spawnZ = options.spawnZ;
    this.displayLabel = options.label ?? (options.role === 'player' ? '玩家' : '术士');
    this.palette = options.palette;
    this.voxelArchetype =
      options.voxelArchetype ?? resolveVoxelArchetype(options.id, options.role, options.palette);
    this.defaultGltfUrl =
      options.gltfUrl === undefined ? VISUALS.DEFAULT_WIZARD_GLTF_URL : options.gltfUrl;
    this.accentHex = options.palette.ring;
    this.gltfTintHex = options.gltfTintHex;
    this.onModelLoaded = options.onModelLoaded;

    this.position = new THREE.Vector3(options.spawnX, 0, options.spawnZ);
    this.prevPosition = this.position.clone();

    this.root.position.copy(this.position);
    this.root.add(this.visualPivot);
    this.visualPivot.add(this.bodyContainer);

    this.buildGroundIndicators(options.palette.ring);
    this.buildHasteIndicator(options.palette.ring);
    this.buildOverheadStatusBar();

    const initialStyle: WizardModelStyle =
      options.modelStyle ?? (options.gltfUrl ? 'glb' : 'voxel');
    this.setModelStyle(initialStyle, this.defaultGltfUrl, false);
  }

  public snapshotPosition(): void {
    this.prevPosition.copy(this.position);
  }

  /**
   * Inflicts damage to the wizard. Returns true if this hit caused death (hp reached 0).
   */
  public takeDamage(amount: number): boolean {
    if (!this.alive || amount <= 0 || this.invulnTimer > 0) return false;
    let remaining = amount;
    if (this.shieldHp > 0 && this.shieldTimer > 0) {
      const absorbed = Math.min(this.shieldHp, remaining);
      this.shieldHp -= absorbed;
      remaining -= absorbed;
      if (this.shieldHp <= 1e-6) {
        this.shieldHp = 0;
        this.shieldTimer = 0;
      }
      if (remaining <= 1e-6) {
        this.redrawOverheadStatusBar();
        return false;
      }
    }
    this.hp = Math.max(0, this.hp - remaining);
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.isKnockedBack = false;
      this.applySlowAfterKnockback = true;
      this.slowTimer = 0;
      this.invulnTimer = 0;
      this.blinkHasteTimer = 0;
      this.shieldHp = 0;
      this.shieldTimer = 0;
      this.onIce = false;
      this.inBlackHole = false;
      this.blackHoleSlow = 0;
      this.inBlizzard = false;
      this.blizzardSlow = 0;
      this.blizzardSlowAccum = 0;
      this.inQuicksand = false;
      this.reflectShieldTimer = 0;
      this.iceArmorTimer = 0;
      this.portalCooldown = 0;
      this.chillStacks = 0;
      this.chillTimer = 0;
      this.inputVelocity.set(0, 0, 0);
      this.knockbackVelocity.set(0, 0, 0);
      this.finalVelocity.set(0, 0, 0);
      this.chargeProgress = 0;
      this.redrawOverheadStatusBar();
      return true;
    }
    this.redrawOverheadStatusBar();
    return false;
  }

  /**
   * Inflicts spell damage (reduced by 30% while Ice Armor is active).
   */
  public takeSpellDamage(amount: number): boolean {
    const mult = this.iceArmorTimer > 0 ? COMBAT.ICE_ARMOR_DAMAGE_MULT : 1.0;
    return this.takeDamage(amount * mult);
  }

  /**
   * Restores HP to a living wizard (clamped at maxHp). Returns actual HP restored.
   */
  public heal(amount: number): number {
    if (!this.alive || amount <= 0) return 0;
    const prev = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    if (this.hp > prev) {
      this.redrawOverheadStatusBar();
    }
    return this.hp - prev;
  }

  public applyEconomyModifiers(
    mods: DerivedCombatModifiers | null,
    consumable: ConsumableId | null = null,
  ): void {
    this.moveSpeedMult = mods?.moveSpeedMult ?? 1.0;
    this.iceTurnMult = mods?.iceTurnMult ?? 1.0;
    this.incomingKbMult = mods?.incomingKbMult ?? 1.0;
    this.postKbSlowDurationMult = mods?.postKbSlowDurationMult ?? 1.0;
    this.lavaDamageMult = mods?.lavaDamageMult ?? 1.0;
    this.outgoingKbMult = mods?.outgoingKbMult ?? 1.0;
    this.siphonHeal = mods?.siphonHeal ?? 0;
    this.siphonCooldown = 0;
    this.maxHp = mods?.maxHp ?? COMBAT.WIZARD_MAX_HP;
    this.hp = this.maxHp;

    if (mods && mods.roundStartShieldHp > 0) {
      this.shieldHp = mods.roundStartShieldHp;
      this.shieldTimer = 9999; // persists until broken
    } else {
      this.shieldHp = 0;
      this.shieldTimer = 0;
    }

    this.consumableReady = consumable;
    this.frenzyScrollTimer = 0;
    this.flamewalkTimer = 0;
    this.flashScrollTimer = 0;
    this.lastKnockedById = null;
    this.lastKnockedTimer = 0;
    this.lastRenderedHp = -1;
    this.redrawOverheadStatusBar();
  }

  public markKnockedBy(attackerId: string): void {
    if (attackerId === this.id) return;
    this.lastKnockedById = attackerId;
    this.lastKnockedTimer = ECONOMY.LAVA_EXECUTION_WINDOW_SEC;
  }

  /**
   * Synchronizes visual/HUD state from headless MatchSimulation without mutating sim physics.
   */
  public syncFromSimState(sim: SimWizardState): void {
    const statusChanged =
      this.hp !== sim.hp ||
      this.maxHp !== sim.maxHp ||
      this.alive !== sim.alive ||
      this.shieldHp !== sim.shieldHp ||
      this.shieldTimer !== sim.shieldTimer;

    this.position.copy(sim.position);
    this.prevPosition.copy(sim.prevPosition);
    this.inputVelocity.copy(sim.inputVelocity);
    this.knockbackVelocity.copy(sim.knockbackVelocity);
    this.finalVelocity.copy(sim.finalVelocity);
    if (!this.victoryActive) {
      this.facingAngle = sim.facingAngle;
    }

    this.hp = sim.hp;
    this.maxHp = sim.maxHp;
    this.alive = sim.alive;
    this.inDangerZone = this.victoryActive ? false : sim.inDangerZone;

    this.isKnockedBack = sim.isKnockedBack;
    this.slowTimer = sim.slowTimer;
    this.invulnTimer = sim.invulnTimer;
    this.blinkHasteTimer = sim.blinkHasteTimer;
    this.shieldHp = sim.shieldHp;
    this.shieldTimer = sim.shieldTimer;
    this.onIce = sim.onIce;
    this.inQuicksand = sim.inQuicksand;
    this.inBlackHole = sim.inBlackHole;
    this.blackHoleSlow = sim.blackHoleSlow;
    this.inBlizzard = sim.inBlizzard;
    this.blizzardSlow = sim.blizzardSlow;
    this.iceArmorTimer = sim.iceArmorTimer;
    this.reflectShieldTimer = sim.reflectShieldTimer;
    this.chillStacks = sim.chillStacks;
    this.chillTimer = sim.chillTimer;
    this.portalCooldown = sim.portalCooldown;

    this.consumableReady = sim.consumableReady;
    this.frenzyScrollTimer = sim.frenzyScrollTimer;
    this.flamewalkTimer = sim.flamewalkTimer;
    this.flashScrollTimer = sim.flashScrollTimer;
    this.siphonCooldown = sim.siphonCooldown;

    if (!this.alive) {
      this.chargeProgress = 0;
    }
    if (statusChanged) {
      this.redrawOverheadStatusBar();
    }
  }

  public resetToSpawn(): void {
    this.position.set(this.spawnX, 0, this.spawnZ);
    this.prevPosition.copy(this.position);
    this.hp = this.maxHp;
    this.alive = true;
    this.inDangerZone = false;
    this.inputVelocity.set(0, 0, 0);
    this.knockbackVelocity.set(0, 0, 0);
    this.finalVelocity.set(0, 0, 0);
    this.isKnockedBack = false;
    this.applySlowAfterKnockback = true;
    this.slowTimer = 0;
    this.invulnTimer = 0;
    this.blinkHasteTimer = 0;
    this.shieldHp = 0;
    this.shieldTimer = 0;
    this.onIce = false;
    this.inBlackHole = false;
    this.blackHoleSlow = 0;
    this.inBlizzard = false;
    this.blizzardSlow = 0;
    this.blizzardSlowAccum = 0;
    this.inQuicksand = false;
    this.reflectShieldTimer = 0;
    this.iceArmorTimer = 0;
    this.portalCooldown = 0;
    this.chillStacks = 0;
    this.chillTimer = 0;
    this.hitFlashTimer = 0;
    this.castAnimTimer = 0;
    this.chargeProgress = 0;
    this.deathFallProgress = 0;
    this.victoryActive = false;
    this.victoryElapsed = 0;
    this.visualPivot.rotation.set(0, this.facingAngle, 0);
    this.bodyContainer.position.set(0, 0, 0);
    this.bodyContainer.rotation.set(0, 0, 0);
    this.bodyContainer.scale.set(1, 1, 1);
    this.hairLagPos.set(0, 0, 0);
    this.hairLagVel.set(0, 0, 0);
    this.prevFacingAngle = this.facingAngle;

    for (let i = 0; i < this.flashMaterials.length; i++) {
      this.flashMaterials[i].color.copy(this.baseMaterialColors[i]);
      this.flashMaterials[i].emissive.setHex(0x000000);
      this.flashMaterials[i].emissiveIntensity = 0;
    }
    if (this.groundRingMesh) this.groundRingMesh.visible = true;
    if (this.chevronMesh) this.chevronMesh.visible = true;
    if (this.overheadSprite) this.overheadSprite.visible = true;
    this.updateHasteIndicator(0);
    this.updateModelRig(0, 0, 0, 0, 0);
    this.redrawOverheadStatusBar();
  }

  public facePoint(targetX: number, targetZ: number): void {
    if (!this.alive) return;
    const dx = targetX - this.position.x;
    const dz = targetZ - this.position.z;
    if (dx * dx + dz * dz > 1e-6) {
      this.facingAngle = Math.atan2(dx, dz);
    }
  }

  public getFacingDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.facingAngle), 0, Math.cos(this.facingAngle)).normalize();
  }

  public getCastOrigin(
    offset: number = COMBAT.FIREBALL_SPAWN_OFFSET,
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    const dirX = Math.sin(this.facingAngle);
    const dirZ = Math.cos(this.facingAngle);
    return out.set(
      this.position.x + dirX * offset,
      COMBAT.FIREBALL_SPAWN_HEIGHT,
      this.position.z + dirZ * offset,
    );
  }

  public triggerCastFeedback(style: CastAnimStyle = 'sweep'): void {
    this.castAnimStyle = style;
    this.castAnimDuration = style === 'overhead' ? CAST_OVERHEAD_DURATION : CAST_SWEEP_DURATION;
    this.castAnimTimer = this.castAnimDuration;
  }

  public triggerHitFeedback(): void {
    this.hitFlashTimer = HIT_FLASH_DURATION;
  }

  /** Triangle count of the currently active character model (procedural or GLB). */
  public getModelTriangleCount(): number {
    return this.modelTriangles;
  }

  public isGltfModelLoaded(): boolean {
    return this.gltfLoaded;
  }

  public getModelStyle(): WizardModelStyle {
    return this.activeModelStyle;
  }

  public dispose(): void {
    ++this.modelLoadVersion;
    this.releaseModel();
    disposeObject(this.root);
    this.root.removeFromParent();
  }

  private releaseModel(): void {
    if (this.gltfMixer) {
      this.gltfMixer.stopAllAction();
      this.gltfMixer.uncacheRoot(this.gltfMixer.getRoot());
    }
    disposeObject(this.bodyContainer, this.gltfLoaded);
    this.bodyContainer.clear();
    this.flashMaterials.length = 0;
    this.baseMaterialColors.length = 0;
    this.gltfHairUniforms = [];
    this.gltfBoneRig = null;
    this.gltfMixer = null;
    this.gltfLoaded = false;
    this.staffGroup = null;
    this.staffCrystalMat = null;
    this.modelRig = null;
  }

  /**
   * Switches character visual representation live ('voxel' chibi, 'glb' Meshy model, or 'legacy' procedural).
   */
  public setModelStyle(
    style: WizardModelStyle,
    gltfUrl?: string | null,
    notifySync = true,
  ): void {
    this.activeModelStyle = style;
    const version = ++this.modelLoadVersion;

    this.releaseModel();
    if (style === 'legacy') {
      void this.loadLegacyProceduralModel(this.palette, version, notifySync);
      return;
    }

    // Build Voxel Chibi immediately (both as primary 'voxel' look and as instant fallback while 'glb' streams)
    this.buildVoxelModel();
    if (style === 'glb') {
      const targetUrl = gltfUrl ?? this.defaultGltfUrl ?? VISUALS.DEFAULT_WIZARD_GLTF_URL;
      if (targetUrl) {
        void this.tryLoadGltfModel(targetUrl, version);
      }
    } else if (notifySync) {
      this.onModelLoaded?.();
    }
  }

  public setChargeProgress(progress: number): void {
    this.chargeProgress = THREE.MathUtils.clamp(progress, 0, 1);
  }

  public hideOverheadForFinisher(): void {
    if (this.overheadSprite) this.overheadSprite.visible = false;
  }

  public setVictoryPose(active: boolean): void {
    if (this.victoryActive === active) return;
    this.victoryActive = active;
    this.victoryElapsed = 0;
    if (active) {
      this.inDangerZone = false;
      this.hitFlashTimer = 0;
      this.chargeProgress = 0;
      this.castAnimTimer = 0;
      this.inputVelocity.set(0, 0, 0);
      this.knockbackVelocity.set(0, 0, 0);
      this.finalVelocity.set(0, 0, 0);
    }
    if (this.overheadSprite) this.overheadSprite.visible = !active;
    if (this.chevronMesh) this.chevronMesh.visible = !active && this.alive;
    if (active) {
      if (this.slowRingMesh) this.slowRingMesh.visible = false;
      if (this.chargeRingMesh) this.chargeRingMesh.visible = false;
      if (this.reflectShieldGroup) this.reflectShieldGroup.visible = false;
      if (this.swapShieldGroup) this.swapShieldGroup.visible = false;
      if (this.iceArmorGroup) this.iceArmorGroup.visible = false;
      if (this.hasteGroup) this.hasteGroup.visible = false;
      for (const streak of this.hasteStreaks) streak.visible = false;
    }
  }

  public activateReflectShield(duration: number = COMBAT.REFLECT_DURATION): void {
    if (!this.alive) return;
    this.reflectShieldTimer = duration;
  }

  public activateIceArmor(duration: number = COMBAT.ICE_ARMOR_DURATION): void {
    if (!this.alive) return;
    this.iceArmorTimer = duration;
  }

  public activateBlinkInvuln(duration: number = COMBAT.BLINK_INVULN_SEC): void {
    if (!this.alive) return;
    this.invulnTimer = Math.max(this.invulnTimer, duration);
  }

  public activateBlinkHaste(duration: number = COMBAT.BLINK_HASTE_SEC): void {
    if (!this.alive) return;
    this.blinkHasteTimer = Math.max(this.blinkHasteTimer, duration);
  }

  public grantShield(
    amount: number = COMBAT.SWAP_MISS_SHIELD_HP,
    duration: number = COMBAT.SWAP_MISS_SHIELD_DURATION,
  ): void {
    if (!this.alive) return;
    this.shieldHp = Math.max(this.shieldHp, amount);
    this.shieldTimer = Math.max(this.shieldTimer, duration);
  }

  public applyChill(duration: number = COMBAT.ICE_BOLT_SLOW_DURATION): void {
    if (!this.alive) return;
    this.chillStacks = Math.min(COMBAT.ICE_BOLT_MAX_STACKS, this.chillStacks + 1);
    this.chillTimer = duration;
  }

  public stepBlizzardSlow(insideActiveBlizzard: boolean, dt: number): void {
    this.inBlizzard = this.alive && insideActiveBlizzard;
    if (!this.inBlizzard) {
      this.blizzardSlow = 0;
      this.blizzardSlowAccum = 0;
      return;
    }
    this.blizzardSlowAccum += dt;
    while (this.blizzardSlowAccum >= COMBAT.BLIZZARD_SLOW_INTERVAL) {
      this.blizzardSlowAccum -= COMBAT.BLIZZARD_SLOW_INTERVAL;
      this.blizzardSlow = Math.min(
        COMBAT.BLIZZARD_MAX_SLOW,
        Math.round((this.blizzardSlow + COMBAT.BLIZZARD_SLOW_STEP) * 1000) / 1000,
      );
    }
  }

  public stepStatusTimers(dt: number): void {
    if (this.reflectShieldTimer > 0) {
      this.reflectShieldTimer = Math.max(0, this.reflectShieldTimer - dt);
    }
    if (this.iceArmorTimer > 0) {
      this.iceArmorTimer = Math.max(0, this.iceArmorTimer - dt);
    }
    if (this.invulnTimer > 0) {
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    }
    if (this.blinkHasteTimer > 0) {
      this.blinkHasteTimer = Math.max(0, this.blinkHasteTimer - dt);
    }
    if (this.shieldTimer > 0) {
      this.shieldTimer = Math.max(0, this.shieldTimer - dt);
      if (this.shieldTimer <= 0) {
        this.shieldHp = 0;
      }
    }
    if (this.portalCooldown > 0) {
      this.portalCooldown = Math.max(0, this.portalCooldown - dt);
    }
    if (this.chillTimer > 0) {
      this.chillTimer = Math.max(0, this.chillTimer - dt);
      if (this.chillTimer <= 0) {
        this.chillStacks = 0;
      }
    }
    if (this.siphonCooldown > 0) {
      this.siphonCooldown = Math.max(0, this.siphonCooldown - dt);
    }
    if (this.frenzyScrollTimer > 0) {
      this.frenzyScrollTimer = Math.max(0, this.frenzyScrollTimer - dt);
    }
    if (this.flamewalkTimer > 0) {
      this.flamewalkTimer = Math.max(0, this.flamewalkTimer - dt);
    }
    if (this.flashScrollTimer > 0) {
      this.flashScrollTimer = Math.max(0, this.flashScrollTimer - dt);
    }
    if (this.lastKnockedTimer > 0) {
      this.lastKnockedTimer = Math.max(0, this.lastKnockedTimer - dt);
      if (this.lastKnockedTimer <= 0) {
        this.lastKnockedById = null;
      }
    }
  }

  public syncVisuals(alpha: number, renderDt: number): void {
    this.root.position.lerpVectors(this.prevPosition, this.position, alpha);
    this.redrawOverheadStatusBar();

    if (!this.alive) {
      // Collapse wizard onto the arena floor and dim materials
      this.deathFallProgress = Math.min(1, this.deathFallProgress + renderDt * 4.5);
      const eased = 1 - Math.pow(1 - this.deathFallProgress, 3);
      this.visualPivot.rotation.y = this.facingAngle;
      this.bodyContainer.rotation.x = -eased * (Math.PI * 0.48);
      this.bodyContainer.rotation.z = 0;
      this.bodyContainer.position.y = eased * 0.25;
      this.bodyContainer.scale.set(1, 1, 1);

      for (let i = 0; i < this.flashMaterials.length; i++) {
        this.flashMaterials[i].color.copy(this.baseMaterialColors[i]).lerp(DEAD_GRAY, eased * 0.78);
        this.flashMaterials[i].emissive.setHex(0x000000);
        this.flashMaterials[i].emissiveIntensity = 0;
      }

      if (this.staffCrystalMat) {
        this.staffCrystalMat.emissiveIntensity = 0.2 * (1 - eased);
      }
      this.updateHasteIndicator(renderDt);
      this.updateModelRig(renderDt, 0, 0, 0, eased);

      if (this.groundRingMesh) this.groundRingMesh.visible = false;
      if (this.chevronMesh) this.chevronMesh.visible = false;
      if (this.slowRingMesh) this.slowRingMesh.visible = false;
      if (this.chargeRingMesh) this.chargeRingMesh.visible = false;
      if (this.reflectShieldGroup) this.reflectShieldGroup.visible = false;
      if (this.swapShieldGroup) this.swapShieldGroup.visible = false;
      if (this.iceArmorGroup) this.iceArmorGroup.visible = false;
      return;
    }

    this.visualPivot.rotation.y = this.facingAngle;

    if (this.victoryActive) {
      this.victoryElapsed += renderDt;
      this.inDangerZone = false;
      this.hitFlashTimer = 0;
      if (!this.modelRig) {
        // Celebratory bounce & gentle heroic sway fallback for GLB models
        this.bodyContainer.position.y = Math.abs(Math.sin(this.victoryElapsed * 4.2)) * 0.14;
        this.bodyContainer.rotation.set(0, Math.sin(this.victoryElapsed * 2.2) * 0.16, 0);
      } else {
        this.bodyContainer.position.y = 0;
        this.bodyContainer.rotation.set(0, 0, 0);
      }
      this.bodyContainer.scale.set(1, 1, 1);
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
      if (this.staffCrystalMat) {
        this.staffCrystalMat.emissiveIntensity = 1.65 + Math.sin(this.victoryElapsed * 5.2) * 0.45;
      }
      this.updateModelRig(renderDt, 0, 0, 0, 0);
      if (this.chargeRingMesh) this.chargeRingMesh.visible = false;
      if (this.slowRingMesh) this.slowRingMesh.visible = false;
      if (this.reflectShieldGroup) this.reflectShieldGroup.visible = false;
      if (this.swapShieldGroup) this.swapShieldGroup.visible = false;
      if (this.iceArmorGroup) this.iceArmorGroup.visible = false;
      if (this.hasteGroup) this.hasteGroup.visible = false;
      for (const streak of this.hasteStreaks) streak.visible = false;
      return;
    }

    // Walk bobbing from active input movement (tuned cadence + subtle stride lift)
    const inputSpeed = Math.hypot(this.inputVelocity.x, this.inputVelocity.z);
    if (inputSpeed > 0.2) {
      this.walkPhase += renderDt * (4.2 + inputSpeed * 0.72);
      const bobAmp = this.modelRig ? 0.026 : this.gltfBoneRig ? 0.052 : 0.075;
      this.bodyContainer.position.y = Math.pow(Math.abs(Math.sin(this.walkPhase)), 1.4) * bobAmp;
    } else {
      this.bodyContainer.position.y = THREE.MathUtils.lerp(
        this.bodyContainer.position.y,
        0,
        Math.min(1, renderDt * 12),
      );
    }

    // Tilt body along knockback momentum (or subtle walk sway for static GLB)
    const kbSpeed = Math.hypot(this.knockbackVelocity.x, this.knockbackVelocity.z);
    if (kbSpeed > 0.15) {
      const cos = Math.cos(-this.facingAngle);
      const sin = Math.sin(-this.facingAngle);
      const localKbX = this.knockbackVelocity.x * cos - this.knockbackVelocity.z * sin;
      const localKbZ = this.knockbackVelocity.x * sin + this.knockbackVelocity.z * cos;
      const tiltStrength = Math.min(0.42, kbSpeed * 0.02);
      const norm = Math.max(0.001, kbSpeed);
      this.bodyContainer.rotation.x = (localKbZ / norm) * tiltStrength;
      this.bodyContainer.rotation.z = -(localKbX / norm) * tiltStrength;
    } else {
      const targetSwayZ =
        !this.modelRig && !this.gltfBoneRig && inputSpeed > 0.2 ? Math.sin(this.walkPhase) * 0.045 : 0;
      this.bodyContainer.rotation.x = THREE.MathUtils.lerp(
        this.bodyContainer.rotation.x,
        0,
        Math.min(1, renderDt * 10),
      );
      this.bodyContainer.rotation.z = THREE.MathUtils.lerp(
        this.bodyContainer.rotation.z,
        targetSwayZ,
        Math.min(1, renderDt * 10),
      );
    }

    // Cast staff animation progress (0 -> 1 over sweep or overhead duration)
    if (this.castAnimTimer > 0) {
      this.castAnimTimer = Math.max(0, this.castAnimTimer - renderDt);
    }
    const castProgress =
      this.castAnimTimer > 0 && this.castAnimDuration > 0
        ? 1 - this.castAnimTimer / this.castAnimDuration
        : 0;
    const castPulse = castProgress > 0 ? Math.sin(castProgress * Math.PI) : 0;
    if (this.staffGroup && !this.modelRig) {
      this.staffGroup.position.z = 0.25 + castPulse * 0.28;
      this.staffGroup.rotation.x = castPulse * 0.35;
    } else if (!this.modelRig && !this.gltfBoneRig) {
      // Static GLB cast feedback: left->right torso sweep or upward overhead channel
      if (castProgress > 0) {
        if (this.castAnimStyle === 'overhead') {
          this.bodyContainer.position.y += castPulse * 0.16;
          this.bodyContainer.rotation.x -= castPulse * 0.14;
          this.bodyContainer.rotation.y = THREE.MathUtils.lerp(
            this.bodyContainer.rotation.y,
            0,
            Math.min(1, renderDt * 14),
          );
          this.bodyContainer.position.z = THREE.MathUtils.lerp(
            this.bodyContainer.position.z,
            0,
            Math.min(1, renderDt * 14),
          );
        } else {
          this.bodyContainer.rotation.y = -Math.sin(castProgress * Math.PI * 2) * 0.26;
          this.bodyContainer.position.z = castPulse * 0.14;
        }
      } else {
        this.bodyContainer.rotation.y = THREE.MathUtils.lerp(
          this.bodyContainer.rotation.y,
          0,
          Math.min(1, renderDt * 12),
        );
        this.bodyContainer.position.z = THREE.MathUtils.lerp(
          this.bodyContainer.position.z,
          0,
          Math.min(1, renderDt * 12),
        );
      }
    }
    if (this.gltfBoneRig) {
      this.updateGltfBoneRig(inputSpeed, castProgress, castPulse);
    }
    if (this.gltfHairUniforms.length > 0) {
      this.updateHairSwayPhysics(renderDt, inputSpeed);
    }
    if (this.gltfMixer) {
      this.gltfMixer.update(renderDt);
    }

    // Hit flash or danger-zone burn glow
    let hitPulse = 0;
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - renderDt);
      const flashRatio = this.hitFlashTimer / HIT_FLASH_DURATION;
      hitPulse = Math.sin(flashRatio * Math.PI);
      const squash = 1 + hitPulse * 0.16;
      this.bodyContainer.scale.set(squash, 1 / squash, squash);
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = flashRatio * 0.9;
      }
    } else if (this.invulnTimer > 0) {
      // Blink post-warp 0.35s invulnerability shimmer (gentle, non-blinding)
      this.bodyContainer.scale.set(1, 1, 1);
      const phase = Math.min(1, this.invulnTimer / COMBAT.BLINK_INVULN_SEC);
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0x67e8f9);
        mat.emissiveIntensity = 0.22 * phase;
      }
    } else if (this.inDangerZone) {
      this.bodyContainer.scale.set(1, 1, 1);
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const burnPulse = 0.25 + Math.sin(nowMs * 0.015) * 0.18;
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0xdc2626);
        mat.emissiveIntensity = burnPulse;
      }
    } else {
      this.bodyContainer.scale.set(1, 1, 1);
      for (const mat of this.flashMaterials) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }

    if (this.staffCrystalMat) {
      const overheadBoost = this.castAnimStyle === 'overhead' && castProgress > 0 ? 1.5 : 0;
      this.staffCrystalMat.emissiveIntensity =
        0.95 + this.chargeProgress * 2.1 + castPulse * (1.2 + overheadBoost);
    }
    this.updateModelRig(renderDt, castProgress, castPulse, hitPulse, 0);
    this.updateHasteIndicator(renderDt);
    if (this.chargeRingMesh && this.chargeRingMat) {
      const active = this.chargeProgress > 0.01;
      this.chargeRingMesh.visible = active;
      if (active) {
        const s = 1.65 - this.chargeProgress * 0.85;
        this.chargeRingMesh.scale.setScalar(s);
        this.chargeRingMat.opacity = 0.25 + this.chargeProgress * 0.65;
      }
    }
    if (this.groundRingMesh) {
      this.groundRingMesh.rotation.z += renderDt * 0.35;
    }

    // Post-knockback slow penalty ring (50% -> 0% over 1.0s)
    if (this.slowRingMesh && this.slowRingMat) {
      const isSlowed = this.slowTimer > 0 && !this.isKnockedBack;
      this.slowRingMesh.visible = isSlowed;
      if (isSlowed) {
        const ratio = this.slowTimer / PHYSICS.POST_KNOCKBACK_SLOW_DURATION;
        this.slowRingMesh.scale.setScalar(0.95 + ratio * 0.18);
        this.slowRingMesh.rotation.z -= renderDt * 2.6;
        this.slowRingMat.opacity = ratio * 0.85;
      }
    }

    // Spell Reflect Prismatic Arcane Mirror Aegis (0.5s parry window)
    if (this.reflectShieldGroup && this.reflectShieldShaderMat) {
      const shielded = this.reflectShieldTimer > 0;
      this.reflectShieldGroup.visible = shielded;
      if (shielded) {
        const ratio = Math.min(1, this.reflectShieldTimer / COMBAT.REFLECT_DURATION);
        this.reflectShieldShaderMat.uniforms.uTime.value += renderDt;
        this.reflectShieldShaderMat.uniforms.uOpacity.value = 0.65 + ratio * 0.32;
        const pulse = 1 + Math.sin(performance.now() * 0.03) * 0.05;
        this.reflectShieldGroup.scale.setScalar(pulse);
        for (let i = 0; i < this.reflectHaloRings.length; i++) {
          const r = this.reflectHaloRings[i];
          r.rotation.x += renderDt * (i === 0 ? 5.5 : i === 1 ? -6.2 : 4.2);
          r.rotation.y += renderDt * (i === 0 ? 6.8 : i === 1 ? 4.8 : -7.4);
        }
      }
    }

    // Position Swap miss-shield & Mirror Emblem absorb barrier (shieldHp > 0 && shieldTimer > 0)
    if (this.swapShieldGroup && this.swapShieldShaderMat) {
      const hasBarrier = this.shieldHp > 0 && this.shieldTimer > 0;
      this.swapShieldGroup.visible = hasBarrier;
      if (hasBarrier) {
        this.swapShieldGroup.rotation.y += renderDt * 1.35;
        this.swapShieldShaderMat.uniforms.uTime.value += renderDt;
        const fade = this.shieldTimer < 0.45 ? this.shieldTimer / 0.45 : 1;
        this.swapShieldShaderMat.uniforms.uOpacity.value = 0.72 * fade;
      }
    }

    // Ice Armor GLSL crystalline hex barrier + 6 floating prism shields + snowflake ground aura
    if (this.iceArmorGroup && this.iceArmorShieldMat) {
      const armored = this.iceArmorTimer > 0;
      this.iceArmorGroup.visible = armored;
      if (armored) {
        this.iceArmorGroup.rotation.y -= renderDt * 1.65;
        const ratio = Math.min(1, this.iceArmorTimer / COMBAT.ICE_ARMOR_DURATION);
        const fade = ratio < 0.18 ? ratio / 0.18 : 1;
        this.iceArmorShieldMat.uniforms.uTime.value += renderDt;
        this.iceArmorShieldMat.uniforms.uOpacity.value = (0.58 + ratio * 0.34) * fade;
        if (this.iceArmorAuraMat) {
          this.iceArmorAuraMat.uniforms.uTime.value += renderDt;
          this.iceArmorAuraMat.uniforms.uOpacity.value = 0.85 * fade;
        }
        if (this.iceArmorCrystalMat) {
          this.iceArmorCrystalMat.uniforms.uTime.value += renderDt;
        }
        const t = typeof performance !== 'undefined' ? performance.now() * 0.003 : 0;
        for (let i = 0; i < this.iceArmorPrisms.length; i++) {
          const prism = this.iceArmorPrisms[i];
          prism.position.y = (i % 2 === 0 ? 0.2 : -0.14) + Math.sin(t + i * 1.1) * 0.1;
          prism.rotation.y += renderDt * 2.2;
        }
      }
    }
  }

  private buildGroundIndicators(ringColor: number): void {
    const ringGeo = new THREE.RingGeometry(this.radius - 0.07, this.radius, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.y = 0.03;
    this.root.add(ringMesh);
    this.groundRingMesh = ringMesh;

    const chevronGeo = new THREE.ConeGeometry(0.18, 0.36, 4);
    chevronGeo.rotateX(Math.PI / 2);
    const chevronMat = new THREE.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.92,
    });
    const chevron = new THREE.Mesh(chevronGeo, chevronMat);
    chevron.position.set(0, 0.06, this.radius + 0.24);
    this.visualPivot.add(chevron);
    this.chevronMesh = chevron;

    const slowGeo = new THREE.RingGeometry(this.radius + 0.08, this.radius + 0.22, 24);
    const slowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const slowMesh = new THREE.Mesh(slowGeo, slowMat);
    slowMesh.rotation.x = -Math.PI / 2;
    slowMesh.position.y = 0.04;
    slowMesh.visible = false;
    this.root.add(slowMesh);
    this.slowRingMesh = slowMesh;
    this.slowRingMat = slowMat;

    // Spell Reflect Prismatic Arcane Mirror Aegis (GLSL iridescent mirror dome + 3 fast HDR halo rings)
    const shieldGroup = new THREE.Group();
    shieldGroup.position.y = 1.08;
    shieldGroup.visible = false;

    const reflectShaderMat = createReflectBarrierMaterial();
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(1.22, 2), reflectShaderMat);
    shieldGroup.add(shell);

    const haloColors = [
      new THREE.Color(1.9, 0.7, 2.5),
      new THREE.Color(0.55, 2.2, 2.55),
      new THREE.Color(2.45, 2.05, 0.65),
    ];
    this.reflectHaloRings.length = 0;
    for (let i = 0; i < 3; i++) {
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(1.26 + i * 0.07, 0.038, 8, 40),
        new THREE.MeshBasicMaterial({
          color: haloColors[i],
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      halo.rotation.set(i * 0.9, i * 1.2, i * 0.7);
      shieldGroup.add(halo);
      this.reflectHaloRings.push(halo);
    }
    this.root.add(shieldGroup);
    this.reflectShieldGroup = shieldGroup;
    this.reflectShieldShaderMat = reflectShaderMat;

    // Position Swap / Mirror Emblem Radiant Emerald-Gold Absorb Barrier (shieldHp > 0)
    const swapGroup = new THREE.Group();
    swapGroup.position.y = 1.05;
    swapGroup.visible = false;
    const swapShaderMat = createSwapShieldMaterial();
    const swapDome = new THREE.Mesh(new THREE.SphereGeometry(1.12, 24, 16), swapShaderMat);
    const swapEqRing = new THREE.Mesh(
      new THREE.TorusGeometry(1.16, 0.036, 8, 36),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(2.35, 2.0, 0.65),
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    swapEqRing.rotation.x = Math.PI / 2;
    swapGroup.add(swapDome, swapEqRing);
    this.root.add(swapGroup);
    this.swapShieldGroup = swapGroup;
    this.swapShieldShaderMat = swapShaderMat;

    // Ice Armor GLSL hexagonal crystalline barrier + 6 floating glacial prism shields + ground frost sigil
    const iceGroup = new THREE.Group();
    iceGroup.position.y = 1.02;
    iceGroup.visible = false;

    const iceShieldMat = createIceArmorShieldMaterial();
    const iceShell = new THREE.Mesh(
      new THREE.CylinderGeometry(0.84, 0.94, 1.85, 6, 1, true),
      iceShieldMat,
    );
    iceGroup.add(iceShell);

    const crystalMat = createIceCrystalMaterial(false);
    const prismGeo = new THREE.OctahedronGeometry(0.24, 0);
    prismGeo.scale(0.65, 1.75, 0.5);
    this.iceArmorPrisms.length = 0;
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      const prism = new THREE.Mesh(prismGeo, crystalMat);
      prism.position.set(Math.cos(a) * 1.02, i % 2 === 0 ? 0.2 : -0.14, Math.sin(a) * 1.02);
      prism.lookAt(Math.cos(a) * 2.5, prism.position.y + 0.35, Math.sin(a) * 2.5);
      iceGroup.add(prism);
      this.iceArmorPrisms.push(prism);
    }

    const auraMat = createIceArmorAuraMaterial();
    const auraPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.65, 2.65), auraMat);
    auraPlane.rotation.x = -Math.PI / 2;
    auraPlane.position.y = -0.96;
    iceGroup.add(auraPlane);

    this.root.add(iceGroup);
    this.iceArmorGroup = iceGroup;
    this.iceArmorShieldMat = iceShieldMat;
    this.iceArmorAuraMat = auraMat;
    this.iceArmorCrystalMat = crystalMat;

    if (this.role === 'bot') {
      const chargeGeo = new THREE.RingGeometry(0.82, 0.94, 32);
      const chargeMat = new THREE.MeshBasicMaterial({
        color: 0xe879f9,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const chargeMesh = new THREE.Mesh(chargeGeo, chargeMat);
      chargeMesh.rotation.x = -Math.PI / 2;
      chargeMesh.position.y = 0.05;
      chargeMesh.visible = false;
      this.root.add(chargeMesh);
      this.chargeRingMesh = chargeMesh;
      this.chargeRingMat = chargeMat;
    }
  }

  private buildVoxelModel(): void {
    const model = buildVoxelWizardModel(this.voxelArchetype, this.palette);
    this.bodyContainer.add(model.group);
    for (let i = 0; i < model.flashMaterials.length; i++) {
      this.flashMaterials.push(model.flashMaterials[i]);
      this.baseMaterialColors.push(model.baseMaterialColors[i].clone());
    }
    this.staffGroup = model.staffGroup;
    this.staffCrystalMat = model.staffCrystalMat;
    this.modelRig = model.animParts;
    this.modelTriangles = model.triangleCount;
  }

  private async loadLegacyProceduralModel(
    palette: WizardColorPalette,
    version: number,
    notifySync: boolean,
  ): Promise<void> {
    const { buildWizardModel } = await import('./models/WizardModelBuilder.ts');
    if (version !== this.modelLoadVersion) return;
    const model = buildWizardModel(palette, this.role);
    this.bodyContainer.add(model.group);
    for (let i = 0; i < model.flashMaterials.length; i++) {
      this.flashMaterials.push(model.flashMaterials[i]);
      this.baseMaterialColors.push(model.baseMaterialColors[i].clone());
    }
    this.staffGroup = model.staffGroup;
    this.staffCrystalMat = model.staffCrystalMat;
    this.modelRig = model.animParts;
    this.modelTriangles = model.triangleCount;
    if (notifySync) this.onModelLoaded?.();
  }

  /** Blink haste feedback: swirling wind arcs at the feet + speed streaks trailing behind. */
  private buildHasteIndicator(ringColor: number): void {
    const group = new THREE.Group();
    group.position.y = 0.07;
    group.visible = false;
    const arcColors = [0xf0f9ff, ringColor];
    for (let i = 0; i < 2; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: arcColors[i],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const arc = new THREE.Mesh(
        new THREE.RingGeometry(0.8 + i * 0.13, 0.88 + i * 0.13, 40, 1, i * Math.PI, Math.PI * 1.15),
        mat,
      );
      arc.rotation.x = -Math.PI / 2;
      arc.position.y = i * 0.02;
      group.add(arc);
      this.hasteMats.push(mat);
    }
    this.root.add(group);
    this.hasteGroup = group;

    const streakGeo = new THREE.PlaneGeometry(0.04, 0.75);
    streakGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const streak = new THREE.Mesh(streakGeo, mat);
      streak.position.set((i - 1) * 0.3, 0.35 + i * 0.42, -0.7);
      streak.visible = false;
      this.visualPivot.add(streak);
      this.hasteStreaks.push(streak);
      this.hasteMats.push(mat);
    }
  }

  private updateHasteIndicator(dt: number): void {
    if (!this.hasteGroup) return;
    const ratio = THREE.MathUtils.clamp(this.blinkHasteTimer / COMBAT.BLINK_HASTE_SEC, 0, 1);
    const active = this.alive && ratio > 0.001;
    this.hasteGroup.visible = active;
    for (const streak of this.hasteStreaks) streak.visible = active;
    if (!active) return;

    const fade = Math.min(1, ratio * 1.6);
    this.hasteGroup.rotation.y -= dt * 9;
    this.hasteMats[0].opacity = fade * 0.8;
    this.hasteMats[1].opacity = fade * 0.6;
    const t = performance.now() * 0.001;
    this.hasteStreaks.forEach((streak, i) => {
      const cycle = (t * 2.4 + i * 0.33) % 1;
      streak.position.z = -0.55 - cycle * 0.7;
      streak.scale.z = 1 - cycle * 0.5;
      this.hasteMats[2 + i].opacity = fade * 0.6 * (1 - cycle);
    });
  }

  /** Feeds gameplay state into the procedural model's animation rig. */
  private updateModelRig(
    dt: number,
    castProgress: number,
    castPulse: number,
    hitPulse: number,
    deathProgress: number,
  ): void {
    if (!this.modelRig) return;
    const cos = Math.cos(this.facingAngle);
    const sin = Math.sin(this.facingAngle);

    let moveLocalX = 0;
    let moveLocalZ = 0;
    const moveSpeed = Math.hypot(this.inputVelocity.x, this.inputVelocity.z);
    if (moveSpeed > 0.15) {
      const inv = 1 / Math.max(PHYSICS.MOVE_SPEED, moveSpeed);
      moveLocalX = (this.inputVelocity.x * cos - this.inputVelocity.z * sin) * inv;
      moveLocalZ = (this.inputVelocity.x * sin + this.inputVelocity.z * cos) * inv;
    }

    let knockLocalX = 0;
    let knockLocalZ = 0;
    const kbSpeed = Math.hypot(this.knockbackVelocity.x, this.knockbackVelocity.z);
    if (kbSpeed > 0.15) {
      // World -> model space (inverse of rotation.y = facingAngle), scaled 0..1 by strength
      const scale = Math.min(1, kbSpeed / 12) / kbSpeed;
      knockLocalX = (this.knockbackVelocity.x * cos - this.knockbackVelocity.z * sin) * scale;
      knockLocalZ = (this.knockbackVelocity.x * sin + this.knockbackVelocity.z * cos) * scale;
    }
    const input = this.animInput;
    input.dt = dt;
    input.time = performance.now() * 0.001;
    input.alive = this.alive;
    input.moveSpeed = moveSpeed;
    input.moveLocalX = moveLocalX;
    input.moveLocalZ = moveLocalZ;
    input.walkPhase = this.walkPhase;
    input.castProgress = castProgress;
    input.castStyle = this.castAnimStyle;
    input.castPulse = castPulse;
    input.chargeProgress = this.chargeProgress;
    input.hitPulse = hitPulse;
    input.knockLocalX = knockLocalX;
    input.knockLocalZ = knockLocalZ;
    input.deathProgress = deathProgress;
    input.victoryTime = this.victoryActive ? this.victoryElapsed : undefined;
    this.modelRig.update(input);
  }

  private buildOverheadStatusBar(): void {
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 88;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.hpCanvas = canvas;
    this.hpCtx = ctx;
    this.hpTexture = new THREE.CanvasTexture(canvas);

    const spriteMat = new THREE.SpriteMaterial({
      map: this.hpTexture,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(0, 3.28, 0);
    sprite.scale.set(3.05, 1.05, 1);
    sprite.visible = !this.victoryActive;
    this.overheadSprite = sprite;
    this.root.add(sprite);

    this.redrawOverheadStatusBar();
  }

  private redrawOverheadStatusBar(): void {
    if (!this.hpCtx || !this.hpCanvas || !this.hpTexture) return;
    const displayHp = Math.ceil(this.hp);
    if (displayHp === this.lastRenderedHp && this.alive === this.lastRenderedAlive) {
      return;
    }
    this.lastRenderedHp = displayHp;
    this.lastRenderedAlive = this.alive;

    const ctx = this.hpCtx;
    ctx.clearRect(0, 0, 256, 88);

    const borderHex = this.alive
      ? `#${this.accentHex.toString(16).padStart(6, '0')}`
      : '#64748b';

    ctx.fillStyle = 'rgba(11, 16, 28, 0.82)';
    ctx.beginPath();
    ctx.roundRect(10, 8, 236, 72, 12);
    ctx.fill();

    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Label + numeric HP
    ctx.fillStyle = this.alive ? '#f8fafc' : '#94a3b8';
    ctx.font = 'bold 25px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const titleText = this.alive
      ? `${this.displayLabel} · ${displayHp}`
      : `${this.displayLabel} · 已阵亡`;
    ctx.fillText(titleText, 128, 29, 218);

    // HP bar background
    const barX = 24;
    const barY = 50;
    const barW = 208;
    const barH = 18;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 6);
    ctx.fill();

    // HP bar fill
    const ratio = THREE.MathUtils.clamp(this.hp / this.maxHp, 0, 1);
    if (ratio > 0) {
      ctx.fillStyle = ratio > 0.5 ? '#22c55e' : ratio > 0.25 ? '#facc15' : '#ef4444';
      ctx.beginPath();
      ctx.roundRect(barX, barY, Math.max(8, barW * ratio), barH, 6);
      ctx.fill();
    }

    this.hpTexture.needsUpdate = true;
  }

  /**
   * 2nd-order damped spring physics driving GPU vertex-shader hair & skirt secondary motion.
   * Reacts to run velocity, sudden stops, mouse turn whips, and knockback impulses with zero GC!
   */
  private updateHairSwayPhysics(renderDt: number, inputSpeed: number): void {
    const dt = Math.min(0.05, Math.max(0.001, renderDt));
    const cos = Math.cos(this.facingAngle);
    const sin = Math.sin(this.facingAngle);

    // Character-local velocity (both active movement and knockback)
    const vx = this.finalVelocity.x;
    const vz = this.finalVelocity.z;
    const localVx = vx * cos - vz * sin;
    const localVz = vx * sin + vz * cos;

    // Shortest signed angular turn delta -> whips hair sideways when spinning aim
    let dAngle = this.facingAngle - this.prevFacingAngle;
    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
    while (dAngle < -Math.PI) dAngle += Math.PI * 2;
    this.prevFacingAngle = this.facingAngle;
    const turnVel = THREE.MathUtils.clamp(dAngle / dt, -14, 14);

    const moveFactor = THREE.MathUtils.clamp(inputSpeed / PHYSICS.MOVE_SPEED, 0, 1);
    const totalSpeedNorm = THREE.MathUtils.clamp(Math.hypot(vx, vz) / PHYSICS.MOVE_SPEED, 0, 1.8);

    const targetX = THREE.MathUtils.clamp(-localVx * 0.022 - turnVel * 0.026, -0.24, 0.24);
    const targetZ = THREE.MathUtils.clamp(-localVz * 0.026 - moveFactor * 0.07, -0.28, 0.14);
    const targetY = THREE.MathUtils.clamp(
      moveFactor * 0.03 + Math.abs(Math.sin(this.walkPhase)) * moveFactor * 0.032,
      0,
      0.085,
    );

    // Critically-underdamped spring for silky hair inertia & gentle settle on stop
    const stiffness = 62;
    const damping = 9.2;
    this.hairLagVel.x += ((targetX - this.hairLagPos.x) * stiffness - this.hairLagVel.x * damping) * dt;
    this.hairLagVel.y += ((targetY - this.hairLagPos.y) * stiffness - this.hairLagVel.y * damping) * dt;
    this.hairLagVel.z += ((targetZ - this.hairLagPos.z) * stiffness - this.hairLagVel.z * damping) * dt;

    this.hairLagPos.x = THREE.MathUtils.clamp(this.hairLagPos.x + this.hairLagVel.x * dt, -0.28, 0.28);
    this.hairLagPos.y = THREE.MathUtils.clamp(this.hairLagPos.y + this.hairLagVel.y * dt, -0.06, 0.12);
    this.hairLagPos.z = THREE.MathUtils.clamp(this.hairLagPos.z + this.hairLagVel.z * dt, -0.32, 0.18);

    const t = performance.now() * 0.001;
    const rig = this.gltfBoneRig;
    const hasHairBones =
      rig !== null && (rig.hairL.length > 0 || rig.hairR.length > 0 || rig.hairB.length > 0);

    // Drive 9 real Blender-rigged SpringBone hair chains (hair.L/R/B.01..03) with silky spring inertia!
    if (hasHairBones && rig) {
      const driveHairChain = (chain: GltfBoneEntry[], sideSign: number, phaseOff: number) => {
        for (let i = 0; i < chain.length; i++) {
          const segGain = 0.55 + i * 0.32;
          const wave = Math.sin(t * (2.6 + moveFactor * 3.8) - i * 0.72 + phaseOff);
          const waveB = Math.cos(t * (2.1 + moveFactor * 2.8) - i * 0.65 + phaseOff);
          // Positive rx swings downward-hanging hair backward (-Z) when running forward (hairLagPos.z < 0)
          const rx = (-this.hairLagPos.z * 1.35 + wave * (0.045 + moveFactor * 0.055)) * segGain;
          // Positive rz swings hanging hair toward +X; outward lift on wings during sprint
          const rz =
            (this.hairLagPos.x * 1.15 +
              sideSign * (moveFactor * 0.1 + waveB * (0.035 + moveFactor * 0.04))) *
            segGain;
          const ry = (this.hairLagPos.x * 0.45 + waveB * 0.03) * segGain;
          setBoneCharacterDelta(chain[i], rx, ry, rz);
        }
      };
      driveHairChain(rig.hairL, 1, 0.0);
      driveHairChain(rig.hairR, -1, 1.35);
      driveHairChain(rig.hairB, 0, 2.5);
    }

    const vertexHairGain = hasHairBones ? 0.16 : 1.0;
    for (let i = 0; i < this.gltfHairUniforms.length; i++) {
      const u = this.gltfHairUniforms[i];
      u.uHairTime.value = t;
      u.uHairSpeed.value = totalSpeedNorm;
      u.uHairLag.value.copy(this.hairLagPos);
      u.uHairVertexGain.value = vertexHairGain;
    }
  }

  /** Drives real skeleton bones on rigged GLB characters (walk stride, tail sway, grand-mage staff casts).
   * Zero allocations & zero extra GPU passes — SkinnedMesh palette is already uploaded once per frame. */
  private updateGltfBoneRig(inputSpeed: number, castProgress: number, castPulse: number): void {
    const rig = this.gltfBoneRig;
    if (!rig) return;

    const t = performance.now() * 0.001;
    const moveFactor = THREE.MathUtils.clamp(inputSpeed / PHYSICS.MOVE_SPEED, 0, 1);
    const stride = Math.sin(this.walkPhase) * moveFactor;
    const strideCos = Math.cos(this.walkPhase) * moveFactor;

    // Gentle idle breathing + lively forward run lean & hip sway
    const breath = Math.sin(t * 2.4) * 0.025;
    let chestRx = breath + moveFactor * 0.11;
    let chestRy = -stride * 0.13;

    setBoneCharacterDelta(rig.hips, moveFactor * 0.04, stride * 0.12, stride * 0.045);

    // Legs: readable top-down alternating walk stride + natural knee bend & toe-off
    setBoneCharacterDelta(rig.thighL, -stride * 0.56, 0, 0);
    setBoneCharacterDelta(rig.shinL, Math.max(0, -stride) * 0.62 + moveFactor * 0.08, 0, 0);
    setBoneCharacterDelta(rig.footL, stride * 0.22, 0, 0);

    setBoneCharacterDelta(rig.thighR, stride * 0.56, 0, 0);
    setBoneCharacterDelta(rig.shinR, Math.max(0, stride) * 0.62 + moveFactor * 0.08, 0, 0);
    setBoneCharacterDelta(rig.footR, -stride * 0.22, 0, 0);

    // Left arm lively counter-swing (slight outward clearance so sleeve stays crisp)
    setBoneCharacterDelta(rig.upperArmL, stride * 0.44, 0, 0.08 + moveFactor * 0.05);
    setBoneCharacterDelta(rig.forearmL, -0.22 - Math.max(0, stride) * 0.26, 0, 0);

    // Right staff arm: poised forward + grand-mage left->right sweep or overhead raise on cast
    let armRRx = -0.22 - stride * 0.24;
    let armRRy = 0;
    let armRRz = -0.06;
    let foreRRx = -0.2 - Math.max(0, -stride) * 0.16;

    if (castProgress > 0) {
      if (this.castAnimStyle === 'overhead') {
        armRRx = -0.22 - castPulse * 1.48;
        armRRz = -0.06 - castPulse * 0.24;
        foreRRx = -0.18 - castPulse * 0.22;
        chestRx -= castPulse * 0.14;
      } else {
        // Wind-up slightly left (0..0.32), crisp grand-mage sweep across right (0.32..1.0)
        const sweep =
          castProgress < 0.32
            ? Math.sin((castProgress / 0.32) * (Math.PI / 2)) * 0.52
            : Math.cos(((castProgress - 0.32) / 0.68) * Math.PI) * 0.66 - 0.14;
        armRRx = -0.26 - castPulse * 0.44;
        armRRy = sweep;
        foreRRx = -0.24 - castPulse * 0.22;
        chestRy += sweep * 0.36;
      }
    }

    setBoneCharacterDelta(rig.upperArmR, armRRx, armRRy, armRRz);
    setBoneCharacterDelta(rig.forearmR, foreRRx, 0, 0);
    setBoneCharacterDelta(rig.chest, chestRx, chestRy, -stride * 0.04);
    setBoneCharacterDelta(rig.head, -chestRx * 0.45, -chestRy * 0.45, strideCos * 0.03);

    // Expressive starry cat tail S-wave across tail01..tail05:
    // Gentle lazy sway while idle, blending smoothly into a lively step-synced wag while walking!
    for (let i = 0; i < rig.tail.length; i++) {
      const segGain = 1 + i * 0.18;
      const idleSway = Math.sin(t * 2.5 - i * 0.62) * 0.12 * segGain;
      const walkWag = Math.sin(this.walkPhase - i * 0.58) * 0.22 * segGain;
      const yaw = THREE.MathUtils.lerp(idleSway, walkWag, moveFactor);

      const idleBounce = Math.cos(t * 1.9 - i * 0.5) * 0.045;
      const walkBounce = (0.07 + Math.abs(Math.cos(this.walkPhase - i * 0.45)) * 0.08) * moveFactor;
      const pitch = THREE.MathUtils.lerp(idleBounce, walkBounce, moveFactor);

      setBoneCharacterDelta(rig.tail[i], pitch, yaw, yaw * 0.18);
    }
  }

  private captureGltfBoneRig(model: THREE.Object3D): GltfBoneRig | null {
    model.updateMatrixWorld(true);
    const rootWorldQuat = new THREE.Quaternion();
    model.getWorldQuaternion(rootWorldQuat);
    const rootWorldInv = rootWorldQuat.clone().invert();

    const grab = (name: string): GltfBoneEntry | undefined => {
      // GLTFLoader sanitizes dots out of bone names (e.g. "thigh.L" -> "thighL", "tail.01" -> "tail01")
      const sanitized = THREE.PropertyBinding.sanitizeNodeName(name);
      const bone = model.getObjectByName(name) ?? model.getObjectByName(sanitized);
      if (!bone || !bone.parent) return undefined;
      const pw = new THREE.Quaternion();
      bone.parent.getWorldQuaternion(pw);
      // Express parent world orientation relative to character root
      pw.premultiply(rootWorldInv);
      return {
        bone,
        restQuat: bone.quaternion.clone(),
        parentWorld: pw,
        parentWorldInv: pw.clone().invert(),
      };
    };

    const tail: GltfBoneEntry[] = [];
    for (let i = 1; i <= 5; i++) {
      const t = grab(`tail.0${i}`);
      if (t) tail.push(t);
    }
    const grabChain = (prefix: string): GltfBoneEntry[] => {
      const list: GltfBoneEntry[] = [];
      for (let i = 1; i <= 3; i++) {
        const entry = grab(`${prefix}.0${i}`);
        if (entry) list.push(entry);
      }
      return list;
    };
    const hairL = grabChain('hair.L');
    const hairR = grabChain('hair.R');
    const hairB = grabChain('hair.B');

    const rig: GltfBoneRig = {
      hips: grab('hips'),
      spine: grab('spine'),
      chest: grab('chest'),
      head: grab('head'),
      upperArmL: grab('upper_arm.L'),
      forearmL: grab('forearm.L'),
      upperArmR: grab('upper_arm.R'),
      forearmR: grab('forearm.R'),
      thighL: grab('thigh.L'),
      shinL: grab('shin.L'),
      footL: grab('foot.L'),
      thighR: grab('thigh.R'),
      shinR: grab('shin.R'),
      footR: grab('foot.R'),
      tail,
      hairL,
      hairR,
      hairB,
    };

    return rig.chest || rig.upperArmR || rig.thighL || tail.length > 0 || hairL.length > 0 ? rig : null;
  }

  private async tryLoadGltfModel(url: string, version: number): Promise<void> {
    const [template, SkeletonUtils] = await Promise.all([
      loadGltfTemplate(url),
      import('three/examples/jsm/utils/SkeletonUtils.js'),
    ]);
    if (!template || version !== this.modelLoadVersion) return;

    const model = SkeletonUtils.clone(template.scene) as THREE.Group;
    const tintHex = this.gltfTintHex ?? (this.role === 'bot' ? 0xf4b8c8 : undefined);
    const botTint = tintHex !== undefined ? new THREE.Color(tintHex) : null;

    const nextFlashMats: THREE.MeshStandardMaterial[] = [];
    const nextBaseColors: THREE.Color[] = [];
    const nextHairUniforms: HairSwayUniforms[] = [];

    const registerMaterial = (mat: THREE.Material, isSkinnedBody: boolean): THREE.Material => {
      if (mat instanceof THREE.MeshStandardMaterial) {
        const cloned = mat.clone();
        cloned.roughness = Math.min(cloned.roughness, 0.78);
        if (botTint) {
          cloned.color.multiply(botTint);
        }
        if (isSkinnedBody) {
          nextHairUniforms.push(attachHairSwayShader(cloned));
        }
        nextFlashMats.push(cloned);
        nextBaseColors.push(cloned.color.clone());
        return cloned;
      }
      return mat.clone();
    };

    model.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const isSkinnedBody = child instanceof THREE.SkinnedMesh;
        child.castShadow = true;
        child.receiveShadow = false;
        if (isSkinnedBody) {
          child.frustumCulled = false;
        }
        if (Array.isArray(child.material)) {
          child.material = child.material.map((m) => registerMaterial(m, isSkinnedBody));
        } else if (child.material) {
          child.material = registerMaterial(child.material, isSkinnedBody);
        }
      }
    });

    this.releaseModel();
    for (let i = 0; i < nextFlashMats.length; i++) {
      this.flashMaterials.push(nextFlashMats[i]);
      this.baseMaterialColors.push(nextBaseColors[i]);
    }
    this.gltfHairUniforms = nextHairUniforms;
    this.prevFacingAngle = this.facingAngle;

    this.gltfBoneRig = this.captureGltfBoneRig(model);
    this.gltfLoaded = true;
    this.modelTriangles = template.triangleCount;
    this.bodyContainer.add(model);

    if (template.animations.length > 0) {
      this.gltfMixer = new THREE.AnimationMixer(model);
      this.gltfMixer.clipAction(template.animations[0]).play();
    }

    this.onModelLoaded?.();
    console.info(
      `[Wizard:${this.id}] Loaded GLTF model from ${url} (${template.triangleCount.toLocaleString()} tris)`,
    );
  }
}
