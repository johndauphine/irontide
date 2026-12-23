/**
 * Small things on the ground fall between shadow-map texels. Add soft contact
 * beneath their footprints, including moving cans and drums. One draw for all.
 */
import * as THREE from 'three';

const vertexShader = /* glsl */`
attribute vec4 centre;
attribute vec4 footprint;
attribute vec2 axis;
varying vec2 local;
varying vec4 shape;
varying float strength;
void main() {
  float radius = min( footprint.x, footprint.y ) * footprint.z;
  float penumbra = 0.09 + 0.32 * radius + 0.18 * max( footprint.x, footprint.y );
  shape = vec4( footprint.xy - radius, radius, penumbra );
  local = position.xy * ( footprint.xy + penumbra );
  vec2 p = mat2( axis, vec2( -axis.y, axis.x ) ) * local;
  vec4 eye = viewMatrix * vec4( centre.xyz + vec3( p.x, 0.0, p.y ), 1.0 );
  strength = centre.w * footprint.w * ( 1.0 - smoothstep( 14.0, 42.0, -eye.z ) );
  gl_Position = projectionMatrix * eye;
}`;
const fragmentShader = /* glsl */`
varying vec2 local;
varying vec4 shape;
varying float strength;
void main() {
  vec2 d = abs( local ) - shape.xy;
  float dist = length( max( d, vec2( 0.0 ) ) ) + min( max( d.x, d.y ), 0.0 ) - shape.z;
  float contact = 1.0 - smoothstep( -0.035, shape.w, dist );
  gl_FragColor = vec4( 0.0, 0.0, 0.0, strength * contact * contact );
}`;

const right = new THREE.Vector3(), up = new THREE.Vector3(), back = new THREE.Vector3();
const forward = new THREE.Vector3(), side = new THREE.Vector3(), centre = new THREE.Vector3();
const vertical = new THREE.Vector3(0, 1, 0);

export class ContactShadows {
  constructor(scene, props) {
    const eligible = props.filter(p => p.position.y < 0.13 && p.position.y >= 0
      && /^(barrel_|jerry_|crate_|pallet|generator|compressor|welder|tyre|car$|barrier|trashcan|tote_)/.test(p.name));
    const geometry = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setIndex(quad.index);
    geometry.instanceCount = eligible.length;
    for (const [name, n] of [['centre', 4], ['footprint', 4], ['axis', 2]]) {
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(n * eligible.length), n));
    }
    this.data = geometry.attributes;
    eligible.forEach((p, i) => {
      p.contact = { i, floor: p.position.y, curved: /^(tyre|barrel_|trashcan)/.test(p.name) };
      this.place(p);
    });
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6,
    }));
    mesh.name = 'Ground contacts';
    mesh.frustumCulled = false;
    mesh.renderOrder = -499999; // After the markings on the ground.
    mesh.raycast = () => {};
    scene.add(mesh);
  }

  /** Project the oriented box onto the floor. Lifted or missing objects cast no contact. */
  place(p) {
    if (!p.contact) return;
    const { i, floor, curved } = p.contact;
    const { min, max, scale, quaternion } = p;
    right.set(1, 0, 0).applyQuaternion(quaternion);
    up.set(0, 1, 0).applyQuaternion(quaternion);
    back.set(0, 0, 1).applyQuaternion(quaternion);
    side.copy(Math.abs(right.y) < 0.85 ? right : back).setY(0).normalize();
    forward.crossVectors(side, vertical);
    const extent = n => scale * 0.5 * (Math.abs(n.dot(right)) * (max[0] - min[0])
      + Math.abs(n.dot(up)) * (max[1] - min[1]) + Math.abs(n.dot(back)) * (max[2] - min[2]));
    centre.set((min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5).applyMatrix4(p.matrix);
    const lift = centre.y - extent(vertical) - floor;
    // Parked cars retain the covered car's footprint after its model is swapped.
    const opacity = p.shown || p.parked ? 1 - THREE.MathUtils.smoothstep(lift, 0.01, 0.31) : 0;
    const data = this.data;
    data.centre.setXYZW(i, centre.x, floor + 0.008, centre.z, opacity);
    data.footprint.setXYZW(i, extent(side), extent(forward), curved ? 0.98 : 0.2, p.name === 'car' ? 0.68 : 0.54);
    data.axis.setXY(i, side.x, side.z);
    data.centre.needsUpdate = data.footprint.needsUpdate = data.axis.needsUpdate = true;
  }
}
