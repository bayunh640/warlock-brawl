import assert from 'node:assert/strict';
import { VoxelGrid } from '../src/entities/models/VoxelMeshBuilder.ts';
import { Vector3 } from 'three';
import type { BufferGeometry } from 'three';

// Check winding, coverage and normals independently of the number of merged faces.
function surface(geo: BufferGeometry): number {
  const index = geo.index!;
  const pos = geo.attributes.position;
  const normal = geo.attributes.normal;
  let area = 0;
  for (let i = 0; i < index.count; i += 3) {
    const a = new Vector3().fromBufferAttribute(pos, index.getX(i));
    const b = new Vector3().fromBufferAttribute(pos, index.getX(i + 1));
    const c = new Vector3().fromBufferAttribute(pos, index.getX(i + 2));
    const cross = b.sub(a).cross(c.sub(a));
    const n = new Vector3().fromBufferAttribute(normal, index.getX(i));
    assert.ok(cross.dot(n) > 0);
    area += cross.length() / 2;
  }
  return area;
}

const white = 0xffffff;
const bar = new VoxelGrid().box(-3, 0, 1, 4, 0, 1, white).compile(0.5, [2, 0, 1]);
assert.equal(surface(bar.solidGeo!), 34 * 0.25);
assert.ok(bar.solidTris < 2 * 34);
assert.equal(bar.emissiveGeo, null);

const mixed = new VoxelGrid().set(0, 0, 0, white).set(1, 0, 0, white, true).compile(1);
assert.equal(surface(mixed.solidGeo!), 5);
assert.equal(surface(mixed.emissiveGeo!), 5);
assert.ok(mixed.emissiveGeo!.attributes.color.getX(0) > 1);

const colored = new VoxelGrid().set(0, 0, 0, white).set(1, 0, 0, 0).compile(1);
assert.equal(colored.solidTris, 20, 'Never extend a run across a color change');

const step = new VoxelGrid().box(0, 0, 0, 2, 0, 0, white).set(2, 1, 0, white).compile(1);
assert.equal(surface(step.solidGeo!), 18);
const top = step.solidGeo!.attributes;
const levels = new Set<number>();
for (let i = 0; i < top.normal.count; i++) {
  if (top.normal.getY(i) === 1) levels.add(top.color.getX(i));
}
assert.ok(levels.size > 1, 'Keep the shadow gradient at the foot of a step');
console.log('[PASS] Voxel face coverage, winding, mixed materials, color and ambient occlusion');
