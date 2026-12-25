/**
 * Sun shadows in two depth-only maps.
 *
 * - Static map: the whole level at 2 cm per texel or better, drawn once. The sun does not move, so
 *   it never shimmers and costs nothing per frame. It is drawn again only when a static caster changes.
 * - Moving map: an atlas with two tiles. The left tile holds enemies and props near the camera and the
 *   right tile holds the first-person model, so the gun shadows itself. Both are drawn each frame.
 *
 * Casters are sorted automatically: everything that exists when the level is ready and does not move
 * is static, everything else is moving. `object.userData.shadow = 'dynamic'` overrides that.
 */
import * as THREE from 'three';
import { shared, shareTexture } from './chunks.js';
import { Pass, colorTarget } from './fullscreen.js';
import { LAYER_DYNAMIC, LAYER_STATIC } from './lighting.js';

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const ONE = new THREE.Vector4(0, 0, 1, 1);
const _box = new THREE.Box3();
const _corner = new THREE.Vector3();
const _center = new THREE.Vector3();
const _matrix = new THREE.Matrix4();

/** Three normally gives a shadow map a full-size colour attachment too. Use its external
 * framebuffer path to keep only depth. Three still owns the sampler, viewport and scissor. */
export function depthTarget(width, height, type) {
  const texture = new THREE.DepthTexture(width, height, type);
  texture.compareFunction = THREE.LessEqualCompare;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  shareTexture(texture);
  return new THREE.WebGLRenderTarget(width, height, { depthTexture: texture });
}

/** Recreate the attachment after resize (which dispatches dispose) or context restore. */
function prepareDepth(renderer, target) {
  const { properties, state } = renderer;
  if (properties.get(target).__webglFramebuffer) return;
  const gl = renderer.getContext(), depth = target.depthTexture;
  depth.image.width = target.width; depth.image.height = target.height;
  depth.needsUpdate = true;
  renderer.initTexture(depth);
  const previous = state.getBoundFramebuffer(gl.FRAMEBUFFER);
  const fbo = gl.createFramebuffer();
  state.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, properties.get(depth).__webglTexture, 0);
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  state.bindFramebuffer(gl.FRAMEBUFFER, previous);
  renderer.setRenderTargetFramebuffer(target, fbo);
  function dispose() {
    target.removeEventListener('dispose', dispose);
    // A restored context has its own properties, texture and framebuffer.
    if (properties !== renderer.properties) return;
    gl.deleteFramebuffer(fbo);
    properties.remove(target);
    depth.dispose();
  }
  target.addEventListener('dispose', dispose);
}

/** Metres from the light's near plane to the nearest blocker, from 4 x 4 texels of the static map. */
const NEAREST = /* glsl */`
uniform sampler2D map;
uniform float range;
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy ) * 4;
  float near = 1.0;
  for ( int y = 0; y < 4; y ++ ) for ( int x = 0; x < 4; x ++ ) near = min( near, texelFetch( map, at + ivec2( x, y ), 0 ).r );
  color = vec4( near * range );
}`;
/** Grows the blockers by one texel (blur off) or smooths the result (blur on). */
const SPREAD = /* glsl */`
uniform sampler2D map;
uniform bool blur;
void main() {
  ivec2 at = ivec2( gl_FragCoord.xy ), last = textureSize( map, 0 ) - 1;
  float near = 1e4, sum = 0.0;
  for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) {
    float v = texelFetch( map, clamp( at + ivec2( x, y ), ivec2( 0 ), last ), 0 ).r;
    near = min( near, v ); sum += v * float( ( 2 - abs( x ) ) * ( 2 - abs( y ) ) );
  }
  color = vec4( blur ? sum / 16.0 : near );
}`;

const hostScene = new THREE.Scene();
const hostCamera = new THREE.OrthographicCamera();
const host = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthTest: false, depthWrite: false }));
host.frustumCulled = false;
hostScene.add(host);

/**
 * Draw both faces of level geometry into the map. three draws only back faces by default, which lets
 * thin lines of light through where a shaded wall meets the ground, and skips walls made of one plane.
 */
function castBothSides(object) {
  for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.shadowSide ??= THREE.DoubleSide;
}

/** three can only draw shadow casters while a render call is open, so open one that draws nothing. */
function insideRender(renderer, job) {
  host.onBeforeRender = job;
  renderer.setRenderTarget(null);
  renderer.render(hostScene, hostCamera);
}

/**
 * Orthographic depth camera in the form that `renderer.shadowMap.render` expects of a light.
 * It lets us reuse three's caster code (skinning, instancing, alpha test) with our own schedule.
 */
export class DepthView {
  constructor(target, viewport = ONE, extents = new THREE.Vector2(1, 1)) {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.frustum = new THREE.Frustum();
    this.matrix = new THREE.Matrix4();
    const view = this;
    this.light = { name: 'iron', shadow: {
      autoUpdate: true, needsUpdate: true, bias: 0, camera: this.camera, map: target,
      mapSize: new THREE.Vector2(target.width / extents.x, target.height / extents.y),
      getFrameExtents: () => extents, getViewportCount: () => 1, getViewport: () => viewport,
      getCamera: () => view.camera, getFrustum: () => view.frustum, updateMatrices() {},
    } };
    this.lights = [this.light];
  }

  /** Aim along `toward` (unit vector to the light) and cover a box. */
  fitBox(box, toward, margin = 0) {
    const { camera } = this;
    camera.up.set(0, Math.abs(toward.y) > 0.95 ? 0 : 1, Math.abs(toward.y) > 0.95 ? 1 : 0);
    camera.position.copy(toward); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    _box.makeEmpty();
    for (let i = 0; i < 8; i += 1) {
      _corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      _box.expandByPoint(_corner.applyMatrix4(camera.matrixWorldInverse));
    }
    camera.left = _box.min.x - margin; camera.right = _box.max.x + margin;
    camera.bottom = _box.min.y - margin; camera.top = _box.max.y + margin;
    camera.near = -_box.max.z - 1; camera.far = -_box.min.z + 1;
    this.#finish();
  }

  /** Cover a sphere and move in whole texels, so the shadow edges stay still while the camera moves. */
  fitSphere(center, radius, toward, texels, depth) {
    const { camera } = this;
    camera.up.set(0, 1, 0);
    camera.position.copy(toward); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
    _center.copy(center).applyMatrix4(camera.matrixWorldInverse);
    const step = 2 * radius / texels;
    const x = Math.round(_center.x / step) * step, y = Math.round(_center.y / step) * step;
    camera.left = x - radius; camera.right = x + radius; camera.bottom = y - radius; camera.top = y + radius;
    camera.near = -_center.z - depth; camera.far = -_center.z + depth;
    this.#finish();
  }

  #finish() {
    this.camera.updateProjectionMatrix();
    _matrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(_matrix);
    this.matrix.multiplyMatrices(BIAS, _matrix);
  }

  /** Draw the casters of `scene` that are on `layer` (0 means every caster). */
  render(renderer, scene, viewer, layer) {
    this.camera.layers.set(layer);
    insideRender(renderer, () => {
      prepareDepth(renderer, this.light.shadow.map);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.render(this.lights, scene, viewer);
      renderer.shadowMap.enabled = false;
    });
  }
}

export class SunShadows {
  constructor(toSun) {
    this.toSun = toSun;
    this.toSunInView = new THREE.Vector3();
    this.bounds = new THREE.Box3(new THREE.Vector3(-30, 0, -30), new THREE.Vector3(30, 6, 30));
    this.staticTarget = depthTarget(4, 4, THREE.UnsignedShortType);
    this.movingTarget = depthTarget(4, 4, THREE.UnsignedShortType);
    this.blockers = colorTarget(4, 4, { format: THREE.RedFormat, type: THREE.HalfFloatType });
    // three replaces textures of render targets by nothing when it copies uniforms, so do not let it know.
    shareTexture(this.blockers.texture).isRenderTargetTexture = false;
    this.statics = new Map(); // mesh -> last seen world matrix, summed
    this.moving = new Set();
    this.dirty = true;
    this.scanIn = 0;
    this.viewMatrix = new THREE.Matrix4();
    this.none = new THREE.Vector4(0, 0, 0, 0);
  }

  get textures() { return { staticMap: this.staticTarget.depthTexture, blockers: this.blockers.texture, dynamicMap: this.movingTarget.depthTexture }; }

  /** Apply a quality preset. */
  configure(gfx, maxTextureSize) {
    this.staticSize = Math.min(gfx.shadowSize * 2.75, 8192, maxTextureSize);
    this.tile = Math.min(gfx.shadowSize, 2048);
    this.taps = gfx.shadowSize >= 2048 ? 9 : 4;
    this.movingTarget.setSize(this.tile * 2, this.tile);
    const extents = new THREE.Vector2(2, 1);
    this.world = new DepthView(this.movingTarget, new THREE.Vector4(0, 0, 1, 1), extents);
    this.view = new DepthView(this.movingTarget, new THREE.Vector4(1, 0, 1, 1), extents);
    this.dirty = true;
  }

  /** Forget the static set, for example when the level has just been loaded. */
  reset() { this.statics.clear(); this.moving.clear(); this.ready = false; this.scanIn = 0; this.dirty = true; }

  /** Sort casters into static and moving. Cheap, but not needed every frame. */
  scan(scene) {
    let changed = false;
    this.pass = (this.pass ?? 0) + 1;
    // Hidden objects count too: culling and LOD switches must not redraw the static map.
    scene.traverse((object) => {
      if (!object.isMesh || !object.castShadow) return;
      const want = object.userData.shadow;
      const e = object.matrixWorld.elements;
      const sum = e[0] + e[1] * 1.7 + e[2] * 2.3 + e[5] * 3.1 + e[6] * 3.7 + e[8] * 4.3 + e[10] * 5.9 + e[12] * 7.1 + e[13] * 11.3 + e[14] * 13.7 + (object.instanceMatrix?.version ?? 0) * 17;
      if (this.moving.has(object)) return;
      const known = this.statics.get(object);
      if (known) {
        known.pass = this.pass;
        if (Math.abs(known.sum - sum) < 1e-4) return;
        this.statics.delete(object); changed = true;
      } else if (!this.ready && !object.isSkinnedMesh && want !== 'dynamic') {
        this.statics.set(object, { sum, pass: this.pass });
        object.layers.enable(LAYER_STATIC); castBothSides(object); changed = true;
        return;
      } else if (want === 'static') {
        this.statics.set(object, { sum, pass: this.pass });
        object.layers.enable(LAYER_STATIC); castBothSides(object); changed = true;
        return;
      }
      object.layers.disable(LAYER_STATIC); object.layers.enable(LAYER_DYNAMIC);
      this.moving.add(object);
    });
    for (const [object, state] of this.statics) if (state.pass !== this.pass) { this.statics.delete(object); object.layers.disable(LAYER_STATIC); changed = true; }
    for (const object of this.moving) if (!object.parent) this.moving.delete(object);
    this.ready = this.statics.size > 0;
    if (changed) this.dirty = true;
  }

  /** Bounds of the static casters, limited to the playable area and the buildings around it. */
  measure() {
    this.bounds.makeEmpty();
    for (const object of this.statics.keys()) this.bounds.union(_box.setFromObject(object));
    if (this.bounds.isEmpty()) this.bounds.set(new THREE.Vector3(-30, 0, -30), new THREE.Vector3(30, 6, 30));
    this.bounds.min.max(_corner.set(-68, -2, -58)); this.bounds.max.min(_corner.set(68, 26, 58));
  }

  /** Redraw the static map when it is out of date. @returns {boolean} true when it was drawn. */
  updateStatic(renderer, scene, viewer) {
    if (!this.dirty) return false;
    this.dirty = false;
    this.measure();
    // The target takes the shape of the level as the sun sees it, so no texel is wasted.
    const probe = new DepthView(this.staticTarget);
    probe.fitBox(this.bounds, this.toSun);
    const width = probe.camera.right - probe.camera.left, height = probe.camera.top - probe.camera.bottom;
    const scale = this.staticSize / Math.max(width, height);
    this.staticTarget.setSize(Math.ceil(width * scale / 4) * 4, Math.ceil(height * scale / 4) * 4);
    const view = new DepthView(this.staticTarget);
    view.fitBox(this.bounds, this.toSun);
    view.render(renderer, scene, viewer, LAYER_STATIC);
    this.staticView = view;
    shared.ironStaticMatrix.value.set(view.matrix.elements);
    const range = view.camera.far - view.camera.near;
    shared.ironShadow.value.set([scale / this.staticTarget.width, scale / this.staticTarget.height, 1 / range, this.taps]);
    // Under 1.2 texels the edges would show steps. The upper limit keeps the pattern of the hall windows on its floor.
    shared.ironSoft.value.set([Math.max(0.02, 1.2 / scale), Math.max(0.06, 1.8 / scale)]);
    this.#findBlockers(renderer, range);
    shared.ironSun.value.set([this.toSun.x, this.toSun.y, this.toSun.z, 1]);
    return true;
  }

  /** Make the map of the nearest blockers. It is as rare as the static map itself. */
  #findBlockers(renderer, range) {
    const width = this.staticTarget.width >> 2, height = this.staticTarget.height >> 2, spare = colorTarget(width, height, { format: THREE.RedFormat, type: THREE.HalfFloatType });
    this.blockers.setSize(width, height);
    const depth = this.staticTarget.depthTexture, gl = renderer.getContext();
    const nearest = new Pass(NEAREST, { map: depth, range }), spread = new Pass(SPREAD, { map: null, blur: false });
    // Plain look-ups need the comparison of the shadow sampler off for a moment.
    const compare = (mode) => { renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(depth).__webglTexture); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, mode); };
    compare(gl.NONE); nearest.render(renderer, this.blockers); compare(gl.COMPARE_REF_TO_TEXTURE);
    spread.u.map.value = this.blockers.texture; spread.render(renderer, spare);
    spread.u.map.value = spare.texture; spread.u.blur.value = true; spread.render(renderer, this.blockers);
    spare.dispose(); nearest.material.dispose(); spread.material.dispose();
  }

  /** Draw the moving casters of the world and of the first-person scene. */
  updateMoving(renderer, scene, camera, viewScene) {
    const { movingTarget: target, tile } = this;
    const ahead = _corner.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0).normalize().multiplyScalar(15).add(camera.position);
    this.world.fitSphere(ahead, 21, this.toSun, tile, 40);
    target.scissorTest = true;
    target.scissor.set(0, 0, tile, tile);
    for (const object of this.moving) if (object.isSkinnedMesh && object.visible) object.skeleton.update();
    this.world.render(renderer, scene, camera, LAYER_DYNAMIC);

    this.toSunInView.copy(this.toSun).applyQuaternion(_quaternion.copy(camera.quaternion).invert());
    this.view.fitSphere(VIEW_CENTER, 0.62, this.toSunInView, tile, 1.2);
    target.scissor.set(tile, 0, tile, tile);
    viewScene.traverseVisible((object) => { if (object.isSkinnedMesh) object.skeleton.update(); });
    this.view.render(renderer, viewScene, camera, 0);
    // The shader works with world positions, so go back to view space first, then into the right tile.
    this.viewMatrix.multiplyMatrices(TILE_RIGHT, this.view.matrix).multiply(camera.matrixWorldInverse);
    this.worldMatrix = _world.multiplyMatrices(TILE_LEFT, this.world.matrix);
  }

  /** Point the shared uniforms at one tile: 'world', 'view' or 'none'. */
  select(which) {
    const { ironDynamicMatrix, ironDynamic } = shared;
    const texel = 1 / this.tile;
    if (which === 'none' || (which === 'world' && this.moving.size === 0)) { ironDynamic.value[0] = 0; return; }
    ironDynamicMatrix.value.set((which === 'world' ? this.worldMatrix : this.viewMatrix).elements);
    const left = which === 'world' ? 0 : 0.5;
    ironDynamic.value.set([1, 0, left + texel, left + 0.5 - texel]);
  }
}

const TILE_LEFT = new THREE.Matrix4().makeScale(0.5, 1, 1);
const TILE_RIGHT = new THREE.Matrix4().makeTranslation(0.5, 0, 0).multiply(TILE_LEFT);
const VIEW_CENTER = new THREE.Vector3(0.05, -0.12, -0.42);
const _quaternion = new THREE.Quaternion();
const _world = new THREE.Matrix4();
