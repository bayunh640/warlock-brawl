import * as THREE from 'three';
import { SoundManager } from '../audio/SoundManager.ts';
import { COMBAT, MAP5_ARCANE, PHYSICS, type ProjectileKind } from '../config/constants.ts';
import { CONSUMABLE_CATALOG, ECONOMY } from '../config/economy.ts';
import type { CombatEvent, MatchSimulation } from '../core/MatchSimulation.ts';
import { ParticleSystem } from '../effects/ParticleSystem.ts';
import { ArcaneCollapseField } from '../entities/ArcaneCollapse.ts';
import { BlizzardZone } from '../entities/BlizzardZone.ts';
import { CryptSwarmWave } from '../entities/CryptSwarm.ts';
import { Fireball } from '../entities/Fireball.ts';
import { MeteorStrike } from '../entities/MeteorStrike.ts';
import { SkeletonMage } from '../entities/SkeletonMage.ts';
import { SoulHealOrb } from '../entities/SoulHealOrb.ts';
import { Wizard, type WizardModelStyle } from '../entities/Wizard.ts';
import { disposeObject } from './disposeObject.ts';
import { ShrinkZoneView } from './ShrinkZoneView.ts';

export interface CombatViewTickFeedback {
  hitstopSec: number;
  cameraShake: number;
  toasts: string[];
}

const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();

/**
 * Three.js visual presentation & audio/particle consumer for headless MatchSimulation.
 * Enforces zero dynamic PointLights (fixed 4-light pool) and zero per-frame allocations in updateVisuals().
 */
export class CombatView {
  private readonly scene: THREE.Scene;
  private readonly particles: ParticleSystem;
  private readonly sound: SoundManager;
  public readonly shrinkView = new ShrinkZoneView();
  private readonly spellLightPool: THREE.PointLight[] = [];

  private readonly wizards = new Map<string, Wizard>();
  private readonly fireballs = new Map<string, Fireball>();
  private readonly collapses = new Map<string, ArcaneCollapseField>();
  private readonly fadingCollapses: ArcaneCollapseField[] = [];
  private readonly blizzards = new Map<string, BlizzardZone>();
  private readonly meteors = new Map<string, MeteorStrike>();
  private readonly fadingMeteors: MeteorStrike[] = [];
  private readonly skeletons = new Map<string, SkeletonMage>();
  private readonly cryptSwarms = new Map<string, CryptSwarmWave>();
  private readonly healOrbs = new Map<string, SoulHealOrb>();
  private readonly mirrorClones = new Map<
    string,
    {
      root: THREE.Group;
      ring: THREE.Mesh;
      bodyMat: THREE.MeshBasicMaterial;
      ringMat: THREE.MeshBasicMaterial;
      age: number;
    }
  >();

  private readonly activeIds = new Set<string>();
  private playerId = 'player';
  private emberTimer = 0;

  constructor(
    scene: THREE.Scene,
    particles: ParticleSystem,
    sound: SoundManager,
    wizards: Wizard[],
    playerId = 'player',
  ) {
    this.scene = scene;
    this.particles = particles;
    this.sound = sound;
    this.playerId = playerId;

    this.scene.add(this.shrinkView.root);

    // Keep NUM_POINT_LIGHTS fixed when spells enter or leave the scene.
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 12, 1.5);
      light.castShadow = false;
      this.scene.add(light);
      this.spellLightPool.push(light);
    }

    for (const w of wizards) {
      this.wizards.set(w.id, w);
      this.scene.add(w.root);
    }
  }

  public setCharacterStyle(style: WizardModelStyle, gltfUrl: string): void {
    for (const w of this.wizards.values()) {
      w.setModelStyle(style, gltfUrl);
    }
  }

  public replaceWizards(wizards: Wizard[], playerId = 'player'): void {
    for (const oldW of this.wizards.values()) {
      oldW.dispose();
    }
    this.wizards.clear();
    this.playerId = playerId;
    for (const w of wizards) {
      this.wizards.set(w.id, w);
      this.scene.add(w.root);
    }
  }

  public resetShrinkView(radius: number): void {
    this.emberTimer = 0;
    this.shrinkView.sync(radius, 0);
  }

  public clearDynamicEntities(): void {
    for (const fb of this.fireballs.values()) {
      this.scene.remove(fb.root);
      fb.dispose();
    }
    this.fireballs.clear();

    for (const ac of this.collapses.values()) {
      this.scene.remove(ac.root);
      ac.dispose();
    }
    this.collapses.clear();

    for (const ac of this.fadingCollapses) {
      this.scene.remove(ac.root);
      ac.dispose();
    }
    this.fadingCollapses.length = 0;

    for (const bz of this.blizzards.values()) {
      this.scene.remove(bz.root);
      bz.dispose();
    }
    this.blizzards.clear();

    for (const m of this.meteors.values()) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.meteors.clear();

    for (const m of this.fadingMeteors) {
      this.scene.remove(m.root);
      m.dispose();
    }
    this.fadingMeteors.length = 0;

    for (const sk of this.skeletons.values()) {
      this.scene.remove(sk.root);
      sk.dispose();
    }
    this.skeletons.clear();

    for (const sw of this.cryptSwarms.values()) {
      this.scene.remove(sw.root);
      sw.dispose();
    }
    this.cryptSwarms.clear();

    for (const orb of this.healOrbs.values()) {
      this.scene.remove(orb.root);
      orb.dispose();
    }
    this.healOrbs.clear();

    for (const mc of this.mirrorClones.values()) {
      this.disposeMirrorCloneVisual(mc);
    }
    this.mirrorClones.clear();
  }

  private createMirrorCloneVisual(
    x: number,
    z: number,
    facingAngle: number,
    isEnemy: boolean,
  ): {
    root: THREE.Group;
    ring: THREE.Mesh;
    bodyMat: THREE.MeshBasicMaterial;
    ringMat: THREE.MeshBasicMaterial;
    age: number;
  } {
    const root = new THREE.Group();
    root.position.set(x, 0, z);
    root.rotation.y = facingAngle;

    const accent = isEnemy ? 0xe879f9 : 0x38bdf8;
    const bodyMat = new THREE.MeshBasicMaterial({
      color: accent,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const robe = new THREE.Mesh(new THREE.ConeGeometry(0.46, 1.32, 10), bodyMat);
    robe.position.y = 0.68;
    root.add(robe);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 10), bodyMat);
    head.position.y = 1.46;
    root.add(head);

    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.58, 10), bodyMat);
    hat.position.y = 1.88;
    root.add(hat);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.74, 24), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    root.add(ring);

    this.scene.add(root);
    return { root, ring, bodyMat, ringMat, age: 0 };
  }

  private disposeMirrorCloneVisual(mc: {
    root: THREE.Group;
    ring: THREE.Mesh;
    bodyMat: THREE.MeshBasicMaterial;
    ringMat: THREE.MeshBasicMaterial;
  }): void {
    this.scene.remove(mc.root);
    mc.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    mc.bodyMat.dispose();
    mc.ringMat.dispose();
  }

  /**
   * Synchronizes Three.js entities with the latest fixed-tick MatchSimulation state
   * and triggers particle/sound/camera/toast feedback for all emitted CombatEvents.
   */
  public syncFromSimulation(
    sim: MatchSimulation,
    events: CombatEvent[],
    dt: number,
  ): CombatViewTickFeedback {
    const feedback: CombatViewTickFeedback = {
      hitstopSec: 0,
      cameraShake: 0,
      toasts: [],
    };

    // 1. Sync Wizards
    for (const simW of sim.wizards) {
      const visW = this.wizards.get(simW.id);
      if (visW) {
        visW.syncFromSimState(simW);
      }
    }

    // Ambient embers are cosmetic. They must never consume the simulation RNG.
    this.emberTimer += dt;
    if (this.emberTimer >= 0.12 && !sim.roundSettled) {
      this.emberTimer = 0;
      const safe = sim.shrinkSim.currentRadius;
      const angle = Math.random() * Math.PI * 2;
      const r = safe + Math.random() * (PHYSICS.ARENA_RADIUS - safe);
      this.particles.spawnZoneBurn(_tmpVecA.set(Math.cos(angle) * r, 0, Math.sin(angle) * r));
    }

    // 2. Sync Projectiles
    this.activeIds.clear();
    for (const sp of sim.projectiles) {
      this.activeIds.add(sp.id);
      let vis = this.fireballs.get(sp.id);
      if (!vis) {
        _tmpVecA.set(sp.position.x, COMBAT.FIREBALL_SPAWN_HEIGHT, sp.position.z);
        _tmpVecB.set(sp.direction.x, 0, sp.direction.z);
        vis = new Fireball({
          id: sp.id,
          ownerId: sp.ownerId,
          friendlyOwnerId: sp.friendlyOwnerId ?? undefined,
          volleyId: sp.volleyId,
          kind: sp.kind,
          origin: _tmpVecA,
          direction: _tmpVecB,
          isEnemy: sp.isEnemy,
          damageOverride: sp.damage,
          speedOverride: sp.speed,
        });
        this.fireballs.set(sp.id, vis);
        this.scene.add(vis.root);
      }
      vis.prevPosition.set(sp.prevPosition.x, COMBAT.FIREBALL_SPAWN_HEIGHT, sp.prevPosition.z);
      vis.position.set(sp.position.x, COMBAT.FIREBALL_SPAWN_HEIGHT, sp.position.z);
      vis.direction.set(sp.direction.x, 0, sp.direction.z);
      vis.speed = sp.speed;
      vis.age = sp.age;
      vis.traveledDistance = sp.traveledDistance;
      vis.bounceCount = sp.bounceCount;
      vis.damage = sp.damage;
      vis.deathCoilRedirected = sp.deathCoilRedirected;
      vis.alive = sp.alive;
    }
    for (const [id, vis] of this.fireballs) {
      if (!this.activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.fireballs.delete(id);
      }
    }

    // 3. Sync Arcane Collapses (keep impacted shockwaves fading for 0.44s)
    this.activeIds.clear();
    for (const sc of sim.collapses) {
      this.activeIds.add(sc.id);
      let vis = this.collapses.get(sc.id);
      if (!vis) {
        vis = new ArcaneCollapseField(sc.id, sc.ownerId, sc.x, sc.z);
        this.collapses.set(sc.id, vis);
        this.scene.add(vis.root);
      }
      vis.age = sc.age;
      vis.impacted = sc.impacted;
      vis.alive = sc.alive;
    }
    for (const [id, vis] of this.collapses) {
      if (!this.activeIds.has(id)) {
        this.collapses.delete(id);
        if (!vis.impacted) {
          vis.impacted = true;
          vis.age = vis.pullDuration + vis.detonateDelay;
          vis.alive = true;
          this.fadingCollapses.push(vis);
        } else {
          this.scene.remove(vis.root);
          vis.dispose();
        }
      }
    }
    for (let i = this.fadingCollapses.length - 1; i >= 0; i--) {
      const ac = this.fadingCollapses[i];
      ac.step(dt);
      if (!ac.alive) {
        this.scene.remove(ac.root);
        ac.dispose();
        this.fadingCollapses.splice(i, 1);
      }
    }

    // 4. Sync Meteors (keep impacted shockwaves fading for 0.55s)
    this.activeIds.clear();
    for (const sm of sim.meteors) {
      this.activeIds.add(sm.id);
      let vis = this.meteors.get(sm.id);
      if (!vis) {
        vis = new MeteorStrike(sm.id, sm.ownerId, sm.x, sm.z);
        this.meteors.set(sm.id, vis);
        this.scene.add(vis.root);
      }
      vis.age = sm.age;
      vis.impacted = sm.impacted;
      vis.alive = sm.alive;
    }
    for (const [id, vis] of this.meteors) {
      if (!this.activeIds.has(id)) {
        this.meteors.delete(id);
        if (!vis.impacted) {
          vis.impacted = true;
          vis.age = vis.delaySec;
          vis.alive = true;
          this.fadingMeteors.push(vis);
        } else {
          this.scene.remove(vis.root);
          vis.dispose();
        }
      }
    }
    for (let i = this.fadingMeteors.length - 1; i >= 0; i--) {
      const m = this.fadingMeteors[i];
      m.step(dt);
      if (!m.alive) {
        this.scene.remove(m.root);
        m.dispose();
        this.fadingMeteors.splice(i, 1);
      }
    }

    // 5. Sync Blizzards
    this.activeIds.clear();
    for (const sb of sim.blizzards) {
      this.activeIds.add(sb.id);
      let vis = this.blizzards.get(sb.id);
      if (!vis) {
        vis = new BlizzardZone(sb.id, sb.ownerId, sb.x, sb.z);
        this.blizzards.set(sb.id, vis);
        this.scene.add(vis.root);
      }
      vis.age = sb.age;
      vis.active = sb.active;
      vis.alive = sb.alive;
    }
    for (const [id, vis] of this.blizzards) {
      if (!this.activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.blizzards.delete(id);
      }
    }

    // 6. Sync Skeletons
    this.activeIds.clear();
    for (const ss of sim.skeletons) {
      this.activeIds.add(ss.id);
      let vis = this.skeletons.get(ss.id);
      if (!vis) {
        vis = new SkeletonMage(ss.id, ss.summonerId, ss.isEnemy, ss.x, ss.z, ss.facingAngle, ss.role);
        vis.maxHp = ss.maxHp;
        vis.hp = ss.hp;
        vis.duration = ss.duration;
        this.skeletons.set(ss.id, vis);
        this.scene.add(vis.root);
      }
      vis.syncFromSim(
        ss.x,
        ss.z,
        ss.facingAngle,
        ss.hp,
        ss.maxHp,
        ss.age,
        ss.duration,
        ss.fireTimer,
        ss.hitFlashSignal,
      );
    }
    for (const [id, vis] of this.skeletons) {
      if (!this.activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.skeletons.delete(id);
      }
    }

    // 7. Sync Crypt Swarms
    this.activeIds.clear();
    for (const ssw of sim.cryptSwarms) {
      this.activeIds.add(ssw.id);
      let vis = this.cryptSwarms.get(ssw.id);
      if (!vis) {
        _tmpVecA.set(ssw.dirX, 0, ssw.dirZ);
        vis = new CryptSwarmWave(ssw.id, ssw.ownerId, ssw.isEnemy, ssw.originX, ssw.originZ, _tmpVecA);
        vis.speed = ssw.speed;
        vis.damage = ssw.damage;
        this.cryptSwarms.set(ssw.id, vis);
        this.scene.add(vis.root);
      }
      vis.traveled = ssw.traveled;
      vis.alive = ssw.alive;
    }
    for (const [id, vis] of this.cryptSwarms) {
      if (!this.activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.cryptSwarms.delete(id);
      }
    }

    // 8. Sync Returning Death Coil Soul Heal Orbs
    this.activeIds.clear();
    for (const so of sim.healOrbs) {
      this.activeIds.add(so.id);
      let vis = this.healOrbs.get(so.id);
      if (!vis) {
        vis = new SoulHealOrb(so.id, so.targetWizardId, so.healAmount, so.x, so.z);
        this.healOrbs.set(so.id, vis);
        this.scene.add(vis.root);
      }
      vis.prevPosition.set(so.prevX, 1.15, so.prevZ);
      vis.position.set(so.x, 1.15, so.z);
      vis.age = so.age;
      vis.alive = so.alive;
    }
    for (const [id, vis] of this.healOrbs) {
      if (!this.activeIds.has(id)) {
        this.scene.remove(vis.root);
        vis.dispose();
        this.healOrbs.delete(id);
      }
    }

    // 8b. Sync Holographic Mirror Clones
    this.activeIds.clear();
    for (const smc of sim.mirrorClones) {
      if (!smc.alive) continue;
      this.activeIds.add(smc.id);
      let vis = this.mirrorClones.get(smc.id);
      if (!vis) {
        vis = this.createMirrorCloneVisual(smc.x, smc.z, smc.facingAngle, smc.isEnemy);
        this.mirrorClones.set(smc.id, vis);
      }
      vis.root.position.set(smc.x, 0, smc.z);
      vis.root.rotation.y = smc.facingAngle;
      vis.age = smc.age;
    }
    for (const [id, vis] of this.mirrorClones) {
      if (!this.activeIds.has(id)) {
        this.disposeMirrorCloneVisual(vis);
        this.mirrorClones.delete(id);
      }
    }

    // 9. Consume CombatEvents -> VFX, SFX, hitstop, camera shake & toasts
    for (const ev of events) {
      this.consumeEvent(ev, feedback);
    }

    return feedback;
  }

  private consumeEvent(ev: CombatEvent, fb: CombatViewTickFeedback): void {
    switch (ev.type) {
      case 'shrink_warning': {
        this.sound.playShrinkWarning();
        fb.toasts.push(
          ev.nextRadius > 0.2
            ? `⚠️ 3 秒后第 ${ev.nextStage} 次缩圈！安全区即将收缩至 R=${ev.nextRadius.toFixed(1)}，请向圈内靠拢！`
            : `⚠️ 3 秒后开启最终持续缩圈！安全区将持续收缩至中心！`,
        );
        break;
      }

      case 'shrink_stage': {
        if (ev.continuousMode) {
          fb.toasts.push(
            ev.manual
              ? `持续缩圈推进 → 半径 R=${ev.currentRadius.toFixed(1)}（岩浆伤害 ${ev.dps.toFixed(1)}/s）`
              : '第 5 次缩圈开启！圆形安全区持续缓慢收缩至 0，岩浆伤害每秒 +1！',
          );
        } else {
          fb.toasts.push(
            `第 ${ev.stage} 次缩圈！圆形安全区 → R=${ev.targetRadius.toFixed(1)}，岩浆伤害：${ev.dps}/s`,
          );
        }
        break;
      }

      case 'cast': {
        const w = this.wizards.get(ev.wizardId);
        if (w && ev.animStyle !== 'none') {
          w.triggerCastFeedback(ev.animStyle);
        }
        const pan = SoundManager.panFromWorldX(ev.x);
        const gainScale = ev.isEnemy ? 0.72 : 1.0;
        switch (ev.skillId) {
          case 'fireball':
            this.sound.playCast('fireball', pan, gainScale);
            break;
          case 'barrage':
            this.sound.playCast('barrage_extra', pan, gainScale);
            break;
          case 'giant_fireball':
            this.sound.playCast('giant_fireball', pan, gainScale);
            break;
          case 'ricochet':
            this.sound.playCast('ricochet', pan, gainScale);
            break;
          case 'reflect':
            this.sound.playShieldActivate(pan);
            break;
          case 'blink':
            this.sound.playBlink(pan);
            break;
          case 'swap':
            this.sound.playCast('swap_orb', pan, gainScale);
            break;
          case 'arcane_collapse':
            this.sound.playCast('blackhole_orb', pan, gainScale);
            break;
          case 'homing':
            this.sound.playCast('homing_bolt', pan, gainScale);
            break;
          case 'meteor':
            this.sound.playMeteorCast(pan);
            break;
          case 'death_coil':
            this.sound.playCast('death_coil', pan, gainScale);
            break;
          case 'ice_bolt':
          case 'blizzard':
            this.sound.playCast('ice_bolt', pan, gainScale);
            break;
          case 'ice_armor':
            this.sound.playIceArmor(pan);
            break;
          case 'raise_skeleton':
            this.sound.playSummonSkeleton(pan);
            break;
          case 'crypt_swarm':
            this.sound.playCryptSwarm(pan);
            break;
        }
        break;
      }

      case 'projectile_spawn': {
        const vis = this.fireballs.get(ev.projectileId);
        _tmpVecA.set(ev.x, ev.fromSkeleton ? 1.05 : COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        _tmpVecB.set(ev.dirX, 0, ev.dirZ);
        this.particles.spawnMuzzleFlash(_tmpVecA, _tmpVecB, vis?.primaryColor ?? 0xf97316);
        if (ev.fromSkeleton) {
          this.sound.playCast(ev.kind, SoundManager.panFromWorldX(ev.x), 0.58);
        }
        break;
      }

      case 'barrage_fan': {
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        this.particles.spawnBarrageFanFlare(_tmpVecA, ev.baseAngle, ev.maxSpreadRad, ev.isEnemy);
        break;
      }

      case 'giant_fireball_cast': {
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        _tmpVecB.set(ev.dirX, 0, ev.dirZ);
        this.particles.spawnGiantFireballCastBurst(_tmpVecA, _tmpVecB, ev.isEnemy);
        break;
      }

      case 'frost_cast': {
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        _tmpVecB.set(ev.dirX, 0, ev.dirZ);
        this.particles.spawnFrostCastBurst(_tmpVecA, _tmpVecB, ev.isEnemy);
        break;
      }

      case 'ice_armor_cast': {
        _tmpVecA.set(ev.x, 0, ev.z);
        this.particles.spawnIceArmorCastBurst(_tmpVecA);
        if (ev.wizardId === this.playerId) {
          fb.toasts.push(`冰甲术激活！法术减伤 30%，击退降低 50%（持续 ${ev.duration.toFixed(1)}s）`);
        }
        break;
      }

      case 'blink': {
        _tmpVecA.set(ev.fromX, 0.8, ev.fromZ);
        _tmpVecB.set(ev.toX, 0.8, ev.toZ);
        this.particles.spawnBlinkWarp(_tmpVecA, _tmpVecB);
        break;
      }

      case 'swap_tether': {
        _tmpVecA.set(ev.fromX, 0.9, ev.fromZ);
        _tmpVecB.set(ev.toX, 0.9, ev.toZ);
        this.particles.spawnSwapTether(_tmpVecA, _tmpVecB);
        this.sound.playSwap(SoundManager.panFromWorldX((ev.fromX + ev.toX) * 0.5));
        if (ev.casterId !== this.playerId && ev.targetId !== this.playerId) break;
        if (ev.targetKind === 'wizard') {
          fb.hitstopSec = Math.max(fb.hitstopSec, 0.03);
          if (ev.targetId === this.playerId) {
            fb.toasts.push('你被移形换位了，注意安全区！');
            break;
          }
        }
        if (ev.targetKind === 'obstacle') {
          const obsName =
            ev.obsKind === 'stone_pillar'
              ? '石柱'
              : ev.obsKind === 'sand_obelisk'
                ? '沙岩方尖碑'
                : ev.obsKind === 'arcane_crystal'
                  ? '奥术水晶柱'
                  : '树木';
          fb.toasts.push(`移形换位：已与${obsName}互换位置！`);
        } else if (ev.targetKind === 'wizard') {
          fb.toasts.push(
            ev.damage > 0
              ? `移形换位：已互换位置并造成 ${ev.damage.toFixed(1)} 点伤害！`
              : '移形换位：已与目标互换位置！',
          );
        }
        break;
      }

      case 'portal_warp': {
        if (ev.entityKind === 'wizard') {
          _tmpVecA.set(ev.fromX, 0.7, ev.fromZ);
          this.particles.spawnExplosion(_tmpVecA, ev.colorHex, 0xffffff);
          _tmpVecB.set(ev.toX, 0.7, ev.toZ);
          this.particles.spawnExplosion(_tmpVecB, ev.colorHex, 0xffffff);
          this.sound.playSwap(SoundManager.panFromWorldX(ev.toX));
        } else {
          _tmpVecA.set(ev.fromX, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.fromZ);
          this.particles.spawnRicochetSpark(_tmpVecA);
          _tmpVecB.set(ev.toX, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.toZ);
          this.particles.spawnRicochetSpark(_tmpVecB);
          this.sound.playBlink(SoundManager.panFromWorldX(ev.toX));
        }
        break;
      }

      case 'projectile_impact': {
        this.spawnProjectileImpactVfx(ev.kind, ev.x, ev.z, ev.isEnemy, fb);
        if (ev.playSound) {
          this.sound.playHit(ev.kind, SoundManager.panFromWorldX(ev.x), ev.isEnemy ? 0.82 : 1.0);
        }
        break;
      }

      case 'projectile_clash': {
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        this.particles.spawnFireballClash(_tmpVecA);
        if (ev.isBlackHoleClash) {
          fb.toasts.push('奥术坍缩撞击火球！已抵消火球并当场展开坍缩奇点！');
        } else {
          this.sound.playClash(SoundManager.panFromWorldX(ev.x));
          fb.cameraShake = Math.max(fb.cameraShake, 0.22);
        }
        break;
      }

      case 'ricochet_bounce': {
        const vis = this.fireballs.get(ev.projectileId);
        vis?.applyRicochetEmpoweredVisuals();
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        this.particles.spawnRicochetSpark(_tmpVecA);
        this.sound.playRicochetBounce(SoundManager.panFromWorldX(ev.x));
        break;
      }

      case 'death_coil_redirect': {
        const vis = this.fireballs.get(ev.projectileId);
        vis?.applyDeathCoilRedirectVisuals();
        _tmpVecA.set(ev.x, COMBAT.FIREBALL_SPAWN_HEIGHT, ev.z);
        this.particles.spawnRicochetSpark(_tmpVecA);
        break;
      }

      case 'reflect_parry': {
        if (ev.projectileId) {
          const vis = this.fireballs.get(ev.projectileId);
          vis?.applyReflectVisuals(ev.wizardId, ev.wizardId !== this.playerId);
        }
        _tmpVecA.set(ev.x, 0.95, ev.z);
        _tmpVecB.set(ev.dirX, 0, ev.dirZ);
        this.particles.spawnReflectParryBurst(_tmpVecA, _tmpVecB);
        this.sound.playSpellReflect(SoundManager.panFromWorldX(ev.x));
        fb.hitstopSec = Math.max(fb.hitstopSec, PHYSICS.HITSTOP_REFLECT_SEC);
        fb.cameraShake = Math.max(fb.cameraShake, 0.28);
        fb.toasts.push(
          ev.isSwarm
            ? `法术反制成功！已以 ${COMBAT.REFLECT_SPEED_MULTIPLIER}× 速度反弹地穴虫群（伤害 ${ev.reflectedDamage}）`
            : `法术反制成功！已以 ${COMBAT.REFLECT_SPEED_MULTIPLIER}× 速度反弹回去（伤害 ${ev.reflectedDamage}）`,
        );
        break;
      }

      case 'arcane_collapse_open': {
        _tmpVecA.set(ev.x, 0.8, ev.z);
        this.particles.spawnExplosion(_tmpVecA, 0x7c3aed, 0xc084fc);
        this.sound.playBlackHoleOpen(SoundManager.panFromWorldX(ev.x));
        fb.cameraShake = Math.max(fb.cameraShake, 0.24);
        break;
      }

      case 'arcane_collapse_blast': {
        this.sound.playArcaneCollapseBlast(SoundManager.panFromWorldX(ev.x));
        fb.cameraShake = Math.max(fb.cameraShake, 0.5);
        _tmpVecA.set(ev.x, 0.9, ev.z);
        this.particles.spawnArcaneCollapseBurst(_tmpVecA);
        break;
      }

      case 'meteor_impact': {
        this.sound.playMeteorImpact(SoundManager.panFromWorldX(ev.x));
        fb.cameraShake = Math.max(fb.cameraShake, 0.65);
        _tmpVecA.set(ev.x, 0.9, ev.z);
        this.particles.spawnFireExplosion(_tmpVecA, 'meteor', ev.isEnemy);
        break;
      }

      case 'blizzard_activate': {
        this.sound.playBlizzardStart();
        break;
      }

      case 'skeleton_spawn': {
        _tmpVecA.set(ev.x, 0.7, ev.z);
        this.particles.spawnNecroBurst(
          _tmpVecA,
          ev.role === 'mage' ? 'summon_mage' : 'summon_warrior',
          ev.isEnemy,
        );
        break;
      }

      case 'skeleton_death': {
        _tmpVecA.set(ev.x, 0.75, ev.z);
        this.particles.spawnNecroBurst(_tmpVecA, 'skeleton_death', ev.isEnemy);
        break;
      }

      case 'crypt_swarm_hit': {
        _tmpVecA.set(ev.x, 0.85, ev.z);
        this.particles.spawnNecroBurst(_tmpVecA, 'swarm_hit', ev.isEnemy);
        this.sound.playHit('death_coil', SoundManager.panFromWorldX(ev.x), ev.isEnemy ? 0.8 : 1.0);
        break;
      }

      case 'heal_orb_arrived': {
        _tmpVecA.set(ev.x, 1.0, ev.z);
        this.particles.spawnNecroBurst(_tmpVecA, 'heal', false);
        this.sound.playHeal(SoundManager.panFromWorldX(ev.x));
        break;
      }

      case 'scroll_activated': {
        const def = CONSUMABLE_CATALOG[ev.scrollId];
        _tmpVecA.set(ev.x, 1.0, ev.z);
        if (ev.scrollId === 'frenzy_scroll') {
          this.particles.spawnExplosion(_tmpVecA, 0xf97316, 0xfef08a);
        } else if (ev.scrollId === 'flamewalk_scroll') {
          this.particles.spawnExplosion(_tmpVecA, 0x22c55e, 0xfb923c);
        } else if (ev.scrollId === 'flash_scroll') {
          this.particles.spawnExplosion(_tmpVecA, 0xfacc15, 0xfef9c3);
        } else {
          this.particles.spawnExplosion(_tmpVecA, 0x38bdf8, 0xc084fc);
        }
        this.sound.playScrollActivate(ev.scrollId, SoundManager.panFromWorldX(ev.x));
        fb.toasts.push(`${def.icon} ${ev.displayLabel} 释放了 ${def.name}！`);
        break;
      }

      case 'flash_block': {
        _tmpVecA.set(ev.x, 1.05, ev.z);
        this.particles.spawnExplosion(_tmpVecA, 0xfef08a, 0x38bdf8);
        this.sound.playSpellReflect(SoundManager.panFromWorldX(ev.x));
        fb.hitstopSec = Math.max(fb.hitstopSec, 0.035);
        fb.toasts.push(
          `⚡ ${ev.displayLabel} 闪光卷轴抵挡了弹道并触发 ${ECONOMY.FLASH_SCROLL_INVULN_SEC}s 无敌！`,
        );
        break;
      }

      case 'mirror_spawn': {
        _tmpVecA.set(ev.x, 0.9, ev.z);
        this.particles.spawnExplosion(_tmpVecA, 0x38bdf8, 0xe0f2fe);
        break;
      }

      case 'mirror_shatter': {
        _tmpVecA.set(ev.x, 0.95, ev.z);
        this.particles.spawnExplosion(_tmpVecA, 0x818cf8, 0xe0f2fe);
        if (ev.reason === 'hit') {
          this.sound.playCrystalShatter(SoundManager.panFromWorldX(ev.x));
        }
        break;
      }

      case 'obstacle_hit': {
        this.sound.playObstacleHit(ev.obsKind, ev.destroyed, SoundManager.panFromWorldX(ev.x));
        if (ev.obsKind === 'tree') {
          _tmpVecA.set(ev.x, 0, ev.z);
          this.particles.spawnWoodDebris(_tmpVecA, ev.destroyed);
          if (ev.destroyed) fb.cameraShake = Math.max(fb.cameraShake, 0.32);
        } else if (ev.obsKind === 'stone_pillar' && ev.destroyed) {
          fb.cameraShake = Math.max(fb.cameraShake, 0.34);
        } else if (ev.obsKind === 'sand_obelisk' && ev.destroyed) {
          _tmpVecA.set(ev.x, 0.9, ev.z);
          this.particles.spawnExplosion(_tmpVecA, 0xd97706, 0xfef3c7);
          fb.cameraShake = Math.max(fb.cameraShake, 0.3);
        }
        break;
      }

      case 'arcane_crystal_blast': {
        _tmpVecA.set(ev.x, 1.0, ev.z);
        this.particles.spawnExplosion(_tmpVecA, 0x8b5cf6, 0x38bdf8);
        this.sound.playCrystalShatter(SoundManager.panFromWorldX(ev.x));
        fb.cameraShake = Math.max(fb.cameraShake, 0.44);
        fb.toasts.push(
          `奥术水晶柱碎裂引爆！周围 ${MAP5_ARCANE.CRYSTAL_BLAST_RADIUS} 半径造成 ${MAP5_ARCANE.CRYSTAL_BLAST_DAMAGE} 点奥术震荡！`,
        );
        break;
      }

      case 'pillar_slam': {
        this.sound.playPillarSlam(SoundManager.panFromWorldX(ev.impact.startX));
        fb.cameraShake = Math.max(fb.cameraShake, 0.55);
        for (let s = 1; s <= 3; s++) {
          const d = (ev.impact.length * s) / 3.5;
          _tmpVecA.set(
            ev.impact.startX + ev.impact.dirX * d,
            0.4,
            ev.impact.startZ + ev.impact.dirZ * d,
          );
          this.particles.spawnExplosion(_tmpVecA, 0x94a3b8, 0xe2e8f0);
        }
        for (const label of ev.hitWizardLabels) {
          fb.toasts.push(`石柱倾倒砸中 ${label}！造成 ${ev.impact.damage} 点重击伤害！`);
        }
        break;
      }

      case 'wizard_hit': {
        const w = this.wizards.get(ev.wizardId);
        w?.triggerHitFeedback();
        const isPlayerInvolved = ev.attackerId === this.playerId || ev.wizardId === this.playerId;
        const hpRatio = w ? w.hp / Math.max(1, w.maxHp) : 0.7;
        const pan = w ? SoundManager.panFromWorldX(w.position.x) : 0;
        this.sound.playKnockbackHit(ev.kind, hpRatio, isPlayerInvolved, pan);
        if (ev.attackerId === this.playerId) {
          fb.cameraShake = Math.max(fb.cameraShake, ev.kind === 'giant_fireball' ? 0.42 : 0.24);
        } else if (ev.wizardId === this.playerId) {
          fb.cameraShake = Math.max(fb.cameraShake, 0.45);
        }
        break;
      }

      case 'wizard_burn': {
        _tmpVecA.set(ev.x, 0, ev.z);
        this.particles.spawnZoneBurn(_tmpVecA);
        if (ev.wizardId === this.playerId) {
          this.sound.playLavaBurn(SoundManager.panFromWorldX(ev.x));
        }
        break;
      }

      case 'wizard_killed': {
        const victim = this.wizards.get(ev.wizardId);
        const pan = victim ? SoundManager.panFromWorldX(victim.position.x) : 0;
        this.sound.playWizardKO(ev.lavaExecution, ev.aliveCount <= 1, pan);
        fb.hitstopSec = Math.max(fb.hitstopSec, PHYSICS.HITSTOP_KILL_SEC);
        if (ev.aliveCount > 1) {
          fb.toasts.push(
            `💀 ${ev.killerLabel} 淘汰了 ${ev.displayLabel}${ev.lavaExecution ? '（🔥熔岩处决）' : ''}！剩余存活 ${ev.aliveCount} / ${this.wizards.size}`,
          );
        }
        break;
      }
    }
  }

  private spawnProjectileImpactVfx(
    kind: ProjectileKind,
    x: number,
    z: number,
    isEnemy: boolean,
    fb: CombatViewTickFeedback,
  ): void {
    _tmpVecA.set(x, COMBAT.FIREBALL_SPAWN_HEIGHT, z);
    if (kind === 'giant_fireball') {
      this.particles.spawnFireExplosion(_tmpVecA, 'giant', isEnemy);
      fb.cameraShake = Math.max(fb.cameraShake, 0.34);
    } else if (kind === 'barrage_extra') {
      this.particles.spawnFireExplosion(_tmpVecA, 'barrage', isEnemy);
    } else if (kind === 'fireball') {
      this.particles.spawnFireExplosion(_tmpVecA, 'normal', isEnemy);
    } else if (kind === 'ice_bolt') {
      this.particles.spawnFrostImpact(_tmpVecA, isEnemy);
    } else if (kind === 'death_coil') {
      this.particles.spawnNecroBurst(_tmpVecA, 'coil', isEnemy);
    } else if (kind === 'homing_bolt') {
      this.particles.spawnExplosion(_tmpVecA, 0x14b8a6, 0x99f6e4);
    } else if (kind === 'ricochet') {
      this.particles.spawnExplosion(_tmpVecA, 0x38bdf8, 0xe0f2fe);
    } else {
      this.particles.spawnExplosion(_tmpVecA, 0x38bdf8, 0xe0f2fe);
    }
  }

  /**
   * Per-render-frame visual update. Reuse scratch vectors and pooled effects.
   */
  public updateVisuals(
    alpha: number,
    renderDt: number,
    shrinkRadius: number,
    shrinkWarningRemaining = 0,
    nextShrinkRadius = shrinkRadius,
  ): void {
    for (const w of this.wizards.values()) {
      w.syncVisuals(alpha, renderDt);
    }
    for (const fb of this.fireballs.values()) {
      fb.syncVisuals(alpha, renderDt, this.particles);
    }
    for (const ac of this.collapses.values()) {
      ac.updateVisuals(renderDt, this.particles);
    }
    for (const ac of this.fadingCollapses) {
      ac.updateVisuals(renderDt, this.particles);
    }
    for (const bz of this.blizzards.values()) {
      bz.updateVisuals(renderDt, this.particles);
    }
    for (const m of this.meteors.values()) {
      m.updateVisuals(renderDt, this.particles);
    }
    for (const m of this.fadingMeteors) {
      m.updateVisuals(renderDt, this.particles);
    }
    for (const sk of this.skeletons.values()) {
      sk.updateVisuals(renderDt, this.particles);
    }
    for (const sw of this.cryptSwarms.values()) {
      sw.updateVisuals(renderDt, this.particles);
    }
    for (const orb of this.healOrbs.values()) {
      orb.syncVisuals(alpha, renderDt, this.particles);
    }
    for (const mc of this.mirrorClones.values()) {
      mc.age += renderDt;
      mc.ring.rotation.z += renderDt * 2.8;
      mc.bodyMat.opacity = 0.44 + Math.sin(mc.age * 8.0) * 0.14;
      mc.root.position.y = Math.sin(mc.age * 4.5) * 0.08;
    }

    this.shrinkView.sync(shrinkRadius, renderDt, shrinkWarningRemaining, nextShrinkRadius);
    this.syncSpellLightPool();
  }

  /**
   * Assigns the fixed 4-light pool to the most dramatic active spell entities
   * so NUM_POINT_LIGHTS never changes (zero WebGL shader recompiles).
   */
  public syncSpellLightPool(): void {
    let idx = 0;
    const maxLights = this.spellLightPool.length;
    const assign = (x: number, y: number, z: number, colorHex: number, intensity: number, dist: number): void => {
      if (idx >= maxLights) return;
      const l = this.spellLightPool[idx++];
      l.position.set(x, y, z);
      l.color.setHex(colorHex);
      l.intensity = intensity;
      l.distance = dist;
    };

    for (const m of this.meteors.values()) {
      if (m.alive) assign(m.x + m.lightLocalPos.x, m.lightLocalPos.y, m.z + m.lightLocalPos.z, m.lightColorHex, m.lightIntensity, m.lightDistance);
    }
    for (const m of this.fadingMeteors) {
      if (m.alive) assign(m.x + m.lightLocalPos.x, m.lightLocalPos.y, m.z + m.lightLocalPos.z, m.lightColorHex, m.lightIntensity, m.lightDistance);
    }
    for (const ac of this.collapses.values()) {
      if (ac.alive) assign(ac.x, 1.4, ac.z, ac.lightColorHex, ac.lightIntensity, ac.lightDistance);
    }
    for (const ac of this.fadingCollapses) {
      if (ac.alive) assign(ac.x, 1.4, ac.z, ac.lightColorHex, ac.lightIntensity, ac.lightDistance);
    }
    for (const bz of this.blizzards.values()) {
      if (bz.alive) assign(bz.x, 2.0, bz.z, bz.lightColorHex, bz.lightIntensity, bz.lightDistance);
    }
    for (const fb of this.fireballs.values()) {
      if (fb.alive && fb.kind === 'giant_fireball') {
        assign(fb.root.position.x, fb.root.position.y, fb.root.position.z, fb.lightColorHex, fb.lightIntensity, fb.lightDistance);
      }
    }
    for (const sw of this.cryptSwarms.values()) {
      if (sw.alive) {
        const rx = sw.originX + sw.direction.x * Math.max(0.8, sw.traveled * 0.72);
        const rz = sw.originZ + sw.direction.z * Math.max(0.8, sw.traveled * 0.72);
        assign(rx, 0.9, rz, sw.lightColorHex, sw.lightIntensity, sw.lightDistance);
      }
    }
    for (const fb of this.fireballs.values()) {
      if (fb.alive && fb.kind !== 'giant_fireball') {
        assign(fb.root.position.x, fb.root.position.y, fb.root.position.z, fb.lightColorHex, fb.lightIntensity, fb.lightDistance);
      }
    }
    while (idx < maxLights) {
      this.spellLightPool[idx++].intensity = 0;
    }
  }

  public dispose(): void {
    this.clearDynamicEntities();
    for (const wizard of this.wizards.values()) wizard.dispose();
    this.wizards.clear();
    this.scene.remove(this.shrinkView.root, ...this.spellLightPool);
    disposeObject(this.shrinkView.root);
  }
}
