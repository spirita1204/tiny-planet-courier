import * as THREE from 'three'

/**
 * Camera moves that join places up instead of cutting between them.
 *
 *   flight  from orbit round one planet, across space, to orbit round another
 *   glide   between two views of the same planet — down from orbit to the
 *           courier's shoulder (landing), or back up (lift-off)
 *
 * Pure maths — no rendering — so the paths can be tested headless. Each
 * returns `at(s, pose)` for s in 0..1; the caller owns the clock.
 */

const clamp01 = (t) => Math.min(1, Math.max(0, t))

/** Ease in and out with no jolt at either end (zero speed and acceleration). */
export const smoother = (t) => {
  const x = clamp01(t)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

export const CROSSING = {
  standOff: 32,     // how far from the destination's centre the flight ends
  clear: 16,        // never closer than this to either planet's centre
  pullBack: 26,     // first move: straight back from the planet being left
  swing: 34,        // extra sideways room when the destination is behind it
  approach: 46,     // the turn-in point is at least this far from the destination
  speed: 24,        // units a second, on average
  minTime: 4.5,
  maxTime: 7.5,
  turnBy: 0.4,      // share of the trip by which the view has swung to the destination
  // The destination becomes the planet "underfoot" somewhere in this stretch
  // of the trip: wherever the planet being left is out of the picture.
  handOverFrom: 0.3,
  handOverTo: 0.7,
  outOfView: 0.75,  // radians off the line of sight: past the corner of a wide screen
  body: 12,         // a planet's radius, air included
  // A planet that is neither end of the trip is given this wide a berth (the
  // ship flies up to 13 from the camera, and must clear it too); a path that
  // would come nearer has its turning point moved out sideways by the first
  // of these that is enough.
  room: 30,
  detour: [30, 55, 80, 110, 140],
}

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()

/**
 * A flight from one planet to another, in whatever coordinates the three
 * points are given in.
 *
 * The path is a curve that backs away from the planet being left before it
 * heads across, so it never cuts through the ground it started above.
 *
 * @param start  where the camera is now
 * @param from   centre of the planet being left
 * @param to     centre of the planet being flown to
 * @param leaving  centre of the planet that stops being the detailed one on
 *                 the way: `from`, unless the flight starts somewhere else
 * @param avoid    [{ centre, room }] whatever else is out there: the path is
 *                 bowed out so as to stay `room` from each one's centre
 * @returns { duration, end, handOver, at(s, pose) } — pose gets { position, look };
 *          `handOver` is the s at which to swap the two planets' roles
 */
export function createFlight({ start, from, to, leaving = from, avoid = [] }) {
  const outward = start.clone().sub(from)
  const height = outward.length()
  if (height < 1e-6) outward.set(0, 0, 1); else outward.divideScalar(height)

  const across = to.clone().sub(from).normalize()
  const facing = outward.dot(across)   // 1: destination dead ahead of the way out; -1: dead behind

  // Sideways: the part of "towards the destination" that is not "outward".
  const sideways = across.clone().addScaledVector(outward, -facing)
  if (sideways.lengthSq() < 1e-6) {
    sideways.set(0, 1, 0).cross(outward)
    if (sideways.lengthSq() < 1e-6) sideways.set(1, 0, 0)
  }
  sideways.normalize()

  const clear = Math.min(CROSSING.clear, height)
  const keepOff = (point, centre) => {
    c.subVectors(point, centre)
    const d = c.length()
    if (d >= clear) return
    if (d < 1e-6) c.copy(sideways); else c.divideScalar(d)
    point.copy(centre).addScaledVector(c, clear)
  }

  /** The whole path for one choice of turning point. */
  const routeVia = (via) => {
    const control = via.clone()
    // Backing away from one planet must not mean backing into the other (the
    // camera may have started between the two).
    c.subVectors(control, to)
    if (c.length() < CROSSING.approach) control.copy(to).addScaledVector(c.normalize(), CROSSING.approach)
    const end = to.clone().add(control.clone().sub(to).normalize().multiplyScalar(CROSSING.standOff))
    // Quadratic Bezier: start → (control) → end.
    const curve = (s, out) => {
      const e = smoother(s)
      a.copy(start).lerp(control, e)
      b.copy(control).lerp(end, e)
      return out.copy(a).lerp(b, e)
    }
    const at = (s, pose) => {
      curve(s, pose.position)
      keepOff(pose.position, from)
      keepOff(pose.position, to)
      pose.look.copy(from).lerp(to, smoother(s / CROSSING.turnBy))
      return pose
    }
    return { control, end, at, curve }
  }

  const probe = { position: new THREE.Vector3(), look: new THREE.Vector3() }
  const base = start.clone()
    .addScaledVector(outward, CROSSING.pullBack)
    .addScaledVector(sideways, CROSSING.swing * Math.max(0, -facing + 0.2))
  let route = routeVia(base)
  if (avoid.length) {
    // How far into something's room the path goes, at worst: 0 or less is clear of them all.
    // Its own two planets count as well: a path that cut through one would be
    // pushed out of it (keepOff), and jump from one side of it to the other.
    const squeeze = (r) => {
      let worst = -Infinity
      for (let i = 0; i <= 80; i++) {
        r.at(i / 80, probe)
        for (const body of avoid) worst = Math.max(worst, body.room - probe.position.distanceTo(body.centre))
        r.curve(i / 80, probe.position)
        for (const centre of [from, to]) worst = Math.max(worst, clear - 0.5 - probe.position.distanceTo(centre))
      }
      return worst
    }
    let worst = squeeze(route)
    if (worst > 0) {
      // Something is in the way. Bow the path out round it: move the turning
      // point sideways, a little at first, whichever way round clears best.
      const chord = to.clone().sub(start).normalize()
      const u = new THREE.Vector3().crossVectors(chord, Math.abs(chord.y) < 0.9 ? a.set(0, 1, 0) : a.set(1, 0, 0)).normalize()
      const v = new THREE.Vector3().crossVectors(chord, u)
      for (const reach of CROSSING.detour) {
        for (let k = 0; k < 8; k++) {
          const turn = (k / 8) * Math.PI * 2
          const other = routeVia(base.clone().addScaledVector(u, Math.cos(turn) * reach).addScaledVector(v, Math.sin(turn) * reach))
          const w = squeeze(other)
          if (w < worst) { worst = w; route = other }
        }
        if (worst <= 0) break
      }
    }
  }
  const { control, end, at } = route

  const length = control.distanceTo(start) + end.distanceTo(control)
  const duration = THREE.MathUtils.clamp(length / CROSSING.speed, CROSSING.minTime, CROSSING.maxTime)

  // When to swap which planet is the detailed one. The one being left loses its
  // trees and houses at that moment, so it should be off-screen; among such
  // moments, the one where the destination — which gains them — is furthest.
  const gaze = new THREE.Vector3(), back = new THREE.Vector3()
  let handOver = (CROSSING.handOverFrom + CROSSING.handOverTo) / 2, best = -Infinity
  for (let s = CROSSING.handOverFrom; s <= CROSSING.handOverTo + 1e-9; s += 0.01) {
    at(s, probe)
    gaze.subVectors(probe.look, probe.position).normalize()
    back.subVectors(leaving, probe.position)
    const behind = back.length()
    const edge = back.angleTo(gaze) - Math.asin(Math.min(1, CROSSING.body / behind))
    const score = (edge > CROSSING.outOfView ? 1000 : 0) + probe.position.distanceTo(to)
    if (score > best) { best = score; handOver = s }
  }

  return { duration, end, handOver, at }
}

/**
 * How much the trip is "out in space" at s: 0 at either end, 1 through the
 * middle. Lighting and sky follow this, so nothing about them depends on
 * which planet happens to count as home when the two are swapped mid-flight.
 */
export function deepSpace(s) {
  return smoother(s / 0.25) * (1 - smoother((s - 0.75) / 0.25))
}

export const GLIDE = {
  time: 2.4,        // seconds for a straight drop
  perRadian: 0.6,   // plus this for each radian round the planet
  turnBy: 0.8,      // the swing round the planet is over by this share of the move
  dropFrom: 0.2,    // …and the change of height does not start until this one
}

const quat = new THREE.Quaternion(), still = new THREE.Quaternion()

/**
 * A move between two views of the planet at the origin.
 *
 * Straight lines would go through the ground when the two views are on
 * different sides, so direction and height are handled separately: the camera
 * swings round the planet first and changes height mostly afterwards.
 *
 * `to` is read afresh on every call, so it may follow something that moves.
 *
 * @param from, to  { position, look, up }
 * @param floor     (unit direction) => the lowest the camera may be there
 * @returns { duration, at(s, pose) } — pose gets { position, look, up }
 */
export function createGlide({ from, to, floor = null }) {
  const fromDir = from.position.clone().normalize()
  const fromHeight = from.position.length()
  const round = fromDir.angleTo(c.copy(to.position).normalize())
  const duration = GLIDE.time + round * GLIDE.perRadian

  return {
    duration,
    at(s, pose) {
      const toHeight = to.position.length()
      b.copy(to.position).divideScalar(toHeight || 1)
      quat.setFromUnitVectors(fromDir, b)
      still.identity().slerp(quat, smoother(s / GLIDE.turnBy))
      pose.position.copy(fromDir).applyQuaternion(still)

      let height = THREE.MathUtils.lerp(fromHeight, toHeight, smoother((s - GLIDE.dropFrom) / (1 - GLIDE.dropFrom)))
      if (floor && s < 1) height = Math.max(height, floor(pose.position))
      pose.position.multiplyScalar(height)

      pose.look.copy(from.look).lerp(to.look, smoother((s - 0.1) / 0.8))
      pose.up.copy(from.up).lerp(to.up, smoother(s))
      if (pose.up.lengthSq() < 1e-6) pose.up.copy(to.up)
      pose.up.normalize()
      if (s >= 1) pose.position.copy(to.position)
      return pose
    },
  }
}
