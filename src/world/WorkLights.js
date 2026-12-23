/**
 * Match each existing industrial fitting with its light source. Static illumination
 * is baked once by the renderer. The only moving part is the beacon pulse.
 */
import * as THREE from 'three';
import { harbourDetail } from './Harbour.js';
import { taperGlass } from './LampDetail.js';

const WARM = 0xffba67, COOL = 0xc3e3ff;
// Local centre, radius, colour, power, range, attached to a wall.
const BULBS = {
  lamp_post: [0, 3.322, 0, 0.183, WARM, 63, 7.6, false],
  lamp_street: [0, 0.731, 0.614, 0.18, WARM, 38, 6.4, true],
  lamp_wall: [0, 0, 0.094, 0.088, WARM, 38, 5.3, true],
  lamp_security: [0, -0.207, 0.284, 0.126, COOL, 54, 7.2, true],
  lamp_cage: [0, -0.707, 0, 0.105, WARM, 20, 4.6, true],
  lamp_hang: [0, -1.213, 0, 0.133, COOL, 105, 10.4, false],
};

// One instanced, depth-tested quad per bulb. The small offset towards the viewer
// puts the glow on the outside of each lamp's existing opaque glass.
const VERTEX = /* glsl */`
attribute vec3 source, tint;
attribute vec3 sizePhase;
uniform float clock;
varying vec2 offset;
varying vec3 emission;
varying float bulb;
void main() {
  vec4 p = modelViewMatrix * vec4( source, 1.0 );
  float dist = length( p.xyz );
  float power = exp( -0.012 * dist );
  float phase = sizePhase.y;
  if ( phase > 0.0 ) power *= 0.06 + 1.8 * smoothstep( 0.69, 0.99, sin( clock * 3.03 + 6.283 * phase ) );
  emission = tint * power;
  bulb = sizePhase.z;
  offset = position.xy;
  p.xyz -= normalize( p.xyz ) * sizePhase.x * mix( 0.08, 1.25, min( bulb, 1.0 ) );
  p.xy += offset * max( sizePhase.x, 0.002 * dist ) * 10.0;
  gl_Position = projectionMatrix * p;
}`;
const FRAGMENT = /* glsl */`
varying vec2 offset;
varying vec3 emission;
varying float bulb;
void main() {
  float r = length( offset );
  // Keep beacon lenses sharp. Frosted industrial glass scatters the source.
  float source = bulb > 1.5 ? 6.0 * exp( -274.0 * r * r ) : bulb * 8.0 * ( 1.0 - smoothstep( 0.045, 0.085, r ) );
  float halo = 0.62 * exp( -10.0 * r ) + 0.095 * exp( -4.2 * r );
  gl_FragColor = vec4( emission * ( source + halo * ( 1.0 - smoothstep( 0.7, 1.0, r ) ) ), 1.0 );
}`;

/** Build a single draw for the lights and attach the steelwork regardless of time of day. */
export class WorkLights {
  constructor(ctx, props, noise, extra = []) {
    const { mesh, lenses, lamps: fixtures, emitters = [] } = harbourDetail(noise, props);
    taperGlass(lenses, fixtures);
    const lamps = fixtures.filter((entry) => !entry.pane);
    ctx.world?.fxEmitters.push(...emitters);
    lamps.push(...extra);
    ctx.scene.add(mesh, lenses);
    for (const prop of props) {
      if (!Object.hasOwn(BULBS, prop.name)) continue;
      const [x, y, z, radius, tint, power, range, wall] = BULBS[prop.name];
      const position = new THREE.Vector3(x, y, z).applyMatrix4(prop.matrix);
      // Leave a few cold bays among the long runs of lamps.
      if (prop.name === 'lamp_hang' && (position.x === 9 || position.x === -9 && position.z < 0)) continue;
      const amber = prop.name === 'lamp_hang' && position.z < 0;
      const color = new THREE.Color(amber ? 0xffcf92 : tint);
      const normal = wall ? new THREE.Vector3(0, 0, 1).applyQuaternion(prop.quaternion) : null;
      const lens = prop.name === 'lamp_street' || prop.name === 'lamp_post';
      lamps.push({ position, normal, color, radius: radius * prop.scale, power, range, lens });
    }
    ctx.render?.fixtures?.bake(lamps.filter((lamp) => lamp.power));
    const geometry = new THREE.InstancedBufferGeometry();
    const plane = new THREE.PlaneGeometry(2, 2);
    geometry.setIndex(plane.index);
    geometry.setAttribute('position', plane.attributes.position);
    for (const [name, size, get] of [
      ['source', 3, (lamp) => lamp.position.toArray()],
      ['tint', 3, (lamp) => lamp.color.toArray()],
      ['sizePhase', 3, (lamp) => [lamp.radius, lamp.pulse ?? 0, lamp.lens ? 0 : lamp.power ? 2 : 1]],
    ]) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(lamps.flatMap(get)), size));
    geometry.instanceCount = lamps.length;
    this.clock = { value: 0 };
    const material = new THREE.ShaderMaterial({
      name: 'Depot lights', vertexShader: VERTEX, fragmentShader: FRAGMENT, uniforms: { clock: this.clock },
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
    });
    const lights = new THREE.Mesh(geometry, material);
    lights.name = 'Quayside lighting';
    lights.frustumCulled = false;
    lights.renderOrder = 1;
    lights.raycast = () => {};
    const setLighting = (value) => { lights.visible = lenses.visible = value === 'dusk'; };
    setLighting(ctx.settings.get('lighting'));
    ctx.events.on('settings:changed', ({ key, value }) => { if (key === 'lighting') setLighting(value); });
    ctx.scene.add(lights);
  }

  update(dt) { this.clock.value += dt; }
}
