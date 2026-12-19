import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function findGltfTransformNodeModules() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const npxRoot = path.join(localAppData, 'npm-cache', '_npx');
  if (!fs.existsSync(npxRoot)) {
    throw new Error('Could not find npm _npx cache. Run: npx.cmd --yes @gltf-transform/cli --version');
  }
  for (const dir of fs.readdirSync(npxRoot)) {
    const nm = path.join(npxRoot, dir, 'node_modules');
    if (
      fs.existsSync(path.join(nm, '@gltf-transform', 'core')) &&
      fs.existsSync(path.join(nm, '@gltf-transform', 'functions')) &&
      fs.existsSync(path.join(nm, 'meshoptimizer')) &&
      fs.existsSync(path.join(nm, 'sharp'))
    ) {
      return nm;
    }
  }
  throw new Error('Cached @gltf-transform/cli with meshoptimizer+sharp not found. Run npx.cmd --yes @gltf-transform/cli --version first.');
}

function parseArgs(argv) {
  const out = {
    input: '',
    output: '',
    copy: '',
    drop: [],
    bodyNode: 'Character',
    bodyRatio: 0.0028,
    auxNode: 'Staff',
    auxRatio: 0.32,
    baseMax: 1024,
    auxMax: 512,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--input' && v) { out.input = v; i++; }
    else if (k === '--output' && v) { out.output = v; i++; }
    else if (k === '--copy' && v) { out.copy = v; i++; }
    else if (k === '--drop' && v) { out.drop.push(...v.split(',').filter(Boolean)); i++; }
    else if (k === '--body-node' && v) { out.bodyNode = v; i++; }
    else if (k === '--body-ratio' && v) { out.bodyRatio = Number(v); i++; }
    else if (k === '--aux-node' && v) { out.auxNode = v; i++; }
    else if (k === '--aux-ratio' && v) { out.auxRatio = Number(v); i++; }
    else if (k === '--base-max' && v) { out.baseMax = Number(v); i++; }
    else if (k === '--aux-max' && v) { out.auxMax = Number(v); i++; }
  }
  if (!out.input || !out.output) {
    console.error('Usage: node optimize_glb.mjs --input <in.glb> --output <out.glb> [--copy <copy.glb>] [--drop NodeA,NodeB] [--body-node Character --body-ratio 0.0028] [--aux-node Staff --aux-ratio 0.32] [--base-max 1024 --aux-max 512]');
    process.exit(1);
  }
  return out;
}

const cfg = parseArgs(process.argv.slice(2));
const NPX_NM = findGltfTransformNodeModules();

const { NodeIO } = await import(pathToFileURL(path.join(NPX_NM, '@gltf-transform/core/dist/index.js')).href);
const { prune, dedup, weldPrimitive, simplifyPrimitive } = await import(pathToFileURL(path.join(NPX_NM, '@gltf-transform/functions/dist/index.js')).href);
const { MeshoptSimplifier } = await import(pathToFileURL(path.join(NPX_NM, 'meshoptimizer/meshopt_simplifier.js')).href);

const require = createRequire(import.meta.url);
const sharp = require(path.join(NPX_NM, 'sharp'));

await MeshoptSimplifier.ready;

const io = new NodeIO();
const doc = await io.read(cfg.input);
const root = doc.getRoot();

// 1. Drop unwanted accessory nodes
for (const name of cfg.drop) {
  for (const node of root.listNodes()) {
    if (node.getName() === name) {
      console.log('Dropping node:', name);
      node.dispose();
    }
  }
}

await doc.transform(prune());

// 2. Targeted per-mesh simplification (keeps low-poly accessories crisp & preserves skinning weights)
const simplifyNodeMesh = (nodeName, ratio, error) => {
  const node = root.listNodes().find((n) => n.getName() === nodeName);
  const mesh = node?.getMesh();
  if (!mesh || ratio >= 1) return;
  for (const prim of mesh.listPrimitives()) {
    weldPrimitive(prim, { tolerance: 0.0002 });
    simplifyPrimitive(prim, {
      simplifier: MeshoptSimplifier,
      ratio,
      error,
      lockBorder: false,
    });
  }
};

simplifyNodeMesh(cfg.bodyNode, cfg.bodyRatio, 0.012);
simplifyNodeMesh(cfg.auxNode, cfg.auxRatio, 0.01);

// 3. Resize textures cleanly
const baseColorTextures = new Set();
for (const mat of root.listMaterials()) {
  const bct = mat.getBaseColorTexture();
  if (bct) baseColorTextures.add(bct);
}

for (const tex of root.listTextures()) {
  const raw = tex.getImage();
  if (!raw) continue;
  const isBase = baseColorTextures.has(tex);
  const maxDim = isBase ? cfg.baseMax : cfg.auxMax;
  const meta = await sharp(raw).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const targetW = Math.min(w, maxDim);
  const targetH = Math.min(h, maxDim);

  const outBuf = await sharp(raw)
    .resize(targetW, targetH, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: isBase ? 88 : 82, mozjpeg: true })
    .toBuffer();
  tex.setImage(new Uint8Array(outBuf));
  tex.setMimeType('image/jpeg');
  console.log(`Texture ${tex.getName()} (${isBase ? 'baseColor' : 'aux'}): ${w}x${h} -> ${targetW}x${targetH} (${(outBuf.length / 1024).toFixed(1)} KB)`);
}

await doc.transform(dedup(), prune());

let totalTris = 0;
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    const idx = prim.getIndices();
    const pos = prim.getAttribute('POSITION');
    const tris = idx ? idx.getCount() / 3 : (pos ? pos.getCount() / 3 : 0);
    totalTris += tris;
    console.log(`Final Mesh ${mesh.getName()}: ${Math.round(tris).toLocaleString()} tris | attrs=[${prim.listSemantics().join(', ')}]`);
  }
}
console.log(`Total Triangles: ${Math.round(totalTris).toLocaleString()}`);

fs.mkdirSync(path.dirname(cfg.output), { recursive: true });
await io.write(cfg.output, doc);
if (cfg.copy) {
  fs.mkdirSync(path.dirname(cfg.copy), { recursive: true });
  fs.copyFileSync(cfg.output, cfg.copy);
}
const mb = fs.statSync(cfg.output).size / (1024 * 1024);
console.log(`Saved ${cfg.output} (${mb.toFixed(2)} MB)`);
