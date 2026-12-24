import * as THREE from 'three';

/** Dispose resources owned by one removed subtree. GLB instances share template buffers and textures. */
export function disposeObject(root: THREE.Object3D, sharedGltfBuffers = false): void {
  const owned = new Set<{ dispose(): void }>();
  root.traverse((node) => {
    if (node instanceof THREE.InstancedMesh) owned.add(node);
    if (node instanceof THREE.SkinnedMesh) owned.add(node.skeleton);
    if (!(node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Sprite)) return;
    // Three uses a single internal quad shared by every sprite.
    if (!sharedGltfBuffers && !(node instanceof THREE.Sprite)) owned.add(node.geometry);
    for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
      owned.add(mat);
      if (!sharedGltfBuffers && 'map' in mat && mat.map instanceof THREE.Texture) owned.add(mat.map);
    }
  });
  for (const resource of owned) resource.dispose();
}
