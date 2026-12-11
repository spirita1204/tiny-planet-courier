import * as THREE from 'three'

/**
 * What is solid on the planet, and how to keep a walker out of it.
 *
 * Pure maths — no rendering — so it can be tested headless. Everything works in
 * world space on the prop's own axis, because props stand along their face's
 * normal rather than straight out from the planet's centre.
 *
 *   cylinder  trees, rocks, people: a round footprint about the prop's axis
 *   box       buildings: the model's own bounding box, in the model's own space
 */

/** A walker standing this far below a prop's base still bumps into it. */
const FOOT_SLACK = 1.0

/**
 * @param center  world position of the prop's base
 * @param axis    unit vector the prop stands along
 */
export function cylinderCollider(center, axis, radius, height) {
  return {
    center: center.clone(),
    axis: axis.clone().normalize(),
    radius,
    height,
    bound: Math.hypot(radius, Math.max(height, FOOT_SLACK)),
  }
}

/**
 * @param matrix  the instance matrix that places the model in the world
 * @param box     the model's bounding box in its own space (THREE.Box3)
 * @param scale   the uniform scale inside `matrix`
 * @param inset   how much to shave off each side, in model units — a little
 *                forgiveness so eaves and steps do not feel like invisible walls
 */
export function boxCollider(matrix, box, scale = 1, inset = 0) {
  const minX = box.min.x + inset, maxX = box.max.x - inset
  const minZ = box.min.z + inset, maxZ = box.max.z - inset
  const center = new THREE.Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2).applyMatrix4(matrix)
  return {
    center,
    matrix: matrix.clone(),
    inverse: matrix.clone().invert(),
    scale,
    minX, maxX, minZ, maxZ,
    height: box.max.y,
    bound: scale * Math.hypot((maxX - minX) / 2, (maxZ - minZ) / 2, Math.max(box.max.y, FOOT_SLACK / scale)),
  }
}

const v = new THREE.Vector3()
const side = new THREE.Vector3()
const local = new THREE.Vector3()

function pushFromCylinder(point, reach, c) {
  v.subVectors(point, c.center)
  const h = v.dot(c.axis)
  if (h < -FOOT_SLACK || h > c.height) return false
  v.addScaledVector(c.axis, -h)   // what is left lies across the axis
  const limit = c.radius + reach
  const d = v.length()
  if (d >= limit) return false
  if (d < 1e-6) {
    // Dead centre: no direction is better than another, so pick any sideways one.
    side.set(1, 0, 0)
    if (Math.abs(c.axis.x) > 0.9) side.set(0, 1, 0)
    v.crossVectors(c.axis, side).normalize()
    point.addScaledVector(v, limit)
    return true
  }
  point.addScaledVector(v, (limit - d) / d)
  return true
}

function pushFromBox(point, reach, c) {
  local.copy(point).applyMatrix4(c.inverse)
  if (local.y < -FOOT_SLACK / c.scale || local.y > c.height) return false
  const r = reach / c.scale
  const left = local.x - (c.minX - r)
  const rightward = (c.maxX + r) - local.x
  const back = local.z - (c.minZ - r)
  const front = (c.maxZ + r) - local.z
  if (left <= 0 || rightward <= 0 || back <= 0 || front <= 0) return false
  // Leave by the nearest wall: that is what makes walking into one at an angle
  // turn into sliding along it.
  const least = Math.min(left, rightward, back, front)
  if (least === left) local.x = c.minX - r
  else if (least === rightward) local.x = c.maxX + r
  else if (least === back) local.z = c.minZ - r
  else local.z = c.maxZ + r
  point.copy(local).applyMatrix4(c.matrix)
  return true
}

/**
 * Move `point` (world space, changed in place) out of anything solid.
 *
 * @param reach  the walker's own radius
 * @returns true if the point had to be moved
 */
export function pushOut(point, reach, colliders) {
  let moved = false
  // Several times over: being pushed out of one thing can land you in its
  // neighbour, and a gap between two props settles a little more each pass.
  for (let pass = 0; pass < 4; pass++) {
    let hit = false
    for (const c of colliders) {
      const far = c.bound + reach
      if (point.distanceToSquared(c.center) > far * far) continue
      if (c.matrix ? pushFromBox(point, reach, c) : pushFromCylinder(point, reach, c)) hit = true
    }
    if (!hit) break
    moved = true
  }
  return moved
}
