/**
 * The player's own guns as SoldierRig wants them: where the hands, shoulder and eye go, plus copies of the moving parts.
 *
 * The geometry and materials are those of the first-person models, so nothing more is downloaded and the operator carries
 * exactly the gun that the player sees in first person.
 */
import * as THREE from 'three';

/**
 * `like` names the soldiers' gun whose solved finger grips are used. `shift` moves its grips [right, left, magazine] in gun
 * space, for guns whose handles sit in another place. `butt`, `eye` and `reach` are explained in enemies/types.js and
 * SoldierRig.js. Metres.
 */
const HOLDS = {
  carbine: { like: 'rifle', shift: [[0, 0.032, -0.018], [-0.0035, 0.028, 0.015], [0.0015, -0.013, 0.034]], butt: 0.010, eye: 0.110 },
  smg: { like: 'smg', butt: 0.022, eye: 0.105 },
  shotgun: { like: 'pump_shotgun', butt: -0.045, eye: 0.150 },
  marksman: { like: 'marksman', butt: -0.028, eye: 0.110 },
  // The left hand closes around the right one, which a hand on a magazine resembles most.
  pistol: { like: 'rifle', shift: [[0, 0.011, -0.024], [0, 0, 0], [-0.004, -0.008, 0.170]], support: 'magazine', butt: 0, eye: 0.42, reach: 0.44 },
};
const NAMES = ['right', 'left', 'magazine'];
const corner = new THREE.Vector3();

/** Copy one part of a gun without its glass, which is drawn for the eye behind the sight only. */
function copyPart(part) {
  const copy = new THREE.Group();
  copy.name = part.name;
  for (const source of part.children) {
    if (!source.isMesh) continue;
    const mesh = new THREE.Mesh(source.geometry, source.material);
    mesh.position.copy(source.position); mesh.quaternion.copy(source.quaternion); mesh.scale.copy(source.scale);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.shadow = 'dynamic';
    copy.add(mesh);
  }
  copy.position.copy(part.position); copy.quaternion.copy(part.quaternion);
  return copy;
}

/** A geometry that draws nothing but still has the size of the gun, for the physics of a dropped one. */
function boxOnly(object) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object), points = [];
  for (let i = 0; i < 8; i += 1) points.push(corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).clone());
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.setDrawRange(0, 0);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/**
 * @param {import('../weapons/GunModel.js').GunModel} model first-person gun
 * @param {object} soldierGuns `SoldierAssets.guns`
 * @returns {object} the fields of a soldier's gun, and `body`, `clip` (groups to draw) and `moving` ([copy, source] pairs)
 */
export function bodyGun(model, soldierGuns) {
  const { definition } = model, hold = HOLDS[definition.id];
  const body = new THREE.Group(), clip = new THREE.Group(), moving = [];
  for (const [name, part] of Object.entries(model.parts)) {
    const copy = copyPart(part);
    if (name === 'magazine') { copy.position.set(0, 0, 0); copy.quaternion.identity(); clip.add(copy); } else { body.add(copy); moving.push([copy, part]); }
  }
  const solved = soldierGuns[hold.like].grips, grips = {};
  NAMES.forEach((name, i) => {
    const { wrist, hand, fingers } = solved[name === 'left' ? hold.support ?? name : name];
    // The support hand of the pistol is a moved magazine grip.
    const shift = hold.shift?.[name === 'left' && hold.support ? NAMES.indexOf(hold.support) : i];
    grips[name] = { wrist: wrist.clone(), hand, fingers };
    if (shift) grips[name].wrist.add(corner.fromArray(shift));
  });
  if (hold.support) { // Its real magazine is changed below the grip.
    grips.magazine.wrist.y -= 0.045;
  }
  const outline = boxOnly(body);
  return {
    gun: outline, magazine: clip.children.length ? outline : null, material: new THREE.MeshBasicMaterial(),
    muzzle: new THREE.Vector3().fromArray(definition.muzzle), stock: outline.boundingBox.max.z,
    butt: hold.butt, eye: hold.eye, sight: definition.sight.y, reach: hold.reach ?? 0,
    grips, body, clip, moving, guard: grips.left.wrist.z, pump: model.parts.pump ? definition.pumpTravel ?? 0 : 0,
  };
}
