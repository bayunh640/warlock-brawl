import * as THREE from 'three';
import { COMBAT, PHYSICS, VISUALS, type ProjectileKind } from '../config/constants.ts';
import { reflectDirectionXZ, type StaticCircleObstacle } from '../core/Physics.ts';
import {
  createArcanePrismMaterial,
  createSingularityOrbMaterial,
} from '../effects/ArcaneGuardVfxShaders.ts';
import {
  createFlameCoronaMaterial,
  createMoltenCoreMaterial,
  FlameRibbonTrail,
} from '../effects/FireVfxShaders.ts';
import { createNecroSoulMaterial } from '../effects/DeathVfxShaders.ts';
import { createIceCrystalMaterial } from '../effects/FrostVfxShaders.ts';
import type { ParticleSystem } from '../effects/ParticleSystem.ts';

export interface FireballOptions {
  id: string;
  ownerId: string;
  /** Optional summoner id that this projectile will not harm (e.g. Skeleton Mage random fireballs) */
  friendlyOwnerId?: string;
  volleyId?: string;
  kind?: ProjectileKind;
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  isEnemy: boolean;
  damageOverride?: number;
  speedOverride?: number;
}

export class Fireball {
  public readonly id: string;
  public ownerId: string;
  public friendlyOwnerId: string | null;
  public volleyId: string;
  public readonly kind: ProjectileKind;
  public isEnemy: boolean;

  public readonly radius: number;
  public speed: number;
  public readonly maxLifetime: number;
  public readonly maxDistance: number;
  public readonly terrainDamage: number;
  public knockbackForce: number;
  public healOnHit: number;
  public readonly appliesChill: boolean;
  public readonly cannotBeCancelledByNormal: boolean;
  /** True for Swap Orb & Death Coil: passes through fireballs untouched */
  public readonly immuneToProjectileClash: boolean;
  /** True for Death Coil: passes cleanly through trees, pillars, obelisks, crystals without damage */
  public readonly ignoresTerrain: boolean;
  public bouncedDamage: number;

  public damage: number;
  public reflectedCount = 0;
  public deathCoilRedirected = false;
  public postTurnTraveled = 0;
  public boundaryBounceUsed = false;
  public bouncesRemaining: number;
  public bounceCount = 0;
  public lastBounceId: string | null = null;
  public bounceIgnoreTicks = 0;
  /** Tracks Map 5 portal pairs already traversed to prevent infinite teleport ping-pong */
  public readonly teleportedPortalPairs = new Set<number>();

  public traveledDistance = 0;
  public reachedMaxDistance = false;

  public readonly position: THREE.Vector3;
  public readonly prevPosition: THREE.Vector3;
  public readonly direction: THREE.Vector3;
  public readonly velocity: THREE.Vector3;

  public alive = true;
  public age = 0;

  public readonly root = new THREE.Group();
  public primaryColor: number;
  public coreColor: number;

  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly outerMat: THREE.MeshBasicMaterial;
  private readonly outerShell: THREE.Mesh;
  /** Light descriptor read by the fixed scene PointLightPool (zero dynamic scene lights). */
  public lightColorHex: number;
  public lightIntensity: number;
  public lightDistance: number;
  private readonly isFireShaderKind: boolean;
  private readonly isIceLanceKind: boolean;
  private readonly isDeathCoilKind: boolean;
  private readonly isArcaneGuardShaderKind: boolean;
  private fireCoreShader: THREE.ShaderMaterial | null = null;
  private fireCoronaShader: THREE.ShaderMaterial | null = null;
  private iceCrystalShader: THREE.ShaderMaterial | null = null;
  private deathCoilShader: THREE.ShaderMaterial | null = null;
  private arcaneShader: THREE.ShaderMaterial | null = null;
  private fireRibbon: FlameRibbonTrail | null = null;
  private fireOrientGroup: THREE.Group | null = null;
  private readonly fireOrbitRings: THREE.Mesh[] = [];
  private trailTimer = 0;

  constructor(options: FireballOptions) {
    this.id = options.id;
    this.ownerId = options.ownerId;
    this.friendlyOwnerId = options.friendlyOwnerId ?? null;
    this.volleyId = options.volleyId ?? options.id;
    this.kind = options.kind ?? 'fireball';
    this.isEnemy = options.isEnemy;
    this.appliesChill = this.kind === 'ice_bolt';
    this.ignoresTerrain = this.kind === 'death_coil';

    switch (this.kind) {
      case 'giant_fireball':
        this.radius = COMBAT.GIANT_FIREBALL_RADIUS;
        this.speed = COMBAT.GIANT_FIREBALL_SPEED;
        this.maxLifetime = COMBAT.GIANT_FIREBALL_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.GIANT_FIREBALL_DAMAGE;
        this.bouncedDamage = COMBAT.GIANT_FIREBALL_DAMAGE;
        this.terrainDamage = COMBAT.GIANT_FIREBALL_TERRAIN_DAMAGE;
        this.knockbackForce = COMBAT.GIANT_FIREBALL_KNOCKBACK;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = true;
        this.immuneToProjectileClash = false;
        break;
      case 'ricochet':
        this.radius = COMBAT.RICOCHET_RADIUS;
        this.speed = COMBAT.RICOCHET_SPEED;
        this.maxLifetime = COMBAT.RICOCHET_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.RICOCHET_BASE_DAMAGE;
        this.bouncedDamage = COMBAT.RICOCHET_BOUNCED_DAMAGE;
        this.terrainDamage = COMBAT.RICOCHET_TERRAIN_DAMAGE;
        this.knockbackForce = PHYSICS.KNOCKBACK_FORCE;
        this.healOnHit = 0;
        this.bouncesRemaining = COMBAT.RICOCHET_MAX_BOUNCES;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
      case 'swap_orb':
        this.radius = COMBAT.SWAP_RADIUS;
        this.speed = COMBAT.SWAP_SPEED;
        this.maxLifetime = 4.0;
        this.maxDistance = COMBAT.SWAP_MAX_DISTANCE;
        this.damage = 0;
        this.bouncedDamage = 0;
        this.terrainDamage = 0;
        this.knockbackForce = 0;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = true;
        this.immuneToProjectileClash = true;
        break;
      case 'blackhole_orb':
        this.radius = COMBAT.ARCANE_COLLAPSE_ORB_RADIUS;
        this.speed = COMBAT.ARCANE_COLLAPSE_ORB_SPEED;
        this.maxLifetime = 3.5;
        this.maxDistance = COMBAT.ARCANE_COLLAPSE_MAX_DISTANCE;
        this.damage = 0;
        this.bouncedDamage = 0;
        this.terrainDamage = 0;
        this.knockbackForce = 0;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
      case 'homing_bolt':
        this.radius = COMBAT.HOMING_RADIUS;
        this.speed = COMBAT.HOMING_SPEED;
        this.maxLifetime = COMBAT.HOMING_MAX_LIFETIME;
        this.maxDistance = COMBAT.HOMING_MAX_DISTANCE;
        this.damage = COMBAT.HOMING_DAMAGE;
        this.bouncedDamage = COMBAT.HOMING_DAMAGE;
        this.terrainDamage = 0;
        this.knockbackForce = COMBAT.HOMING_KNOCKBACK;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
      case 'death_coil':
        this.radius = COMBAT.DEATH_COIL_RADIUS;
        this.speed = COMBAT.DEATH_COIL_SPEED;
        this.maxLifetime = COMBAT.DEATH_COIL_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.DEATH_COIL_DAMAGE;
        this.bouncedDamage = COMBAT.DEATH_COIL_DAMAGE;
        this.terrainDamage = 0;
        this.knockbackForce = 0;
        this.healOnHit = COMBAT.DEATH_COIL_HEAL;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = true;
        /** Cannot be cancelled by fireballs AND does not cancel fireballs */
        this.immuneToProjectileClash = true;
        break;
      case 'barrage_extra':
        this.radius = PHYSICS.FIREBALL_RADIUS;
        this.speed = COMBAT.FIREBALL_SPEED;
        this.maxLifetime = COMBAT.FIREBALL_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.BARRAGE_EXTRA_DAMAGE;
        this.bouncedDamage = COMBAT.BARRAGE_EXTRA_DAMAGE;
        this.terrainDamage = COMBAT.FIREBALL_TERRAIN_DAMAGE;
        this.knockbackForce = PHYSICS.KNOCKBACK_FORCE;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
      case 'ice_bolt':
        this.radius = PHYSICS.FIREBALL_RADIUS;
        this.speed = COMBAT.FIREBALL_SPEED;
        this.maxLifetime = COMBAT.FIREBALL_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.ICE_BOLT_DAMAGE;
        this.bouncedDamage = COMBAT.ICE_BOLT_DAMAGE;
        this.terrainDamage = COMBAT.FIREBALL_TERRAIN_DAMAGE;
        this.knockbackForce = PHYSICS.KNOCKBACK_FORCE;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
      case 'fireball':
      default:
        this.radius = PHYSICS.FIREBALL_RADIUS;
        this.speed = COMBAT.FIREBALL_SPEED;
        this.maxLifetime = COMBAT.FIREBALL_MAX_LIFETIME;
        this.maxDistance = Infinity;
        this.damage = COMBAT.FIREBALL_DAMAGE;
        this.bouncedDamage = COMBAT.FIREBALL_DAMAGE;
        this.terrainDamage = COMBAT.FIREBALL_TERRAIN_DAMAGE;
        this.knockbackForce = PHYSICS.KNOCKBACK_FORCE;
        this.healOnHit = 0;
        this.bouncesRemaining = 0;
        this.cannotBeCancelledByNormal = false;
        this.immuneToProjectileClash = false;
        break;
    }

    if (options.damageOverride !== undefined) {
      this.damage = options.damageOverride;
    }
    if (options.speedOverride !== undefined) {
      this.speed = options.speedOverride;
    }

    this.position = options.origin.clone();
    this.prevPosition = this.position.clone();
    this.direction = options.direction.clone().setY(0).normalize();
    this.velocity = this.direction.clone().multiplyScalar(this.speed);

    const palette = this.resolvePalette();
    this.primaryColor = palette.outer;
    this.coreColor = palette.core;
    this.isFireShaderKind =
      this.kind === 'fireball' ||
      this.kind === 'barrage_extra' ||
      this.kind === 'giant_fireball';
    this.isIceLanceKind = this.kind === 'ice_bolt';
    this.isDeathCoilKind = this.kind === 'death_coil';
    this.isArcaneGuardShaderKind =
      this.kind === 'ricochet' ||
      this.kind === 'homing_bolt' ||
      this.kind === 'blackhole_orb' ||
      this.kind === 'swap_orb';

    // Default materials kept for non-fire kinds (and harmlessly referenced by shared setters)
    this.coreMat = new THREE.MeshBasicMaterial({ color: palette.core });
    this.outerMat = new THREE.MeshBasicMaterial({
      color: palette.outer,
      transparent: true,
      opacity: this.kind === 'giant_fireball' ? 0.84 : 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    if (this.isFireShaderKind) {
      const orientGroup = new THREE.Group();
      orientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      this.root.add(orientGroup);
      this.fireOrientGroup = orientGroup;

      const fireCols = this.resolveFireShaderColors();
      const isGiant = this.kind === 'giant_fireball';
      const isBarrage = this.kind === 'barrage_extra';

      // 1. Animated HDR molten plasma core
      this.fireCoreShader = createMoltenCoreMaterial({
        coreColor: fireCols.core,
        midColor: fireCols.mid,
        rimColor: fireCols.rim,
        speed: isBarrage ? 2.8 : isGiant ? 1.55 : 2.1,
        displacement: isGiant ? 0.085 : 0.055,
        noiseScale: isGiant ? 3.8 : 3.0,
        intensity: isGiant ? 2.25 : isBarrage ? 1.95 : 1.85,
        crustContrast: isGiant ? 0.74 : 0.0,
      });
      const coreMesh = new THREE.Mesh(
        new THREE.SphereGeometry(this.radius * (isGiant ? 0.88 : 0.78), isGiant ? 28 : 20, isGiant ? 20 : 16),
        this.fireCoreShader,
      );
      if (isBarrage) {
        coreMesh.scale.set(0.84, 0.84, 1.48);
      }
      orientGroup.add(coreMesh);

      // 2. Volumetric additive flame corona shell
      this.fireCoronaShader = createFlameCoronaMaterial({
        innerColor: fireCols.core,
        outerColor: fireCols.mid,
        speed: isBarrage ? 4.4 : isGiant ? 2.8 : 3.6,
        opacity: isGiant ? 0.92 : 0.82,
        intensity: isGiant ? 1.9 : 1.65,
        displacement: isGiant ? 0.16 : 0.09,
      });
      this.outerShell = new THREE.Mesh(
        new THREE.SphereGeometry(this.radius * (isGiant ? 1.28 : 1.24), isGiant ? 24 : 18, isGiant ? 18 : 14),
        this.fireCoronaShader,
      );
      if (isBarrage) {
        this.outerShell.scale.set(0.9, 0.9, 1.72);
      }
      orientGroup.add(this.outerShell);

      // 3. Giant Fireball extra signature: 2 tilted spinning HDR fire-rune rings
      if (isGiant) {
        const ringColors = this.isEnemy
          ? [new THREE.Color(2.4, 0.5, 1.6), new THREE.Color(1.9, 0.2, 0.9)]
          : [new THREE.Color(2.5, 1.85, 0.45), new THREE.Color(2.2, 0.65, 0.1)];
        for (let i = 0; i < 2; i++) {
          const ringMesh = new THREE.Mesh(
            new THREE.TorusGeometry(this.radius * (1.26 + i * 0.2), 0.055, 8, 36),
            new THREE.MeshBasicMaterial({
              color: ringColors[i],
              transparent: true,
              opacity: 0.82,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              toneMapped: false,
            }),
          );
          ringMesh.rotation.set(i === 0 ? 0.65 : -0.85, i * 1.1, i === 0 ? 0.4 : -0.5);
          orientGroup.add(ringMesh);
          this.fireOrbitRings.push(ringMesh);
        }
      }

      // 4. Continuous glowing plasma comet ribbon (local space)
      const ribbonPts = isGiant ? 18 : isBarrage ? 15 : 13;
      const ribbonWidth = this.radius * (isGiant ? 2.15 : isBarrage ? 1.75 : 1.85);
      this.fireRibbon = new FlameRibbonTrail(
        ribbonPts,
        ribbonWidth,
        fireCols.core,
        fireCols.rim,
        isGiant ? 2.0 : 1.75,
      );
      this.fireRibbon.reset(this.position);
      this.root.add(this.fireRibbon.mesh);

      this.lightColorHex = palette.light;
      this.lightIntensity = isGiant ? 7.5 : isBarrage ? 3.4 : 3.8;
      this.lightDistance = isGiant ? 13.0 : 7.5;
    } else if (this.isIceLanceKind) {
      // Crystalline Ice Lance (冰锥术): sculpted faceted spearhead + spinning frost splinters + icy ribbon
      const orientGroup = new THREE.Group();
      orientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      this.root.add(orientGroup);
      this.fireOrientGroup = orientGroup;

      this.iceCrystalShader = createIceCrystalMaterial(this.isEnemy);

      // Front needle spearhead pointing strictly along +Z
      const tipGeo = new THREE.ConeGeometry(this.radius * 0.72, this.radius * 2.95, 6);
      tipGeo.rotateX(Math.PI / 2);
      tipGeo.translate(0, 0, this.radius * 0.95);
      const tipMesh = new THREE.Mesh(tipGeo, this.iceCrystalShader);

      // Rear crystal tail pyramid pointing along -Z
      const tailGeo = new THREE.ConeGeometry(this.radius * 0.72, this.radius * 1.65, 6);
      tailGeo.rotateX(-Math.PI / 2);
      tailGeo.translate(0, 0, -this.radius * 1.35);
      const tailMesh = new THREE.Mesh(tailGeo, this.iceCrystalShader);
      orientGroup.add(tipMesh, tailMesh);

      // Translucent outer frost aura sheath (assigned to outerShell)
      const sheathGeo = new THREE.ConeGeometry(this.radius * 1.02, this.radius * 3.8, 6);
      sheathGeo.rotateX(Math.PI / 2);
      sheathGeo.translate(0, 0, this.radius * 0.55);
      const sheathMat = new THREE.MeshBasicMaterial({
        color: this.isEnemy ? new THREE.Color(1.4, 0.9, 2.0) : new THREE.Color(0.55, 1.65, 2.2),
        transparent: true,
        opacity: 0.32,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      this.outerShell = new THREE.Mesh(sheathGeo, sheathMat);
      orientGroup.add(this.outerShell);

      // 3 tiny orbiting frost splinters spinning around the lance shaft
      const splinterGeo = new THREE.OctahedronGeometry(this.radius * 0.28, 0);
      splinterGeo.scale(0.6, 0.6, 2.2);
      for (let i = 0; i < 3; i++) {
        const a = (Math.PI * 2 * i) / 3;
        const splinter = new THREE.Mesh(splinterGeo, this.iceCrystalShader);
        splinter.position.set(Math.cos(a) * this.radius * 0.95, Math.sin(a) * this.radius * 0.95, -0.15);
        orientGroup.add(splinter);
        this.fireOrbitRings.push(splinter);
      }

      // Glacial cyan-white plasma mist ribbon
      this.fireRibbon = new FlameRibbonTrail(
        14,
        this.radius * 1.65,
        this.isEnemy ? 0xf5d0fe : 0xe0f2fe,
        this.isEnemy ? 0x7c3aed : 0x0284c7,
        1.65,
      );
      this.fireRibbon.reset(this.position);
      this.root.add(this.fireRibbon.mesh);

      this.lightColorHex = this.isEnemy ? 0xa855f7 : 0x38bdf8;
      this.lightIntensity = 3.6;
      this.lightDistance = 8.0;
    } else if (this.isDeathCoilKind) {
      // Death Coil (死亡缠绕): ethereal necrotic skull-wraith comet + twin HDR eye flames + ghostly ribbon
      const orientGroup = new THREE.Group();
      orientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      this.root.add(orientGroup);
      this.fireOrientGroup = orientGroup;

      this.deathCoilShader = createNecroSoulMaterial(this.isEnemy, false);

      // Sculpted spectral skull cranium + tapered jaw
      const cranium = new THREE.Mesh(
        new THREE.IcosahedronGeometry(this.radius * 0.96, 1),
        this.deathCoilShader,
      );
      cranium.scale.set(0.92, 0.95, 1.18);
      const jaw = new THREE.Mesh(
        new THREE.ConeGeometry(this.radius * 0.62, this.radius * 1.35, 6),
        this.deathCoilShader,
      );
      jaw.rotation.x = Math.PI / 2;
      jaw.position.set(0, -this.radius * 0.14, this.radius * 0.72);
      orientGroup.add(cranium, jaw);

      // Blinding HDR twin spectral eyes
      const eyeColor = this.isEnemy ? new THREE.Color(2.6, 1.3, 2.5) : new THREE.Color(2.0, 2.7, 1.3);
      const eyeMat = new THREE.MeshBasicMaterial({ color: eyeColor, toneMapped: false });
      const eyeGeo = new THREE.SphereGeometry(this.radius * 0.22, 8, 6);
      const lEye = new THREE.Mesh(eyeGeo, eyeMat);
      lEye.position.set(this.radius * 0.34, this.radius * 0.16, this.radius * 0.88);
      const rEye = new THREE.Mesh(eyeGeo, eyeMat);
      rEye.position.set(-this.radius * 0.34, this.radius * 0.16, this.radius * 0.88);
      orientGroup.add(lEye, rEye);

      // Translucent outer wraith aura cloak
      const auraGeo = new THREE.ConeGeometry(this.radius * 1.18, this.radius * 3.1, 8, 1, true);
      auraGeo.rotateX(-Math.PI / 2);
      auraGeo.translate(0, 0, -this.radius * 0.9);
      const auraMat = new THREE.MeshBasicMaterial({
        color: this.isEnemy ? new THREE.Color(1.5, 0.3, 1.9) : new THREE.Color(0.28, 1.85, 0.75),
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      this.outerShell = new THREE.Mesh(auraGeo, auraMat);
      orientGroup.add(this.outerShell);

      // 2 helical orbiting necrotic wisps
      const wispGeo = new THREE.OctahedronGeometry(this.radius * 0.26, 0);
      const wispMat = new THREE.MeshBasicMaterial({
        color: this.isEnemy ? new THREE.Color(2.1, 0.65, 2.4) : new THREE.Color(1.4, 2.4, 0.85),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      for (let i = 0; i < 2; i++) {
        const wisp = new THREE.Mesh(wispGeo, wispMat);
        orientGroup.add(wisp);
        this.fireOrbitRings.push(wisp);
      }

      // Undulating dark-emerald spectral ribbon tail
      this.fireRibbon = new FlameRibbonTrail(
        16,
        this.radius * 2.05,
        this.isEnemy ? 0xf5d0fe : 0xbef264,
        this.isEnemy ? 0x581c87 : 0x064e3b,
        1.75,
      );
      this.fireRibbon.reset(this.position);
      this.root.add(this.fireRibbon.mesh);

      this.lightColorHex = this.isEnemy ? 0xc026d3 : 0x22c55e;
      this.lightIntensity = 3.8;
      this.lightDistance = 8.5;
    } else if (this.isArcaneGuardShaderKind) {
      const orientGroup = new THREE.Group();
      orientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      this.root.add(orientGroup);
      this.fireOrientGroup = orientGroup;

      if (this.kind === 'ricochet') {
        // Star-Faceted Astral Prism + 2 Orthogonal Gyro-Rings (supercharges to Starlight-Gold on bounce!)
        this.arcaneShader = createArcanePrismMaterial({
          baseColor: this.isEnemy ? 0xe11d48 : 0x06b6d4,
          rimColor: this.isEnemy ? 0xfda4af : 0xe0f2fe,
          boostColor: 0xfacc15,
          intensity: 1.8,
        });
        const prismGeo = new THREE.OctahedronGeometry(this.radius * 1.05, 0);
        prismGeo.scale(0.85, 0.85, 1.55);
        const prismMesh = new THREE.Mesh(prismGeo, this.arcaneShader);
        orientGroup.add(prismMesh);

        const gyroColors = this.isEnemy
          ? [new THREE.Color(2.2, 0.45, 1.2), new THREE.Color(1.8, 0.9, 2.3)]
          : [new THREE.Color(0.55, 2.15, 2.5), new THREE.Color(1.55, 0.65, 2.4)];
        for (let i = 0; i < 2; i++) {
          const gyro = new THREE.Mesh(
            new THREE.TorusGeometry(this.radius * (1.2 + i * 0.2), 0.045, 8, 28),
            new THREE.MeshBasicMaterial({
              color: gyroColors[i],
              transparent: true,
              opacity: 0.88,
              blending: THREE.AdditiveBlending,
              depthWrite: false,
              toneMapped: false,
            }),
          );
          gyro.rotation.set(i === 0 ? Math.PI / 3 : -Math.PI / 3, i * 1.1, 0);
          orientGroup.add(gyro);
          this.fireOrbitRings.push(gyro);
        }
        this.outerShell = this.fireOrbitRings[0];

        this.fireRibbon = new FlameRibbonTrail(
          15,
          this.radius * 1.75,
          this.isEnemy ? 0xfda4af : 0x67e8f9,
          this.isEnemy ? 0x9d174d : 0x6d28d9,
          1.75,
        );
        this.fireRibbon.reset(this.position);
        this.root.add(this.fireRibbon.mesh);

        this.lightColorHex = this.isEnemy ? 0xf43f5e : 0x22d3ee;
        this.lightIntensity = 3.6;
        this.lightDistance = 8.0;
      } else if (this.kind === 'homing_bolt') {
        // Aerodynamic 4-Finned Astral Seeker Star-Dart (brightens as speed ramps up!)
        this.arcaneShader = createArcanePrismMaterial({
          baseColor: this.isEnemy ? 0xc026d3 : 0x0d9488,
          rimColor: this.isEnemy ? 0xf5d0fe : 0x99f6e4,
          boostColor: this.isEnemy ? 0xfacc15 : 0x38bdf8,
          intensity: 1.75,
        });
        const dartGeo = new THREE.ConeGeometry(this.radius * 0.72, this.radius * 2.8, 4);
        dartGeo.rotateX(Math.PI / 2);
        dartGeo.translate(0, 0, this.radius * 0.45);
        const dart = new THREE.Mesh(dartGeo, this.arcaneShader);
        orientGroup.add(dart);

        // 4 sleek stabilizer fins
        const finGeo = new THREE.BoxGeometry(this.radius * 2.1, 0.05, this.radius * 0.85);
        const finH = new THREE.Mesh(finGeo, this.arcaneShader);
        finH.position.z = -this.radius * 0.55;
        const finV = new THREE.Mesh(finGeo, this.arcaneShader);
        finV.rotation.z = Math.PI / 2;
        finV.position.z = -this.radius * 0.55;
        orientGroup.add(finH, finV);

        const tailRing = new THREE.Mesh(
          new THREE.TorusGeometry(this.radius * 1.15, 0.04, 8, 24),
          new THREE.MeshBasicMaterial({
            color: this.isEnemy ? new THREE.Color(2.2, 0.65, 2.4) : new THREE.Color(0.45, 2.3, 2.0),
            transparent: true,
            opacity: 0.86,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        tailRing.position.z = -this.radius * 0.75;
        orientGroup.add(tailRing);
        this.fireOrbitRings.push(tailRing);
        this.outerShell = tailRing;

        this.fireRibbon = new FlameRibbonTrail(
          18,
          this.radius * 1.75,
          this.isEnemy ? 0xf5d0fe : 0x5eead4,
          this.isEnemy ? 0x6b21a8 : 0x0284c7,
          1.7,
        );
        this.fireRibbon.reset(this.position);
        this.root.add(this.fireRibbon.mesh);

        this.lightColorHex = this.isEnemy ? 0xd946ef : 0x2dd4bf;
        this.lightIntensity = 3.4;
        this.lightDistance = 8.0;
      } else if (this.kind === 'blackhole_orb') {
        // Pitch-Black Event Horizon Singularity Orb + Tilted Blazing Violet-Cyan Accretion Disk
        this.arcaneShader = createSingularityOrbMaterial();
        const voidOrb = new THREE.Mesh(
          new THREE.SphereGeometry(this.radius * 0.92, 22, 16),
          this.arcaneShader,
        );
        orientGroup.add(voidOrb);

        const accRingA = new THREE.Mesh(
          new THREE.TorusGeometry(this.radius * 1.48, 0.065, 8, 36),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(1.9, 0.55, 2.55),
            transparent: true,
            opacity: 0.9,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        accRingA.rotation.set(1.15, 0.3, 0.4);
        const accRingB = new THREE.Mesh(
          new THREE.TorusGeometry(this.radius * 1.18, 0.04, 8, 32),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(0.55, 2.1, 2.55),
            transparent: true,
            opacity: 0.82,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        accRingB.rotation.set(-0.9, 0.8, -0.5);
        orientGroup.add(accRingA, accRingB);
        this.fireOrbitRings.push(accRingA, accRingB);
        this.outerShell = accRingA;

        this.fireRibbon = new FlameRibbonTrail(16, this.radius * 2.1, 0xc084fc, 0x3b0764, 1.8);
        this.fireRibbon.reset(this.position);
        this.root.add(this.fireRibbon.mesh);

        this.lightColorHex = 0x9333ea;
        this.lightIntensity = 4.6;
        this.lightDistance = 10.0;
      } else {
        // swap_orb (移形换位): Emerald-Gold Spatial Core + Dual Interlocking Portal Rings
        this.arcaneShader = createArcanePrismMaterial({
          baseColor: 0x10b981,
          rimColor: 0xfef08a,
          boostColor: 0x34d399,
          intensity: 1.8,
        });
        const core = new THREE.Mesh(new THREE.OctahedronGeometry(this.radius * 0.78, 1), this.arcaneShader);
        orientGroup.add(core);

        const portalA = new THREE.Mesh(
          new THREE.TorusGeometry(this.radius * 1.28, 0.06, 8, 32),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(0.35, 2.3, 1.45),
            transparent: true,
            opacity: 0.92,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        portalA.rotation.x = Math.PI / 2;
        const portalB = new THREE.Mesh(
          new THREE.TorusGeometry(this.radius * 1.05, 0.05, 8, 28),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(2.45, 2.05, 0.6),
            transparent: true,
            opacity: 0.88,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            toneMapped: false,
          }),
        );
        portalB.rotation.y = Math.PI / 2;
        orientGroup.add(portalA, portalB);
        this.fireOrbitRings.push(portalA, portalB);
        this.outerShell = portalA;

        this.fireRibbon = new FlameRibbonTrail(15, this.radius * 1.85, 0xfef08a, 0x059669, 1.75);
        this.fireRibbon.reset(this.position);
        this.root.add(this.fireRibbon.mesh);

        this.lightColorHex = 0x34d399;
        this.lightIntensity = 3.8;
        this.lightDistance = 8.5;
      }
    } else {
      const coreGeo =
        this.kind === 'ricochet' || this.kind === 'homing_bolt'
          ? new THREE.OctahedronGeometry(this.radius * 0.85, 0)
          : this.kind === 'swap_orb'
            ? new THREE.TorusGeometry(this.radius * 0.72, 0.11, 8, 18)
            : new THREE.SphereGeometry(this.radius * 0.65, 14, 12);
      const coreMesh = new THREE.Mesh(coreGeo, this.coreMat);
      if (this.kind === 'swap_orb') {
        coreMesh.rotation.x = Math.PI / 2;
      }
      this.root.add(coreMesh);

      const outerGeo =
        this.kind === 'ricochet' || this.kind === 'homing_bolt'
          ? new THREE.OctahedronGeometry(this.radius * 1.35, 0)
          : new THREE.IcosahedronGeometry(this.radius * 1.15, 1);
      this.outerShell = new THREE.Mesh(outerGeo, this.outerMat);
      this.root.add(this.outerShell);

      this.lightColorHex = palette.light;
      this.lightIntensity = 4.5;
      this.lightDistance = 7.5;
    }

    this.root.position.copy(this.position);
  }

  public snapshotPosition(): void {
    this.prevPosition.copy(this.position);
  }

  /**
   * Smart terrain-avoiding steering for Homing Bolt:
   * Seeks the nearest living enemy while smoothly curving around trees & stone pillars!
   */
  public steerHoming(
    targetX: number,
    targetZ: number,
    obstacles: StaticCircleObstacle[],
    dt: number,
  ): void {
    if (!this.alive || this.kind !== 'homing_bolt') return;

    const toTx = targetX - this.position.x;
    const toTz = targetZ - this.position.z;
    const tDist = Math.hypot(toTx, toTz);
    if (tDist < 1e-4) return;

    let desiredX = toTx / tDist;
    let desiredZ = toTz / tDist;

    // Obstacle avoidance: smoothly steer tangentially around any blocking terrain obstacle
    const lookahead = Math.min(4.2, tDist);
    for (const obs of obstacles) {
      const ox = obs.x - this.position.x;
      const oz = obs.z - this.position.z;
      const oDist = Math.hypot(ox, oz);
      const safeRadius = obs.radius + this.radius + 0.9;

      if (oDist > lookahead + obs.radius || oDist < 1e-4) continue;

      const forwardProj = ox * desiredX + oz * desiredZ;
      if (forwardProj < -obs.radius * 0.4) continue;

      // Closest point on desired ray to obstacle center
      const clampedProj = Math.max(0, Math.min(lookahead, forwardProj));
      const perpX = ox - desiredX * clampedProj;
      const perpZ = oz - desiredZ * clampedProj;
      const perpDist = Math.hypot(perpX, perpZ);

      if (perpDist < safeRadius || oDist < safeRadius) {
        const unx = ox / oDist;
        const unz = oz / oDist;
        // Pick tangent side (-unz, unx) vs (unz, -unx) that aligns best with target or current velocity
        const tan1X = -unz;
        const tan1Z = unx;
        const tan2X = unz;
        const tan2Z = -unx;

        const score1 = tan1X * this.direction.x + tan1Z * this.direction.z + (tan1X * desiredX + tan1Z * desiredZ) * 0.5;
        const score2 = tan2X * this.direction.x + tan2Z * this.direction.z + (tan2X * desiredX + tan2Z * desiredZ) * 0.5;
        const bestTanX = score1 >= score2 ? tan1X : tan2X;
        const bestTanZ = score1 >= score2 ? tan1Z : tan2Z;

        const urgency = Math.max(0.25, 1 - (oDist - obs.radius) / (lookahead + 0.5));
        desiredX += bestTanX * urgency * 2.8 - unx * urgency * 1.4;
        desiredZ += bestTanZ * urgency * 2.8 - unz * urgency * 1.4;
      }
    }

    const desiredLen = Math.hypot(desiredX, desiredZ);
    if (desiredLen > 1e-4) {
      desiredX /= desiredLen;
      desiredZ /= desiredLen;
    }

    // Smooth angular turn toward desired direction
    const curAngle = Math.atan2(this.direction.x, this.direction.z);
    const targetAngle = Math.atan2(desiredX, desiredZ);
    let diff = targetAngle - curAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    const maxTurn = COMBAT.HOMING_TURN_RATE * dt;
    const nextAngle = curAngle + Math.max(-maxTurn, Math.min(maxTurn, diff));
    this.direction.set(Math.sin(nextAngle), 0, Math.cos(nextAngle)).normalize();
    this.velocity.copy(this.direction).multiplyScalar(this.speed);
  }

  /**
   * Strongly curves any projectile toward a Skeleton Warrior's magnetic taunt zone (1 cell = 2.0u).
   */
  public attractToward(targetX: number, targetZ: number, dt: number): void {
    if (!this.alive) return;
    const dx = targetX - this.position.x;
    const dz = targetZ - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-4) return;

    const blend = Math.min(1, dt * 26);
    const nx = dx / dist;
    const nz = dz / dist;
    const bx = this.direction.x + (nx - this.direction.x) * blend;
    const bz = this.direction.z + (nz - this.direction.z) * blend;
    const bLen = Math.hypot(bx, bz) || 1;
    this.direction.set(bx / bLen, 0, bz / bLen);
    this.velocity.copy(this.direction).multiplyScalar(this.speed);
  }

  /**
   * Death Coil 2nd phase: after flying 8 cells (16u) without hitting, redirects straight
   * toward the nearest living enemy and switches speed to 8 cells/s (16 u/s).
   */
  public triggerDeathCoilRedirect(targetX: number, targetZ: number): void {
    if (!this.alive || this.kind !== 'death_coil' || this.deathCoilRedirected) return;
    this.deathCoilRedirected = true;
    this.postTurnTraveled = 0;
    const dx = targetX - this.position.x;
    const dz = targetZ - this.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 1e-4) {
      this.direction.set(dx / dist, 0, dz / dist);
    }
    this.speed = COMBAT.DEATH_COIL_TURNED_SPEED;
    this.velocity.copy(this.direction).multiplyScalar(this.speed);
    this.outerMat.color.setHex(0x86efac);
    this.lightIntensity = 9.5;
    if (this.deathCoilShader) {
      this.deathCoilShader.uniforms.uOverdrive.value = 1.0;
    }
    if (this.fireRibbon) {
      this.fireRibbon.setColors(this.isEnemy ? 0xfef08a : 0xecfdf5, this.isEnemy ? 0xc026d3 : 0x10b981);
    }
  }

  public stepPhysics(dt: number): void {
    if (!this.alive) return;

    this.age += dt;
    if (this.age >= this.maxLifetime) {
      this.alive = false;
      return;
    }

    // Homing Bolt accelerates with flight time from 6.75 cells/s up to 13 cells/s!
    if (this.kind === 'homing_bolt' && this.speed < COMBAT.HOMING_MAX_SPEED) {
      this.speed = Math.min(
        COMBAT.HOMING_MAX_SPEED,
        this.speed + COMBAT.HOMING_ACCEL_PER_SEC * dt,
      );
      this.velocity.copy(this.direction).multiplyScalar(this.speed);
    }

    if (this.bounceIgnoreTicks > 0) {
      this.bounceIgnoreTicks -= 1;
      if (this.bounceIgnoreTicks === 0) {
        this.lastBounceId = null;
      }
    }

    const stepDist = this.speed * dt;
    if (this.maxDistance < Infinity && this.traveledDistance + stepDist >= this.maxDistance - 1e-5) {
      const rem = Math.max(0, this.maxDistance - this.traveledDistance);
      this.position.x += this.direction.x * rem;
      this.position.z += this.direction.z * rem;
      this.traveledDistance = this.maxDistance;
      this.reachedMaxDistance = true;
      return;
    }

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.traveledDistance += stepDist;

    // Death Coil post-turn distance cap: flies at most 6 cells (12u) after redirecting!
    if (this.kind === 'death_coil' && this.deathCoilRedirected) {
      this.postTurnTraveled += stepDist;
      if (this.postTurnTraveled >= COMBAT.DEATH_COIL_POST_TURN_MAX_DISTANCE - 1e-5) {
        this.reachedMaxDistance = true;
      }
    }
  }

  public applyBounce(
    hitX: number,
    hitZ: number,
    hitRadius: number,
    hitId: string,
  ): boolean {
    if (this.bouncesRemaining <= 0) {
      this.alive = false;
      return false;
    }

    const nx = this.position.x - hitX;
    const nz = this.position.z - hitZ;
    const nLen = Math.hypot(nx, nz) || 1;
    const unx = nx / nLen;
    const unz = nz / nLen;

    const reflected = reflectDirectionXZ(this.direction.x, this.direction.z, unx, unz);
    this.direction.set(reflected.x, 0, reflected.z);
    this.velocity.copy(this.direction).multiplyScalar(this.speed);

    const safeDist = hitRadius + this.radius + 0.08;
    this.position.x = hitX + unx * safeDist;
    this.position.z = hitZ + unz * safeDist;
    this.prevPosition.copy(this.position);

    this.bounceCount += 1;
    this.bouncesRemaining -= 1;
    this.lastBounceId = hitId;
    this.bounceIgnoreTicks = 4;

    if (this.bounceCount >= 1) {
      this.damage = this.bouncedDamage;
      const emp = VISUALS.RICOCHET_EMPOWERED_COLORS;
      this.primaryColor = emp.outer;
      this.coreColor = emp.core;
      this.coreMat.color.setHex(emp.core);
      this.outerMat.color.setHex(emp.outer);
      this.lightColorHex = emp.light;
      this.lightIntensity = 9.0;
      this.applyRicochetEmpoweredVfx();
    }

    return true;
  }

  private applyRicochetEmpoweredVfx(): void {
    if (this.arcaneShader && this.arcaneShader.uniforms.uBoost) {
      this.arcaneShader.uniforms.uBoost.value = 1.0;
    }
    for (const ring of this.fireOrbitRings) {
      const mat = ring.material as THREE.MeshBasicMaterial;
      mat.color.setRGB(2.55, 2.05, 0.55);
    }
    if (this.fireRibbon) {
      this.fireRibbon.setColors(0xfef08a, 0x9333ea);
    }
  }

  /**
   * First-time circular arena boundary bounce for Ricochet Bolt (empowers to 14 DMG).
   */
  public bounceOffArenaBoundary(arenaRadius: number = PHYSICS.ARENA_RADIUS): boolean {
    if (this.kind !== 'ricochet' || this.boundaryBounceUsed || this.bouncesRemaining <= 0) {
      return false;
    }
    const dist = Math.hypot(this.position.x, this.position.z);
    if (dist < 1e-4) return false;
    const inwardNx = -this.position.x / dist;
    const inwardNz = -this.position.z / dist;
    const reflected = reflectDirectionXZ(this.direction.x, this.direction.z, inwardNx, inwardNz);
    this.direction.set(reflected.x, 0, reflected.z);
    this.velocity.copy(this.direction).multiplyScalar(this.speed);

    const safeR = Math.max(0.5, arenaRadius - this.radius - 0.12);
    this.position.x = (this.position.x / dist) * safeR;
    this.position.z = (this.position.z / dist) * safeR;
    this.prevPosition.copy(this.position);

    this.boundaryBounceUsed = true;
    this.bounceCount += 1;
    this.bouncesRemaining -= 1;
    this.damage = this.bouncedDamage;
    const emp = VISUALS.RICOCHET_EMPOWERED_COLORS;
    this.primaryColor = emp.outer;
    this.coreColor = emp.core;
    this.coreMat.color.setHex(emp.core);
    this.outerMat.color.setHex(emp.outer);
    this.lightColorHex = emp.light;
    this.lightIntensity = 9.0;
    this.applyRicochetEmpoweredVfx();
    return true;
  }

  public reflectBack(
    newOwnerId: string,
    newIsEnemy: boolean,
    shieldX: number,
    shieldZ: number,
    shieldRadius: number,
    speedMultiplier: number = COMBAT.REFLECT_SPEED_MULTIPLIER,
    damageMultiplier: number = COMBAT.REFLECT_DAMAGE_MULTIPLIER,
  ): void {
    this.direction.set(-this.direction.x, 0, -this.direction.z).normalize();
    this.speed *= speedMultiplier;
    this.damage = Math.round(this.damage * damageMultiplier * 100) / 100;
    this.velocity.copy(this.direction).multiplyScalar(this.speed);

    this.ownerId = newOwnerId;
    this.friendlyOwnerId = null;
    this.isEnemy = newIsEnemy;
    this.volleyId = `reflected-${this.id}-${++this.reflectedCount}`;
    this.age = 0;
    this.traveledDistance = 0;
    this.deathCoilRedirected = false;
    this.postTurnTraveled = 0;

    const safeDist = shieldRadius + this.radius + 0.16;
    this.position.x = shieldX + this.direction.x * safeDist;
    this.position.z = shieldZ + this.direction.z * safeDist;
    this.prevPosition.copy(this.position);

    this.outerMat.color.setHex(0xc084fc);
    this.lightColorHex = 0xe879f9;
    this.lightIntensity = Math.max(this.lightIntensity, 7.5);
    if (this.fireCoreShader) {
      (this.fireCoreShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.fireCoreShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.fireCoreShader.uniforms.uRimColor.value as THREE.Color).setHex(0x6b21a8);
    }
    if (this.fireCoronaShader) {
      (this.fireCoronaShader.uniforms.uInnerColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.fireCoronaShader.uniforms.uOuterColor.value as THREE.Color).setHex(0xa855f7);
    }
    if (this.iceCrystalShader) {
      (this.iceCrystalShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.iceCrystalShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.iceCrystalShader.uniforms.uDeepColor.value as THREE.Color).setHex(0x6b21a8);
    }
    if (this.deathCoilShader) {
      (this.deathCoilShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.deathCoilShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.deathCoilShader.uniforms.uDarkColor.value as THREE.Color).setHex(0x3b0764);
    }
    if (this.arcaneShader && this.arcaneShader.uniforms.uBaseColor) {
      (this.arcaneShader.uniforms.uBaseColor.value as THREE.Color).setHex(0x9333ea);
      (this.arcaneShader.uniforms.uRimColor.value as THREE.Color).setHex(0xf5d0fe);
    }
    if (this.fireRibbon) {
      this.fireRibbon.setColors(0xf5d0fe, 0x7e22ce);
      this.fireRibbon.reset(this.position);
    }
  }

  /** Visual-only helper invoked by CombatView when MatchSimulation triggers Death Coil redirect. */
  public applyDeathCoilRedirectVisuals(): void {
    this.deathCoilRedirected = true;
    this.outerMat.color.setHex(0x86efac);
    this.lightIntensity = 9.5;
    if (this.deathCoilShader) {
      this.deathCoilShader.uniforms.uOverdrive.value = 1.0;
    }
    if (this.fireRibbon) {
      this.fireRibbon.setColors(this.isEnemy ? 0xfef08a : 0xecfdf5, this.isEnemy ? 0xc026d3 : 0x10b981);
    }
  }

  /** Visual-only helper invoked by CombatView when MatchSimulation bounces a Ricochet Bolt. */
  public applyRicochetEmpoweredVisuals(): void {
    const emp = VISUALS.RICOCHET_EMPOWERED_COLORS;
    this.primaryColor = emp.outer;
    this.coreColor = emp.core;
    this.coreMat.color.setHex(emp.core);
    this.outerMat.color.setHex(emp.outer);
    this.lightColorHex = emp.light;
    this.lightIntensity = 9.0;
    this.applyRicochetEmpoweredVfx();
  }

  /** Visual-only helper invoked by CombatView when MatchSimulation reflects a projectile. */
  public applyReflectVisuals(newOwnerId: string, newIsEnemy: boolean): void {
    this.ownerId = newOwnerId;
    this.friendlyOwnerId = null;
    this.isEnemy = newIsEnemy;
    this.outerMat.color.setHex(0xc084fc);
    this.lightColorHex = 0xe879f9;
    this.lightIntensity = Math.max(this.lightIntensity, 7.5);
    if (this.fireCoreShader) {
      (this.fireCoreShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.fireCoreShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.fireCoreShader.uniforms.uRimColor.value as THREE.Color).setHex(0x6b21a8);
    }
    if (this.fireCoronaShader) {
      (this.fireCoronaShader.uniforms.uInnerColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.fireCoronaShader.uniforms.uOuterColor.value as THREE.Color).setHex(0xa855f7);
    }
    if (this.iceCrystalShader) {
      (this.iceCrystalShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.iceCrystalShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.iceCrystalShader.uniforms.uDeepColor.value as THREE.Color).setHex(0x6b21a8);
    }
    if (this.deathCoilShader) {
      (this.deathCoilShader.uniforms.uCoreColor.value as THREE.Color).setHex(0xf5d0fe);
      (this.deathCoilShader.uniforms.uMidColor.value as THREE.Color).setHex(0xc084fc);
      (this.deathCoilShader.uniforms.uDarkColor.value as THREE.Color).setHex(0x3b0764);
    }
    if (this.arcaneShader && this.arcaneShader.uniforms.uBaseColor) {
      (this.arcaneShader.uniforms.uBaseColor.value as THREE.Color).setHex(0x9333ea);
      (this.arcaneShader.uniforms.uRimColor.value as THREE.Color).setHex(0xf5d0fe);
    }
    if (this.fireRibbon) {
      this.fireRibbon.setColors(0xf5d0fe, 0x7e22ce);
      this.fireRibbon.reset(this.position);
    }
  }

  public syncVisuals(alpha: number, renderDt: number, particles: ParticleSystem): void {
    this.root.position.lerpVectors(this.prevPosition, this.position, alpha);

    if (this.isArcaneGuardShaderKind) {
      if (this.arcaneShader) {
        this.arcaneShader.uniforms.uTime.value += renderDt;
        if (this.kind === 'homing_bolt' && this.arcaneShader.uniforms.uBoost) {
          const speedFrac = THREE.MathUtils.clamp(
            (this.speed - COMBAT.HOMING_SPEED) / Math.max(0.1, COMBAT.HOMING_MAX_SPEED - COMBAT.HOMING_SPEED),
            0,
            1,
          );
          this.arcaneShader.uniforms.uBoost.value = speedFrac;
        }
      }
      if (this.fireOrientGroup) {
        this.fireOrientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      }
      const speedMult = this.kind === 'ricochet' && this.bounceCount > 0 ? 2.1 : 1.0;
      for (let i = 0; i < this.fireOrbitRings.length; i++) {
        const ring = this.fireOrbitRings[i];
        ring.rotation.x += renderDt * (i === 0 ? 5.5 : -4.4) * speedMult;
        ring.rotation.y += renderDt * (i === 0 ? 7.2 : -6.0) * speedMult;
        ring.rotation.z += renderDt * 3.8 * speedMult;
      }
      if (this.fireRibbon) {
        this.fireRibbon.update(this.root.position, renderDt);
      }
      this.trailTimer += renderDt;
      if (this.trailTimer >= 0.032) {
        this.trailTimer = 0;
        const sparkHex =
          this.kind === 'ricochet'
            ? this.bounceCount > 0
              ? 0xfacc15
              : 0x38bdf8
            : this.kind === 'homing_bolt'
              ? 0x2dd4bf
              : this.kind === 'blackhole_orb'
                ? 0xa855f7
                : 0x34d399;
        particles.spawnArcaneStreak(
          this.root.position.x + (Math.random() - 0.5) * 0.25,
          this.root.position.y + (Math.random() - 0.5) * 0.2,
          this.root.position.z + (Math.random() - 0.5) * 0.25,
          sparkHex,
          undefined,
          undefined,
          0.72,
        );
      }
      return;
    }

    if (this.isDeathCoilKind) {
      if (this.deathCoilShader) {
        this.deathCoilShader.uniforms.uTime.value += renderDt;
      }
      if (this.fireOrientGroup) {
        this.fireOrientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
        this.fireOrientGroup.position.y = Math.sin(this.age * 14) * 0.08;
      }
      const spin = this.age * (this.deathCoilRedirected ? 14 : 9);
      const orbitR = this.radius * 1.15;
      for (let i = 0; i < this.fireOrbitRings.length; i++) {
        const a = spin + i * Math.PI;
        const w = this.fireOrbitRings[i];
        w.position.set(Math.cos(a) * orbitR, Math.sin(a) * orbitR, -0.35 + Math.sin(a * 1.5) * 0.25);
        w.rotation.y += renderDt * 8;
      }
      if (this.fireRibbon) {
        this.fireRibbon.update(this.root.position, renderDt);
      }
      this.trailTimer += renderDt;
      if (this.trailTimer >= (this.deathCoilRedirected ? 0.022 : 0.036)) {
        this.trailTimer = 0;
        particles.spawnSoulWisp(
          this.root.position.x,
          this.root.position.y,
          this.root.position.z,
          this.radius * 0.7,
          this.isEnemy ? 0xc026d3 : this.deathCoilRedirected ? 0x86efac : 0x22c55e,
          this.deathCoilRedirected ? 0.95 : 0.72,
        );
      }
      return;
    }

    if (this.isIceLanceKind) {
      if (this.iceCrystalShader) {
        this.iceCrystalShader.uniforms.uTime.value += renderDt;
      }
      if (this.fireOrientGroup) {
        this.fireOrientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      }
      const spin = this.age * 9.5;
      const orbitR = this.radius * 0.95;
      for (let i = 0; i < this.fireOrbitRings.length; i++) {
        const a = spin + (Math.PI * 2 * i) / this.fireOrbitRings.length;
        const s = this.fireOrbitRings[i];
        s.position.set(Math.cos(a) * orbitR, Math.sin(a) * orbitR, -0.15 + Math.sin(a * 2) * 0.14);
        s.rotation.z = a;
      }
      if (this.fireRibbon) {
        this.fireRibbon.update(this.root.position, renderDt);
      }
      this.trailTimer += renderDt;
      if (this.trailTimer >= 0.032) {
        this.trailTimer = 0;
        particles.spawnFrostFlake(
          this.root.position.x,
          this.root.position.y,
          this.root.position.z,
          this.radius * 0.65,
          0.75,
          1.6,
          false,
        );
      }
      return;
    }

    if (this.isFireShaderKind) {
      if (this.fireCoreShader) {
        this.fireCoreShader.uniforms.uTime.value += renderDt;
      }
      if (this.fireCoronaShader) {
        this.fireCoronaShader.uniforms.uTime.value += renderDt;
      }
      if (this.fireOrientGroup) {
        this.fireOrientGroup.rotation.y = Math.atan2(this.direction.x, this.direction.z);
      }
      const pulse = 1 + Math.sin(this.age * 24) * 0.08;
      if (this.kind === 'barrage_extra') {
        this.outerShell.scale.set(0.9 * pulse, 0.9 * pulse, 1.72 * pulse);
      } else {
        this.outerShell.scale.setScalar(pulse);
      }
      for (let i = 0; i < this.fireOrbitRings.length; i++) {
        const ring = this.fireOrbitRings[i];
        ring.rotation.x += renderDt * (i === 0 ? 4.2 : -3.4);
        ring.rotation.y += renderDt * (i === 0 ? 5.6 : -4.8);
      }
      if (this.fireRibbon) {
        this.fireRibbon.update(this.root.position, renderDt);
      }

      // Shed glowing HDR ember sparks alongside the smooth ribbon
      this.trailTimer += renderDt;
      const interval = this.kind === 'giant_fireball' ? 0.018 : 0.036;
      if (this.trailTimer >= interval) {
        this.trailTimer = 0;
        particles.spawnRisingEmber(
          this.root.position.x,
          this.root.position.y,
          this.root.position.z,
          this.radius * 0.75,
          this.kind === 'giant_fireball' ? 1.45 : 0.72,
          this.kind === 'giant_fireball' ? 2.4 : 1.5,
        );
      }
      return;
    }

    const pulse = 1 + Math.sin(this.age * 28) * 0.14;
    this.outerShell.scale.setScalar(pulse);
    this.outerShell.rotation.x += renderDt * (this.kind === 'ricochet' || this.kind === 'homing_bolt' ? 14 : 9);
    this.outerShell.rotation.y += renderDt * (this.kind === 'ricochet' || this.kind === 'homing_bolt' ? 16 : 11);

    this.trailTimer += renderDt;
    const interval = 0.022;
    if (this.trailTimer >= interval) {
      this.trailTimer = 0;
      particles.spawnTrail(this.root.position, this.primaryColor, 1.0);
    }
  }

  public dispose(): void {
    this.fireRibbon?.dispose();
    this.coreMat.dispose();
    this.outerMat.dispose();
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }

  private resolveFireShaderColors(): { core: number; mid: number; rim: number } {
    if (this.isEnemy) {
      if (this.kind === 'giant_fireball') {
        return { core: 0xffd6f6, mid: 0xe11d48, rim: 0x581c87 };
      }
      return { core: 0xffe4f3, mid: 0xf43f5e, rim: 0x9d174d };
    }
    switch (this.kind) {
      case 'giant_fireball':
        return { core: 0xfff8c5, mid: 0xff5a00, rim: 0x430a04 };
      case 'barrage_extra':
        return { core: 0xffffff, mid: 0xffc82c, rim: 0xff4d00 };
      case 'fireball':
      default:
        return { core: 0xfff3b0, mid: 0xff6b00, rim: 0xb91c1c };
    }
  }

  private resolvePalette() {
    if (this.isEnemy) return VISUALS.ENEMY_FIREBALL_COLORS;
    switch (this.kind) {
      case 'giant_fireball':
        return VISUALS.GIANT_FIREBALL_COLORS;
      case 'ricochet':
        return VISUALS.RICOCHET_COLORS;
      case 'swap_orb':
        return VISUALS.SWAP_ORB_COLORS;
      case 'blackhole_orb':
        return VISUALS.BLACKHOLE_ORB_COLORS;
      case 'homing_bolt':
        return VISUALS.HOMING_BOLT_COLORS;
      case 'death_coil':
        return VISUALS.DEATH_COIL_COLORS;
      case 'ice_bolt':
        return VISUALS.ICE_BOLT_COLORS;
      case 'barrage_extra':
        return VISUALS.BARRAGE_EXTRA_COLORS;
      case 'fireball':
      default:
        return VISUALS.PLAYER_FIREBALL_COLORS;
    }
  }
}
