import * as THREE from 'three'
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js'
import { addHullOutline, outlineMaterial } from './toon.js'
import { pushOut } from './colliders.js'

/**
 * Walking on a sphere, in one idea:
 *
 * The walker's position IS its up vector. Moving forward is not "add velocity"
 * — it is *rotating the position vector* around the axis perpendicular to both
 * up and forward. Do that and you can never fall off, drift, or hit a pole
 * singularity, because there is no latitude/longitude anywhere in the maths.
 *
 * Pushing a handcart, or riding a horse, is the same maths with different
 * numbers: see PROFILES.
 */

const UP = new THREE.Vector3(0, 1, 0)
const GRAVITY = 20

/**
 * `maxSlope` is rise/run, i.e. tan(angle). Legs beat a wheel on steep ground —
 * that trade-off is the whole point of taking the cart at all.
 */
export const PROFILES = {
  walk: { speed: 5.2, turn: 1.9, jump: 7.0, camBack: 7.0, camUp: 3.4, bob: 9, maxSlope: 1.15 },   // ~49°
  // "drive" = pushing the handcart: quicker on the flat, clumsier to turn,
  // and one wheel gives up on a slope your legs would manage.
  drive: { speed: 9.5, turn: 1.35, jump: 4.5, camBack: 9.0, camUp: 4.0, bob: 12, maxSlope: 0.6 }, // ~31°
  // "ride" = on horseback: the fastest way round, and a horse clears a fair
  // bank — but it carries no more than its rider can hold, and nothing heavy.
  ride: { speed: 13, turn: 1.6, jump: 8.5, camBack: 9.0, camUp: 4.2, bob: 0, maxSlope: 0.85 },    // ~40°
}

/** How far ahead to sample the ground when measuring slope, in world units. */
const SLOPE_PROBE = 0.45

/** Bring an angle back into (-PI, PI], so a turn always goes the short way round. */
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a))

/** How wide the courier is to the things they bump into, in world units. */
const BODY_RADIUS = 0.3
/** ...and how wide a horse is, and how long, until a real one has been measured. */
const MOUNT_RADIUS = 0.32
const MOUNT_LENGTH = 1.6

/**
 * Circles laid end to end along a line, enough of them to leave no gap a post
 * could slip through. A cart or a horse is long and thin: one circle round its
 * middle lets its nose into walls, so its footprint is a row of them.
 *
 * @returns [{ ahead, radius }] — `ahead` is distance along the body's heading
 */
export function footprintAlong(from, to, radius) {
  const first = from + radius, last = to - radius
  if (last <= first) return [{ ahead: (from + to) / 2, radius: Math.max(radius, (to - from) / 2) }]
  // A radius apart, so the row is still 0.87 of a radius wide between two circles.
  const count = Math.ceil((last - first) / radius) + 1
  return Array.from({ length: count }, (_, i) => ({ ahead: first + ((last - first) * i) / (count - 1), radius }))
}
/**
 * The horse, in world units: how tall it stands (ears and all), and where the
 * rider's own origin — the ground under their feet when standing — goes so
 * that, sitting, they are in the saddle.
 */
// A pony rather than a horse: the riders are big-headed and short, and a
// full-size horse of ordinary proportions looked like it came from another game.
const MOUNT = { height: 1.33, seatUp: 0.57, seatBack: -0.06 }

/**
 * Which way does a wheelbarrow model point? Its wheel is the only part that
 * touches the ground on the centre line (the two legs sit out to the sides),
 * so the wheel's Z tells us the front without trusting the file's axes.
 */
function wheelZ(geometry) {
  const p = geometry.attributes.position
  const box = geometry.boundingBox || (geometry.computeBoundingBox(), geometry.boundingBox)
  const low = box.min.y + (box.max.y - box.min.y) * 0.25
  const mid = (box.max.x - box.min.x) * 0.12
  const cx = (box.max.x + box.min.x) / 2
  let z = 0, n = 0
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) <= low && Math.abs(p.getX(i) - cx) <= mid) { z += p.getZ(i); n++ }
  }
  return n ? z / n : box.max.z
}

/**
 * Turn a loaded character (GLB scene + clips) into something that can stand in
 * this world. Shared by the player and by every villager, so the three things
 * that were easy to get wrong live in exactly one place:
 *
 *  - bounds are measured over VISIBLE meshes only (a rig's hidden spare weapons
 *    would otherwise inflate its height),
 *  - "forward" is read off the skeleton (toes − foot), never assumed,
 *  - outline thickness is derived per mesh from measured world-per-geometry scale.
 *
 * @returns {{ group, model, bounds, mixer, actions, active, emote }}
 */
export function buildRig(sourceScene, animations = [], { height = 1.25, outline = 0.016 } = {}) {
  const model = skeletonClone(sourceScene)
  const meshes = []
  const refresh = () => {
    model.updateMatrixWorld(true)
    for (const m of meshes) if (m.isSkinnedMesh) { m.skeleton.update(); m.computeBoundingBox() }
  }
  model.traverse((o) => {
    if (!o.isMesh || !o.visible) return
    o.castShadow = true
    o.frustumCulled = false   // skinned bounds go stale once animated
    meshes.push(o)
  })
  const visibleBox = () => {
    refresh()
    const b = new THREE.Box3()
    for (const m of meshes) b.expandByObject(m)
    return b
  }

  // Face +Z without guessing: on a rigged character the toe sits in front
  // of the foot, so (toes − foot) IS the forward direction.
  model.updateMatrixWorld(true)
  let foot = null, toes = null
  model.traverse((o) => {
    if (!foot && /^(foot[._-]?l|left_?foot)$/i.test(o.name)) foot = o
    if (!toes && /^(toes?[._-]?l|left_?toe(_?base)?)$/i.test(o.name)) toes = o
  })
  if (foot && toes) {
    const a = foot.getWorldPosition(new THREE.Vector3())
    const b = toes.getWorldPosition(new THREE.Vector3())
    const dx = b.x - a.x, dz = b.z - a.z
    if (dx * dx + dz * dz > 1e-8) {
      model.quaternion.premultiply(
        new THREE.Quaternion().setFromAxisAngle(UP, -Math.atan2(dx, dz)))
    }
  }

  const size = visibleBox().getSize(new THREE.Vector3())
  model.scale.multiplyScalar(height / Math.max(size.y, 1e-6))
  const box = visibleBox()
  const center = box.getCenter(new THREE.Vector3())
  model.position.x -= center.x
  model.position.y -= box.min.y
  model.position.z -= center.z
  // How much room it takes up as it stands, feet at the origin. Measured the
  // skinned way: a rigged mesh's raw geometry box is in the armature's units.
  const bounds = visibleBox()

  // Contour lines, so a loaded character belongs to the same drawn world.
  // The hull offset lives in geometry units, which differ per mesh and per
  // rig, so derive each mesh's "world units per geometry unit" from its
  // measured bounds instead of assuming a scale.
  const gSize = new THREE.Vector3(), wSize = new THREE.Vector3()
  for (const m of meshes) {
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox()
    m.geometry.boundingBox.getSize(gSize)
    new THREE.Box3().expandByObject(m).getSize(wSize)
    const g = Math.max(gSize.x, gSize.y, gSize.z)
    const w = Math.max(wSize.x, wSize.y, wSize.z)
    if (g < 1e-6 || w < 1e-6) continue
    const mat = outlineMaterial(outline / (w / g))
    let hull
    if (m.isSkinnedMesh) {
      hull = new THREE.SkinnedMesh(m.geometry, mat)
      hull.bind(m.skeleton, m.bindMatrix)
      hull.position.copy(m.position)
      hull.quaternion.copy(m.quaternion)
      hull.scale.copy(m.scale)
      m.parent.add(hull)
    } else {
      hull = new THREE.Mesh(m.geometry, mat)
      m.add(hull)
    }
    hull.frustumCulled = false
    hull.castShadow = false
  }

  const group = new THREE.Group()
  group.add(model)

  const rigged = { group, model, bounds, mixer: null, actions: {}, active: null, emote: null }
  if (animations.length) {
    const mixer = new THREE.AnimationMixer(model)
    // Exact names first. A loose /idle/ would grab "2H_Melee_Idle" — a combat
    // stance — simply because it sorts before "Idle".
    const pick = (...patterns) => {
      for (const re of patterns) {
        const clip = animations.find((c) => re.test(c.name))
        if (clip) return mixer.clipAction(clip)
      }
      return null
    }
    rigged.mixer = mixer
    rigged.actions = {
      idle: pick(/^idle$/i, /^unarmed_idle$/i, /idle/i) || mixer.clipAction(animations[0]),
      // Ground speed here is ~4 body-heights a second: that is a run.
      move: pick(/^running_a$/i, /^running$/i, /^run$/i, /^walking_a$/i, /^walking$/i, /^walk$/i, /run/i, /walk/i),
      // An unhurried pace, for villagers pottering about.
      stroll: pick(/^walking_a$/i, /^walking$/i, /^walk$/i, /walk/i),
      // In the saddle.
      sit: pick(/^sit_chair_idle$/i, /^sit_chair_pose$/i, /sit/i),
      jump: pick(/^jump_idle$/i, /^jump$/i, /jump/i),
      pickup: pick(/^pickup$/i, /^interact$/i, /^use_item$/i),
      cheer: pick(/^cheer$/i, /^thumbsup$/i, /^wave$/i, /^yes$/i),
    }
  }
  return rigged
}

/** Play a one-shot clip on a rig (picking up a parcel, cheering a delivery). */
export function playEmote(rigged, kind) {
  const action = rigged.mixer ? rigged.actions[kind] : null
  if (!action) return false
  const prev = rigged.active ? rigged.actions[rigged.active] : null
  action.reset()
  action.setLoop(THREE.LoopOnce, 1)
  action.clampWhenFinished = true
  action.fadeIn(0.12).play()
  if (prev && prev !== action) prev.fadeOut(0.12)
  rigged.active = kind
  rigged.emote = action
  return true
}

/**
 * Advance a rig's animation from its movement state: idle, move or airborne,
 * with a one-shot emote holding until it finishes or the character moves off.
 *
 * @param stroll  moving at a walk rather than a run (falls back to the run
 *                clip on a rig that has no walk)
 * @param seated  sitting — on a horse — whatever the speed (a rig with no
 *                sitting clip stands instead)
 */
export function driveRig(rigged, dt, { speed = 0, grounded = true, stroll = false, seated = false } = {}) {
  if (!rigged.mixer) return
  if (rigged.emote && (!rigged.emote.isRunning() || speed > 0.01 || !grounded)) rigged.emote = null
  const want = rigged.emote ? null
    : seated && rigged.actions.sit ? 'sit'
    : !grounded && rigged.actions.jump ? 'jump'
      : speed > 0.01 && stroll && rigged.actions.stroll ? 'stroll'
        : speed > 0.01 && rigged.actions.move ? 'move'
        : rigged.actions.idle ? 'idle' : null
  if (want && want !== rigged.active) {
    const next = rigged.actions[want]
    const prev = rigged.active ? rigged.actions[rigged.active] : null
    next.reset().fadeIn(0.15).play()
    if (prev && prev !== next) prev.fadeOut(0.15)
    rigged.active = want
  }
  rigged.mixer.update(dt)
}

/**
 * @param assets  the loaded environment art (world-assets.js). Optional so the
 *                sphere maths can be exercised headless; without it there is
 *                simply no cart model to show.
 */
export function createWalker({ planet, palette, startDir, assets = null, colliders = [], gravity = 1 }) {
  void palette
  let solids = colliders   // see colliders.js; replaced when the village fills up
  // What is solid besides the courier's own body, per way of getting about:
  // the cart out in front, or the horse underneath. Nominal sizes until the
  // real models have been measured.
  const BODY = [{ ahead: 0, radius: BODY_RADIUS }]
  const footprints = {
    walk: BODY,
    drive: [...BODY, ...footprintAlong(0.38, 1.6, 0.36)],
    ride: footprintAlong(-MOUNT_LENGTH / 2, MOUNT_LENGTH / 2, MOUNT_RADIUS),
  }

  /* --- on foot: a character from the library (or the user's own GLB) --- */
  const onFoot = new THREE.Group()
  /**
   * The courier's body: { group, mixer, actions, active, emote } from buildRig.
   * Null until a character has been put on — the maths runs fine without one.
   */
  let customRig = null

  /* --- the handcart: an artist-made wheelbarrow, loaded with goods --- */
  const cart = new THREE.Group()
  const cartBody = new THREE.Group()   // rattles as it rolls
  cart.add(cartBody)
  if (assets) {
    const piece = (key, x, y, z, yaw = 0, s = 1) => {
      const m = new THREE.Mesh(assets.geo[key], assets.material)
      m.position.set(x, y, z)
      m.rotation.y = yaw
      m.scale.setScalar(s)
      m.castShadow = true
      addHullOutline(m, 0.012 / s)
      cartBody.add(m)
      return m
    }
    const g = assets.geo.wheelbarrow
    const box = g.boundingBox
    const barrow = piece('wheelbarrow', 0, 0, 0)
    // Turn it wheel-first if the model happens to face the other way.
    const flipped = wheelZ(g) < (box.max.z + box.min.z) / 2
    if (flipped) barrow.rotation.y = Math.PI
    // Where its middle and its handle end sit once (possibly) turned around.
    const midZ = (flipped ? -1 : 1) * (box.max.z + box.min.z) / 2
    const rearZ = flipped ? -box.max.z : box.min.z
    const bed = box.min.y + (box.max.y - box.min.y) * 0.5
    piece('crateSmall', 0.02, bed, midZ + 0.02, 0.4, 0.7)
    piece('sack', -0.03, bed + 0.3, midZ - 0.04, 1.1, 0.9)
    // Handles end just ahead of the pusher's hands.
    cart.position.z = 0.38 - rearZ
    const length = box.max.z - box.min.z
    // From the handle ends to the tip of the wheel, as wide as the barrow.
    footprints.drive = [...BODY, ...footprintAlong(0.38, 0.38 + length, Math.max(box.max.x, -box.min.x) + 0.03)]
  }
  cart.visible = false

  /* --- the horse: an artist-made mount, put on with setMount() --- */
  const mount = new THREE.Group()
  mount.visible = false
  let mountRig = null   // { group, mixer, actions, ... } from buildRig

  // Cosmetic layers. The outer `mesh` keeps the exact sphere-basis orientation
  // the maths produces — the travel frame the camera sits behind. Inside it the
  // body turns to face wherever it is walking, and leans within that.
  const tilt = new THREE.Group()
  tilt.add(onFoot, cart, mount)
  const turnNode = new THREE.Group()
  turnNode.add(tilt)

  const mesh = new THREE.Group()
  mesh.add(turnNode)

  const pos = (startDir ? startDir.clone() : new THREE.Vector3(0, 1, 0)).normalize()
  const fwd = new THREE.Vector3()
  {
    const seed = Math.abs(pos.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP
    fwd.copy(seed).sub(pos.clone().multiplyScalar(seed.dot(pos))).normalize()
  }

  const up = new THREE.Vector3()
  const right = new THREE.Vector3()   // genuinely to the walker's right
  const basisX = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  const quat = new THREE.Quaternion()
  const probeQuat = new THREE.Quaternion()
  const probeVec = new THREE.Vector3()
  const worldPos = new THREE.Vector3()
  const probe = new THREE.Vector3()
  const probeFrom = new THREE.Vector3()
  const posBefore = new THREE.Vector3()
  const travelAxis = new THREE.Vector3()

  // This courier's own copy of the movement numbers: upgrades tune it, and the
  // shared PROFILES stay as the un-upgraded baseline.
  const profiles = { walk: { ...PROFILES.walk }, drive: { ...PROFILES.drive }, ride: { ...PROFILES.ride } }
  let profileName = 'walk'
  let profile = profiles.walk
  let altitude = 0   // height above the surface directly below
  let vy = 0
  let grounded = true
  let bobPhase = 0

  let lean = 0
  let pitch = 0
  let rattle = 0
  // Which way the body faces within the travel frame: 0 ahead, +PI/2 to the
  // right, PI back. It follows the direction being walked in.
  let facing = 0
  let facingGoal = 0

  function setProfile(name) {
    if (!profiles[name]) return
    profileName = name
    profile = profiles[name]
    // The courier stays on screen and pushes; only the cart comes and goes.
    cart.visible = name === 'drive'
    // On horseback the courier is lifted into the saddle.
    const riding = name === 'ride'
    mount.visible = riding
    onFoot.position.set(0, riding ? MOUNT.seatUp : 0, riding ? -MOUNT.seatBack : 0)
  }

  /**
   * Give the courier a horse to ride. Same handling as any other loaded
   * character (buildRig), with the clips a horse has in place of a person's.
   */
  function setMount(sourceScene, animations = []) {
    if (mountRig) {
      if (mountRig.mixer) mountRig.mixer.stopAllAction()
      mount.remove(mountRig.group)
    }
    mountRig = buildRig(sourceScene, animations, { height: MOUNT.height })
    // Nose to tail, as this horse actually stands.
    const span = mountRig.bounds
    if (span.max.z - span.min.z > 0.5 && span.max.z - span.min.z < MOUNT.height * 3) {
      footprints.ride = footprintAlong(span.min.z, span.max.z, Math.max(BODY_RADIUS, (span.max.x - span.min.x) / 2))
    }
    if (mountRig.mixer) {
      const clip = (re, fallback) => {
        const found = animations.find((c) => re.test(c.name))
        return found ? mountRig.mixer.clipAction(found) : fallback
      }
      const a = mountRig.actions
      a.idle = clip(/^idle$/i, a.idle)
      a.move = clip(/^gallop$/i, a.move)
      a.jump = clip(/^gallop_jump$/i, a.jump)
      driveRig(mountRig, 0)
    }
    mount.add(mountRig.group)
  }

  /** Apply upgrade effects, e.g. { walk: { speed, jump }, drive: { speed, maxSlope } }. */
  function setTuning(tuning = {}) {
    for (const name of Object.keys(profiles)) Object.assign(profiles[name], tuning[name])
  }

  function setColliders(list) { solids = list || [] }

  /**
   * Swing the travel frame round (positive = to the right) without turning the
   * body: this is the camera looking somewhere else. "Ahead" becomes wherever
   * the view now points, and the courier stays facing where they were.
   */
  function turnView(angle) {
    orthonormalise()
    quat.setFromAxisAngle(up, -angle)
    fwd.applyQuaternion(quat)
    orthonormalise()
    facing = wrapAngle(facing - angle)
    facingGoal = wrapAngle(facingGoal - angle)
  }

  /** Bring the view round behind the courier, whichever way they are facing. */
  function faceView() { turnView(facing) }

  /**
   * Keep the courier — and the cart or the horse, when there is one — out of
   * solid things. Runs every frame rather than only on a step, so turning the
   * cart into a wall or being dropped inside a tree is put right as well.
   */
  function collide() {
    if (!solids.length) return false
    const r = planet.surfaceRadius(pos) + altitude
    const ahead = Math.cos(facing), aside = Math.sin(facing)
    let bumped = false
    // Each circle of the footprint lies along the body's heading, whichever
    // way that is turned. One that is pushed back takes everything with it.
    for (const part of footprints[profileName]) {
      probe.copy(pos).multiplyScalar(r)
        .addScaledVector(fwd, part.ahead * ahead)
        .addScaledVector(right, part.ahead * aside)
      probeFrom.copy(probe)
      if (pushOut(probe, part.radius, solids)) {
        pos.multiplyScalar(r).add(probe).sub(probeFrom).normalize()
        bumped = true
      }
    }
    if (bumped) orthonormalise()
    return bumped
  }

  function clearCustomAvatar() {
    if (!customRig) return
    if (customRig.mixer) customRig.mixer.stopAllAction()
    onFoot.remove(customRig.group)
    // Geometries/materials are shared with the cached source (SkeletonUtils
    // clones share them), so the owner of the source disposes them, not us.
    customRig = null
  }

  /**
   * Put a loaded character on the courier. The source is cloned (skeleton-
   * aware), auto-scaled to walker height, grounded at y=0, and its animation
   * clips — when it has any — are driven by the movement state in update().
   */
  function setCustomAvatar(sourceScene, animations = []) {
    clearCustomAvatar()
    customRig = buildRig(sourceScene, animations)
    onFoot.add(customRig.group)
  }

  /** Play a one-shot clip (picking up a parcel, cheering a delivery). */
  function emote(kind) {
    return customRig ? playEmote(customRig, kind) : false
  }

  function orthonormalise() {
    up.copy(pos).normalize()
    fwd.sub(up.clone().multiplyScalar(fwd.dot(up)))
    if (fwd.lengthSq() < 1e-8) {
      const seed = Math.abs(up.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP
      fwd.copy(seed).sub(up.clone().multiplyScalar(seed.dot(up)))
    }
    fwd.normalize()
    // cross(fwd, up) is the real right hand side. cross(up, fwd) — the obvious
    // guess — points LEFT, which silently reverses both the travel axis and the
    // HUD bearing while still looking fine on screen.
    right.crossVectors(fwd, up).normalize()
  }

  /**
   * @param dt    seconds
   * @param move  -1..1
   * @param turn  -1..1
   * @param jump  boolean — rising edge handled by the caller
   * @param strafe  -1..1, sideways: walk to the left or right of the frame.
   *                `turn` steers the frame itself, body and all.
   */
  function update(dt, move, turn, jump = false, strafe = 0) {
    orthonormalise()
    posBefore.copy(pos)

    if (turn !== 0) {
      quat.setFromAxisAngle(up, -turn * profile.turn * dt)
      fwd.applyQuaternion(quat)
      orthonormalise()
    }

    // Where to, within the frame: 0 is ahead, +PI/2 is to the right. Diagonals
    // are no faster than straight lines.
    const amount = Math.min(1, Math.hypot(move, strafe))
    const heading = Math.atan2(strafe, move)

    let blocked = false
    if (amount > 0) {
      // Travelling along (fwd·cos + right·sin) is a rotation about the tangent
      // at right angles to it. For straight ahead that is just `right`.
      travelAxis.copy(right).multiplyScalar(Math.cos(heading)).addScaledVector(fwd, -Math.sin(heading))

      // Slope gate. Sample the ground a FIXED distance ahead rather than the
      // per-frame step: at 240fps a dt-sized step is tiny and rise/run turns
      // into noise. Uphill only, and only while grounded — you can always jump
      // or back off a cliff.
      if (grounded) {
        probeQuat.setFromAxisAngle(travelAxis, -SLOPE_PROBE / planet.radius)
        probeVec.copy(pos).applyQuaternion(probeQuat)
        const rise = planet.surfaceRadius(probeVec) - planet.surfaceRadius(pos)
        if (rise / SLOPE_PROBE > profile.maxSlope) blocked = true
      }

      if (!blocked) {
        // Arc length = angle * radius: divide by radius so ground speed is the
        // same whatever the planet's size.
        const angle = (amount * profile.speed * dt) / planet.radius
        quat.setFromAxisAngle(travelAxis, -angle)
        pos.applyQuaternion(quat)
        fwd.applyQuaternion(quat)
        orthonormalise()
      }
    }

    // Vertical motion lives entirely along `up` — gravity on a sphere is just
    // "towards the centre", which is exactly -up.
    if (jump && grounded) { vy = profile.jump; grounded = false }
    if (!grounded) {
      vy -= GRAVITY * gravity * dt   // `gravity` is the planet's own pull, 1 = ordinary
      altitude += vy * dt
      if (altitude <= 0) { altitude = 0; vy = 0; grounded = true }
    }

    // Solid props. Walking straight into one goes nowhere; "stalled" says so,
    // so the legs do not keep running on the spot.
    const bumped = collide()
    const wanted = blocked ? 0 : amount * profile.speed * dt
    const stalled = bumped && wanted > 0 && posBefore.angleTo(pos) * planet.radius < wanted * 0.35

    const ground = planet.surfaceRadius(pos)
    bobPhase += dt * amount * profile.bob
    // A character with its own clips supplies its own motion; only a model
    // that came without animations gets this synthetic bounce.
    const hop = grounded && profile.bob && customRig && !customRig.mixer
      ? Math.abs(Math.sin(bobPhase)) * 0.07 : 0

    /* ---------- cosmetic animation (never touches the sphere maths) -------- */
    const k = 1 - Math.pow(0.0001, dt)   // frame-rate independent smoothing
    const moving = blocked || stalled ? 0 : amount
    const pushing = profileName === 'drive'
    const riding = profileName === 'ride'

    // The body turns to face the way it is walking — left, right or back —
    // instead of sidestepping or backpedalling. Only the body: the travel
    // frame, and so the camera, stays put. A loaded cart comes round with its
    // pusher, a little more slowly. Standing still keeps the last facing; being
    // held up by a wall or a slope does not — you still turn to push at it.
    if (amount > 0) facingGoal = heading
    const swing = wrapAngle(facingGoal - facing)
    facing = wrapAngle(facing + swing * (pushing || riding ? 1 - Math.pow(0.01, dt) : k))
    // With the frame's forward as local +Z and its right as local -X, a
    // heading to the right is a negative turn about local Y.
    turnNode.rotation.y = -facing

    // Lean into a turn while it lasts, and forward into the effort of moving.
    lean += (-THREE.MathUtils.clamp(swing, -1, 1) * (pushing ? 0.12 : 0.18) - lean) * k
    // A horse does not stoop into its stride the way a runner does.
    pitch += ((riding ? 0 : pushing ? 0.17 : 0.12) * moving - pitch) * k
    tilt.rotation.z = lean
    tilt.rotation.x = pitch

    // The courier animates the same way on foot and behind the cart; in the
    // saddle they sit and the horse does the running.
    if (customRig?.mixer) {
      driveRig(customRig, dt, riding ? { seated: true } : { speed: moving, grounded })
    }
    if (riding && mountRig?.mixer) driveRig(mountRig, dt, { speed: moving, grounded })

    if (pushing) {
      // One wheel on rough ground: the load jolts and nods as it rolls.
      rattle += dt * moving * 18
      const amp = moving
      cartBody.rotation.x = Math.sin(rattle) * 0.035 * amp
      cartBody.rotation.z = Math.sin(rattle * 0.5) * 0.025 * amp
      cartBody.position.y = Math.abs(Math.sin(rattle)) * 0.018 * amp
    }

    worldPos.copy(pos).multiplyScalar(ground + altitude + hop)
    mesh.position.copy(worldPos)

    // makeBasis needs X × Y = Z, and right × up = -fwd, so feed it -right.
    basisX.copy(right).negate()
    basis.makeBasis(basisX, up, fwd)
    mesh.quaternion.setFromRotationMatrix(basis)

    return {
      worldPos, up, fwd, right,
      grounded, altitude, blocked, bumped, stalled, profile: profileName,
      inWater: planet.heightAt(pos) <= planet.seaLevel,
    }
  }

  return {
    mesh, update, pos, setProfile, setTuning, setColliders, setCustomAvatar, setMount, emote,
    turnView, faceView,
    get hasCustomAvatar() { return !!customRig },
    get hasMount() { return !!mountRig },
    /** The circles that are solid right now: [{ ahead, radius }] along the body's heading. */
    get footprint() { return footprints[profileName] },
    /** Which clip each of the horse's states resolved to. */
    get mountClips() {
      if (!mountRig?.mixer) return null
      return Object.fromEntries(Object.entries(mountRig.actions)
        .map(([k, a]) => [k, a ? a.getClip().name : null]))
    },
    /** Which clip each state resolved to — for checking the name matching. */
    get avatarClips() {
      if (!customRig?.mixer) return null
      return Object.fromEntries(Object.entries(customRig.actions)
        .map(([k, a]) => [k, a ? a.getClip().name : null]))
    },
    get profile() { return profileName },
    get up() { return up },
    get fwd() { return fwd },
    get right() { return right },
    get grounded() { return grounded },
    get altitude() { return altitude },
    /** Which way the body faces within the travel frame: 0 ahead, +PI/2 right, PI back. */
    get facing() { return facing },
  }
}
