import * as THREE from 'three'
import { pushOut } from './colliders.js'

/**
 * A villager pottering about near home: stand a while, stroll to a spot a few
 * steps away, stand again.
 *
 * Pure maths — no rendering — so it can be tested headless. A position is a
 * unit vector from the planet's centre, the same as the courier's.
 */

export const WANDER = {
  radius: 2.4,          // how far from home they stray, arc length
  speed: 1.15,          // an amble; the courier walks at 5.2
  reach: 0.28,          // their own width against solid things
  pause: [1.5, 5.5],    // seconds standing between strolls
  arrive: 0.2,          // close enough to the chosen spot
  giveUp: 1.2,          // seconds of getting nowhere before choosing again
  slopeProbe: 0.45,     // same fixed look-ahead the courier's slope gate uses
  maxSlope: 0.9,
  shore: 0.03,          // keep this much height clear of the waterline
}

/**
 * @param home    unit vector: the spot they belong to
 * @param planet  { radius, surfaceRadius(dir), heightAt(dir), seaLevel }
 * @param rng     () => 0..1, their own, so every villager keeps their own time
 */
export function createWanderer({ home, planet, rng, radius = WANDER.radius, speed = WANDER.speed }) {
  const at = home.clone().normalize()
  const target = at.clone()
  const heading = new THREE.Vector3()   // unit tangent: the way they last walked
  const tangent = new THREE.Vector3()
  const next = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()

  const pauseFor = () => WANDER.pause[0] + rng() * (WANDER.pause[1] - WANDER.pause[0])
  let state = 'idle'
  let wait = rng() * WANDER.pause[1]    // staggered, so a village does not move as one
  let stuck = 0

  const dry = (dir) => planet.heightAt(dir) > planet.seaLevel + WANDER.shore
  const rest = () => { state = 'idle'; wait = pauseFor() }

  /** Somewhere free to stand within the home range, or false if none turned up. */
  function pickTarget(obstacles) {
    // Any two axes across `home` will do to lay out a disc around it.
    e1.set(1, 0, 0)
    if (Math.abs(home.x) > 0.9) e1.set(0, 1, 0)
    e1.addScaledVector(home, -e1.dot(home)).normalize()
    e2.crossVectors(home, e1)
    for (let tries = 0; tries < 6; tries++) {
      const a = rng() * Math.PI * 2
      const r = (radius * Math.sqrt(rng())) / planet.radius   // sqrt: even over the disc
      next.copy(home).addScaledVector(e1, Math.cos(a) * r).addScaledVector(e2, Math.sin(a) * r).normalize()
      if (!dry(next)) continue
      probe.copy(next).multiplyScalar(planet.surfaceRadius(next))
      if (pushOut(probe, WANDER.reach, obstacles)) continue      // somebody's wall, a tree, a pallet
      target.copy(next)
      return true
    }
    return false
  }

  /**
   * @param obstacles  colliders to walk round (see colliders.js)
   * @param hold       stand still for now — someone is talking to them
   * @returns true while walking
   */
  function step(dt, { obstacles = [], hold = false } = {}) {
    if (hold) {
      if (state === 'walk') rest()
      return false
    }
    if (state === 'idle') {
      wait -= dt
      if (wait > 0) return false
      if (!pickTarget(obstacles)) { wait = 1; return false }
      state = 'walk'
      stuck = 0
    }

    const remaining = at.angleTo(target) * planet.radius
    if (remaining < WANDER.arrive) { rest(); return false }

    tangent.copy(target).addScaledVector(at, -target.dot(at)).normalize()
    const stride = Math.min(speed * dt, remaining)

    // Not up a bank, not into the sea: look a fixed distance ahead, as the
    // courier's slope gate does, and call it a day if the way is no good.
    probe.copy(at).addScaledVector(tangent, WANDER.slopeProbe / planet.radius).normalize()
    const rise = planet.surfaceRadius(probe) - planet.surfaceRadius(at)
    if (!dry(probe) || rise / WANDER.slopeProbe > WANDER.maxSlope) { rest(); return false }

    next.copy(at).addScaledVector(tangent, stride / planet.radius).normalize()
    probe.copy(next).multiplyScalar(planet.surfaceRadius(next))
    if (pushOut(probe, WANDER.reach, obstacles)) next.copy(probe).normalize()   // slide round it

    const gained = remaining - next.angleTo(target) * planet.radius
    if (gained < stride * 0.3) {
      stuck += dt
      if (stuck > WANDER.giveUp) { rest(); return false }
    } else {
      stuck = 0
    }

    // The step just taken, laid flat on the ground where they now stand.
    tangent.subVectors(next, at)
    tangent.addScaledVector(next, -tangent.dot(next))
    if (tangent.lengthSq() > 1e-12) heading.copy(tangent).normalize()
    at.copy(next)
    return true
  }

  return {
    step, at, heading, target,
    get walking() { return state === 'walk' },
  }
}
