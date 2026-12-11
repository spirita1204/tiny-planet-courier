import * as THREE from 'three'
import { toonMaterial, addHullOutline, addInstancedOutline } from './toon.js'
import { mulberry32 } from './planet.js'
import { buildRig } from './character.js'
import { SHIP } from './ship.js'
import { smoother } from './transit.js'

/**
 * What there is between the planets: rocks adrift along the lanes from one to
 * the next, a freight station, and — during a crossing — a few lost crates the
 * courier can steer the ship into and keep.
 *
 * Everything here is placed in the same coordinates as a flight (see
 * transit.js): the planets' real positions. The planet underfoot is drawn at
 * the scene's origin, so main.js moves the whole group to match.
 *
 * The rocks and crates are the art pack's own models (see world-assets.js),
 * the same ones that lie about on the ground.
 */
export const SPACE = {
  rocks: 150,
  keepOff: 54,        // none nearer than this to a planet's centre: the orbit camera goes out to 48
  along: [0.2, 0.8],  // which stretch of the line between two planets a belt lies along
  tube: [5, 28],      // …and how far out from that line
  size: [1.3, 5],     // across, world units (a planet is 20)
  spin: [0.04, 0.35], // radians a second, each about its own axis
  // A rock would fill the screen, or swallow the ship, if either flew through
  // it: within this far of its surface it shrinks away — gone at the first,
  // whole at the second.
  part: [2.5, 7],
}

export const DRIFT = {
  count: 3,         // at most: a short crossing has room for fewer
  apart: 0.7,       // seconds from one to the next, at least — time to get across to it
  // Which stretch of a crossing they lie along: while the ship is in its place
  // in front of the camera, after it has come round and before it goes on ahead.
  from: 0.36, to: 0.7,
  spread: 0.85,     // how much of the ship's steering range they are scattered over
  reach: 2.2,       // pass this close and it is yours
  coins: 6,
  size: 1.0,        // across, world units
  pop: 0.35,        // seconds one takes to vanish once caught
  // A crate the ship missed goes by right next to the camera: it shrinks away
  // over this stretch — gone at the first, whole at the second.
  part: [4, 8.5],
}

/**
 * The freight station: a depot standing on a landing pad, adrift where
 * nothing flies through it. A landmark — to be seen from orbit and in passing —
 * and somewhere to put in: the ship sets down on the pad beside the depot.
 */
export const STATION = {
  // How it reads in the planet picker, beside the planets.
  id: 'station',
  name: '貨運站',
  tagline: '漂在星球之間的貨運站 — 太空船停在停機坪上，選一顆星球再出發',
  traits: ['停機坪', '不能降落'],
  swatch: 'linear-gradient(140deg, #e9edf5 0 38%, #c8414b 38% 60%, #e07b3a 60% 80%, #2a3350 80%)',
  // Up and to the right of the first planet as the game opens. Crossings can
  // start from any side of a planet and bow out a long way, so nowhere in
  // view is far from all of them: this is the spot they keep furthest from
  // (the ship comes no nearer than `berth`; see verify-walk.mjs).
  at: [46, 4, -102],
  // The two models, as tall as this, come out 12 and 4.4 across: the pad is
  // 1.9 × 0.5 in its own file and the depot 2.07 × 1.02, and the pad's deck
  // (the flat top the depot stands on) is 0.68 of its width — 8.2.
  pad: 3.16,
  depot: 2.17,
  depotAt: -1.6,    // the depot stands this far to one side of the mast…
  // …which leaves the other side of the deck for the ship: it stands `x` from
  // the mast, comes down onto that spot from `above` it, and has got over the
  // spot by `over` of the way in.
  // Putting in takes `time` seconds, and casting off `leave`.
  dock: { x: 2.5, above: 4, over: 0.6, time: 2.8, leave: 2.2 },
  // Docked, the camera goes round the station instead of a planet: it settles
  // this far off and this high over the deck (radians), and zooms `near`…`far`.
  view: { distance: 22, rise: 0.6, near: 12, far: 36 },
  reach: 7,         // from its middle to its furthest corner
  passBy: 12,       // no crossing between two planets comes nearer its middle than this…
  room: 22,         // …and one that has to bend round a planet is kept this far off (see CROSSING.room)
  lean: 0.4,        // it hangs tilted this far (radians), so it is not seen edge-on
  spin: 0.06,       // …and turns this fast about its own mast
  clear: 16,        // no rock nearer than this
}

const Y = new THREE.Vector3(0, 1, 0)
// How it hangs: tipped over, the same for good. It turns about its own mast.
const LEAN = new THREE.Quaternion().setFromEuler(new THREE.Euler(STATION.lean, 0, STATION.lean * 0.5))
const _turn = new THREE.Quaternion()

/** Which way the station's deck faces: along its mast. Unit vector. */
export function stationUp(out = new THREE.Vector3()) {
  return out.copy(Y).applyQuaternion(LEAN)
}

/**
 * Where the ship stands on the deck when the station has turned `turn`
 * radians: `out` gets { position, quaternion }, in the planets' coordinates.
 * Keel on the deck, upright along the mast.
 */
export function berthAt(turn, out) {
  out.quaternion.copy(LEAN).multiply(_turn.setFromAxisAngle(Y, turn))
  // The station's middle is half way up the pad and depot together.
  out.position.set(STATION.dock.x, STATION.pad - (STATION.pad + STATION.depot) / 2, 0)
    .applyQuaternion(out.quaternion)
  out.position.x += STATION.at[0]
  out.position.y += STATION.at[1]
  out.position.z += STATION.at[2]
  return out
}

/**
 * The ship's way in to the deck: from `hover` (where a crossing leaves it,
 * out along the mast) across to a point above its spot, then straight down
 * onto it. s 0 is hovering, 1 is standing; run backwards it is the way out.
 *
 * @param hover, berth  { position, quaternion } — `berth` as it is now: it moves as the station turns
 * @param up            stationUp()
 */
export function dockPath(s, hover, berth, up, out) {
  const over = STATION.dock.over
  _a.copy(berth.position).addScaledVector(up, STATION.dock.above)
  if (s < over) out.position.copy(hover.position).lerp(_a, smoother(s / over))
  else out.position.copy(_a).lerp(berth.position, smoother((s - over) / (1 - over)))
  out.quaternion.copy(hover.quaternion).slerp(berth.quaternion, smoother(s / over))
  return out
}

/**
 * Where the camera comes to rest to watch the ship put in: still on the side
 * it arrived from, but round to the deck's side of the station, looking down
 * on it. `offset` is the camera from the station's middle, and so is the result.
 */
export function dockView(offset, up, out = new THREE.Vector3()) {
  out.copy(offset).addScaledVector(up, -offset.dot(up))
  if (out.lengthSq() < 1e-6) out.crossVectors(up, Math.abs(up.x) < 0.9 ? _v.set(1, 0, 0) : _v.set(0, 0, 1))
  out.normalize().multiplyScalar(Math.cos(STATION.view.rise)).addScaledVector(up, Math.sin(STATION.view.rise))
  return out.multiplyScalar(STATION.view.distance)
}

const ROCK_KEYS = ['rockA', 'rockB', 'rockC', 'rockD', 'rockE']
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3()
const lerp = THREE.MathUtils.lerp

/**
 * Where the rocks are. The same every time for the same `seed`.
 *
 * @param planets  [{ at: [x, y, z] }]
 * @param avoid    what else they keep away from: [{ at: [x, y, z], clear }]
 * @returns [{ position, axis, rate, turn, size, kind }] — `kind` picks one of
 *          the five rock models
 */
export function scatterRocks({ planets, count = SPACE.rocks, seed = 20261, kinds = ROCK_KEYS.length, avoid = [STATION] }) {
  const rand = mulberry32(seed)
  const centres = planets.map((p) => new THREE.Vector3().fromArray(p.at))
  const others = avoid.map((o) => ({ at: new THREE.Vector3().fromArray(o.at), clear: o.clear }))
  const lanes = []
  for (let i = 0; i < centres.length; i++) {
    for (let j = i + 1; j < centres.length; j++) {
      lanes.push({ a: centres[i], b: centres[j], length: centres[i].distanceTo(centres[j]) })
    }
  }
  const total = lanes.reduce((n, l) => n + l.length, 0)
  const rocks = []
  for (const lane of lanes) {
    // Longer lanes get more, so they are spread evenly through space.
    const share = Math.round((count * lane.length) / total)
    const dir = _v.subVectors(lane.b, lane.a).normalize().clone()
    const side = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) < 0.9 ? _a.set(0, 1, 0) : _a.set(1, 0, 0)).normalize()
    const over = new THREE.Vector3().crossVectors(dir, side)
    for (let n = 0, tries = 0; n < share && tries < share * 20; tries++) {
      const s = lerp(SPACE.along[0], SPACE.along[1], rand())
      const out = lerp(SPACE.tube[0], SPACE.tube[1], Math.sqrt(rand()))
      const round = rand() * Math.PI * 2
      const position = new THREE.Vector3().lerpVectors(lane.a, lane.b, s)
        .addScaledVector(side, Math.cos(round) * out)
        .addScaledVector(over, Math.sin(round) * out)
      if (centres.some((c) => c.distanceTo(position) < SPACE.keepOff)) continue
      if (others.some((o) => o.at.distanceTo(position) < o.clear)) continue
      // Mostly small ones, a few big.
      const size = lerp(SPACE.size[0], SPACE.size[1], rand() ** 2.2)
      rocks.push({
        position,
        axis: new THREE.Vector3(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1).normalize(),
        rate: lerp(SPACE.spin[0], SPACE.spin[1], rand()) * (rand() < 0.5 ? -1 : 1),
        turn: rand() * Math.PI * 2,
        size,
        kind: Math.floor(rand() * kinds) % kinds,
      })
      n++
    }
  }
  return rocks
}

/**
 * How much of a rock is to be seen, 0…1, with someone at `eye`: all of it
 * unless they are about to fly into it (see SPACE.part).
 */
export function rockShown(rock, eye) {
  return THREE.MathUtils.smoothstep(rock.position.distanceTo(eye) - rock.size / 2, SPACE.part[0], SPACE.part[1])
}

/**
 * The rocks, drawn: one instanced mesh per model, as the scenery on a planet
 * is (see build() in scatter.js), each turning slowly on the spot.
 */
export function createRocks({ assets, rocks }) {
  const group = new THREE.Group()
  // Its own material: the planets tint the shared one to their palette, and
  // these belong to none of them.
  const material = toonMaterial({ map: assets.material.map, color: 0xb9bdcc })
  const q = new THREE.Quaternion(), scale = new THREE.Vector3(), matrix = new THREE.Matrix4(), recentre = new THREE.Matrix4()
  const sets = ROCK_KEYS.map((key, kind) => {
    const geometry = assets.geo[key]
    const list = rocks.filter((r) => r.kind === kind)
    if (!list.length) return null
    // The models stand on the ground: turn them about their middles instead.
    const box = geometry.boundingBox
    const middle = box.getCenter(new THREE.Vector3())
    const across = box.getSize(new THREE.Vector3()).length() / Math.sqrt(3)
    const inst = new THREE.InstancedMesh(geometry, material, list.length)
    inst.castShadow = false
    inst.receiveShadow = false
    inst.frustumCulled = false
    group.add(inst)
    const hull = addInstancedOutline(inst, 0.006)
    hull.frustumCulled = false
    group.add(hull)
    return { inst, list, middle, across }
  }).filter(Boolean)

  return {
    group,
    count: rocks.length,
    /** @param eyes  whoever might fly into one: positions, in the rocks' own coordinates */
    update(dt, eyes = []) {
      for (const { inst, list, middle, across } of sets) {
        list.forEach((rock, i) => {
          rock.turn += rock.rate * dt
          let shown = 1
          for (const eye of eyes) shown = Math.min(shown, rockShown(rock, eye))
          q.setFromAxisAngle(rock.axis, rock.turn)
          scale.setScalar(Math.max((rock.size / across) * shown, 1e-4))
          matrix.compose(rock.position, q, scale)
          matrix.multiply(recentre.makeTranslation(-middle.x, -middle.y, -middle.z))
          inst.setMatrixAt(i, matrix)
        })
        inst.instanceMatrix.needsUpdate = true
      }
    },
  }
}

/**
 * The station, drawn. Both models go through the same steps as every other
 * loaded model (see createShip in ship.js): the toon material in place of
 * their own, and a contour line.
 *
 * @param pad, depot  { scene, animations } as loaded
 */
export function createStation({ pad, depot }) {
  const deck = buildRig(pad.scene, pad.animations, { height: STATION.pad, outline: 0.03 })
  const house = buildRig(depot.scene, depot.animations, { height: STATION.depot, outline: 0.03 })
  house.group.position.set(STATION.depotAt, STATION.pad, 0)
  // It turns about its own middle, not about the pad's feet.
  const turning = new THREE.Group()
  const body = new THREE.Group()
  body.position.y = -(STATION.pad + STATION.depot) / 2
  body.add(deck.group, house.group)
  turning.add(body)
  const group = new THREE.Group()
  group.position.fromArray(STATION.at)
  group.quaternion.copy(LEAN)
  group.add(turning)
  return {
    group,
    width: deck.bounds.max.x - deck.bounds.min.x,
    height: STATION.pad + STATION.depot,
    /** How far round it has turned: what berthAt() wants. */
    get turn() { return turning.rotation.y },
    update(dt) { turning.rotation.y += STATION.spin * dt },
  }
}

/**
 * Where to leave crates along a crossing so that the ship can reach each one
 * by steering: every crate is put exactly where the ship will be at that
 * moment if it has been steered to that crate's offset.
 *
 * @param flight, escort  the crossing (transit.js) and the ship's part in it (ship.js)
 * @returns [{ s, offset: { x, y }, position }] in the order they are met
 */
export function planDrift({ flight, escort, rand = Math.random }) {
  const room = (DRIFT.to - DRIFT.from) * flight.duration   // seconds of the crossing they can lie along
  const count = THREE.MathUtils.clamp(Math.floor(room / DRIFT.apart), 1, DRIFT.count)
  const camera = { position: new THREE.Vector3(), look: new THREE.Vector3() }
  const out = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
  let side = rand() < 0.5 ? -1 : 1
  const crates = []
  for (let i = 0; i < count; i++) {
    const s = lerp(DRIFT.from, DRIFT.to, (i + 0.5 + (rand() - 0.5) * 0.2) / count)
    // Left, then right, then left — and never so near the middle that it is
    // caught without steering: each one asks for a move.
    const offset = {
      x: side * lerp(0.8, 1, rand()) * SHIP.steer.x * DRIFT.spread,
      y: (rand() * 2 - 1) * SHIP.steer.y * DRIFT.spread,
      roll: 0,
    }
    side = -side
    flight.at(s, camera)
    escort.at(s, camera, out, offset)
    crates.push({ s, offset, position: out.position.clone() })
  }
  return crates
}

/** How near the straight line from `a` to `b` comes to `point`. */
export function passedWithin(a, b, point) {
  _a.subVectors(b, a)
  const length2 = _a.lengthSq()
  const k = length2 < 1e-12 ? 0 : THREE.MathUtils.clamp(_b.subVectors(point, a).dot(_a) / length2, 0, 1)
  return _b.copy(a).addScaledVector(_a, k).distanceTo(point)
}

/** A soft round glow, for the halo that makes a crate easy to spot from far off. */
function glowTexture() {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0, 'rgba(255,255,255,0.9)')
  g.addColorStop(0.35, 'rgba(255,255,255,0.28)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  return new THREE.CanvasTexture(canvas)
}

/**
 * The crates, drawn: the art pack's small crate, tumbling, each in a halo the
 * yellow of a goods pile's flag.
 */
export function createDrift({ assets }) {
  const group = new THREE.Group()
  const geometry = assets.geo.crateSmall
  const box = geometry.boundingBox
  const middle = box.getCenter(new THREE.Vector3())
  const fit = DRIFT.size / Math.max(...box.getSize(new THREE.Vector3()).toArray())
  const halo = new THREE.SpriteMaterial({
    map: glowTexture(), color: 0xffd166, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  })
  const items = Array.from({ length: DRIFT.count }, (_, i) => {
    const pivot = new THREE.Group()
    const mesh = new THREE.Mesh(geometry, assets.material)
    mesh.position.copy(middle).multiplyScalar(-fit)
    mesh.scale.setScalar(fit)
    addHullOutline(mesh, 0.02)
    const tumble = new THREE.Group()
    tumble.add(mesh)
    const glow = new THREE.Sprite(halo)
    glow.scale.setScalar(DRIFT.size * 2.6)
    pivot.add(tumble, glow)
    pivot.visible = false
    group.add(pivot)
    return { pivot, tumble, glow, state: 'gone', clock: 0, phase: i * 2.1 }
  })
  let time = 0

  return {
    group,
    items,
    /** Lay out a crossing's crates (see planDrift). */
    set(crates) {
      items.forEach((item, i) => {
        const crate = crates[i]
        item.state = crate ? 'adrift' : 'gone'
        item.pivot.visible = !!crate
        item.pivot.scale.setScalar(1)
        if (crate) item.pivot.position.copy(crate.position)
      })
    },
    /** How many are still out there to be caught. */
    get left() { return items.filter((item) => item.state === 'adrift').length },
    /**
     * @param from, to  where the ship was a frame ago and is now, in the crates' coordinates
     * @param eye       where the camera is, likewise
     * @returns how many it caught on the way
     */
    update(dt, from, to, eye = null) {
      time += dt
      let caught = 0
      for (const item of items) {
        if (item.state === 'gone') continue
        item.tumble.rotation.set(time * 0.7 + item.phase, time * 0.9 + item.phase * 2, 0)
        item.glow.scale.setScalar(DRIFT.size * (2.6 + 0.4 * Math.sin(time * 4 + item.phase)))
        if (item.state === 'adrift' && eye) {
          item.pivot.scale.setScalar(Math.max(1e-4,
            THREE.MathUtils.smoothstep(item.pivot.position.distanceTo(eye), DRIFT.part[0], DRIFT.part[1])))
        }
        if (item.state === 'adrift' && from && passedWithin(from, to, item.pivot.position) <= DRIFT.reach) {
          item.state = 'caught'
          item.clock = 0
          caught++
        }
        if (item.state === 'caught' || item.state === 'fading') {
          item.clock += dt
          const k = Math.min(1, item.clock / DRIFT.pop)
          // Caught: a quick swell, then nothing. Left behind: it just dwindles.
          item.pivot.scale.setScalar(item.state === 'caught' ? (1 + 1.6 * k) * (1 - k * k) + 1e-4 : 1 - k + 1e-4)
          if (k >= 1) { item.state = 'gone'; item.pivot.visible = false }
        }
      }
      return caught
    },
    /** The crossing is over: whatever was missed fades out. */
    clear() {
      for (const item of items) if (item.state === 'adrift') { item.state = 'fading'; item.clock = 0 }
    },
  }
}
