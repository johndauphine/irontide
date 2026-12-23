/**
 * Lens and reticle materials.
 *
 * The reticle is collimated, as in a real sight: the shader compares the viewing direction with the gun's bore
 * axis, not with a point on the glass. The dot therefore stays on the aim point while the gun sways,
 * and slides out of the window when the eye leaves the axis.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */`
varying vec3 vView; varying vec2 vDisc; varying vec3 vNormalView; varying vec3 vAxis; varying vec3 vRight; varying vec3 vUp;
void main() {
  vec4 p = modelViewMatrix * vec4( position, 1.0 );
  vView = p.xyz; vDisc = position.xy / vec2( RADIUS );
  vNormalView = normalize( normalMatrix * normal );
  vAxis = normalize( mat3( modelViewMatrix ) * vec3( 0.0, 0.0, -1.0 ) );
  vRight = normalize( mat3( modelViewMatrix ) * vec3( 1.0, 0.0, 0.0 ) );
  vUp = normalize( mat3( modelViewMatrix ) * vec3( 0.0, 1.0, 0.0 ) );
  gl_Position = projectionMatrix * p;
}`;

const RED_DOT = /* glsl */`
uniform vec3 color; uniform float dot0; uniform float glow; uniform float pixel;
varying vec3 vView; varying vec2 vDisc; varying vec3 vNormalView; varying vec3 vAxis; varying vec3 vRight; varying vec3 vUp;
void main() {
  vec3 dir = normalize( vView );
  float ahead = dot( dir, vAxis );
  vec2 angle = vec2( dot( dir, vRight ), dot( dir, vUp ) ) / max( ahead, 0.01 );
  float r = length( angle );
  float core = smoothstep( dot0 + pixel, dot0 - pixel * 0.5, r );
  float halo = exp( - r * r / ( dot0 * dot0 * 5.0 ) ) * 0.05;
  // A thin ring around the dot stays readable over bright and red backgrounds.
  float ring = smoothstep( dot0 * 0.17 + pixel, dot0 * 0.17 - pixel * 0.5, abs( r - dot0 * 4.6 ) ) * 0.62;
  float inside = step( max( abs( vDisc.x ), abs( vDisc.y ) ), 0.99 );
  gl_FragColor = vec4( mix( color * glow, vec3( glow ) * vec3( 1.0, 0.72, 0.6 ), core * core * 0.12 ), max( core + halo, ring ) * inside );
  #include <colorspace_fragment>
}`;

const SCOPE = /* glsl */`
uniform float pixel; uniform vec3 color; uniform float glow; uniform float aim;
varying vec3 vView; varying vec2 vDisc; varying vec3 vNormalView; varying vec3 vAxis; varying vec3 vRight; varying vec3 vUp;
float line( float d, float w ) { return smoothstep( w + pixel, w - pixel * 0.4, abs( d ) ); }
void main() {
  vec3 dir = normalize( vView );
  vec2 a = vec2( dot( dir, vRight ), dot( dir, vUp ) ) / max( dot( dir, vAxis ), 0.01 );
  float r = length( a ), mil = 0.0085;
  float ink = 0.0;
  // Fine cross with an open centre, thick posts, and hold-over marks below.
  float gap = smoothstep( mil * 0.35, mil * 0.40, r );
  ink = max( ink, line( a.x, 0.00035 ) * gap ); ink = max( ink, line( a.y, 0.00035 ) * gap );
  ink = max( ink, line( a.x, 0.0016 ) * step( mil * 6.0, abs( a.y ) ) * step( a.y, 0.0 ) );
  ink = max( ink, line( a.y, 0.0016 ) * step( mil * 6.0, abs( a.x ) ) );
  for ( float i = 1.0; i < 6.0; i += 1.0 ) {
    float w = mod( i, 2.0 ) > 0.5 ? 0.0022 : 0.0038;
    ink = max( ink, line( a.y + i * mil, 0.00035 ) * step( abs( a.x ), w ) );
    ink = max( ink, line( abs( a.x ) - i * mil, 0.00035 ) * step( abs( a.y ), w ) );
    ink = max( ink, line( abs( a.x ) - i * mil, 0.00045 ) * line( a.y + i * mil, 0.00045 ) );
  }
  float dotInk = smoothstep( 0.00075 + pixel, 0.00075 - pixel * 0.5, r );
  // The exit pupil: the picture darkens toward the rim and turns black when the eye is off the axis.
  float rim = smoothstep( 0.80, 1.0, length( vDisc ) );
  float shade = max( rim * rim, ( 1.0 - aim ) * 0.86 );
  shade = max( shade, smoothstep( 0.86, 1.12, length( vDisc + a * 0.6 ) ) * 0.45 );
  vec3 rgb = mix( vec3( 0.0 ), color * glow, dotInk );
  gl_FragColor = vec4( rgb, max( max( ink * 0.94, dotInk ), shade ) );
  #include <colorspace_fragment>
}`;

const COATING = /* glsl */`
uniform vec3 tint; uniform float strength;
varying vec3 vView; varying vec2 vDisc; varying vec3 vNormalView;
void main() {
  vec3 v = normalize( -vView ); vec3 n = normalize( vNormalView );
  float facing = abs( dot( n, v ) );
  float fresnel = pow( 1.0 - facing, 4.0 );
  float r = length( vDisc );
  // Thin-film colour shifts with angle, and a soft sky glint sits across the upper glass.
  vec3 film = mix( tint, tint.bgr, clamp( fresnel * 1.6 + r * 0.35, 0.0, 1.0 ) );
  vec3 up = reflect( -v, n * sign( dot( n, v ) ) );
  float sky = smoothstep( -0.1, 0.9, up.y );
  float glint = smoothstep( 0.55, 0.95, r ) * 0.35 + smoothstep( 0.25, 0.0, abs( vDisc.y * 0.8 - vDisc.x * 0.55 - 0.62 ) ) * 0.12;
  float alpha = ( 0.025 + fresnel * 0.5 + glint * ( 0.35 + sky ) ) * strength * smoothstep( 1.02, 0.98, r );
  gl_FragColor = vec4( film * ( 0.4 + sky * 1.3 ), alpha );
  #include <colorspace_fragment>
}`;

/** Window coating of the reflex sight: clear glass that only shows colour along the rim and in one soft sky glint. */
const WINDOW = /* glsl */`
uniform vec3 tint;
varying vec3 vView; varying vec2 vDisc; varying vec3 vNormalView;
void main() {
  vec3 v = normalize( -vView ), n = normalize( vNormalView );
  float facing = abs( dot( n, v ) ), fresnel = pow( 1.0 - facing, 3.0 );
  vec2 d = abs( vDisc );
  float edge = pow( max( d.x, d.y ), 9.0 ) * 0.22 + pow( d.x * d.y, 3.0 ) * 0.25;
  float streak = smoothstep( 0.30, 0.0, abs( vDisc.y * 0.75 - vDisc.x - 0.9 - v.x * 3.0 ) ) * smoothstep( 0.05, 0.4, 1.0 - facing );
  gl_FragColor = vec4( mix( tint, tint.bgr, clamp( fresnel * 3.0, 0.0, 1.0 ) ), edge + fresnel * 0.45 + streak * 0.16 );
  #include <colorspace_fragment>
}`;

/** `radius` is a number, or [half width, half height, corner radius] for a rectangular window. */
function lens(radius, fragment, uniforms, extra = {}) {
  const wide = Array.isArray(radius);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX.replace('RADIUS', wide ? `${radius[0].toFixed(6)}, ${radius[1].toFixed(6)}` : radius.toFixed(6)), fragmentShader: fragment, uniforms,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...extra,
  });
  const mesh = new THREE.Mesh(wide ? pane(...radius) : new THREE.CircleGeometry(radius, 48), material);
  mesh.castShadow = mesh.receiveShadow = false;
  return mesh;
}

function pane(w, h, r) {
  const shape = new THREE.Shape();
  shape.absarc(w - r, h - r, r, 0, Math.PI / 2); shape.absarc(r - w, h - r, r, Math.PI / 2, Math.PI); shape.absarc(r - w, r - h, r, Math.PI, Math.PI * 1.5); shape.absarc(w - r, r - h, r, Math.PI * 1.5, Math.PI * 2);
  return new THREE.ShapeGeometry(shape, 6);
}

/** Slightly curved glass, so that reflections move across it. */
function domed(mesh, radius, bulge) {
  const geometry = new THREE.SphereGeometry(1, 32, 8, 0, Math.PI * 2, 0, 0.5);
  geometry.rotateX(Math.PI / 2);
  const p = geometry.attributes.position, edge = Math.sin(0.5), cap = Math.cos(0.5);
  for (let i = 0; i < p.count; i += 1) p.setXYZ(i, (p.getX(i) / edge) * radius, (p.getY(i) / edge) * radius, ((p.getZ(i) - cap) / (1 - cap)) * bulge);
  geometry.computeVertexNormals();
  mesh.geometry.dispose(); mesh.geometry = geometry;
  return mesh;
}

/** Glass and reticle for the reflex sight. Add to the optic node. */
export function createRedDot() {
  const group = new THREE.Group(); group.name = 'glass';
  const front = lens([0.0191, 0.0155, 0.0048], WINDOW, { tint: { value: new THREE.Color(0.30, 0.13, 0.05) } });
  front.position.set(0, 0.044, -0.0085); front.rotation.x = 0.06; front.renderOrder = 2;
  const back = lens([0.0172, 0.0140, 0.0040], WINDOW, { tint: { value: new THREE.Color(0.05, 0.13, 0.22) } });
  back.position.set(0, 0.044, 0.0078); back.renderOrder = 4;
  const reticle = lens([0.0186, 0.0150, 0.0044], RED_DOT, { color: { value: new THREE.Color(1.0, 0.03, 0.015) }, dot0: { value: 0.0032 }, glow: { value: 9 }, pixel: { value: 0.0005 } });
  reticle.position.set(0, 0.044, -0.0070); reticle.renderOrder = 3;
  group.add(front, back, reticle);
  return { group, reticle, update() {} };
}

/** Glass and reticle for the rifle scope. `update(ads)` fades the picture in as the eye reaches the axis. */
export function createScope() {
  const group = new THREE.Group(); group.name = 'glass';
  const front = domed(lens(0.0216, COATING, { tint: { value: new THREE.Color(0.34, 0.12, 0.62) }, strength: { value: 1.2 } }), 0.0216, 0.0024);
  front.position.set(0, 0.036, -0.1440); front.rotation.y = Math.PI; front.renderOrder = 2;
  const picture = lens(0.0192, SCOPE, { pixel: { value: 0.00045 }, color: { value: new THREE.Color(1, 0.05, 0.02) }, glow: { value: 7 }, aim: { value: 0 } });
  picture.position.set(0, 0.036, 0.0955); picture.renderOrder = 5;
  const back = domed(lens(0.0192, COATING, { tint: { value: new THREE.Color(0.20, 0.42, 0.30) }, strength: { value: 0.7 } }), 0.0192, 0.0014);
  back.position.set(0, 0.036, 0.0960); back.renderOrder = 6;
  group.add(front, picture, back);
  return { group, reticle: picture, update(ads) { picture.material.uniforms.aim.value = ads; back.material.uniforms.strength.value = 0.7 * (1 - ads * 0.85); front.visible = ads < 0.5; } };
}
