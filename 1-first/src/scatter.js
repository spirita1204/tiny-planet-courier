import * as THREE from 'three'
import { BIOME_FLORA } from './planet.js'
import { toonMaterial, addInstancedOutline } from './toon.js'
import { SMOKY, topPoint } from './world-assets.js'
import { cylinderCollider, boxCollider } from './colliders.js'

/**
 * How much of a model's bounding box is actually solid at walking height.
 * A tree's box is as wide as its canopy, but you only bump into the lower part.
 */
const SOLID = { tree: 0.5, rock: 0.75 }
/** Shaved off each side of a building's box, in model units: eaves overhang. */
const WALL_INSET = 0.12
/**
 * Room kept free of trees and rocks, in world units: a gap between a trunk and
 * a wall, and a clearing around the doorstep, the goods pile and the flag.
 */
const WALL_GAP = 0.25
const DOORSTEP = 0.9

/** Per-kind instance scale range. */
const SCALE = {
  tree: [0.8, 1.3],
  rock: [0.7, 1.4],
  building: [0.92, 1.08],
}

/** The order buildings are handed out in, so a village is never all one type. */
const VILLAGE = [
  'homeA_blue', 'homeB_red', 'tavern', 'homeA_green', 'windmill', 'homeB_blue',
  'market', 'homeA_red', 'church', 'homeB_green', 'well', 'homeA_yellow',
]
const ROCKS = ['rockA', 'rockB', 'rockC', 'rockD', 'rockE']

/**
 * Dress the planet with artist-made props (KayKit Medieval Hexagon Pack).
 * Everything is instanced and oriented to the surface normal, so a tree stands
 * up wherever on the sphere it lands.
 */
export function scatterProps({ faces, rng, assets, treeDensity = 0.22, rockDensity = 0.05 }) {
  const lists = { treeA: [], treeB: [] }
  for (const key of ROCKS) lists[key] = []
  const pushRock = (f) => lists[ROCKS[Math.floor(rng() * ROCKS.length)]].push(f)

  for (const f of faces) {
    const flora = BIOME_FLORA[f.biome]
    const r = rng()
    // Bare peaks get stones whatever the climate.
    if (f.land > 0.55) { if (r < rockDensity + 0.18) pushRock(f); continue }
    if (!flora || r >= treeDensity * flora.density) continue
    if (flora.kind === 'rock') pushRock(f)
    else lists[rng() < flora.treeA ? 'treeA' : 'treeB'].push(f)
  }

  const group = new THREE.Group()
  const up = new THREE.Vector3(0, 1, 0)
  const quat = new THREE.Quaternion()
  const spin = new THREE.Quaternion()
  const scaleV = new THREE.Vector3()
  const posV = new THREE.Vector3()
  const matrix = new THREE.Matrix4()
  const colliders = []   // everything a walker cannot pass through
  const flora = []       // each tree and rock, so a village can clear its yard

  /**
   * @param sink   how far to push the prop into the ground. A wide building on
   *               faceted terrain would otherwise show daylight under one edge.
   * @param solid  'box' for a building's own bounding box, or the fraction of
   *               the model's width that is a round, solid footprint
   */
  const build = (geometry, list, [minS, maxS], { sink = 0, outline = 0.016, solid = null } = {}) => {
    if (!list.length) return null
    const box = geometry.boundingBox
    const halfWidth = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z)
    const inst = new THREE.InstancedMesh(geometry, assets.material, list.length)
    inst.castShadow = true
    inst.receiveShadow = true
    list.forEach((f, i) => {
      quat.setFromUnitVectors(up, f.normal)
      // Random spin about the normal so clones do not all face the same way.
      spin.setFromAxisAngle(up, rng() * Math.PI * 2)
      quat.multiply(spin)
      const s = minS + rng() * (maxS - minS)
      scaleV.set(s, s, s)
      posV.copy(f.position).addScaledVector(f.normal, -sink)
      matrix.compose(posV, quat, scaleV)
      inst.setMatrixAt(i, matrix)
      if (solid === 'box') {
        colliders.push(boxCollider(matrix, box, s, WALL_INSET))
      } else if (solid) {
        const collider = cylinderCollider(posV, f.normal, halfWidth * s * solid, box.max.y * s)
        colliders.push(collider)
        flora.push({ inst, index: i, collider })
      }
    })
    inst.instanceMatrix.needsUpdate = true
    group.add(inst)
    // The contour line that sells the storybook look.
    group.add(addInstancedOutline(inst, outline))
    return inst
  }

  build(assets.geo.treeA, lists.treeA, SCALE.tree, { solid: SOLID.tree })
  build(assets.geo.treeB, lists.treeB, SCALE.tree, { solid: SOLID.tree })
  for (const key of ROCKS) build(assets.geo[key], lists[key], SCALE.rock, { outline: 0.01, solid: SOLID.rock })

  /* ---- a village: buildings on gentle, grassy ground, kept apart ---- */
  const radial = new THREE.Vector3()
  const flat = faces.filter((f) =>
    (f.biome === 'grass' || f.biome === 'forest')
    && f.normal.dot(radial.copy(f.position).normalize()) > 0.93)
  // Shuffle so the greedy spacing pick doesn't clump along the first scanlines.
  for (let i = flat.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[flat[i], flat[j]] = [flat[j], flat[i]]
  }
  const sites = []
  for (const f of flat) {
    if (sites.length >= 10) break
    if (sites.every((h) => h.position.angleTo(f.position) > 0.3)) sites.push(f)
  }

  const byType = new Map()
  sites.forEach((f, i) => {
    const type = VILLAGE[i % VILLAGE.length]
    if (!byType.has(type)) byType.set(type, [])
    byType.get(type).push(f)
  })

  const plumes = []
  const buildings = []
  const im = new THREE.Matrix4()
  for (const [type, list] of byType) {
    const inst = build(assets.geo[type], list, SCALE.building, { sink: 0.14, outline: 0.02, solid: 'box' })
    if (!inst) continue

    // Where people and goods go around this building, worked out in the
    // model's own space and carried out to the sphere by the instance matrix:
    // someone at the front, a goods pile to one side, a flag at the other.
    const box = assets.geo[type].boundingBox
    const anchor = (x, z) => new THREE.Vector3(x, 0, z).applyMatrix4(im).normalize()
    list.forEach((f, i) => {
      inst.getMatrixAt(i, im)
      buildings.push({
        type,
        dir: f.position.clone().normalize(),
        door: anchor(0, box.max.z + 0.8),
        depot: anchor(box.max.x + 1.0, box.max.z + 0.2),
        flag: anchor(box.min.x - 0.6, box.max.z + 0.4),
      })
    })
    if (!SMOKY.has(type)) continue
    // Chimney top in the model's own space; the instance matrix carries it out
    // to the surface along with that building's spin and scale.
    const chimney = topPoint(assets.geo[type])
    list.forEach((f, i) => {
      inst.getMatrixAt(i, im)
      const side = new THREE.Vector3()
        .crossVectors(f.normal, Math.abs(f.normal.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0))
        .normalize()
      plumes.push({
        origin: chimney.clone().applyMatrix4(im),
        up: f.normal.clone(),
        side,
        seed: rng() * Math.PI * 2,
      })
    })
  }

  /* ---- clear each yard: no tree growing through a wall or in a doorway ---- */
  const walls = colliders.filter((c) => c.matrix)
  const steps = buildings.flatMap((b) => [b.door, b.depot, b.flag])
  const gone = new THREE.Matrix4().makeScale(0, 0, 0)
  const spot = new THREE.Vector3()
  let cleared = 0
  for (const prop of flora) {
    const { center, radius } = prop.collider
    const inWall = walls.some((w) => {
      spot.copy(center).applyMatrix4(w.inverse)
      const room = (radius + WALL_GAP) / w.scale
      return spot.x > w.minX - room && spot.x < w.maxX + room
        && spot.z > w.minZ - room && spot.z < w.maxZ + room
        && Math.abs(spot.y) < 4
    })
    const ground = center.length()
    const onStep = !inWall && steps.some((dir) =>
      spot.copy(dir).multiplyScalar(ground).distanceTo(center) < radius + DOORSTEP)
    if (!inWall && !onStep) continue
    // The outline mesh shares this instance matrix, so it vanishes as well.
    prop.inst.setMatrixAt(prop.index, gone)
    prop.inst.instanceMatrix.needsUpdate = true
    colliders.splice(colliders.indexOf(prop.collider), 1)
    cleared++
  }

  /* ---- chimney smoke: a handful of recycled puffs per lit building ---- */
  let smoke = null
  if (plumes.length) {
    const PUFFS = 4
    const inst = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.1, 0),
      toonMaterial({ color: 0xe8eced, transparent: true, opacity: 0.5, depthWrite: false }),
      plumes.length * PUFFS,
    )
    inst.castShadow = false
    inst.frustumCulled = false

    let elapsed = 0
    const q0 = new THREE.Quaternion()
    const pv = new THREE.Vector3(), sv = new THREE.Vector3(), mm = new THREE.Matrix4()
    smoke = {
      mesh: inst,
      update(dt) {
        elapsed += dt
        let idx = 0
        for (const pl of plumes) {
          for (let k = 0; k < PUFFS; k++) {
            // Each puff loops 0..1: rise along the surface normal, waft
            // sideways, swell mid-flight and shrink away — no alpha needed.
            const phase = (elapsed * 0.22 + k / PUFFS + pl.seed) % 1
            pv.copy(pl.origin)
              .addScaledVector(pl.up, phase * 1.6)
              .addScaledVector(pl.side, Math.sin(phase * 7.0 + pl.seed * 9.0) * 0.1)
            sv.setScalar(0.05 + Math.sin(phase * Math.PI) * 0.2)
            mm.compose(pv, q0, sv)
            inst.setMatrixAt(idx++, mm)
          }
        }
        inst.instanceMatrix.needsUpdate = true
      },
    }
    group.add(inst)
    smoke.update(0)
  }

  const counts = {
    trees: lists.treeA.length + lists.treeB.length,
    rocks: ROCKS.reduce((n, k) => n + lists[k].length, 0),
    buildings: sites.length,
  }
  return { group, counts, smoke, buildings, colliders, cleared }
}
