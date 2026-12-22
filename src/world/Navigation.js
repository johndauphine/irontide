/**
 * Path finding on the walkable grid that tools/level_nav.py makes from the collision geometry.
 *
 * Nodes are grid cells with a height, so floors above each other (hall floor, mezzanine, roof) are
 * separate nodes. A* runs over them, then the path is pulled straight with walk tests on the same grid.
 */
import * as THREE from 'three';

const STEP = 0.42; // Largest height change between neighbouring cells, the same as in the generator.
const MAX_EXPANSIONS = 40000; // More than the whole grid needs, so a route is always found when there is one.
const NEIGHBOURS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

export class Navigation {
  /** @param {{cell:number, origin:number[], size:number[], nodes:number[]}} data From level.json. */
  constructor(data) {
    this.cell = data.cell;
    [this.x0, this.z0] = data.origin;
    [this.nx, this.nz] = data.size;
    const count = data.nodes.length / 3;
    this.count = count;
    this.ix = new Int16Array(count); this.iz = new Int16Array(count); this.y = new Float32Array(count);
    /** First node of each column, and the next node in the same column. */
    this.first = new Int32Array(this.nx * this.nz).fill(-1);
    this.next = new Int32Array(count).fill(-1);
    for (let i = 0; i < count; i += 1) {
      this.ix[i] = data.nodes[i * 3]; this.iz[i] = data.nodes[i * 3 + 1]; this.y[i] = data.nodes[i * 3 + 2] / 100;
      const column = this.iz[i] * this.nx + this.ix[i];
      this.next[i] = this.first[column]; this.first[column] = i;
    }
    this.cost = new Float32Array(count); this.parent = new Int32Array(count);
    this.stamp = new Uint32Array(count); this.closed = new Uint32Array(count); this.run = 0;
    this.heap = []; this.score = new Float32Array(count);
    this.#measureClearance();
  }

  /** Cells close to a wall cost more, so soldiers keep a natural distance from corners. */
  #measureClearance() {
    this.penalty = new Float32Array(this.count);
    for (let i = 0; i < this.count; i += 1) {
      let missing = 0;
      for (const [dx, dz] of NEIGHBOURS) if (this.#nodeAt(this.ix[i] + dx, this.iz[i] + dz, this.y[i], STEP) < 0) missing += 1;
      this.penalty[i] = missing * 0.12;
    }
  }

  #nodeAt(ix, iz, y, tolerance) {
    if (ix < 0 || iz < 0 || ix >= this.nx || iz >= this.nz) return -1;
    let best = -1, bestGap = tolerance;
    for (let n = this.first[iz * this.nx + ix]; n >= 0; n = this.next[n]) {
      const gap = Math.abs(this.y[n] - y);
      if (gap < bestGap) { bestGap = gap; best = n; }
    }
    return best;
  }

  /** Nearest node to a position, or -1. Searches outward up to `reach` metres. */
  nearest(p, reach = 3) {
    const cx = Math.floor((p.x - this.x0) / this.cell), cz = Math.floor((p.z - this.z0) / this.cell);
    const rings = Math.ceil(reach / this.cell);
    for (let r = 0; r <= rings; r += 1) {
      let best = -1, bestDistance = Infinity;
      for (let dz = -r; dz <= r; dz += 1) for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 1 : Math.max(2 * r, 1)) {
        const n = this.#nodeAt(cx + dx, cz + dz, p.y, 1.3);
        if (n < 0) continue;
        const d = dx * dx + dz * dz + (this.y[n] - p.y) ** 2 * 4;
        if (d < bestDistance) { bestDistance = d; best = n; }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Centre of a node in world space. */
  point(n, target = new THREE.Vector3()) {
    return target.set(this.x0 + (this.ix[n] + 0.5) * this.cell, this.y[n], this.z0 + (this.iz[n] + 0.5) * this.cell);
  }

  /** @returns {THREE.Vector3[]} Waypoints after `from`, ending at `to`. Empty when there is no route. */
  findPath(from, to) {
    const start = this.nearest(from), goal = this.nearest(to);
    if (start < 0 || goal < 0) return [];
    if (start === goal) return [to.clone()];
    const run = ++this.run, { heap } = this;
    heap.length = 0;
    this.stamp[start] = run; this.cost[start] = 0; this.parent[start] = -1; this.score[start] = 0;
    this.#push(start);
    let found = false;
    for (let expansions = 0; heap.length && expansions < MAX_EXPANSIONS; expansions += 1) {
      const n = this.#pop();
      if (n === goal) { found = true; break; }
      if (this.closed[n] === run) continue;
      this.closed[n] = run;
      const x = this.ix[n], z = this.iz[n], y = this.y[n];
      for (const [dx, dz, length] of NEIGHBOURS) {
        const m = this.#nodeAt(x + dx, z + dz, y, STEP);
        if (m < 0 || this.closed[m] === run) continue;
        // A diagonal step must not cut a corner.
        if (dx && dz && (this.#nodeAt(x + dx, z, y, STEP) < 0 || this.#nodeAt(x, z + dz, y, STEP) < 0)) continue;
        const cost = this.cost[n] + length * (1 + this.penalty[m]);
        if (this.stamp[m] === run && cost >= this.cost[m]) continue;
        this.stamp[m] = run; this.cost[m] = cost; this.parent[m] = n;
        this.score[m] = cost + Math.hypot(this.ix[m] - this.ix[goal], this.iz[m] - this.iz[goal]);
        this.#push(m);
      }
    }
    if (!found) return [];
    const nodes = [];
    for (let n = goal; n >= 0; n = this.parent[n]) nodes.push(n);
    nodes.reverse();
    // String pulling: skip every waypoint that can be walked past in a straight line.
    const path = [];
    let anchor = 0;
    for (let i = 2; i < nodes.length; i += 1) {
      if (this.#walkable(nodes[anchor], nodes[i])) continue;
      anchor = i - 1; path.push(this.point(nodes[anchor]));
    }
    path.push(to.clone().setY(this.y[goal]));
    return path;
  }

  /** True when a straight line between two nodes stays on the grid. */
  #walkable(a, b) {
    const dx = this.ix[b] - this.ix[a], dz = this.iz[b] - this.iz[a];
    const steps = Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) * 2);
    let y = this.y[a];
    for (let i = 1; i <= steps; i += 1) {
      const n = this.#nodeAt(Math.round(this.ix[a] + dx * i / steps), Math.round(this.iz[a] + dz * i / steps), y, STEP);
      if (n < 0 || this.penalty[n] > 0.3) return false;
      y = this.y[n];
    }
    return Math.abs(y - this.y[b]) < 0.1;
  }

  #push(n) {
    const { heap, score } = this;
    let i = heap.push(n) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (score[heap[up]] <= score[n]) break;
      heap[i] = heap[up]; i = up;
    }
    heap[i] = n;
  }

  #pop() {
    const { heap, score } = this;
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let child = i * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && score[heap[child + 1]] < score[heap[child]]) child += 1;
        if (score[heap[child]] >= score[last]) break;
        heap[i] = heap[child]; i = child;
      }
      heap[i] = last;
    }
    return top;
  }
}
