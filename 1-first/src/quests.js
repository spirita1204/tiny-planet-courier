import * as THREE from 'three'
import { toonMaterial, addHullOutline } from './toon.js'
import { beaconGeometry } from './props.js'
import { cylinderCollider } from './colliders.js'

/**
 * Delivery jobs on a sphere.
 *
 * Distance is NOT a straight line through the planet — it is arc length:
 *   d = angleBetween(a, b) * radius
 * And "which way do I turn" is the target projected onto the player's tangent
 * plane, read against their own right/forward axes. Both fall straight out of
 * the basis the walker already maintains.
 *
 * Jobs run between real villagers: several offers are open at once, each
 * waiting as a pile of goods under a yellow flag at the sender's door. Walk up
 * to one to take it; the receiver's own house gets a green flag. As many jobs
 * can be in hand at once as the courier has room for, so the order you run
 * them in is yours to plan.
 */

const ARRIVE_RADIUS = 2.2   // arc length, world units
/** Where a pile's yellow flag stands beside its pallet, in the pile's own space. */
const PILE_FLAG = { x: -0.7, z: -0.45 }
/** How solid the markers are: a pallet of goods you walk round, a pole you bump. */
const PILE_HEIGHT = 0.7
const POLE = { radius: 0.1, height: 2 }
const MIN_JOB_SPAN = 9      // prefer deliveries that are an actual trip
const OFFER_SLOTS = 4
const MAX_CARRY = 4         // the biggest cart there is

/** Grading baseline: walking pace. Taking the cart is how you earn an S. */
export const REFERENCE_SPEED = 5.2

/** What can be carried, and which art-pack model stands for it. */
export const GOODS = {
  flour: { name: '麵粉', model: 'sack' },
  ale: { name: '麥酒', model: 'barrel' },
  crate: { name: '雜貨箱', model: 'crateBig' },
}

/** Special handling rules. `mult` is what the extra trouble pays. */
export const KINDS = {
  normal: { tag: '', mult: 1.0 },
  timed: { tag: '限時', mult: 1.5 },    // a countdown starts at pickup
  fragile: { tag: '易碎', mult: 1.3 },  // jumping breaks it
  heavy: { tag: '重貨', mult: 1.4 },    // only the handcart can carry it
}

export const GRADE_BONUS = { S: 1.5, A: 1.2, B: 1.0, C: 0.8 }

/**
 * Score a finished run.
 *
 * `efficiency` compares the path actually walked against the great-circle
 * optimum — 1.0 means a perfect route. It is capped at 1 because the "optimum"
 * ignores terrain, so a clever shortcut can genuinely beat it.
 */
export function gradeRun({ time, distance, optimal, referenceSpeed = REFERENCE_SPEED }) {
  const efficiency = optimal > 0 ? Math.min(1, optimal / Math.max(distance, 1e-6)) : 0
  const idealTime = optimal / referenceSpeed
  const ratio = idealTime > 0 ? time / idealTime : Infinity
  const grade = ratio <= 1.5 ? 'S' : ratio <= 2.2 ? 'A' : ratio <= 3.2 ? 'B' : 'C'
  return { efficiency, ratio, grade, idealTime }
}

/** Coins on offer before the grade is known: longer and trickier pays more. */
export function baseReward(optimal, kind = 'normal') {
  return Math.max(5, Math.round(optimal * 2 * KINDS[kind].mult))
}

/** Coins actually paid once the run has been graded. */
export function rewardFor({ optimal, kind = 'normal', grade = 'B' }) {
  return Math.round(baseReward(optimal, kind) * GRADE_BONUS[grade])
}

/** Seconds allowed on a timed job: walking pace plus 60% slack and a head start. */
export function timeLimitFor(optimal) {
  return (optimal / REFERENCE_SPEED) * 1.6 + 6
}

/** Map a 0..1 roll to a job kind. Roughly half the jobs are plain. */
export function pickKind(roll) {
  return roll < 0.52 ? 'normal' : roll < 0.68 ? 'timed' : roll < 0.84 ? 'fragile' : 'heavy'
}

/** Heavy goods need the handcart; everything else can be carried on foot. */
export function canPickUp(kind, profile) {
  return kind !== 'heavy' || profile === 'drive'
}

/**
 * What just happened to a carried job?
 *
 * A fragile load is judged at the moment of TAKE-OFF, not for every frame in
 * the air — one jump is one jolt. Padding absorbs a jolt and is used up by it.
 *
 * @param tookOff  true only on the frame the courier leaves the ground
 * @param cushion  jolts this job's padding can still absorb
 * @returns {null | 'cushioned' | 'broken' | 'late'}
 */
export function checkCarry({ kind, tookOff = false, cushion = 0, remaining = Infinity }) {
  if (kind === 'fragile' && tookOff) return cushion > 0 ? 'cushioned' : 'broken'
  if (kind === 'timed' && remaining <= 0) return 'late'
  return null
}

/** Arc length between two unit directions on a sphere of the given radius. */
export function sphericalDistance(a, b, radius) {
  return a.angleTo(b) * radius
}

/**
 * Signed bearing to `target` in the player's own frame.
 * 0 = dead ahead, +PI/2 = to the right.
 */
export function bearingTo(target, up, fwd, right) {
  const t = target.clone().sub(up.clone().multiplyScalar(target.dot(up)))
  if (t.lengthSq() < 1e-9) return 0
  t.normalize()
  return Math.atan2(t.dot(right), t.dot(fwd))
}

/**
 * Draw up one job between two different residents.
 *
 * The sender hands over something they produce; the receiver is someone who
 * wants it when possible, and far enough away to be worth the walk.
 *
 * @param busy  resident indices that already have an open offer as sender
 */
export function makeOffer({ residents, rng, radius, busy = new Set(), id = 0, pay = 1 }) {
  if (residents.length < 2) return null
  const pool = residents.filter((r) => !busy.has(r.index))
  const givers = pool.length ? pool : residents
  const giver = givers[Math.floor(rng() * givers.length)]
  const goods = giver.gives[Math.floor(rng() * giver.gives.length)]

  const others = residents.filter((r) => r.index !== giver.index)
  const wanting = others.filter((r) => r.wants.includes(goods))
  const candidates = wanting.length ? wanting : others
  const span = (r) => sphericalDistance(giver.depot, r.door, radius)
  const far = candidates.filter((r) => span(r) >= MIN_JOB_SPAN)
  const receiver = far.length
    ? far[Math.floor(rng() * far.length)]
    : candidates.reduce((best, r) => (span(r) > span(best) ? r : best), candidates[0])

  const kind = pickKind(rng())
  const optimal = span(receiver)
  return {
    id, giver, receiver, goods, kind, optimal,
    title: `把${GOODS[goods].name}送給${receiver.title}`,
    reward: Math.round(baseReward(optimal, kind) * pay),
    limit: kind === 'timed' ? timeLimitFor(optimal) : null,
  }
}

/** @param pay  what this planet pays relative to the ordinary rate (planets.js) */
export function createQuests({ planet, rng, assets, residents, pay = 1 }) {
  const beaconMaterial = toonMaterial({
    vertexColors: true,
    emissive: new THREE.Color('#ffffff'), emissiveIntensity: 0.35,
  })

  /** One artist-made prop with its contour line. */
  const prop = (key, x = 0, y = 0, z = 0, yaw = 0, outline = 0.014) => {
    const m = new THREE.Mesh(assets.geo[key], assets.material)
    m.position.set(x, y, z)
    m.rotation.y = yaw
    m.castShadow = true
    addHullOutline(m, outline)
    return m
  }
  const beacon = (hex, y) => {
    const m = new THREE.Mesh(beaconGeometry(hex), beaconMaterial)
    m.position.y = y
    return m
  }
  /** The three goods models, only one shown at a time. */
  const goodsSet = (y, scale = 1) => {
    const set = {}
    for (const [id, g] of Object.entries(GOODS)) {
      set[id] = prop(g.model, 0, y, 0, 0.3)
      set[id].scale.setScalar(scale)
      set[id].visible = false
    }
    return set
  }
  const show = (set, goods) => { for (const id of Object.keys(set)) set[id].visible = id === goods }

  const group = new THREE.Group()

  // One goods pile per open offer: a pallet, the goods themselves, a yellow flag.
  const piles = []
  for (let i = 0; i < OFFER_SLOTS; i++) {
    const marker = new THREE.Group()
    const goods = goodsSet(0.22)
    marker.add(prop('pallet'), ...Object.values(goods), prop('flagYellow', PILE_FLAG.x, 0, PILE_FLAG.z, 0, 0.012), beacon('#ffd166', 1.3))
    marker.visible = false
    group.add(marker)
    piles.push({ marker, goods })
  }

  // Each job in hand plants a green flag at its receiver's house.
  const drops = []
  for (let i = 0; i < MAX_CARRY; i++) {
    const marker = new THREE.Group()
    marker.add(prop('flagGreen', 0, 0, 0, 0, 0.012), beacon('#6fe3a8', 1.4))
    marker.visible = false
    group.add(marker)
    drops.push(marker)
  }

  // Whatever is being carried on foot rides above the courier's head.
  const carried = new THREE.Group()
  const carriedGoods = goodsSet(0, 0.55)
  carried.add(...Object.values(carriedGoods))
  carried.visible = false

  const UPV = new THREE.Vector3(0, 1, 0)
  const quat = new THREE.Quaternion()
  function place(mesh, dir) {
    mesh.position.copy(dir).multiplyScalar(planet.surfaceRadius(dir))
    quat.setFromUnitVectors(UPV, dir)
    mesh.quaternion.copy(quat)
  }

  const offers = new Array(OFFER_SLOTS).fill(null)
  const carrying = []   // jobs in hand: { offer, time, distance, cushion }
  let nextId = 1
  let delivered = 0
  let failed = 0
  let best = null
  let phase = 0
  let flash = 0
  let nagCooldown = 0
  let lastPos = null
  let wasGrounded = true

  function refill() {
    for (let slot = 0; slot < OFFER_SLOTS; slot++) {
      if (offers[slot]) continue
      // A sender has one job out at a time, open or already on the road.
      const busy = new Set(offers.filter(Boolean).map((o) => o.giver.index))
      for (const job of carrying) busy.add(job.offer.giver.index)
      const offer = makeOffer({ residents, rng, radius: planet.radius, busy, id: nextId++, pay })
      offers[slot] = offer
      if (!offer) { piles[slot].marker.visible = false; continue }
      place(piles[slot].marker, offer.giver.depot)
      show(piles[slot].goods, offer.goods)
      piles[slot].marker.visible = true
    }
  }

  // What of all this is in the way right now. Rebuilt whenever a pile or a
  // flag comes or goes; small enough (a dozen at most) that nobody notices.
  const pallet = assets.geo.pallet
  if (!pallet.boundingBox) pallet.computeBoundingBox()
  const pb = pallet.boundingBox
  const pileRadius = Math.max(pb.max.x, -pb.min.x, pb.max.z, -pb.min.z) * 0.85
  const spot = new THREE.Vector3()
  const upright = new THREE.Vector3()
  let solids = []
  function syncSolids() {
    solids = []
    piles.forEach(({ marker }, slot) => {
      if (!offers[slot]) return
      upright.copy(marker.position).normalize()
      solids.push(cylinderCollider(marker.position, upright, pileRadius, PILE_HEIGHT))
      spot.set(PILE_FLAG.x, 0, PILE_FLAG.z).applyQuaternion(marker.quaternion).add(marker.position)
      solids.push(cylinderCollider(spot, upright, POLE.radius, POLE.height))
    })
    drops.forEach((marker, i) => {
      if (!carrying[i]) return
      upright.copy(marker.position).normalize()
      solids.push(cylinderCollider(marker.position, upright, POLE.radius, POLE.height))
    })
  }

  function syncDrops() {
    drops.forEach((marker, i) => {
      const job = carrying[i]
      marker.visible = !!job
      if (job) place(marker, job.offer.receiver.flag)
    })
  }

  /**
   * @param state  what the courier is doing and can manage right now:
   *               { grounded, profile, capacity, cushion }
   *               `capacity` is how many jobs fit in hand; `cushion` is how many
   *               jolts the padding on a newly loaded fragile job can absorb.
   */
  function update(dt, playerPos, up, fwd, right,
    { grounded = true, profile = 'walk', capacity = 1, cushion = 0 } = {}) {
    phase += dt
    if (flash > 0) flash = Math.max(0, flash - dt)
    if (nagCooldown > 0) nagCooldown -= dt

    const events = { picked: null, delivered: [], failed: [], needCart: null, full: false, cushioned: false }
    const tookOff = wasGrounded && !grounded
    wasGrounded = grounded
    const step = lastPos ? sphericalDistance(lastPos, playerPos, planet.radius) : 0

    // Everything in hand ages, travels, and may arrive or come to grief.
    for (let i = carrying.length - 1; i >= 0; i--) {
      const job = carrying[i]
      const { offer } = job
      job.time += dt
      job.distance += step
      const remaining = offer.limit === null ? Infinity : offer.limit - job.time

      const verdict = checkCarry({ kind: offer.kind, tookOff, cushion: job.cushion, remaining })
      if (verdict === 'cushioned') {
        job.cushion--
        events.cushioned = true
      } else if (verdict) {
        carrying.splice(i, 1)
        failed++
        events.failed.push({ reason: verdict, offer })
        continue
      }

      if (sphericalDistance(playerPos, offer.receiver.door, planet.radius) < ARRIVE_RADIUS) {
        const scored = gradeRun({ time: job.time, distance: job.distance, optimal: offer.optimal })
        const reward = Math.round(rewardFor({ optimal: offer.optimal, kind: offer.kind, grade: scored.grade }) * pay)
        const result = {
          title: offer.title, kind: offer.kind, receiver: offer.receiver,
          time: job.time, distance: job.distance, optimal: offer.optimal,
          reward, ...scored,
        }
        carrying.splice(i, 1)
        delivered++
        if (!best || result.ratio < best.ratio) best = result
        events.delivered.push(result)
        flash = 0.9
      }
    }

    // Walk up to a goods pile and, if there is room, it becomes one more job.
    let nearest = null
    let nearestD = Infinity
    for (let slot = 0; slot < OFFER_SLOTS; slot++) {
      const offer = offers[slot]
      if (!offer) continue
      const d = sphericalDistance(playerPos, offer.giver.depot, planet.radius)
      if (d < nearestD) { nearestD = d; nearest = { offer, slot } }
    }
    const settled = events.delivered.length > 0 || events.failed.length > 0
    if (nearest && nearestD < ARRIVE_RADIUS && !settled) {
      const { offer, slot } = nearest
      if (carrying.length >= capacity) {
        if (nagCooldown <= 0) { events.full = true; nagCooldown = 3 }
      } else if (!canPickUp(offer.kind, profile)) {
        if (nagCooldown <= 0) { events.needCart = offer; nagCooldown = 3 }
      } else {
        offers[slot] = null
        piles[slot].marker.visible = false
        carrying.push({ offer, time: 0, distance: 0, cushion })
        events.picked = offer
        flash = 0.6
        nearest = null
      }
    }

    if (events.picked || events.delivered.length || events.failed.length) {
      refill()
      syncDrops()
      syncSolids()
    }

    if (!lastPos) lastPos = new THREE.Vector3()
    lastPos.copy(playerPos)

    // Where to point the arrow: the closest house you owe a delivery to, or —
    // with empty hands — the closest pile of goods.
    let target = null
    let targetTitle = ''
    if (carrying.length) {
      let bestD = Infinity
      for (const job of carrying) {
        const d = sphericalDistance(playerPos, job.offer.receiver.door, planet.radius)
        if (d < bestD) { bestD = d; target = job.offer.receiver.door; targetTitle = job.offer.receiver.title }
      }
    } else {
      let bestD = Infinity
      for (const offer of offers) {
        if (!offer) continue
        const d = sphericalDistance(playerPos, offer.giver.depot, planet.radius)
        if (d < bestD) { bestD = d; target = offer.giver.depot; targetTitle = offer.giver.title }
      }
    }

    // Goods in hand show above the courier on foot; the cart carries its own.
    // In hand on foot and on horseback; on the cart the goods ride in the bed.
    carried.visible = carrying.length > 0 && profile !== 'drive'
    if (carried.visible) {
      show(carriedGoods, carrying[0].offer.goods)
      carried.position.y = (profile === 'ride' ? 2.3 : 1.72) + Math.sin(phase * 3) * 0.04
      carried.rotation.y = phase * 0.8
    }

    // Pulse whatever the player is being sent to, so it reads at a distance.
    const pulse = 1 + Math.sin(phase * 3) * 0.05 + flash * 0.3
    const hasRoom = carrying.length < capacity
    for (const marker of drops) marker.scale.setScalar(pulse)
    for (const p of piles) p.marker.scale.setScalar(hasRoom ? pulse : 1)

    return {
      events,
      stage: carrying.length ? 'deliver' : 'seek',
      targetTitle,
      distance: target ? sphericalDistance(playerPos, target, planet.radius) : 0,
      bearing: target ? bearingTo(target, up, fwd, right) : 0,
      capacity,
      carrying: carrying.map((job) => ({
        ...job.offer,
        elapsed: job.time,
        remaining: job.offer.limit === null ? null : Math.max(0, job.offer.limit - job.time),
        cushion: job.cushion,
        distance: sphericalDistance(playerPos, job.offer.receiver.door, planet.radius),
      })),
      offers: offers.filter(Boolean).map((o) => ({
        ...o, distance: sphericalDistance(playerPos, o.giver.depot, planet.radius),
      })),
      delivered, failed, best,
    }
  }

  refill()
  syncSolids()

  return {
    group, carried, update,
    /** The piles and flag poles standing right now, as colliders (see colliders.js). */
    get colliders() { return solids },
    /**
     * May the courier leave the cart and go on foot? Not while it holds more
     * than they can carry themselves, nor while anything heavy is aboard.
     */
    cartLocked(walkCapacity = 1) {
      return carrying.length > walkCapacity || carrying.some((job) => job.offer.kind === 'heavy')
    },
    get load() { return carrying.length },
    get delivered() { return delivered },
    get best() { return best },
  }
}
