import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

// Enforce direct allocations at the frame callbacks themselves. This complements
// the renderer.info / browser checks, it cannot measure transitive allocations.
const lightSites: string[] = [];
const hotSites: string[] = [];
const hotCallbacks = new Set(['loop', 'animate', 'update', 'updateVisuals', 'syncSpellLightPool', 'fixedUpdate']);
const forbidden = /^(?:Object3D|Vector[234]|Quaternion|Mesh|InstancedMesh|\w*Material)$/;
for (const file of fs.readdirSync('src', { recursive: true })) {
  if (!file.endsWith('.ts')) continue;
  const name = path.join('src', file);
  const source = ts.createSourceFile(name, fs.readFileSync(name, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node, hot = false) {
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) ||
        ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) {
      if (node.name && hotCallbacks.has(node.name.getText(source))) hot = true;
    }
    if (ts.isNewExpression(node)) {
      const type = node.expression.getText(source).split('.').at(-1)!;
      if (type === 'PointLight') lightSites.push(name);
      if (hot && forbidden.test(type)) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        hotSites.push(`${name}:${line + 1} new ${type}`);
      }
    }
    ts.forEachChild(node, child => visit(child, hot));
  }
  visit(source);
}
assert.deepEqual(lightSites, [path.join('src', 'render', 'CombatView.ts')]);
assert.deepEqual(hotSites, []);

const seen = new Set<string>();
function checkHeadless(file: string) {
  if (seen.has(file)) return;
  seen.add(file);
  const source = fs.readFileSync(file, 'utf8');
  for (const { fileName } of ts.preProcessFile(source).importedFiles) {
    if (fileName.startsWith('node:')) continue;
    assert.ok(fileName.startsWith('.'), `${file} imports ${fileName} in the headless graph`);
    checkHeadless(path.join(path.dirname(file), fileName));
  }
}
checkHeadless('scripts/simulate_economy.ts');
assert.ok(seen.has(path.join('src', 'core', 'MatchSimulation.ts')));
assert.ok(fs.statSync('public/models/wizard.glb').size > 0);
console.log(`✓ ${seen.size} headless modules, spell-light placement, hot constructors, GLB retained`);
