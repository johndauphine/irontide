/** Hardware and glazing for fittings seen from the roof and the market. */
import * as THREE from 'three';

const STEEL = 0x646d70, DARK = 0x252c2c, BOLT = 0xb5b1a4, WIRE = 0x191d1d, BRASS = 0xbe884b;

/** Cast side pivots, cooling ribs, a cowl, the conduit to the back box and wall anchors. */
function flood(m, x) {
  m.box(x, 5.792, 10.027, 0.236, 0.954, 0.053, STEEL);
  for (const z of [10.188, 10.581]) m.box(x, 6.143, z, 0.126, 0.145, 0.035, STEEL);
  for (const side of [-1, 1]) {
    const end = x + side * 0.375;
    for (const y of [5.364, 6.22]) m.pipe(x + side * 0.084, y, 10.064, 0.036, 0.033, BOLT, 'z');
    m.box(end, 5.991, 10.839, 0.028, 0.315, 0.253, STEEL);
    m.pipe(end + side * 0.017, 6.012, 10.821, 0.119, 0.023, DARK, 'x');
    m.pipe(end + side * 0.032, 6.012, 10.821, 0.078, 0.019, STEEL, 'x');
    m.pipe(end + side * 0.049, 6.012, 10.821, 0.041, 0.027, BOLT, 'x');
    for (const y of [5.861, 6.123]) for (const z of [10.742, 10.937]) {
      m.pipe(end + side * 0.017, y, z, 0.019, 0.009, BOLT, 'x');
    }
    m.box(x + side * 0.343, 5.894, 10.99, 0.036, 0.166, 0.074, DARK);
  }
  for (let i = 0; i < 8; i++) {
    m.box(x + 0.027, 6.01 + i * 0.018, 10.984, 0.586, 0.008, 0.041, STEEL);
  }
  for (let i = 0; i < 12; i++) {
    const at = x - 0.309 + i * 0.056;
    m.box(at, 5.991, 10.694, 0.015, 0.284, 0.048, STEEL);
  }
  m.box(x, 5.988, 11.003, 0.771, 0.026, 0.135, DARK);
  m.box(x, 5.803, 10.986, 0.739, 0.024, 0.094, STEEL);
  for (let i = -2; i <= 2; i++) m.box(x + i * 0.12, 5.89, 11.031, 0.008, 0.161, 0.011, DARK);
  m.box(x - 0.262, 5.974, 10.687, 0.118, 0.131, 0.078, DARK);
  m.pipe(x - 0.262, 5.976, 10.643, 0.058, 0.04, BRASS, 'z');
  const lead = [[x - 0.262, 5.976, 10.63], [x - 0.267, 5.949, 10.547], [x - 0.208, 5.963, 10.448],
    [x - 0.079, 6.127, 10.376], [x - 0.061, 6.152, 10.18], [x - 0.061, 6.152, 10.043]];
  for (let i = 1; i < lead.length; i++) m.beam(lead[i - 1], lead[i], 0.022, WIRE);
}

/** Both period lanterns have four identical sloped glass panes at different local heights. */
function lantern(m, prop) {
  const wall = prop.name === 'lamp_street';
  const y = wall ? 0.731 : 3.322, z = wall ? 0.614 : 0;
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const lens = new THREE.Matrix4().makeRotationY(angle).multiply(new THREE.Matrix4().makeRotationX(0.224));
    lens.scale(new THREE.Vector3(0.226, 0.366, 1));
    lens.setPosition(Math.sin(angle) * 0.138, y, z + Math.cos(angle) * 0.138).premultiply(prop.matrix);
    m.lamps.push({ lens, pane: true, color: new THREE.Color(0xffba67).multiplyScalar(0.53) });
  }
}

export function decorateLamps(m, props) {
  for (const x of [-15, -9, -3, 3, 9, 15, 21]) flood(m, x);
  for (const prop of props) {
    if (prop.name === 'lamp_street' || prop.name === 'lamp_post') lantern(m, prop);
  }
}

/** Taper the lantern glass in the same instanced draw as the rectangular floodlights. */
export function taperGlass(lenses, lamps) {
  const panels = lamps.filter((lamp) => lamp.lens);
  const taper = Float32Array.from(panels, (panel) => panel.pane ? 0.61 : 0);
  lenses.geometry.setAttribute('taper', new THREE.InstancedBufferAttribute(taper, 1));
  lenses.material.onBeforeCompile = (shader) => {
    shader.vertexShader = 'attribute float taper; varying vec3 glazing;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n transformed.x *= 1.0 + taper * position.y; glazing = vec3(position.xy,taper);');
    shader.fragmentShader = 'varying vec3 glazing;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      if (glazing.z > 0.0) {
        vec2 d = glazing.xy - vec2(0.0,0.089);
        diffuseColor.rgb *= 0.29 + 1.62 * exp(-7.2 * dot(d,d));
      }
    `);
  };
}
