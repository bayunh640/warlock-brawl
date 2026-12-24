import * as THREE from 'three';

/**
 * Face-culled procedural voxel mesh compiler with baked 4-level corner Ambient Occlusion
 * and subtle directional face shading (MagicaVoxel / Crossy Road aesthetic).
 *
 * All solid voxels compile into a single indexed BufferGeometry with linear vertex colors
 * (zero textures and one draw per opaque part).
 */

export interface VoxelCell {
  color: number;
  emissive?: boolean;
}

export interface CompiledVoxelPart {
  solidGeo: THREE.BufferGeometry | null;
  emissiveGeo: THREE.BufferGeometry | null;
  solidTris: number;
  emissiveTris: number;
}

interface FaceDef {
  dir: [number, number, number];
  /** 4 corners in CCW winding order viewed from outside the face. */
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  /** Tangent basis (u, v) on the face plane for corner AO neighbor lookup. */
  uAxis: [number, number, number];
  vAxis: [number, number, number];
  /** Corner signs (su, sv) matching each of the 4 corners. */
  cornerSigns: [[number, number], [number, number], [number, number], [number, number]];
  /** Subtle directional face multiplier so flat voxel silhouettes read crisply. */
  shade: number;
}

const FACES: readonly FaceDef[] = [
  // +X (right)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uAxis: [0, 0, 1],
    vAxis: [0, 1, 0],
    cornerSigns: [
      [1, -1],
      [-1, -1],
      [-1, 1],
      [1, 1],
    ],
    shade: 0.94,
  },
  // -X (left)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uAxis: [0, 0, 1],
    vAxis: [0, 1, 0],
    cornerSigns: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    shade: 0.92,
  },
  // +Y (top)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, 1],
    cornerSigns: [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ],
    shade: 1.04,
  },
  // -Y (bottom)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, 1],
    cornerSigns: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    shade: 0.78,
  },
  // +Z (front)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    shade: 1.0,
  },
  // -Z (back)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 1, 0],
    cornerSigns: [
      [1, -1],
      [-1, -1],
      [-1, 1],
      [1, 1],
    ],
    shade: 0.89,
  },
];

// Classic 4-level voxel corner AO weights (3 occluders -> 0 occluders)
const AO_CURVE = [0.68, 0.79, 0.89, 1.0] as const;

function voxelKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export type LegendEntry = number | { color: number; emissive?: boolean } | null | undefined;

export class VoxelGrid {
  private readonly cells = new Map<string, { x: number; y: number; z: number; cell: VoxelCell }>();

  public set(x: number, y: number, z: number, color: number, emissive = false): this {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iz = Math.round(z);
    this.cells.set(voxelKey(ix, iy, iz), { x: ix, y: iy, z: iz, cell: { color, emissive } });
    return this;
  }

  public clear(x: number, y: number, z: number): this {
    this.cells.delete(voxelKey(Math.round(x), Math.round(y), Math.round(z)));
    return this;
  }

  public has(x: number, y: number, z: number): boolean {
    return this.cells.has(voxelKey(x, y, z));
  }

  public get(x: number, y: number, z: number): VoxelCell | undefined {
    return this.cells.get(voxelKey(x, y, z))?.cell;
  }

  /** Inclusive 3D axis-aligned voxel box fill. */
  public box(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    color: number,
    emissive = false,
  ): this {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1);
    const maxZ = Math.max(z0, z1);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          this.set(x, y, z, color, emissive);
        }
      }
    }
    return this;
  }

  /** Inclusive 3D box carve (deletes voxels inside the box). */
  public clearBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): this {
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    const minZ = Math.min(z0, z1);
    const maxZ = Math.max(z0, z1);
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          this.clear(x, y, z);
        }
      }
    }
    return this;
  }

  /** Paints an X-Y pixel art grid onto a given Z plane (row 0 = yTop, col 0 = xLeft). */
  public paintXY(
    z: number,
    xLeft: number,
    yTop: number,
    rows: readonly string[],
    legend: Record<string, LegendEntry>,
  ): this {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const y = yTop - r;
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === '.' || ch === ' ') continue;
        const entry = legend[ch];
        if (entry === null || entry === undefined) continue;
        if (typeof entry === 'number') {
          this.set(xLeft + c, y, z, entry, false);
        } else {
          this.set(xLeft + c, y, z, entry.color, Boolean(entry.emissive));
        }
      }
    }
    return this;
  }

  /** Paints an X-Z horizontal layer at height y (row 0 = zBack or zStart, col 0 = xLeft). */
  public paintXZ(
    y: number,
    xLeft: number,
    zStart: number,
    rows: readonly string[],
    legend: Record<string, LegendEntry>,
  ): this {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const z = zStart + r;
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === '.' || ch === ' ') continue;
        const entry = legend[ch];
        if (entry === null || entry === undefined) continue;
        if (typeof entry === 'number') {
          this.set(xLeft + c, y, z, entry, false);
        } else {
          this.set(xLeft + c, y, z, entry.color, Boolean(entry.emissive));
        }
      }
    }
    return this;
  }

  /**
   * Compiles the voxel grid into face-culled solid + emissive BufferGeometries.
   *
   * @param voxelSize World-space edge length of 1 voxel.
   * @param pivot Voxel-coordinate origin that maps to (0, 0, 0) in local geometry space.
   * @param emissiveHdrGain Linear color multiplier applied to emissive voxels (e.g. 1.55 for Bloom).
   */
  public compile(
    voxelSize: number,
    pivot: [number, number, number] = [0, 0, 0],
    emissiveHdrGain = 1.5,
  ): CompiledVoxelPart {
    const solidPos: number[] = [];
    const solidNorm: number[] = [];
    const solidCol: number[] = [];
    const solidIdx: number[] = [];

    const emPos: number[] = [];
    const emNorm: number[] = [];
    const emCol: number[] = [];
    const emIdx: number[] = [];

    const tmpColor = new THREE.Color();
    const [px, py, pz] = pivot;
    // A run extends only through consecutive, fully lit faces of the same color.
    // Keep shaded quads separate so the four AO corners and their diagonals survive.
    const runs = FACES.map(() => new Map<VoxelCell, number>());
    const aoLevels = [3, 3, 3, 3];

    for (const entry of this.cells.values()) {
      const { x, y, z, cell } = entry;
      const isEmissive = Boolean(cell.emissive);
      tmpColor.setHex(cell.color);

      const posArr = isEmissive ? emPos : solidPos;
      const normArr = isEmissive ? emNorm : solidNorm;
      const colArr = isEmissive ? emCol : solidCol;
      const idxArr = isEmissive ? emIdx : solidIdx;

      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        const nx = x + face.dir[0];
        const ny = y + face.dir[1];
        const nz = z + face.dir[2];

        // Both solid and emissive voxels are opaque.
        if (this.has(nx, ny, nz)) continue;

        let flat = true;
        if (!isEmissive) {
          for (let c = 0; c < 4; c++) {
            const [su, sv] = face.cornerSigns[c];
            const s1 = this.has(
              nx + face.uAxis[0] * su,
              ny + face.uAxis[1] * su,
              nz + face.uAxis[2] * su,
            )
              ? 1
              : 0;
            const s2 = this.has(
              nx + face.vAxis[0] * sv,
              ny + face.vAxis[1] * sv,
              nz + face.vAxis[2] * sv,
            )
              ? 1
              : 0;
            const cr =
              s1 && s2
                ? 1
                : this.has(
                      nx + face.uAxis[0] * su + face.vAxis[0] * sv,
                      ny + face.uAxis[1] * su + face.vAxis[1] * sv,
                      nz + face.uAxis[2] * su + face.vAxis[2] * sv,
                    )
                  ? 1
                  : 0;
            const level = s1 && s2 ? 0 : 3 - (s1 + s2 + cr);
            aoLevels[c] = level;
            if (level !== 3) flat = false;
          }
        }

        const baseVertex = posArr.length / 3;
        if (flat) {
          const [ux, uy, uz] = face.uAxis;
          const prev = this.get(x - ux, y - uy, z - uz);
          const start = prev && prev.color === cell.color && prev.emissive === cell.emissive
            ? runs[f].get(prev) : undefined;
          runs[f].set(cell, start ?? baseVertex);
          if (start !== undefined) {
            // Advance just the two vertices on the positive U edge.
            const axis = ux ? 0 : uy ? 1 : 2;
            const end = ((x - px) * ux + (y - py) * uy + (z - pz) * uz + 1) * voxelSize;
            for (let c = 0; c < 4; c++) {
              if (face.cornerSigns[c][0] > 0) posArr[(start + c) * 3 + axis] = end;
            }
            continue;
          }
        }

        for (let c = 0; c < 4; c++) {
          const corner = face.corners[c];
          posArr.push(
            (x + corner[0] - px) * voxelSize,
            (y + corner[1] - py) * voxelSize,
            (z + corner[2] - pz) * voxelSize,
          );
          normArr.push(face.dir[0], face.dir[1], face.dir[2]);
          const shade = isEmissive ? emissiveHdrGain : AO_CURVE[aoLevels[c]] * face.shade;
          colArr.push(tmpColor.r * shade, tmpColor.g * shade, tmpColor.b * shade);
        }

        // Flip quad triangulation when AO is asymmetric so shading stays smooth
        if (!flat && aoLevels[0] + aoLevels[2] > aoLevels[1] + aoLevels[3]) {
          idxArr.push(
            baseVertex,
            baseVertex + 1,
            baseVertex + 2,
            baseVertex,
            baseVertex + 2,
            baseVertex + 3,
          );
        } else {
          idxArr.push(
            baseVertex + 1,
            baseVertex + 2,
            baseVertex + 3,
            baseVertex + 1,
            baseVertex + 3,
            baseVertex,
          );
        }
      }
    }

    const buildGeo = (
      pos: number[],
      norm: number[],
      col: number[],
      idx: number[],
    ): THREE.BufferGeometry | null => {
      if (idx.length === 0) return null;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      geo.computeBoundingSphere();
      return geo;
    };

    return {
      solidGeo: buildGeo(solidPos, solidNorm, solidCol, solidIdx),
      emissiveGeo: buildGeo(emPos, emNorm, emCol, emIdx),
      solidTris: Math.floor(solidIdx.length / 3),
      emissiveTris: Math.floor(emIdx.length / 3),
    };
  }
}
