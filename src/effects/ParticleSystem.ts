import * as THREE from 'three';
import { createScorchCraterMaterial } from './FireVfxShaders.ts';

export type FireExplosionTier = 'normal' | 'barrage' | 'giant' | 'meteor';

const MAX_SPARKS = 512;
const RING_POOL_SIZE = 28;
const DOME_POOL_SIZE = 12;
const BEAM_POOL_SIZE = 12;

interface SparkSlot {
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  sx: number;
  sy: number;
  sz: number;
  cr: number;
  cg: number;
  cb: number;
  age: number;
  maxAge: number;
  gravity: number;
}

interface PooledRing {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  initialScale: number;
  maxScale: number;
  initialOpacity: number;
}

interface PooledDome {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  initialOpacity: number;
}

interface PooledBeam {
  active: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  baseRadiusScale: number;
  initialOpacity: number;
}

interface ScorchCrater {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  age: number;
  maxAge: number;
}

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);

/**
 * Zero-GC InstancedMesh + Object-Pooled Particle Engine:
 * - Up to 512 active HDR/colored sparks rendered in 1 SINGLE Draw Call (0 runtime Mesh/Material allocs).
 * - Pre-allocated reusable pools for Shockwave Rings (28), Flash Domes (12), and Warp Beams (12).
 */
export class ParticleSystem {
  private readonly scene: THREE.Scene;

  private readonly sparkGeometry = new THREE.DodecahedronGeometry(0.14, 0);
  private readonly sparkMaterial: THREE.MeshBasicMaterial;
  private readonly sparkInstanced: THREE.InstancedMesh;
  private readonly sparks: SparkSlot[] = [];
  private activeSparkCount = 0;

  private readonly ringGeometry = new THREE.RingGeometry(0.28, 0.45, 32);
  private readonly domeGeometry = new THREE.SphereGeometry(1.0, 16, 12);
  private readonly craterGeometry = new THREE.PlaneGeometry(2.0, 2.0);
  private readonly beamGeometry = new THREE.CylinderGeometry(0.22, 0.22, 1.0, 10, 1, true);

  private readonly ringPool: PooledRing[] = [];
  private readonly domePool: PooledDome[] = [];
  private readonly beamPool: PooledBeam[] = [];
  private readonly craters: ScorchCrater[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    // 1. Single InstancedMesh for ALL 512 sparks (additive blending -> RGB fade = alpha fade!)
    this.sparkMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkInstanced = new THREE.InstancedMesh(this.sparkGeometry, this.sparkMaterial, MAX_SPARKS);
    this.sparkInstanced.count = 0;
    this.sparkInstanced.frustumCulled = false;
    // Initialize instanceColor buffer once up front
    _tmpColor.setRGB(1, 1, 1);
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkInstanced.setColorAt(i, _tmpColor);
      this.sparks.push({
        px: 0,
        py: 0,
        pz: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        sx: 1,
        sy: 1,
        sz: 1,
        cr: 1,
        cg: 1,
        cb: 1,
        age: 0,
        maxAge: 0.3,
        gravity: 0,
      });
    }
    if (this.sparkInstanced.instanceColor) {
      this.sparkInstanced.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.sparkInstanced);

    // 2. Pre-allocated Shockwave Ring Pool
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.ringGeometry, material);
      mesh.visible = false;
      this.scene.add(mesh);
      this.ringPool.push({
        active: false,
        mesh,
        material,
        age: 0,
        maxAge: 0.3,
        initialScale: 0.5,
        maxScale: 4.5,
        initialOpacity: 0.85,
      });
    }

    // 3. Pre-allocated Flash Dome Pool
    for (let i = 0; i < DOME_POOL_SIZE; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.domeGeometry, material);
      mesh.visible = false;
      this.scene.add(mesh);
      this.domePool.push({
        active: false,
        mesh,
        material,
        age: 0,
        maxAge: 0.2,
        startScale: 0.3,
        endScale: 1.5,
        initialOpacity: 0.45,
      });
    }

    // 4. Pre-allocated Warp Beam Pool
    for (let i = 0; i < BEAM_POOL_SIZE; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.beamGeometry, material);
      mesh.visible = false;
      this.scene.add(mesh);
      this.beamPool.push({
        active: false,
        mesh,
        material,
        age: 0,
        maxAge: 0.25,
        baseRadiusScale: 0.5,
        initialOpacity: 0.7,
      });
    }
  }

  private emitSpark(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    cr: number,
    cg: number,
    cb: number,
    maxAge: number,
    gravity: number,
  ): void {
    let slot: SparkSlot;
    if (this.activeSparkCount < MAX_SPARKS) {
      slot = this.sparks[this.activeSparkCount++];
    } else {
      // Recycle slot 0 when at hard 512 cap (keeps frame budget strictly O(1))
      slot = this.sparks[0];
    }
    slot.px = px;
    slot.py = py;
    slot.pz = pz;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.rx = Math.random() * Math.PI * 2;
    slot.ry = Math.random() * Math.PI * 2;
    slot.sx = sx;
    slot.sy = sy;
    slot.sz = sz;
    slot.cr = cr;
    slot.cg = cg;
    slot.cb = cb;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.gravity = gravity;
  }

  private emitHexSpark(
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    colorHex: number,
    boost: number,
    maxAge: number,
    gravity: number,
  ): void {
    _tmpColor.setHex(colorHex);
    this.emitSpark(
      px,
      py,
      pz,
      vx,
      vy,
      vz,
      scale,
      scale,
      scale,
      _tmpColor.r * boost,
      _tmpColor.g * boost,
      _tmpColor.b * boost,
      maxAge,
      gravity,
    );
  }

  private acquireRing(): PooledRing {
    let oldest = this.ringPool[0];
    for (let i = 0; i < this.ringPool.length; i++) {
      const r = this.ringPool[i];
      if (!r.active) return r;
      if (r.age / r.maxAge > oldest.age / oldest.maxAge) oldest = r;
    }
    return oldest;
  }

  private emitGroundRing(
    x: number,
    y: number,
    z: number,
    cr: number,
    cg: number,
    cb: number,
    initialOpacity: number,
    initialScale: number,
    maxScale: number,
    maxAge: number,
  ): PooledRing {
    const r = this.acquireRing();
    r.active = true;
    r.age = 0;
    r.maxAge = maxAge;
    r.initialScale = initialScale;
    r.maxScale = maxScale;
    r.initialOpacity = initialOpacity;
    r.material.color.setRGB(cr, cg, cb);
    r.material.opacity = initialOpacity;
    r.mesh.rotation.set(-Math.PI / 2, 0, 0);
    r.mesh.position.set(x, y, z);
    r.mesh.scale.setScalar(initialScale);
    r.mesh.visible = true;
    return r;
  }

  private acquireDome(): PooledDome {
    let oldest = this.domePool[0];
    for (let i = 0; i < this.domePool.length; i++) {
      const d = this.domePool[i];
      if (!d.active) return d;
      if (d.age / d.maxAge > oldest.age / oldest.maxAge) oldest = d;
    }
    return oldest;
  }

  private emitDome(
    x: number,
    y: number,
    z: number,
    cr: number,
    cg: number,
    cb: number,
    initialOpacity: number,
    startScale: number,
    endScale: number,
    maxAge: number,
  ): void {
    const d = this.acquireDome();
    d.active = true;
    d.age = 0;
    d.maxAge = maxAge;
    d.startScale = startScale;
    d.endScale = endScale;
    d.initialOpacity = initialOpacity;
    d.material.color.setRGB(cr, cg, cb);
    d.material.opacity = initialOpacity;
    d.mesh.position.set(x, y, z);
    d.mesh.scale.setScalar(startScale);
    d.mesh.visible = true;
  }

  private acquireBeam(): PooledBeam {
    let oldest = this.beamPool[0];
    for (let i = 0; i < this.beamPool.length; i++) {
      const b = this.beamPool[i];
      if (!b.active) return b;
      if (b.age / b.maxAge > oldest.age / oldest.maxAge) oldest = b;
    }
    return oldest;
  }

  public spawnTrail(position: THREE.Vector3, colorHex: number, scaleMult = 1.0): void {
    const initialScale = (0.65 + Math.random() * 0.5) * scaleMult;
    this.emitHexSpark(
      position.x + (Math.random() - 0.5) * 0.22 * scaleMult,
      position.y + (Math.random() - 0.5) * 0.18 * scaleMult,
      position.z + (Math.random() - 0.5) * 0.22 * scaleMult,
      (Math.random() - 0.5) * 1.4,
      0.5 + Math.random() * 1.1,
      (Math.random() - 0.5) * 1.4,
      initialScale,
      colorHex,
      0.95,
      0.22 + Math.random() * 0.14,
      0,
    );
  }

  public spawnMuzzleFlash(
    position: THREE.Vector3,
    direction: THREE.Vector3,
    colorHex: number,
  ): void {
    for (let i = 0; i < 7; i++) {
      const spread = 3.2;
      const forwardBoost = 3 + Math.random() * 3.5;
      this.emitHexSpark(
        position.x,
        position.y,
        position.z,
        direction.x * forwardBoost + (Math.random() - 0.5) * spread,
        0.6 + Math.random() * 2.0,
        direction.z * forwardBoost + (Math.random() - 0.5) * spread,
        0.7 + Math.random() * 0.5,
        colorHex,
        1.1,
        0.18 + Math.random() * 0.12,
        5,
      );
    }
  }

  public spawnExplosion(position: THREE.Vector3, primaryColor: number, coreColor: number): void {
    for (let i = 0; i < 18; i++) {
      const isHotCore = i < 6;
      const angle = (Math.PI * 2 * i) / 18 + (Math.random() - 0.5) * 0.35;
      const speed = 3.5 + Math.random() * 7.5;
      this.emitHexSpark(
        position.x,
        position.y,
        position.z,
        Math.cos(angle) * speed,
        2.2 + Math.random() * 4.5,
        Math.sin(angle) * speed,
        isHotCore ? 1.15 : 0.75 + Math.random() * 0.65,
        isHotCore ? coreColor : primaryColor,
        1.15,
        0.3 + Math.random() * 0.25,
        14,
      );
    }

    _tmpColor.setHex(primaryColor);
    this.emitGroundRing(position.x, 0.08, position.z, _tmpColor.r, _tmpColor.g, _tmpColor.b, 0.85, 0.5, 4.8, 0.32);
  }

  public spawnFireExplosion(
    position: THREE.Vector3,
    tier: FireExplosionTier = 'normal',
    isEnemy = false,
  ): void {
    const cfg =
      tier === 'meteor'
        ? {
            sparks: 30,
            speedMin: 5.5,
            speedMax: 14.0,
            upMin: 4.0,
            upMax: 10.0,
            sparkScale: 1.1,
            domeStart: 0.5,
            domeEnd: 2.3,
            domeLife: 0.22,
            ringA: 9.8,
            ringB: 6.4,
            ringLife: 0.38,
            craterRadius: 5.2,
            craterLife: 3.2,
          }
        : tier === 'giant'
          ? {
              sparks: 26,
              speedMin: 4.8,
              speedMax: 11.5,
              upMin: 3.0,
              upMax: 7.5,
              sparkScale: 1.1,
              domeStart: 0.4,
              domeEnd: 2.0,
              domeLife: 0.2,
              ringA: 7.2,
              ringB: 4.8,
              ringLife: 0.34,
              craterRadius: 2.75,
              craterLife: 2.3,
            }
          : tier === 'barrage'
            ? {
                sparks: 14,
                speedMin: 4.0,
                speedMax: 8.8,
                upMin: 2.0,
                upMax: 4.8,
                sparkScale: 0.85,
                domeStart: 0.24,
                domeEnd: 1.2,
                domeLife: 0.16,
                ringA: 3.8,
                ringB: 0,
                ringLife: 0.24,
                craterRadius: 0,
                craterLife: 0,
              }
            : {
                sparks: 18,
                speedMin: 4.0,
                speedMax: 9.2,
                upMin: 2.2,
                upMax: 5.4,
                sparkScale: 0.95,
                domeStart: 0.28,
                domeEnd: 1.45,
                domeLife: 0.18,
                ringA: 4.8,
                ringB: 3.0,
                ringLife: 0.28,
                craterRadius: 0,
                craterLife: 0,
              };

    const hotR = 1.65, hotG = isEnemy ? 0.95 : 1.38, hotB = isEnemy ? 1.55 : 0.72;
    const midR = isEnemy ? 1.45 : 1.5, midG = isEnemy ? 0.22 : 0.54, midB = isEnemy ? 0.85 : 0.1;
    const rimR = isEnemy ? 1.1 : 1.25, rimG = isEnemy ? 0.12 : 0.2, rimB = isEnemy ? 0.45 : 0.04;

    this.emitDome(
      position.x,
      Math.max(0.45, position.y * 0.6),
      position.z,
      isEnemy ? 1.25 : 1.3,
      isEnemy ? 0.35 : 0.62,
      isEnemy ? 0.95 : 0.16,
      tier === 'meteor' ? 0.36 : 0.44,
      cfg.domeStart,
      cfg.domeEnd,
      cfg.domeLife,
    );

    this.emitGroundRing(position.x, 0.08, position.z, midR, midG, midB, 0.68, 0.45, cfg.ringA, cfg.ringLife);
    if (cfg.ringB > 0) {
      this.emitGroundRing(position.x, 0.11, position.z, hotR, hotG, hotB, 0.68, 0.45, cfg.ringB, cfg.ringLife * 0.76);
    }

    for (let i = 0; i < cfg.sparks; i++) {
      const ratio = i / cfg.sparks;
      const cr = ratio < 0.3 ? hotR : ratio < 0.72 ? midR : rimR;
      const cg = ratio < 0.3 ? hotG : ratio < 0.72 ? midG : rimG;
      const cb = ratio < 0.3 ? hotB : ratio < 0.72 ? midB : rimB;
      const s = (0.55 + Math.random() * 0.85) * cfg.sparkScale;
      const angle = (Math.PI * 2 * i) / cfg.sparks + (Math.random() - 0.5) * 0.4;
      const speed = cfg.speedMin + Math.random() * (cfg.speedMax - cfg.speedMin);
      this.emitSpark(
        position.x + (Math.random() - 0.5) * 0.35,
        Math.max(0.25, position.y + (Math.random() - 0.5) * 0.3),
        position.z + (Math.random() - 0.5) * 0.35,
        Math.cos(angle) * speed,
        cfg.upMin + Math.random() * (cfg.upMax - cfg.upMin),
        Math.sin(angle) * speed,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.28 + Math.random() * (tier === 'meteor' ? 0.5 : 0.32),
        tier === 'meteor' ? 18 : 15,
      );
    }

    if (cfg.craterRadius > 0) {
      const craterMat = createScorchCraterMaterial();
      const craterMesh = new THREE.Mesh(this.craterGeometry, craterMat);
      craterMesh.rotation.x = -Math.PI / 2;
      craterMesh.rotation.z = Math.random() * Math.PI * 2;
      craterMesh.position.set(position.x, 0.036, position.z);
      craterMesh.scale.setScalar(cfg.craterRadius);
      this.scene.add(craterMesh);
      this.craters.push({
        mesh: craterMesh,
        material: craterMat,
        age: 0,
        maxAge: cfg.craterLife,
      });
    }
  }

  public spawnBarrageFanFlare(
    origin: THREE.Vector3,
    baseAngle: number,
    spreadRad: number,
    isEnemy = false,
  ): void {
    for (let i = 0; i < 15; i++) {
      const frac = i / 14 - 0.5;
      const angle = baseAngle + frac * spreadRad * 2.2 + (Math.random() - 0.5) * 0.1;
      const even = i % 2 === 0;
      const cr = isEnemy ? (even ? 2.3 : 1.9) : even ? 2.4 : 2.1;
      const cg = isEnemy ? (even ? 0.45 : 0.18) : even ? 1.9 : 0.65;
      const cb = isEnemy ? (even ? 1.5 : 0.85) : even ? 0.55 : 0.08;
      const s = 0.65 + Math.random() * 0.45;
      const spd = 6.5 + Math.random() * 6.5;
      this.emitSpark(
        origin.x,
        origin.y,
        origin.z,
        Math.sin(angle) * spd,
        0.8 + Math.random() * 2.2,
        Math.cos(angle) * spd,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.18 + Math.random() * 0.14,
        6,
      );
    }
  }

  public spawnGiantFireballCastBurst(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    isEnemy = false,
  ): void {
    const rR = isEnemy ? 2.2 : 2.3, rG = isEnemy ? 0.3 : 0.85, rB = isEnemy ? 1.2 : 0.15;
    const ring = this.emitGroundRing(origin.x, origin.y, origin.z, rR, rG, rB, 0.9, 0.5, 4.8, 0.26);
    ring.mesh.lookAt(origin.x + dir.x, origin.y, origin.z + dir.z);

    for (let i = 0; i < 16; i++) {
      const hot = i < 6;
      const s = 0.85 + Math.random() * 0.65;
      const forward = 4 + Math.random() * 6;
      const spread = 4.8;
      this.emitSpark(
        origin.x,
        origin.y,
        origin.z,
        dir.x * forward + (Math.random() - 0.5) * spread,
        1.2 + Math.random() * 3.0,
        dir.z * forward + (Math.random() - 0.5) * spread,
        s,
        s,
        s,
        hot ? 2.4 : rR,
        hot ? 2.0 : rG,
        hot ? 0.9 : rB,
        0.24 + Math.random() * 0.18,
        8,
      );
    }
  }

  public spawnRisingEmber(
    x: number,
    y: number,
    z: number,
    spreadRadius: number,
    scaleMult = 1.0,
    upSpeed = 4.2,
  ): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.sqrt(Math.random()) * spreadRadius;
    const hot = Math.random() > 0.4;
    const s = (0.45 + Math.random() * 0.55) * scaleMult;
    this.emitSpark(
      x + Math.cos(angle) * dist,
      y,
      z + Math.sin(angle) * dist,
      -Math.sin(angle) * 1.4 + (Math.random() - 0.5) * 0.9,
      upSpeed * (0.7 + Math.random() * 0.6),
      Math.cos(angle) * 1.4 + (Math.random() - 0.5) * 0.9,
      s,
      s,
      s,
      hot ? 2.4 : 2.1,
      hot ? 1.75 : 0.55,
      hot ? 0.5 : 0.08,
      0.35 + Math.random() * 0.32,
      -0.6,
    );
  }

  public spawnVictorySparkle(x: number, y: number, z: number, accentHex: number): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = 0.35 + Math.random() * 1.15;
    const isGold = Math.random() > 0.45;
    const hex = isGold ? 0xfde047 : accentHex;
    const r = (((hex >> 16) & 0xff) / 255) * 2.1;
    const g = (((hex >> 8) & 0xff) / 255) * 2.1;
    const b = ((hex & 0xff) / 255) * 2.1;
    const s = 0.42 + Math.random() * 0.48;
    this.emitSpark(
      x + Math.cos(angle) * dist,
      y + Math.random() * 0.5,
      z + Math.sin(angle) * dist,
      -Math.sin(angle) * 0.9,
      1.6 + Math.random() * 1.7,
      Math.cos(angle) * 0.9,
      s,
      s,
      s,
      r,
      g,
      b,
      0.7 + Math.random() * 0.55,
      -0.35,
    );
  }

  public spawnFrostImpact(position: THREE.Vector3, isEnemy = false): void {
    const hotR = isEnemy ? 2.0 : 2.1, hotG = isEnemy ? 1.35 : 2.4, hotB = isEnemy ? 2.3 : 2.6;
    const midR = isEnemy ? 0.85 : 0.35, midG = isEnemy ? 0.85 : 1.65, midB = isEnemy ? 2.2 : 2.35;
    const deepR = isEnemy ? 0.55 : 0.08, deepG = isEnemy ? 0.25 : 0.85, deepB = isEnemy ? 1.6 : 1.9;

    this.emitDome(position.x, Math.max(0.45, position.y * 0.65), position.z, midR, midG, midB, 0.58, 0.24, 1.65, 0.2);
    this.emitGroundRing(position.x, 0.08, position.z, hotR, hotG, hotB, 0.9, 0.4, 4.4, 0.3);

    for (let i = 0; i < 20; i++) {
      const cr = i < 6 ? hotR : i < 14 ? midR : deepR;
      const cg = i < 6 ? hotG : i < 14 ? midG : deepG;
      const cb = i < 6 ? hotB : i < 14 ? midB : deepB;
      const s = 0.55 + Math.random() * 0.7;
      const angle = (Math.PI * 2 * i) / 20 + (Math.random() - 0.5) * 0.3;
      const speed = 3.8 + Math.random() * 7.2;
      this.emitSpark(
        position.x,
        position.y,
        position.z,
        Math.cos(angle) * speed,
        1.8 + Math.random() * 4.8,
        Math.sin(angle) * speed,
        s * 0.6,
        s * 1.45,
        s * 0.6,
        cr,
        cg,
        cb,
        0.26 + Math.random() * 0.24,
        14,
      );
    }
  }

  public spawnFrostCastBurst(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    isEnemy = false,
  ): void {
    for (let i = 0; i < 10; i++) {
      const even = i % 2 === 0;
      const cr = isEnemy ? (even ? 1.9 : 0.75) : even ? 2.0 : 0.32;
      const cg = isEnemy ? (even ? 1.2 : 0.7) : even ? 2.35 : 1.55;
      const cb = isEnemy ? (even ? 2.3 : 2.1) : even ? 2.55 : 2.25;
      const s = 0.5 + Math.random() * 0.45;
      const fwd = 4.0 + Math.random() * 4.5;
      this.emitSpark(
        origin.x,
        origin.y,
        origin.z,
        dir.x * fwd + (Math.random() - 0.5) * 3.0,
        0.6 + Math.random() * 1.8,
        dir.z * fwd + (Math.random() - 0.5) * 3.0,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.18 + Math.random() * 0.14,
        5,
      );
    }
  }

  public spawnIceArmorCastBurst(position: THREE.Vector3): void {
    this.emitGroundRing(position.x, 0.12, position.z, 0.55, 1.9, 2.4, 0.92, 0.55, 4.8, 0.36);

    for (let i = 0; i < 18; i++) {
      const a = (Math.PI * 2 * i) / 18;
      const even = i % 2 === 0;
      const s = 0.55 + Math.random() * 0.45;
      this.emitSpark(
        position.x + Math.cos(a) * 0.85,
        0.25,
        position.z + Math.sin(a) * 0.85,
        Math.cos(a) * 1.8,
        3.2 + Math.random() * 2.5,
        Math.sin(a) * 1.8,
        s,
        s,
        s,
        even ? 1.9 : 0.35,
        even ? 2.35 : 1.65,
        even ? 2.5 : 2.3,
        0.35 + Math.random() * 0.22,
        3,
      );
    }
  }

  public spawnFrostFlake(
    x: number,
    y: number,
    z: number,
    spreadRadius: number,
    scaleMult = 1.0,
    swirlSpeed = 2.4,
    downward = false,
  ): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.sqrt(Math.random()) * spreadRadius;
    const bright = Math.random() > 0.38;
    const s = (0.38 + Math.random() * 0.42) * scaleMult;
    this.emitSpark(
      x + Math.cos(angle) * dist,
      y,
      z + Math.sin(angle) * dist,
      -Math.sin(angle) * swirlSpeed + (Math.random() - 0.5) * 0.8,
      downward ? -(2.4 + Math.random() * 2.5) : 0.6 + Math.random() * 1.4,
      Math.cos(angle) * swirlSpeed + (Math.random() - 0.5) * 0.8,
      s,
      s,
      s,
      bright ? 1.85 : 0.38,
      bright ? 2.25 : 1.55,
      bright ? 2.5 : 2.25,
      0.32 + Math.random() * 0.3,
      downward ? 1.5 : 0.4,
    );
  }

  public spawnNecroBurst(
    position: THREE.Vector3,
    variant: 'coil' | 'heal' | 'summon_mage' | 'summon_warrior' | 'skeleton_death' | 'swarm_hit',
    isEnemy = false,
  ): void {
    const isWarrior = variant === 'summon_warrior';
    const isHeal = variant === 'heal';
    const isSummon = variant === 'summon_mage' || variant === 'summon_warrior';
    const isDeath = variant === 'skeleton_death';

    const hotR = isEnemy ? 2.2 : isWarrior ? 0.95 : isHeal ? 1.75 : 1.65;
    const hotG = isEnemy ? 1.0 : isWarrior ? 2.25 : isHeal ? 2.5 : 2.45;
    const hotB = isEnemy ? 2.4 : isWarrior ? 2.5 : isHeal ? 1.9 : 0.95;

    const midR = isEnemy ? 1.65 : isWarrior ? 0.25 : 0.18;
    const midG = isEnemy ? 0.25 : isWarrior ? 1.55 : 1.95;
    const midB = isEnemy ? 2.0 : isWarrior ? 2.2 : 0.72;

    this.emitGroundRing(
      position.x,
      0.09,
      position.z,
      midR,
      midG,
      midB,
      0.9,
      0.35,
      isSummon ? 5.2 : isDeath ? 4.4 : 4.0,
      isSummon ? 0.42 : 0.3,
    );

    if (variant === 'coil' || isSummon || isHeal) {
      this.emitDome(
        position.x,
        Math.max(0.55, position.y * 0.75),
        position.z,
        midR,
        midG,
        midB,
        0.52,
        0.22,
        isSummon ? 1.85 : 1.45,
        0.22,
      );
    }

    const count = isSummon ? 20 : isDeath ? 22 : 16;
    for (let i = 0; i < count; i++) {
      const isBone = (isDeath || isSummon) && i % 3 === 0;
      const cr = isBone ? 0.92 : i % 2 === 0 ? hotR : midR;
      const cg = isBone ? 0.95 : i % 2 === 0 ? hotG : midG;
      const cb = isBone ? 0.98 : i % 2 === 0 ? hotB : midB;
      const s = (isBone ? 0.75 : 0.55) + Math.random() * 0.55;
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const speed = (isSummon ? 1.8 : 3.2) + Math.random() * (isDeath ? 6.8 : 4.5);
      this.emitSpark(
        position.x + (Math.random() - 0.5) * 0.45,
        Math.max(0.2, position.y + (Math.random() - 0.5) * 0.35),
        position.z + (Math.random() - 0.5) * 0.45,
        Math.cos(angle) * speed,
        (isSummon || isHeal ? 3.4 : 2.2) + Math.random() * 4.2,
        Math.sin(angle) * speed,
        s * (isBone ? 0.5 : 1),
        s * (isBone ? 1.55 : 1),
        s * (isBone ? 0.5 : 1),
        cr,
        cg,
        cb,
        0.3 + Math.random() * 0.3,
        isBone ? 16 : isSummon || isHeal ? 2.5 : 8,
      );
    }
  }

  public spawnSoulWisp(
    x: number,
    y: number,
    z: number,
    spreadRadius: number,
    colorHex: number,
    scaleMult = 1.0,
  ): void {
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.sqrt(Math.random()) * spreadRadius;
    this.emitHexSpark(
      x + Math.cos(angle) * dist,
      y,
      z + Math.sin(angle) * dist,
      -Math.sin(angle) * 1.1 + (Math.random() - 0.5) * 0.7,
      1.5 + Math.random() * 1.8,
      Math.cos(angle) * 1.1 + (Math.random() - 0.5) * 0.7,
      (0.36 + Math.random() * 0.38) * scaleMult,
      colorHex,
      1.6,
      0.34 + Math.random() * 0.28,
      -0.4,
    );
  }

  public spawnFireballClash(position: THREE.Vector3): void {
    const colors = [0xffffff, 0xffd23f, 0xe879f9, 0x38bdf8];
    for (let i = 0; i < 20; i++) {
      const angle = (Math.PI * 2 * i) / 20 + (Math.random() - 0.5) * 0.25;
      const speed = 4.5 + Math.random() * 7.5;
      this.emitHexSpark(
        position.x,
        position.y,
        position.z,
        Math.cos(angle) * speed,
        (Math.random() - 0.2) * 5.5,
        Math.sin(angle) * speed,
        0.8 + Math.random() * 0.7,
        colors[i % colors.length],
        1.25,
        0.28 + Math.random() * 0.2,
        9,
      );
    }
    this.emitGroundRing(position.x, position.y, position.z, 1.35, 1.35, 1.35, 0.9, 0.45, 4.2, 0.26);
  }

  public spawnWoodDebris(position: THREE.Vector3, destroyed: boolean): void {
    const count = destroyed ? 24 : 12;
    const palette = destroyed
      ? [0x6b4423, 0x2f9451, 0x4d9c48, 0xff8c2b, 0x3b2618]
      : [0x6b4423, 0x2f9451, 0x4d9c48, 0xffa62b];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (destroyed ? 3.5 : 2.2) + Math.random() * (destroyed ? 6.5 : 4.0);
      this.emitHexSpark(
        position.x + (Math.random() - 0.5) * 0.7,
        0.9 + Math.random() * (destroyed ? 1.8 : 0.9),
        position.z + (Math.random() - 0.5) * 0.7,
        Math.cos(angle) * speed,
        (destroyed ? 3.5 : 2.0) + Math.random() * 4.2,
        Math.sin(angle) * speed,
        destroyed ? 1.0 + Math.random() * 0.8 : 0.7 + Math.random() * 0.5,
        palette[i % palette.length],
        0.9,
        destroyed ? 0.5 + Math.random() * 0.3 : 0.32 + Math.random() * 0.18,
        16,
      );
    }
  }

  public spawnRicochetSpark(position: THREE.Vector3): void {
    const cols: readonly [number, number, number][] = [
      [0.55, 2.25, 2.55],
      [2.5, 2.05, 0.55],
      [2.3, 2.4, 2.5],
    ];
    for (let i = 0; i < 16; i++) {
      const [cr, cg, cb] = cols[i % 3];
      const s = 0.65 + Math.random() * 0.55;
      const angle = (Math.PI * 2 * i) / 16 + (Math.random() - 0.5) * 0.25;
      const speed = 4.2 + Math.random() * 6.5;
      this.emitSpark(
        position.x,
        position.y,
        position.z,
        Math.cos(angle) * speed,
        1.4 + Math.random() * 3.2,
        Math.sin(angle) * speed,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.24 + Math.random() * 0.14,
        10,
      );
    }
    this.emitGroundRing(position.x, position.y, position.z, 2.35, 1.95, 0.55, 0.92, 0.35, 3.8, 0.26);
  }

  public spawnArcaneCollapseBurst(position: THREE.Vector3): void {
    this.emitDome(position.x, 0.75, position.z, 1.18, 0.36, 1.65, 0.34, 0.42, 2.15, 0.22);
    this.emitGroundRing(position.x, 0.08, position.z, 1.18, 0.36, 1.65, 0.68, 0.45, 9.2, 0.36);
    this.emitGroundRing(position.x, 0.11, position.z, 0.38, 1.32, 1.65, 0.68, 0.45, 6.2, 0.28);

    for (let i = 0; i < 24; i++) {
      const cr = i < 7 ? 1.42 : i < 16 ? 0.38 : 1.18;
      const cg = i < 7 ? 1.5 : i < 16 ? 1.32 : 0.36;
      const cb = i < 7 ? 1.68 : 1.65;
      const s = 0.5 + Math.random() * 0.6;
      const angle = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.3;
      const speed = 5.0 + Math.random() * 9.5;
      this.emitSpark(
        position.x,
        0.85,
        position.z,
        Math.cos(angle) * speed,
        2.2 + Math.random() * 5.8,
        Math.sin(angle) * speed,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.28 + Math.random() * 0.28,
        12,
      );
    }
  }

  public spawnArcaneStreak(
    x: number,
    y: number,
    z: number,
    colorHex: number,
    pullCenterX?: number,
    pullCenterZ?: number,
    scaleMult = 0.85,
  ): void {
    let vx = (Math.random() - 0.5) * 1.4;
    let vz = (Math.random() - 0.5) * 1.4;
    if (pullCenterX !== undefined && pullCenterZ !== undefined) {
      const dx = pullCenterX - x;
      const dz = pullCenterZ - z;
      const d = Math.hypot(dx, dz) || 1;
      const spd = 7.5 + Math.random() * 4.5;
      vx = (dx / d) * spd - (dz / d) * 3.2;
      vz = (dz / d) * spd + (dx / d) * 3.2;
    }
    this.emitHexSpark(
      x,
      y,
      z,
      vx,
      0.5 + Math.random() * 1.2,
      vz,
      (0.35 + Math.random() * 0.35) * scaleMult,
      colorHex,
      1.65,
      0.28 + Math.random() * 0.2,
      0,
    );
  }

  public spawnBlinkWarp(startPos: THREE.Vector3, endPos: THREE.Vector3): void {
    this.spawnConnectingBeam(
      startPos.x,
      0.95,
      startPos.z,
      endPos.x,
      0.95,
      endPos.z,
      0.28,
      0.88,
      1.18,
      0.42,
      0.22,
      0.52,
    );
    this.spawnConnectingBeam(
      startPos.x,
      0.08,
      startPos.z,
      startPos.x,
      1.9,
      startPos.z,
      1.08,
      0.9,
      0.44,
      0.52,
      0.2,
      0.42,
    );

    this.emitGroundRing(startPos.x, 0.09, startPos.z, 0.28, 0.88, 1.18, 0.62, 0.42, 3.0, 0.26);
    this.emitGroundRing(endPos.x, 0.09, endPos.z, 1.08, 0.9, 0.44, 0.62, 0.42, 3.6, 0.26);

    for (let i = 0; i < 8; i++) {
      const frac = i / 7;
      const even = i % 2 === 0;
      const s = 0.36 + Math.random() * 0.28;
      this.emitSpark(
        THREE.MathUtils.lerp(startPos.x, endPos.x, frac) + (Math.random() - 0.5) * 0.45,
        0.55 + Math.random() * 0.95,
        THREE.MathUtils.lerp(startPos.z, endPos.z, frac) + (Math.random() - 0.5) * 0.45,
        (Math.random() - 0.5) * 1.2,
        0.6 + Math.random() * 1.0,
        (Math.random() - 0.5) * 1.2,
        s,
        s,
        s,
        even ? 0.28 : 1.08,
        even ? 0.88 : 0.9,
        even ? 1.18 : 0.44,
        0.22 + Math.random() * 0.14,
        0,
      );
    }
  }

  public spawnSwapTether(posA: THREE.Vector3, posB: THREE.Vector3): void {
    this.spawnConnectingBeam(posA.x, 1.05, posA.z, posB.x, 1.05, posB.z, 0.35, 2.25, 1.45, 1.35, 0.38, 0.78);
    this.spawnConnectingBeam(posA.x, 0.05, posA.z, posA.x, 2.8, posA.z, 2.45, 2.05, 0.65, 1.9, 0.34, 0.78);
    this.spawnConnectingBeam(posB.x, 0.05, posB.z, posB.x, 2.8, posB.z, 2.45, 2.05, 0.65, 1.9, 0.34, 0.78);

    this.emitGroundRing(posA.x, 0.09, posA.z, 0.35, 2.25, 1.45, 0.92, 0.5, 5.4, 0.38);
    this.emitGroundRing(posB.x, 0.09, posB.z, 0.35, 2.25, 1.45, 0.92, 0.5, 5.4, 0.38);

    for (let i = 0; i < 18; i++) {
      const frac = i / 17;
      this.spawnArcaneStreak(
        THREE.MathUtils.lerp(posA.x, posB.x, frac) + (Math.random() - 0.5) * 0.7,
        0.6 + Math.sin(frac * Math.PI * 3) * 0.45 + Math.random() * 0.5,
        THREE.MathUtils.lerp(posA.z, posB.z, frac) + (Math.random() - 0.5) * 0.7,
        i % 2 === 0 ? 0x34d399 : 0xfde047,
        undefined,
        undefined,
        1.05,
      );
    }
  }

  public spawnReflectParryBurst(position: THREE.Vector3, reflectDir: THREE.Vector3): void {
    const py = Math.max(0.9, position.y);
    const vRing = this.emitGroundRing(position.x, py, position.z, 2.5, 2.1, 0.7, 0.95, 0.5, 6.2, 0.34);
    vRing.mesh.lookAt(position.x + reflectDir.x, py, position.z + reflectDir.z);

    this.emitGroundRing(position.x, 0.1, position.z, 1.95, 0.65, 2.55, 0.9, 0.5, 6.5, 0.38);

    const cols: readonly [number, number, number][] = [
      [2.5, 2.1, 0.7],
      [1.95, 0.65, 2.55],
      [0.5, 2.25, 2.55],
    ];
    for (let i = 0; i < 24; i++) {
      const [cr, cg, cb] = cols[i % 3];
      const s = 0.65 + Math.random() * 0.65;
      const angle = (Math.PI * 2 * i) / 24 + (Math.random() - 0.5) * 0.2;
      const speed = 5.0 + Math.random() * 8.5;
      this.emitSpark(
        position.x,
        Math.max(0.85, position.y),
        position.z,
        Math.cos(angle) * speed + reflectDir.x * 3.0,
        1.8 + Math.random() * 4.5,
        Math.sin(angle) * speed + reflectDir.z * 3.0,
        s,
        s,
        s,
        cr,
        cg,
        cb,
        0.28 + Math.random() * 0.2,
        10,
      );
    }
  }

  private spawnConnectingBeam(
    fx: number,
    fy: number,
    fz: number,
    tx: number,
    ty: number,
    tz: number,
    cr: number,
    cg: number,
    cb: number,
    radiusScale: number,
    maxAge: number,
    initialOpacity = 0.78,
  ): void {
    _tmpVecA.set(tx - fx, ty - fy, tz - fz);
    const len = _tmpVecA.length();
    if (len < 0.05) return;

    const b = this.acquireBeam();
    b.active = true;
    b.age = 0;
    b.maxAge = maxAge;
    b.baseRadiusScale = radiusScale;
    b.initialOpacity = initialOpacity;
    b.material.color.setRGB(cr, cg, cb);
    b.material.opacity = initialOpacity;
    b.mesh.position.set(fx + _tmpVecA.x * 0.5, fy + _tmpVecA.y * 0.5, fz + _tmpVecA.z * 0.5);
    _tmpVecB.copy(_tmpVecA).divideScalar(len);
    b.mesh.quaternion.setFromUnitVectors(_upAxis, _tmpVecB);
    b.mesh.scale.set(radiusScale, len, radiusScale);
    b.mesh.visible = true;
  }

  public spawnZoneBurn(position: THREE.Vector3): void {
    this.emitHexSpark(
      position.x + (Math.random() - 0.5) * 0.9,
      0.2 + Math.random() * 0.5,
      position.z + (Math.random() - 0.5) * 0.9,
      (Math.random() - 0.5) * 0.8,
      2.6 + Math.random() * 1.6,
      (Math.random() - 0.5) * 0.8,
      0.65 + Math.random() * 0.45,
      0xff3b30,
      1.15,
      0.35 + Math.random() * 0.2,
      0,
    );
  }

  public update(dt: number): void {
    // 1. Compact & update InstancedMesh sparks in 1 tight zero-GC pass
    let i = 0;
    while (i < this.activeSparkCount) {
      const p = this.sparks[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        const lastIdx = --this.activeSparkCount;
        if (i < lastIdx) {
          // Swap dead slot with last active slot (zero allocation!)
          const tmp = this.sparks[i];
          this.sparks[i] = this.sparks[lastIdx];
          this.sparks[lastIdx] = tmp;
        }
        continue;
      }

      const t = p.age / p.maxAge;
      p.vy -= p.gravity * dt;
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.pz += p.vz * dt;
      if (p.py < 0.06) {
        p.py = 0.06;
        p.vy *= -0.3;
      }
      p.rx += dt * 7;
      p.ry += dt * 5;

      const shrink = Math.max(0.02, 1 - t * 0.85);
      _dummy.position.set(p.px, p.py, p.pz);
      _dummy.rotation.set(p.rx, p.ry, 0);
      _dummy.scale.set(p.sx * shrink, p.sy * shrink, p.sz * shrink);
      _dummy.updateMatrix();
      this.sparkInstanced.setMatrixAt(i, _dummy.matrix);

      const fade = 1 - t;
      _tmpColor.setRGB(p.cr * fade, p.cg * fade, p.cb * fade);
      this.sparkInstanced.setColorAt(i, _tmpColor);
      i++;
    }

    this.sparkInstanced.count = this.activeSparkCount;
    if (this.activeSparkCount > 0) {
      this.sparkInstanced.instanceMatrix.needsUpdate = true;
      if (this.sparkInstanced.instanceColor) {
        this.sparkInstanced.instanceColor.needsUpdate = true;
      }
    }

    // 2. Pooled Shockwave Rings
    for (let k = 0; k < this.ringPool.length; k++) {
      const r = this.ringPool[k];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.maxAge;
      const eased = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(r.initialScale + eased * r.maxScale);
      r.material.opacity = (1 - t) * r.initialOpacity;
    }

    // 3. Pooled Flash Domes
    for (let k = 0; k < this.domePool.length; k++) {
      const d = this.domePool[k];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        d.mesh.visible = false;
        continue;
      }
      const t = d.age / d.maxAge;
      const eased = 1 - Math.pow(1 - t, 3);
      d.mesh.scale.setScalar(THREE.MathUtils.lerp(d.startScale, d.endScale, eased));
      d.material.opacity = Math.pow(1 - t, 1.5) * d.initialOpacity;
    }

    // 4. Pooled Warp Beams
    for (let k = 0; k < this.beamPool.length; k++) {
      const b = this.beamPool[k];
      if (!b.active) continue;
      b.age += dt;
      if (b.age >= b.maxAge) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const t = b.age / b.maxAge;
      const rScale = Math.max(0.05, b.baseRadiusScale * (1 - t * 0.72));
      b.mesh.scale.x = rScale;
      b.mesh.scale.z = rScale;
      b.material.opacity = (1 - t) * b.initialOpacity;
    }

    // 5. Cooling Scorch Craters
    for (let k = this.craters.length - 1; k >= 0; k--) {
      const c = this.craters[k];
      c.age += dt;
      if (c.age >= c.maxAge) {
        this.scene.remove(c.mesh);
        c.material.dispose();
        this.craters.splice(k, 1);
        continue;
      }
      c.material.uniforms.uAge.value = c.age / c.maxAge;
    }
  }

  public dispose(): void {
    this.scene.remove(this.sparkInstanced);
    this.sparkMaterial.dispose();
    for (const r of this.ringPool) {
      this.scene.remove(r.mesh);
      r.material.dispose();
    }
    for (const d of this.domePool) {
      this.scene.remove(d.mesh);
      d.material.dispose();
    }
    for (const b of this.beamPool) {
      this.scene.remove(b.mesh);
      b.material.dispose();
    }
    for (const c of this.craters) {
      this.scene.remove(c.mesh);
      c.material.dispose();
    }
    this.activeSparkCount = 0;
    this.ringPool.length = 0;
    this.domePool.length = 0;
    this.beamPool.length = 0;
    this.craters.length = 0;
    this.sparkGeometry.dispose();
    this.ringGeometry.dispose();
    this.domeGeometry.dispose();
    this.craterGeometry.dispose();
    this.beamGeometry.dispose();
  }
}
