/**
 * Motion capture clips. Bone rotations are stored as global rotations relative to the rest pose, in
 * game axes, so blending clips and rebuilding joint positions needs no knowledge of the source rig.
 * File layout: see tools/enemies_animations.py.
 */
import { Quaternion, Vector3 } from 'three';


/** One pose: global rotations for every bone of our skeleton and the pelvis position. */
export class Pose {
  constructor(boneCount) {
    this.rotation = Array.from({ length: boneCount }, () => new Quaternion());
    this.pelvis = new Vector3();
  }
}

export class MotionLibrary {
  /** @param {ArrayBuffer} buffer @param {string[]} boneNames names in skeleton order */
  constructor(buffer, boneNames) {
    const length = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length)));
    const base = 4 + length;
    this.tracks = header.tracks.map((name) => boneNames.indexOf(name));
    this.twists = [];
    boneNames.forEach((name, index) => { if (name.endsWith('ForeTwist')) this.twists.push([index, boneNames.indexOf(name.replace('ForeTwist', 'Forearm'))]); });
    this.clips = {};
    for (const [name, info] of Object.entries(header.clips)) {
      const count = info.frames * header.tracks.length * 4;
      this.clips[name] = {
        ...info, name, duration: info.frames / info.fps, phaseOffset: 0,
        rotations: new Int16Array(buffer, base + info.offset, count),
        pelvis: new Int16Array(buffer, base + info.offset + count * 2, info.frames * 3),
      };
    }
  }

  /**
   * Add a weighted sample to a pose. Call `begin` first and `end` after the last clip.
   * @param {number} phase position in the loop, 0..1 (wraps)
   */
  add(pose, clip, phase, weight) {
    if (weight < 1e-3) return;
    const x = (((phase + clip.phaseOffset) % 1) + 1) % 1 * clip.frames;
    const a = Math.floor(x) % clip.frames, b = (a + 1) % clip.frames, t = x - Math.floor(x);
    const stride = this.tracks.length * 4, data = clip.rotations, k = weight / 32767;
    for (let i = 0; i < this.tracks.length; i += 1) {
      const ia = a * stride + i * 4, ib = b * stride + i * 4;
      let bx = data[ib], by = data[ib + 1], bz = data[ib + 2], bw = data[ib + 3];
      if (data[ia] * bx + data[ia + 1] * by + data[ia + 2] * bz + data[ia + 3] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
      const q = pose.rotation[this.tracks[i]];
      let x1 = (data[ia] + (bx - data[ia]) * t) * k, y1 = (data[ia + 1] + (by - data[ia + 1]) * t) * k;
      let z1 = (data[ia + 2] + (bz - data[ia + 2]) * t) * k, w1 = (data[ia + 3] + (bw - data[ia + 3]) * t) * k;
      if (q._x * x1 + q._y * y1 + q._z * z1 + q._w * w1 < 0) { x1 = -x1; y1 = -y1; z1 = -z1; w1 = -w1; }
      q._x += x1; q._y += y1; q._z += z1; q._w += w1;
    }
    const p = clip.pelvis, s = weight / 8192;
    pose.pelvis.x += (p[a * 3] + (p[b * 3] - p[a * 3]) * t) * s;
    pose.pelvis.y += (p[a * 3 + 1] + (p[b * 3 + 1] - p[a * 3 + 1]) * t) * s;
    pose.pelvis.z += (p[a * 3 + 2] + (p[b * 3 + 2] - p[a * 3 + 2]) * t) * s;
  }

  begin(pose) {
    for (const q of pose.rotation) { q._x = q._y = q._z = q._w = 0; }
    pose.pelvis.set(0, 0, 0);
  }

  end(pose) {
    for (const [twist, source] of this.twists) pose.rotation[twist].copy(pose.rotation[source]);
    for (const q of pose.rotation) q.normalize();
  }

  /**
   * Shift every walking clip so that phase 0 is the moment the left foot is farthest forward.
   * Without this, blending a walk into a run would mix a left step with a right step.
   * @param {(pose: Pose) => Vector3} leftAnkle
   */
  alignPhases(leftAnkle) {
    const pose = new Pose(this.tracks.length + this.twists.length);
    for (const clip of Object.values(this.clips)) {
      if (!clip.speed) continue;
      let best = Infinity, at = 0;
      for (let frame = 0; frame < clip.frames; frame += 1) {
        this.begin(pose); this.add(pose, clip, frame / clip.frames, 1); this.end(pose);
        const z = leftAnkle(pose).z;
        if (z < best) { best = z; at = frame; }
      }
      clip.phaseOffset = at / clip.frames;
    }
  }
}
