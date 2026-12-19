import * as THREE from 'three';
import { VISUALS } from '../config/constants.ts';
import {
  TURNAROUND_WIZARD_PALETTE,
  type WizardColorPalette,
} from '../entities/models/WizardModelBuilder.ts';
import {
  Wizard,
  type VoxelWizardArchetype,
  type WizardModelStyle,
  type WizardRole,
} from '../entities/Wizard.ts';

type CastKey = 'neon_cat' | 'crimson_imp' | 'amber_witch' | 'emerald_sage';
type ActionMode = 'idle' | 'walk' | 'charge' | 'knockback' | 'shields' | 'burn' | 'dead';

export function mountTurnaroundPreview(container: HTMLElement): void {
  // Hide gameplay HUD overlays so the preview canvas occupies the full viewport cleanly
  for (const el of Array.from(document.body.children)) {
    if (el instanceof HTMLElement && el !== container) {
      el.style.display = 'none';
    }
  }

  container.innerHTML = '';
  container.style.cssText =
    'position:fixed;inset:0;background:#0f172a;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;overflow:hidden;';

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setScissorTest(true);
  container.appendChild(renderer.domElement);

  // Studio scene for Front / Left / Back turnaround panels (clean bright studio backdrop)
  const studioScene = new THREE.Scene();
  studioScene.background = new THREE.Color(0xf4f5fa);
  const sHemi = new THREE.HemisphereLight(0xeef2ff, 0xeedfd8, 1.1);
  const sSun = new THREE.DirectionalLight(0xfff6e8, 1.45);
  sSun.position.set(8, 18, 12);
  sSun.castShadow = true;
  sSun.shadow.mapSize.set(1024, 1024);
  const sRim = new THREE.DirectionalLight(0xa5b4fc, 0.55);
  sRim.position.set(-10, 8, -10);
  studioScene.add(sHemi, sSun, sRim);

  const pedestal = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 48),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.9 }),
  );
  pedestal.rotation.x = -Math.PI / 2;
  pedestal.position.y = 0.001;
  pedestal.receiveShadow = true;
  studioScene.add(pedestal);

  // Arena scene for authentic 55.8-deg gameplay top-down comparison (Player Blue/Gold vs Bot Crimson/Purple)
  const arenaScene = new THREE.Scene();
  arenaScene.background = new THREE.Color(0x0b1120);
  const aHemi = new THREE.HemisphereLight(0x9ec5ff, 0x1a2234, 0.9);
  const aSun = new THREE.DirectionalLight(0xfff4e0, 1.55);
  aSun.position.set(16, 32, 18);
  aSun.castShadow = true;
  aSun.shadow.mapSize.set(1024, 1024);
  const aRim = new THREE.DirectionalLight(0x38bdf8, 0.45);
  aRim.position.set(-18, 12, -16);
  arenaScene.add(aHemi, aSun, aRim);

  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(7, 64),
    new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, metalness: 0.08 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  arenaScene.add(floor);
  const grid = new THREE.GridHelper(12, 6, 0x38bdf8, 0x334155);
  grid.position.y = 0.01;
  arenaScene.add(grid);

  let modelStyle: WizardModelStyle = 'voxel';
  let currentCast: CastKey = 'neon_cat';
  let mode: ActionMode = 'idle';
  let turntableSpin = false;

  const activeGltfUrl = (): string | null =>
    modelStyle === 'glb' ? VISUALS.DEFAULT_WIZARD_GLTF_URL : null;

  let studioWizard = createStudioWizard('neon_cat');
  studioScene.add(studioWizard.root);

  let arenaSquad: Wizard[] = createArenaSquad();
  for (const w of arenaSquad) arenaScene.add(w.root);

  function createArenaSquad(): Wizard[] {
    const spots: Array<{
      id: string;
      role: WizardRole;
      archetype: VoxelWizardArchetype;
      x: number;
      z: number;
      facing: number;
      label: string;
      palette: WizardColorPalette;
      gltfTintHex?: number;
    }> = [
      {
        id: 'preview-player',
        role: 'player',
        archetype: 'neon_cat',
        x: -2.45,
        z: 1.15,
        facing: 0.32,
        label: 'Neon 猫娘',
        palette: VISUALS.PLAYER_COLORS,
      },
      {
        id: VISUALS.BOT_ROSTER[0].id,
        role: 'bot',
        archetype: 'crimson_imp',
        x: 2.45,
        z: 1.15,
        facing: -0.32,
        label: VISUALS.BOT_ROSTER[0].label,
        palette: VISUALS.BOT_ROSTER[0].palette,
        gltfTintHex: VISUALS.BOT_ROSTER[0].gltfTintHex,
      },
      {
        id: VISUALS.BOT_ROSTER[1].id,
        role: 'bot',
        archetype: 'amber_witch',
        x: -0.95,
        z: -1.75,
        facing: 0.15,
        label: VISUALS.BOT_ROSTER[1].label,
        palette: VISUALS.BOT_ROSTER[1].palette,
        gltfTintHex: VISUALS.BOT_ROSTER[1].gltfTintHex,
      },
      {
        id: VISUALS.BOT_ROSTER[2].id,
        role: 'bot',
        archetype: 'emerald_sage',
        x: 1.05,
        z: -1.75,
        facing: -0.15,
        label: VISUALS.BOT_ROSTER[2].label,
        palette: VISUALS.BOT_ROSTER[2].palette,
        gltfTintHex: VISUALS.BOT_ROSTER[2].gltfTintHex,
      },
    ];
    return spots.map((s) => {
      const w = new Wizard({
        id: s.id,
        role: s.role,
        spawnX: s.x,
        spawnZ: s.z,
        palette: s.palette,
        label: s.label,
        modelStyle,
        voxelArchetype: s.archetype,
        gltfUrl: activeGltfUrl(),
        gltfTintHex: s.gltfTintHex,
      });
      w.facingAngle = s.facing;
      return w;
    });
  }

  function createStudioWizard(key: CastKey): Wizard {
    const isPlayer = key === 'neon_cat';
    const role: WizardRole = isPlayer ? 'player' : 'bot';
    const rosterEntry =
      key === 'crimson_imp'
        ? VISUALS.BOT_ROSTER[0]
        : key === 'amber_witch'
          ? VISUALS.BOT_ROSTER[1]
          : key === 'emerald_sage'
            ? VISUALS.BOT_ROSTER[2]
            : null;
    const palette = rosterEntry ? rosterEntry.palette : TURNAROUND_WIZARD_PALETTE;
    let w: Wizard | null = null;
    w = new Wizard({
      id: rosterEntry ? `studio-${rosterEntry.id}` : 'studio-neon',
      role,
      spawnX: 0,
      spawnZ: 0,
      palette,
      label: '',
      modelStyle,
      voxelArchetype: key,
      gltfUrl: activeGltfUrl(),
      gltfTintHex: rosterEntry?.gltfTintHex,
      onModelLoaded: () => {
        if (w && w === studioWizard) {
          refreshStats();
        }
      },
    });
    // Hide ground ring/chevron & overhead HP sprite in studio turnaround views for clean silhouette inspection
    for (const child of w.root.children) {
      if (child instanceof THREE.Sprite || child instanceof THREE.Mesh) {
        child.visible = false;
      }
    }
    const pivot = w.root.children.find((c) => c instanceof THREE.Group);
    if (pivot) {
      for (const c of pivot.children) {
        if (c instanceof THREE.Mesh) c.visible = false;
      }
    }
    return w;
  }

  function measureModel(w: Wizard): { tris: number; height: number; width: number; minY: number } {
    w.root.updateMatrixWorld(true);
    const pivot = w.root.children.find((c) => c instanceof THREE.Group);
    const body = pivot?.children.find((c) => c instanceof THREE.Group) ?? w.root;
    const box = new THREE.Box3().setFromObject(body);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      tris: w.getModelTriangleCount(),
      height: size.y,
      width: Math.max(size.x, size.z),
      minY: box.min.y,
    };
  }

  // UI Overlay
  const header = document.createElement('div');
  header.style.cssText =
    'position:fixed;top:0;left:0;right:0;min-height:56px;background:rgba(15,23,42,0.94);border-bottom:1px solid rgba(148,163,184,0.22);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:8px 16px;gap:8px;z-index:10;backdrop-filter:blur(8px);';
  container.appendChild(header);

  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'font-weight:700;font-size:14px;white-space:nowrap;color:#e2e8f0;';
  header.appendChild(titleEl);

  const controls = document.createElement('div');
  controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center;';
  header.appendChild(controls);

  const btnStyle = (active = false): string =>
    `padding:5px 10px;border-radius:6px;border:1px solid ${active ? '#38bdf8' : '#334155'};background:${active ? '#0284c7' : '#1e293b'};color:#f8fafc;font-size:12px;cursor:pointer;`;

  const styleBtns: Record<WizardModelStyle, HTMLButtonElement> = {
    voxel: document.createElement('button'),
    glb: document.createElement('button'),
    legacy: document.createElement('button'),
  };

  const setModelStyle = (next: WizardModelStyle): void => {
    modelStyle = next;
    (Object.keys(styleBtns) as WizardModelStyle[]).forEach((k) => {
      styleBtns[k].style.cssText = btnStyle(k === next);
    });
    studioScene.remove(studioWizard.root);
    for (const w of arenaSquad) arenaScene.remove(w.root);
    studioWizard = createStudioWizard(currentCast);
    arenaSquad = createArenaSquad();
    studioScene.add(studioWizard.root);
    for (const w of arenaSquad) arenaScene.add(w.root);
    applyMode(mode);
    refreshStats();
  };

  (
    [
      ['voxel', '🧱 体素 Q 版'],
      ['glb', '🎀 GLB 高精模'],
      ['legacy', '🧩 旧程序模'],
    ] as const
  ).forEach(([k, label]) => {
    const b = styleBtns[k];
    b.textContent = label;
    b.style.cssText = btnStyle(k === modelStyle);
    b.onclick = () => setModelStyle(k);
    controls.appendChild(b);
  });

  const sep0 = document.createElement('span');
  sep0.textContent = '|';
  sep0.style.color = '#475569';
  controls.appendChild(sep0);

  const castBtns: Record<CastKey, HTMLButtonElement> = {
    neon_cat: document.createElement('button'),
    crimson_imp: document.createElement('button'),
    amber_witch: document.createElement('button'),
    emerald_sage: document.createElement('button'),
  };

  const setCast = (k: CastKey): void => {
    currentCast = k;
    studioScene.remove(studioWizard.root);
    studioWizard = createStudioWizard(k);
    studioScene.add(studioWizard.root);
    applyMode(mode);
    (Object.keys(castBtns) as CastKey[]).forEach((key) => {
      castBtns[key].style.cssText = btnStyle(key === k);
    });
    refreshStats();
  };

  (
    [
      ['neon_cat', 'Neon 猫娘'],
      ['crimson_imp', 'AI 绯红'],
      ['amber_witch', 'AI 琥珀'],
      ['emerald_sage', 'AI 翡翠'],
    ] as const
  ).forEach(([k, label]) => {
    const b = castBtns[k];
    b.textContent = label;
    b.style.cssText = btnStyle(k === currentCast);
    b.onclick = () => setCast(k);
    controls.appendChild(b);
  });

  const sep = document.createElement('span');
  sep.textContent = '|';
  sep.style.color = '#475569';
  controls.appendChild(sep);

  const modeBtns = new Map<string, HTMLButtonElement>();
  const allTargets = (): Wizard[] => [studioWizard, ...arenaSquad];

  function applyMode(next: ActionMode): void {
    mode = next;
    for (const w of allTargets()) {
      w.resetToSpawn();
      if (w === studioWizard) {
        for (const child of w.root.children) {
          if (child instanceof THREE.Sprite || child instanceof THREE.Mesh) child.visible = false;
        }
        const pv = w.root.children.find((c) => c instanceof THREE.Group);
        if (pv) for (const c of pv.children) if (c instanceof THREE.Mesh) c.visible = false;
      }
      if (next === 'walk') {
        w.inputVelocity.set(0, 0, 6);
      } else if (next === 'charge') {
        w.setChargeProgress(0.95);
      } else if (next === 'knockback') {
        w.knockbackVelocity.set(-6, 0, -14);
      } else if (next === 'shields') {
        w.activateIceArmor(99);
        if (w === arenaSquad[1]) w.activateReflectShield(99);
      } else if (next === 'burn') {
        w.inDangerZone = true;
      } else if (next === 'dead') {
        w.takeDamage(999);
      }
    }
    modeBtns.forEach((btn, k) => {
      btn.style.cssText = btnStyle(k === next);
    });
  }

  (
    [
      ['idle', '待机'],
      ['walk', '移动'],
      ['charge', '蓄力'],
      ['knockback', '击退倾斜'],
      ['shields', '护盾包裹'],
      ['burn', '岩浆红闪'],
      ['dead', '阵亡'],
    ] as const
  ).forEach(([k, label]) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = btnStyle(k === mode);
    b.onclick = () => applyMode(k);
    modeBtns.set(k, b);
    controls.appendChild(b);
  });

  const addPulseBtn = (label: string, fn: (w: Wizard) => void): void => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = btnStyle(false);
    b.onclick = () => allTargets().forEach(fn);
    controls.appendChild(b);
  };
  addPulseBtn('挥杖施法 (左→右)', (w) => w.triggerCastFeedback('sweep'));
  addPulseBtn('举杖咏唱 (陨石/暴风雪)', (w) => w.triggerCastFeedback('overhead'));
  addPulseBtn('受击白闪', (w) => w.triggerHitFeedback());
  addPulseBtn('闪现加速', (w) => w.activateBlinkHaste(1.5));

  const spinBtn = document.createElement('button');
  spinBtn.textContent = '转盘: 关';
  spinBtn.style.cssText = btnStyle(false);
  spinBtn.onclick = () => {
    turntableSpin = !turntableSpin;
    spinBtn.textContent = turntableSpin ? '转盘: 开' : '转盘: 关';
    spinBtn.style.cssText = btnStyle(turntableSpin);
    if (!turntableSpin) studioWizard.facingAngle = 0;
  };
  controls.appendChild(spinBtn);

  const gameLink = document.createElement('a');
  gameLink.href = './';
  gameLink.textContent = '返回实战';
  gameLink.style.cssText =
    'padding:5px 10px;border-radius:6px;background:#16a34a;color:#fff;font-size:12px;text-decoration:none;font-weight:600;';
  controls.appendChild(gameLink);

  // Panel Labels
  const labelsWrap = document.createElement('div');
  labelsWrap.style.cssText =
    'position:fixed;top:56px;left:0;right:0;bottom:0;pointer-events:none;display:grid;grid-template-columns:1fr 1fr 1fr 1.25fr;';
  container.appendChild(labelsWrap);
  for (const text of ['正面 (+Z)', '左侧 (+X Profile)', '背面 (-Z)', '实战 45.7° 俯视角 (4人混战辨识度)']) {
    const cell = document.createElement('div');
    cell.style.cssText = 'border-right:1px solid rgba(148,163,184,0.22);padding:10px 12px;';
    const badge = document.createElement('span');
    badge.textContent = text;
    badge.style.cssText =
      'display:inline-block;padding:3px 10px;border-radius:999px;background:rgba(15,23,42,0.78);color:#f8fafc;font-size:12px;font-weight:600;';
    cell.appendChild(badge);
    labelsWrap.appendChild(cell);
  }

  function refreshStats(): void {
    const m = measureModel(studioWizard);
    const tag =
      modelStyle === 'voxel'
        ? '体素 Q 版'
        : studioWizard.isGltfModelLoaded()
          ? 'GLB 高精模'
          : '旧程序模';
    titleEl.textContent = `体素 Q 版术士核验 [${tag}] · ${m.tris.toLocaleString()} tris · 高 ${m.height.toFixed(2)}u · 脚底 y=${m.minY.toFixed(3)}`;
  }
  refreshStats();

  const camFront = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  const camSide = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  const camBack = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
  const camArena = new THREE.PerspectiveCamera(45, 1, 0.1, 150);

  const lookY = 1.18;
  const dist = 6.55;
  camFront.position.set(0, lookY + 0.08, dist);
  camFront.lookAt(0, lookY, 0);

  // +X side camera: character's front (+Z) points to the left of the panel, matching the 2D "左侧" reference
  camSide.position.set(dist, lookY + 0.08, 0);
  camSide.lookAt(0, lookY, 0);

  camBack.position.set(0, lookY + 0.08, -dist);
  camBack.lookAt(0, lookY, 0);

  // Authentic 45.7-deg angle (ratio 21.5 : 21.0), framed comfortably around all 4 wizards
  camArena.position.set(0, 12.2, 11.9);
  camArena.lookAt(0, 0.75, -0.15);

  let last = performance.now();
  const tick = (now: number): void => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (turntableSpin) {
      studioWizard.facingAngle += dt * 0.9;
    }

    for (const w of allTargets()) {
      w.stepStatusTimers(dt);
      w.syncVisuals(1, dt);
      // Keep studio wizard ground indicators hidden even after reset/sync
      if (w === studioWizard) {
        for (const child of w.root.children) {
          if (child instanceof THREE.Sprite || (child instanceof THREE.Mesh && child.position.y < 0.05)) {
            child.visible = false;
          }
        }
        const pv = w.root.children.find((c) => c instanceof THREE.Group);
        if (pv) for (const c of pv.children) if (c instanceof THREE.Mesh && c.position.y < 0.1) c.visible = false;
      }
    }

    const W = window.innerWidth;
    const H = window.innerHeight;
    const topBarPx = Math.ceil(header.getBoundingClientRect().height) || 56;
    labelsWrap.style.top = `${topBarPx}px`;
    const viewH = Math.max(1, H - topBarPx);
    const totalUnits = 4.55;
    const uW = W / totalUnits;
    const cols: Array<{
      x: number;
      w: number;
      scene: THREE.Scene;
      cam: THREE.PerspectiveCamera;
      baseFov: number;
      minAspect: number;
    }> = [
      { x: 0, w: uW, scene: studioScene, cam: camFront, baseFov: 28, minAspect: 0.56 },
      { x: uW, w: uW, scene: studioScene, cam: camSide, baseFov: 28, minAspect: 0.56 },
      { x: uW * 2, w: uW, scene: studioScene, cam: camBack, baseFov: 28, minAspect: 0.56 },
      { x: uW * 3, w: W - uW * 3, scene: arenaScene, cam: camArena, baseFov: 46, minAspect: 0.82 },
    ];

    for (const col of cols) {
      const vx = Math.floor(col.x);
      const vw = Math.max(1, Math.floor(col.w));
      renderer.setViewport(vx, 0, vw, viewH);
      renderer.setScissor(vx, 0, vw, viewH);
      const aspect = vw / viewH;
      col.cam.aspect = aspect;
      // Widen vertical FOV automatically on narrow columns so horizontal bounds never clip
      if (aspect < col.minAspect) {
        const halfRad = THREE.MathUtils.degToRad(col.baseFov * 0.5);
        col.cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan((Math.tan(halfRad) * col.minAspect) / aspect));
      } else {
        col.cam.fov = col.baseFov;
      }
      col.cam.updateProjectionMatrix();
      renderer.render(col.scene, col.cam);
    }
  };
  requestAnimationFrame(tick);

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}
