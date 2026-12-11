import * as THREE from 'three'
import { buildRig } from './character.js'
import { smoother } from './transit.js'

/**
 * The courier's ship: how they get from one planet to another, and down to
 * the ground and back.
 *
 *   on foot      it stands on the ground beside where they landed
 *   in orbit     it hovers over the planet, the courier aboard
 *   in flight    it leads the camera across space
 *
 * The maths here is pure — no rendering — so where it parks and how it flies
 * can be tested headless. main.js owns the clock and decides which applies.
 */
export const SHIP = {
  height: 1.7,       // keel to fin tip, world units (the courier stands about 1.2)
  hover: 15.5,       // how far from the planet's centre it waits in orbit
  bob: 0.12,         // it rises and sinks this much as it waits...
  bobRate: 1.3,      // ...this often, radians a second
  // Where it waits relative to the camera's line to the planet: a little to
  // one side and above, so it is in the picture without sitting on the middle
  // (or behind the panels along the bottom and left of the screen).
  aside: 0.26,
  above: 0.16,
  // In flight it stays this far ahead of the camera, below and to the side.
  lead: { ahead: 11, below: 1.9, aside: 1.6 },
  clear: 13,         // in flight it never comes nearer than this to a planet's centre
  joinBy: 0.3,       // share of a flight by which it has come round in front of the camera
  partFrom: 0.72,    // …and from which it goes on ahead to wait over the destination
  // Parking: how far from the courier, and how much room it needs.
  reach: 2.3,
  room: 1.15,        // its footprint, as a circle
  tilt: 0.45,        // the most the ground may rise or fall across that footprint
  // The courier steps out as it settles, and climbs in before it lifts.
  aboardBy: 0.3,     // lift-off: gone from the ground by this share of the move
  outFrom: 0.72,     // landing: starts to appear at this share
  // Lifting off means walking back to it first: this near, and they can climb in.
  // More than `reach`, so the spot they landed on is always near enough.
  board: 3.4,
  // In flight the keys slide it about in front of the camera: this far to
  // either side and up or down, eased at `rate` a second, banking into the turn.
  steer: { x: 4.2, y: 2.4, rate: 7, bank: 0.9 },
  // The four exhausts, measured from the model at `height`: where each is
  // (the model's own frame: +Z is the nose, y up from the keel), how wide,
  // and how long a flame it throws at full thrust.
  engines: [
    { x: 0.33, y: 1.02, z: -0.42, r: 0.1, length: 0.85 },
    { x: -0.33, y: 1.02, z: -0.42, r: 0.1, length: 0.85 },
    { x: 0.31, y: 0.21, z: -0.5, r: 0.15, length: 1.15 },
    { x: -0.31, y: 0.21, z: -0.5, r: 0.15, length: 1.15 },
  ],
  // Where its two wakes start: behind the engines on either side (x is mirrored).
  exhaust: { x: 0.32, y: 0.6, z: -0.75 },
  idle: 0.3,         // how hard the engines burn while it just hovers
}

const Y = new THREE.Vector3(0, 1, 0)
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3()

/**
 * Where to wait over a planet so as to be seen from `camera` (a position
 * relative to the planet's centre): on the camera's side, just off its line
 * of sight. Returns `out`, a unit vector.
 */
export function hoverDir(camera, out = new THREE.Vector3()) {
  out.copy(camera).normalize()
  _a.crossVectors(Y, out)
  if (_a.lengthSq() < 1e-6) _a.set(1, 0, 0)
  _a.normalize()
  _b.crossVectors(out, _a)   // "up" as the camera sees it
  return out.addScaledVector(_a, SHIP.aside).addScaledVector(_b, SHIP.above).normalize()
}

/**
 * A place to set down beside the courier.
 *
 * Tries a ring of spots around them, starting at their right hand — in view
 * beside them, but not across the way they face — and takes the first that is dry,
 * level enough and clear of everything solid. If none is, the least bad.
 *
 * @param planet     { radius, surfaceRadius(dir), heightAt(dir), seaLevel }
 * @param at         where the courier stands (unit vector)
 * @param forward    the way they face, and `right` (unit, tangent)
 * @param colliders  what is solid: [{ center, bound }]
 * @returns { dir (unit), score } — score 0 is a clean spot
 */
export function parkSpot({ planet, at, forward, right, colliders = [] }) {
  const angle = SHIP.reach / planet.radius
  const span = SHIP.room / planet.radius
  let best = null
  for (let i = 0; i < 12; i++) {
    // 0 is to the right; then alternately further round each way.
    const turn = (Math.PI * 0.5) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6)
    _a.copy(forward).multiplyScalar(Math.cos(turn)).addScaledVector(right, Math.sin(turn))
    const dir = at.clone().multiplyScalar(Math.cos(angle)).addScaledVector(_a, Math.sin(angle)).normalize()

    let score = 0
    if (planet.heightAt(dir) <= planet.seaLevel) score += 10
    // Level: compare the ground at the centre with points round the rim.
    const ground = planet.surfaceRadius(dir)
    _b.crossVectors(dir, _a).normalize()
    let slope = 0
    for (let k = 0; k < 8; k++) {
      const u = Math.cos(k * Math.PI / 4), v = Math.sin(k * Math.PI / 4)
      _c.copy(dir).addScaledVector(_a, u * span).addScaledVector(_b, v * span).normalize()
      slope = Math.max(slope, Math.abs(planet.surfaceRadius(_c) - ground))
      if (planet.heightAt(_c) <= planet.seaLevel) score += 2
    }
    if (slope > SHIP.tilt) score += 4 + slope
    // Clear: nothing solid within its footprint.
    _c.copy(dir).multiplyScalar(ground)
    for (const solid of colliders) {
      const gap = _c.distanceTo(solid.center) - (solid.bound ?? solid.radius ?? 0) - SHIP.room
      if (gap < 0) score += 6 - gap
    }
    if (!best || score < best.score) best = { dir, score }
    if (score === 0) break
  }
  return best
}

/** Where it stands when parked at `dir`: on the ground there. */
export function parkedAt(planet, dir, out = new THREE.Vector3()) {
  return out.copy(dir).multiplyScalar(planet.surfaceRadius(dir))
}

/**
 * How much of the courier is on the ground during a landing or lift-off:
 * 1 standing there, 0 aboard. They shrink away into the ship rather than
 * vanish.
 */
export function onGround(kind, s) {
  if (kind === 'landing') return smoother((s - SHIP.outFrom) / (1 - SHIP.outFrom))
  if (kind === 'liftoff') return 1 - smoother(s / SHIP.aboardBy)
  return 0
}

/**
 * The ship's part in a flight between planets.
 *
 * It starts where it was waiting, gets ahead of the camera on the way to the
 * destination, leads it across, and near the end goes on to wait over the
 * destination. "Ahead" is towards the destination, not wherever the camera
 * happens to be looking — the camera spends the first part of the trip
 * turning round, and the ship should not be swung about with it.
 * Everything is in the same coordinates as the flight (see transit.js).
 *
 * @param start     { position, quaternion } where it is now
 * @param end       { position, quaternion } where it will wait
 * @param from, to  the centres of the planet being left and the one flown to
 * @returns { at(s, camera, out, steer) } — `camera` is the flight's { position };
 *          `out` gets { position, quaternion }; `steer` (optional, see
 *          steerShip) moves it off its place in front of the camera
 */
export function createEscort({ start, end, from, to }) {
  const lead = new THREE.Vector3(), leadQ = new THREE.Quaternion()
  const f = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  return {
    at(s, camera, out, steer = null) {
      f.subVectors(to, camera.position)
      if (f.lengthSq() < 1e-9) f.set(0, 0, -1)
      f.normalize()
      r.crossVectors(f, Y)
      if (r.lengthSq() < 1e-6) r.set(1, 0, 0)
      r.normalize()
      u.crossVectors(r, f)
      lead.copy(camera.position)
        .addScaledVector(f, SHIP.lead.ahead)
        .addScaledVector(u, -SHIP.lead.below)
        .addScaledVector(r, SHIP.lead.aside)
      // Nose towards the destination: local +Z forward, +Y up.
      basis.makeBasis(_a.crossVectors(u, f), u, f)
      leadQ.setFromRotationMatrix(basis)
      if (steer) {
        lead.addScaledVector(r, steer.x).addScaledVector(u, steer.y)
        leadQ.multiply(_roll.setFromAxisAngle(Z, steer.roll ?? 0))
      }

      const join = smoother(s / SHIP.joinBy)
      const part = smoother((s - SHIP.partFrom) / (1 - SHIP.partFrom))
      out.position.copy(start.position).lerp(lead, join).lerp(end.position, part)
      out.quaternion.copy(start.quaternion).slerp(leadQ, join).slerp(end.quaternion, part)
      // Round a planet, never through it.
      for (const centre of [from, to]) {
        _c.subVectors(out.position, centre)
        const d = _c.length()
        if (d < SHIP.clear && d > 1e-6) out.position.copy(centre).addScaledVector(_c, SHIP.clear / d)
      }
      return out
    },
  }
}

const Z = new THREE.Vector3(0, 0, 1)
const _roll = new THREE.Quaternion()

/**
 * Steer the ship in flight: `steer` { x, y, roll } eases towards where the
 * keys point (`ix`, `iy` each -1…1: right and up are positive), and it banks
 * into the move for as long as it is still getting there.
 */
export function steerShip(steer, ix, iy, dt) {
  const k = Math.min(1, dt * SHIP.steer.rate)
  const tx = THREE.MathUtils.clamp(ix, -1, 1) * SHIP.steer.x
  const ty = THREE.MathUtils.clamp(iy, -1, 1) * SHIP.steer.y
  steer.x += (tx - steer.x) * k
  steer.y += (ty - steer.y) * k
  // Left wing up when heading right: a positive turn about its own nose.
  steer.roll += (((tx - steer.x) / SHIP.steer.x) * SHIP.steer.bank - steer.roll) * k
  return steer
}

/**
 * How hard the engines burn, 0…1: flat out as it leaves the ground and in the
 * middle of a crossing, easing off as it comes in, idling in orbit, and off
 * once it stands on the ground.
 */
export function thrustFor(kind, s, parked = false) {
  if (kind === 'flight') return SHIP.idle + (1 - SHIP.idle) * Math.sin(Math.PI * THREE.MathUtils.clamp(s, 0, 1)) ** 0.6
  if (kind === 'liftoff') return THREE.MathUtils.lerp(1, SHIP.idle, smoother(s)) * smoother(s / 0.08)
  if (kind === 'landing') return THREE.MathUtils.lerp(SHIP.idle, 0.75, smoother(s / 0.6)) * (1 - smoother((s - 0.85) / 0.15))
  return parked ? 0 : SHIP.idle
}

/**
 * Where a wake starts: behind the engines of a ship at `pose`
 * { position, quaternion }, on its left (`side` 1) or right (-1).
 */
export function exhaustAt(pose, side = 1, out = new THREE.Vector3()) {
  return out.set(SHIP.exhaust.x * side, SHIP.exhaust.y, SHIP.exhaust.z).applyQuaternion(pose.quaternion).add(pose.position)
}

const _x = new THREE.Vector3(), _f = new THREE.Vector3(), _m = new THREE.Matrix4()

/**
 * Which way it points when it is over or on a planet: upright on the line
 * from the planet's centre, nose along `heading` as near as that allows.
 */
export function uprightAt(up, heading, out = new THREE.Quaternion()) {
  _f.copy(heading).addScaledVector(up, -heading.dot(up))
  if (_f.lengthSq() < 1e-6) _f.crossVectors(up, Math.abs(up.y) < 0.9 ? Y : _x.set(1, 0, 0))
  _f.normalize()
  _x.crossVectors(up, _f)
  return out.setFromRotationMatrix(_m.makeBasis(_x, up, _f))
}

/**
 * Which way it points as it waits in orbit over `up`: flying east, on its
 * side to the planet. Seen from further out — where the camera is — that
 * shows it in profile against the planet, rather than as a roof seen from above.
 */
export function sidelongAt(up, out = new THREE.Quaternion()) {
  _f.crossVectors(Y, up)                       // east
  if (_f.lengthSq() < 1e-6) _f.set(1, 0, 0)
  _f.normalize()
  _a.crossVectors(up, _f)                      // north: its own "up"
  _x.crossVectors(_a, _f)
  return out.setFromRotationMatrix(_m.makeBasis(_x, _a, _f))
}

/* ---------- what the engines give off: light, not a model ---------- */

/**
 * One material for all the flames: a glow that is brightest at the nozzle and
 * thins to nothing at the tip, drawn additively like the atmosphere's rim
 * (see makeAtmosphere in main.js). Each flame is a cone whose length follows
 * the thrust and flickers.
 */
function flameMaterial(color, strength) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uStrength: { value: strength },
      uThrust: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: `
      uniform float uThrust;
      uniform float uTime;
      varying float vAlong;
      void main() {
        vAlong = -position.z;                 // 0 at the nozzle, 1 at the tip
        vec3 p = position;
        // Each flame flickers on its own beat: its place on the hull sets the phase.
        float beat = modelMatrix[3].x * 7.0 + modelMatrix[3].y * 13.0;
        float flicker = 1.0 + 0.13 * sin(uTime * 41.0 + beat) + 0.07 * sin(uTime * 67.0 + beat * 2.3);
        p.z *= uThrust * flicker;
        p.xy *= mix(0.7, 1.0, uThrust);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uThrust;
      varying float vAlong;
      void main() {
        float fade = pow(1.0 - vAlong, 1.7);
        gl_FragColor = vec4(uColor, clamp(fade * uStrength * smoothstep(0.0, 0.12, uThrust), 0.0, 1.0));
      }`,
  })
}

function makeFlames() {
  // A cone with its mouth at the origin and its tip one unit back along -Z.
  const cone = new THREE.ConeGeometry(1, 1, 12, 1, true).translate(0, 0.5, 0).rotateX(-Math.PI / 2)
  const outer = flameMaterial('#4fc3ff', 0.85)
  const core = flameMaterial('#f2fbff', 1.0)
  const group = new THREE.Group()
  for (const e of SHIP.engines) {
    for (const [material, wide, long] of [[outer, 1, 1], [core, 0.5, 0.6]]) {
      const flame = new THREE.Mesh(cone, material)
      flame.position.set(e.x, e.y, e.z)
      flame.scale.set(e.r * wide, e.r * wide, e.length * long)
      flame.frustumCulled = false
      group.add(flame)
    }
  }
  return {
    group,
    set thrust(k) { outer.uniforms.uThrust.value = core.uniforms.uThrust.value = k },
    update(dt) { outer.uniforms.uTime.value = core.uniforms.uTime.value += dt },
  }
}

export const TRAIL = {
  life: 0.8,        // seconds a puff of the trail lasts
  spacing: 0.22,    // one puff every so far along the way it came: close enough to run together
  size: 0.5,        // world units across when new
  perStep: 48,      // the most laid in one frame, however far it moved
  lanes: 2,         // one wake behind each pair of engines
}

/**
 * The wake behind the ship: lines of glowing puffs laid where it has been,
 * each fading and shrinking in under a second. Points, like the stars (see
 * makeStars in main.js), but each with its own age.
 *
 * Positions are kept in whatever frame `lay()` is given them in — the caller
 * decides, and places `points` to match.
 */
export function createTrail({ count = 640 } = {}) {
  const position = new Float32Array(count * 3)
  const age = new Float32Array(count).fill(1)   // 0 new … 1 gone
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('aAge', new THREE.BufferAttribute(age, 1))
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#6fd0ff') },
      uSize: { value: TRAIL.size },
      uPixels: { value: 600 },   // screen pixels per world unit at distance 1
    },
    vertexShader: `
      attribute float aAge;
      uniform float uSize;
      uniform float uPixels;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float left = 1.0 - aAge;
        // Right by the camera a puff would fill the screen: fade those out.
        vAlpha = left * left * smoothstep(1.5, 5.0, -mv.z);
        gl_PointSize = uSize * (0.35 + 0.65 * left) * uPixels / max(-mv.z, 0.1);
        gl_Position = aAge >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float soft = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(uColor, soft * vAlpha * 0.4);   // they overlap: several deep along the line
      }`,
  })
  const points = new THREE.Points(geometry, material)
  points.frustumCulled = false

  // Per lane: where its last puff went (if it has one going), and how much
  // of the next is owed.
  const lanes = Array.from({ length: TRAIL.lanes }, () => ({ last: new THREE.Vector3(), going: false, owed: 0 }))
  let next = 0
  return {
    points,
    age,
    /** How many puffs are alight. */
    get alive() { let n = 0; for (let i = 0; i < count; i++) if (age[i] < 1) n++; return n },
    /**
     * One of its exhausts is at `at` now, `dt` after the last call: fill in
     * the way it came. The puffs nearer where it was are that much older already.
     */
    lay(at, dt = 0, lane = 0) {
      const line = lanes[lane]
      const last = line.last
      if (!line.going) { last.copy(at); line.going = true; line.owed = 0; return 0 }
      line.owed += last.distanceTo(at) / TRAIL.spacing
      const n = Math.min(Math.floor(line.owed), TRAIL.perStep)
      line.owed -= Math.floor(line.owed)
      for (let i = 1; i <= n; i++) {
        const k = i / n
        position[next * 3] = THREE.MathUtils.lerp(last.x, at.x, k)
        position[next * 3 + 1] = THREE.MathUtils.lerp(last.y, at.y, k)
        position[next * 3 + 2] = THREE.MathUtils.lerp(last.z, at.z, k)
        age[next] = Math.min(0.99, ((1 - k) * dt) / TRAIL.life)
        next = (next + 1) % count
      }
      last.copy(at)
      if (n) geometry.attributes.position.needsUpdate = true
      return n
    },
    /** It has stopped burning, or jumped: the next lay() starts new lines. */
    cut() { for (const line of lanes) line.going = false },
    update(dt) {
      for (let i = 0; i < count; i++) if (age[i] < 1) age[i] = Math.min(1, age[i] + dt / TRAIL.life)
      geometry.attributes.aAge.needsUpdate = true
    },
    /** @param pixels  the view's height in pixels over 2·tan(fov/2) */
    set pixels(v) { material.uniforms.uPixels.value = v },
  }
}

/**
 * The model, ready to be placed.
 *
 * @param source  { scene, animations } as loaded
 * @param yaw     how far the model's nose is turned from +Z in its own file
 */
export function createShip({ source, yaw = 0 }) {
  const rig = buildRig(source.scene, source.animations, { height: SHIP.height, outline: 0.02 })
  const flames = makeFlames()
  const body = new THREE.Group()
  body.rotation.y = yaw
  body.add(rig.group)
  body.add(flames.group)
  const group = new THREE.Group()
  group.add(body)
  return {
    group,
    bounds: rig.bounds,
    /** Lift the hull off its resting height — for the bob as it hovers. */
    set lift(y) { body.position.y = y },
    /** How hard the engines burn, 0…1 (see thrustFor). */
    set thrust(k) { flames.thrust = k },
    update(dt) { flames.update(dt) },
  }
}
