import * as THREE from 'three'
import { buildRig } from './character.js'

/**
 * A dragon wheeling in the sky. Scenery only: it never lands and nothing in
 * the game depends on it.
 *
 * It flies a circle around a point that itself drifts slowly round the planet,
 * so over a few minutes it passes over everywhere — and because the circle is
 * a small one, it is always turning, which is what makes it read as circling
 * rather than flying past.
 */
export const FLIGHT = {
  height: 6.5,       // above the planet's nominal radius
  speed: 4.2,        // along its circle, world units a second
  spread: 0.75,      // angular radius of the circle it flies, radians (~43°)
  drift: 0.03,       // how fast the circle's centre moves round the planet, radians a second
  // The centre weaves north and south as it goes round. Reach plus spread is
  // more than a quarter turn, so the poles get flown over too; the rate is not
  // a whole number, so no two laps are the same.
  reach: 0.9,
  weave: 1.37,
  swell: 0.8,        // it rises and sinks by this much...
  swellRate: 0.23,   // ...this often, radians a second
  bank: 0.42,        // leaning into the turn, radians
  size: 3.0,         // nose to the ground in the model's rest pose, world units
}

const _centre = new THREE.Vector3()
const _side = new THREE.Vector3()
const _a = new THREE.Vector3()

/**
 * Where the dragon is `t` seconds in. Pure, so it can be tested headless.
 *
 * @returns out, filled in: `position` (world), `forward` and `up` (unit, at
 *          right angles), and `centre` (unit) — the point it is circling.
 */
export function flightAt(t, radius, out = {}, f = FLIGHT) {
  out.position ||= new THREE.Vector3()
  out.forward ||= new THREE.Vector3()
  out.up ||= new THREE.Vector3()
  out.centre ||= new THREE.Vector3()

  // The centre goes round the planet, weaving between north and south. It
  // never reaches a pole itself, so "north of it" (`a`) is always defined, and
  // with `side` that makes a frame to circle in.
  const lon = f.drift * t
  const lat = f.reach * Math.sin(lon * f.weave)
  _centre.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon))
  _a.set(0, 1, 0).addScaledVector(_centre, -_centre.y).normalize()
  _side.crossVectors(_centre, _a)

  const orbit = radius + f.height
  const theta = (f.speed / (orbit * Math.sin(f.spread))) * t
  const c = Math.cos(theta), s = Math.sin(theta)

  out.centre.copy(_centre)
  out.up.copy(_centre).multiplyScalar(Math.cos(f.spread))
    .addScaledVector(_a, c * Math.sin(f.spread))
    .addScaledVector(_side, s * Math.sin(f.spread))
    .normalize()
  out.forward.copy(_a).multiplyScalar(-s).addScaledVector(_side, c)
  // The drift nudges it a hair off true; square it up against `up`.
  out.forward.addScaledVector(out.up, -out.forward.dot(out.up)).normalize()
  out.position.copy(out.up).multiplyScalar(orbit + Math.sin(t * f.swellRate) * f.swell)
  return out
}

/**
 * @param source  { scene, animations } — a prepared character source (main.js)
 * @param pose    how the model sits in its own frame: `pitch` tips it nose-down
 *                into flight, `yaw` turns it to face +Z
 */
export function createDragon({ radius, source, pose = { pitch: 0, yaw: 0 } }) {
  const rig = buildRig(source.scene, source.animations, { height: FLIGHT.size, outline: 0.03 })
  const flying = source.animations.find((clip) => /fly/i.test(clip.name))
  if (rig.mixer && flying) rig.mixer.clipAction(flying).play()

  // buildRig stands a model on the ground; a flier wants its middle at the origin.
  rig.group.position.y = -FLIGHT.size / 2
  const body = new THREE.Group()     // pose, then bank
  body.add(rig.group)
  body.rotation.order = 'ZYX'
  body.rotation.set(pose.pitch, pose.yaw, FLIGHT.bank)

  const group = new THREE.Group()
  group.add(body)

  const at = {}
  const x = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  let t = 0

  function update(dt) {
    t += dt
    flightAt(t, radius, at)
    group.position.copy(at.position)
    // Same convention as the walker: local +Z is forward, +Y is up.
    x.crossVectors(at.up, at.forward)
    basis.makeBasis(x, at.up, at.forward)
    group.quaternion.setFromRotationMatrix(basis)
    if (rig.mixer) rig.mixer.update(dt)
  }
  update(0)

  return { group, update, get position() { return at.position } }
}
