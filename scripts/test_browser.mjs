// Optional browser smoke test (requires a local playwright-core installation).
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const server = await createServer({
  server: { host: '127.0.0.1', port: 5173, hmr: false, open: false },
  logLevel: 'error',
});
let browser;
try {
  await server.listen();
  const url = server.resolvedUrls.local[0];
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: process.argv.includes('--software')
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--num-raster-threads=2']
      : [],
  });
  console.log('Chrome', browser.version());
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 0.5 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', response => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.addInitScript(() => {
    window.makeFixtureRng = seed => () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    Math.random = window.makeFixtureRng(739);
  });

  // Only the test browser sees these edits. No global game handle in the shipped build.
  await page.route(/\/src\/(?:main|maps\/MapManager)\.ts(?:\?.*)?$/, async route => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.includes('new WarlockBrawlGame(')
      ? source.replace('new WarlockBrawlGame(', 'window.game = new WarlockBrawlGame(')
      : source.replace(/\b(generate\w+Layout)\((?:void 0|undefined), this\.layoutRng\)/g,
          '$1(undefined, window.makeFixtureRng(830621))');
    assert.notEqual(body, source, `Test fixture no longer matches ${response.url()}`);
    await route.fulfill({ response, body });
  });
  await page.goto(url);
  await page.waitForSelector('.hero-banner img');
  assert.equal(await page.locator('#app canvas').count(), 0);
  await page.locator('#menu-start').click();
  await page.waitForSelector('#modal-economy-hero:not(.hidden)');
  assert.equal(await page.locator('#econ-hero-picker [data-hero]').count(), 4);

  await page.goto(url + '?autostart=1&map=map0');
  await page.waitForFunction(() => window.game?.lastDrawCalls > 0);
  const frames = await page.evaluate(async () => {
    const g = window.game;
    const gl = g.renderer.getContext();
    const rows = [];
    function sample(name) {
      g.updateVisuals(1, 1 / 60);
      g.renderer.info.reset();
      g.composer.render();
      gl.finish();
      const { memory, render } = g.renderer.info;
      rows.push({
        name, ...memory, calls: render.calls, triangles: render.triangles,
        lights: g.combatView.spellLightPool.length, error: gl.getError(),
        marks: g.particles.craters.filter(c => c.mesh.visible).length,
        sparks: g.particles.sparkInstanced.count,
      });
      if (gl.isContextLost()) throw new Error('WebGL context lost');
    }
    cancelAnimationFrame(g.rafId);
    g.switchMap('map0');
    sample('plain');
    g.pauseToTitle();
    for (const id of ['deepseek_chan', 'claude_chan', 'gpt_chan', 'neon_cat']) {
      g.selectHero(id, true);
      g.applySelectedRoster();
      g.rebuildSimulation();
      sample(id);
    }
    g.resumeGame();
    cancelAnimationFrame(g.rafId);
    for (const map of ['map1', 'map2', 'map3', 'map4', 'map5', 'map0']) {
      g.switchMap(map);
      sample(map);
    }
    for (let i = 0; i < 2; i++) {
      g.combatView.setCharacterStyle('glb', './models/wizard.glb');
      const deadline = performance.now() + 20000;
      while (!g.wizardVisuals.every(w => w.gltfLoaded)) {
        if (performance.now() > deadline) throw new Error('GLB load timeout');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      sample('glb' + i);
      g.combatView.setCharacterStyle('voxel', './models/wizard.glb');
      sample('voxel' + i);
    }
    const center = g.playerVisual.position.clone();
    for (let i = 0; i < 18; i++) {
      center.set((i % 6 - 2.5) * 3, 0.5, Math.floor(i / 6) * 3 - 3);
      g.particles.spawnFireExplosion(center, 'meteor', !!(i % 2));
    }
    sample('burst');
    g.switchMap('map1');
    sample('reset');
    for (const tree of g.mapManager.trees) {
      tree.alive = false;
      g.mapManager.removeTree(tree);
    }
    sample('stumps');
    g.switchMap('map2');
    for (const pillar of g.mapManager.pillars) {
      pillar.alive = false;
      g.mapManager.removeStonePillar(pillar);
    }
    sample('rubble');
    return rows;
  });
  console.table(frames);
  assert.ok(frames.every(row => row.lights === 4 && row.error === 0));
  const memory = name => {
    const { geometries, textures } = frames.find(row => row.name === name);
    return [geometries, textures];
  };
  assert.deepEqual(memory('neon_cat'), memory('plain'));
  assert.deepEqual(memory('voxel1'), memory('voxel0'));
  const burst = frames.find(row => row.name === 'burst');
  const reset = frames.find(row => row.name === 'reset');
  assert.equal(burst.marks, 12);
  assert.equal(burst.sparks, 512);
  assert.equal(reset.marks + reset.sparks, 0);

  await page.goto(url + '?preview=sfx');
  await page.locator('#sfx-run-audit').click();
  await page.waitForFunction(() => document.querySelector('#sfx-audit-report').textContent.includes('SUMMARY'));
  const summary = (await page.locator('#sfx-audit-report').textContent()).split('\n')[0];
  console.log(summary);
  assert.match(summary, /total=44 issues=0$/);
  const results = await page.evaluate(async () => {
    const { SoundManager } = await import('/src/audio/SoundManager.ts');
    const rows = [];
    for (const mix of ['meteor', 'mixed', 'meteor + giant + KO']) {
      let peak = 0;
      let overs = 0;
      for (let seed = 1729; seed < 1777; seed++) {
        Math.random = window.makeFixtureRng(seed);
        const ctx = new OfflineAudioContext(2, 88200, 44100);
        const sound = new SoundManager();
        sound.attachContext(ctx);
        await sound.preloadAll();
        for (const [index, pan] of [-0.65, 0.2, -0.25, 0.7].entries()) {
          if (mix === 'mixed') {
            const kind = ['fireball', 'giant_fireball', 'ice_bolt', 'swap_orb'][index];
            sound.playCast(kind, pan);
            sound.playHit(kind, pan);
          } else if (mix === 'meteor') {
            sound.playMeteorImpact(pan);
            sound.playKnockbackHit('meteor', 0.15, index === 1, pan);
          } else {
            sound.playHit('giant_fireball', pan);
            sound.playMeteorImpact(pan);
            sound.playKnockbackHit('giant_fireball', 0.1, index === 0, pan);
          }
        }
        if (mix === 'meteor + giant + KO') sound.playWizardKO(true, true, 0.1);
        const buffer = await ctx.startRendering();
        for (let ch = 0; ch < 2; ch++) {
          for (const value of buffer.getChannelData(ch)) {
            peak = Math.max(peak, Math.abs(value));
            if (Math.abs(value) >= 1) overs++;
          }
        }
      }
      rows.push({ mix, peak, overs });
    }
    return rows;
  });
  console.table(results);
  assert.ok(results.every(row => row.peak > 0 && row.peak < 1 && row.overs === 0));
  assert.deepEqual(errors, []);
  console.log('Browser regression passed.');
} finally {
  await browser?.close();
  await server.close();
}
