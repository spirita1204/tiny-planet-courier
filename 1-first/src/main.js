import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createPlanet, PALETTES } from './planet.js'
import { scatterProps } from './scatter.js'
import { createWalker, PROFILES } from './character.js'
import { createQuests, GOODS, KINDS, sphericalDistance, bearingTo } from './quests.js'
import { createRadar } from './radar.js'
import { createTalk, TALK_RANGE, TALK_LEAVE } from './talk.js'
import { createDragon } from './dragon.js'
import {
  UPGRADES, createProgress, maxLevel, costOf, canBuy, buy, effectsOf, noteDelivery, toSave, fromSave,
} from './progress.js'
import { assignResidents } from './village.js'
import { createVillagers } from './villagers.js'
import { createLighting } from './lighting.js'
import { createOcean, createClouds } from './ocean.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { toonMaterial } from './toon.js'
import { loadWorldAssets } from './world-assets.js'
import { PLANETS, DEFAULT_PLANET, planetById, PLANET_RADIUS } from './planets.js'
import { createNeighbours } from './neighbours.js'
import { createFlight, createGlide, deepSpace, smoother, CROSSING } from './transit.js'
import {
  SHIP, createShip, createEscort, hoverDir, parkSpot, parkedAt, onGround, uprightAt, sidelongAt,
  steerShip, thrustFor, exhaustAt, createTrail,
} from './ship.js'
import {
  DRIFT, STATION, scatterRocks, createRocks, planDrift, createDrift, createStation,
  stationUp, berthAt, dockPath, dockView,
} from './space.js'
import { cylinderCollider } from './colliders.js'

const canvas = document.getElementById('scene')
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500)
camera.position.set(0, 10, 30)

const controls = new OrbitControls(camera, canvas)
controls.enableDamping = true
controls.dampingFactor = 0.06
const ORBIT_RANGE = [14, 48]   // the far end is well short of the nearest neighbour, 95 away
controls.minDistance = ORBIT_RANGE[0]
controls.maxDistance = ORBIT_RANGE[1]
controls.enablePan = false

/* ---------- lighting, tone mapping and bloom ---------- */
const lighting = createLighting({ scene, renderer, camera })

/* ---------- starfield ---------- */
function makeStars(count = 1600) {
  const pos = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const v = new THREE.Vector3(
      Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1,
    ).normalize().multiplyScalar(400 + Math.random() * 70)   // beyond the farthest planet, even in mid-flight
    pos.set([v.x, v.y, v.z], i * 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  return new THREE.Points(g, new THREE.PointsMaterial({
    size: 1.7, color: 0xbfd4ff, sizeAttenuation: true, transparent: true, opacity: 1,
  }))
}
const stars = makeStars()
scene.add(stars)
lighting.bindStars(stars)

/* ---------- sky: a gradient dome instead of a flat clear colour ---------- */
function makeSkyDome() {
  const geo = new THREE.SphereGeometry(340, 24, 16)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: new THREE.Color('#3f74b8') },
      uHorizon: { value: new THREE.Color('#aed6ea') },
    },
    vertexShader: `
      varying vec3 vP;
      void main() {
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      varying vec3 vP;
      void main() {
        float t = smoothstep(0.02, 0.55, normalize(vP).y * 0.5 + 0.5);
        gl_FragColor = vec4(mix(uHorizon, uTop, t), 1.0);
      }`,
  })
  const dome = new THREE.Mesh(geo, mat)
  dome.renderOrder = -10
  dome.frustumCulled = false
  return dome
}
const skyDome = makeSkyDome()
scene.add(skyDome)
lighting.bindSkyDome(skyDome)

/* ---------- atmosphere: back-facing shell, fresnel rim, sun-aware ---------- */
function makeAtmosphere(radius, color) {
  const geo = new THREE.SphereGeometry(radius * 1.18, 48, 48)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uDay: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uSun;
      uniform float uDay;
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      void main() {
        // Rim falloff towards the silhouette edge.
        float fres = clamp(pow(0.74 - dot(vNormal, vec3(0.0, 0.0, 1.0)), 3.0), 0.0, 1.0);
        // The lit limb should glow far more than the dark side.
        float lit = max(dot(vWorldNormal, uSun), 0.0);
        float glow = fres * (0.22 + lit * 1.35) * mix(0.25, 1.0, uDay);
        gl_FragColor = vec4(uColor, clamp(glow, 0.0, 1.0));
      }`,
  })
  return new THREE.Mesh(geo, mat)
}

/* ---------- build / rebuild ---------- */
const world = new THREE.Group()
scene.add(world)

const params = {
  seed: 7,
  palette: 'medieval',
  detail: 12,        // 20 * (detail+1)^2 faces — 12 gives ~3,380
  amplitude: 1.6,
  seaLevel: 0.42,    // fraction of the normalised height range covered by sea
  treeDensity: 0.22,
  spin: true,
  daySpeed: 0.012,   // full day/night cycle ≈ 83s
}

// Which planet this is. Its seed, sea and so on are copied into `params` (and
// can then be nudged with the sliders); its rules — gravity, pay, climate,
// whether a dragon lives there — are read from here.
let homePlanet = planetById(DEFAULT_PLANET)
let neighbours = null   // the other planets, hanging in this one's sky
// The planet underfoot is always built at the origin; this is where that origin
// is in space, so a flight can be planned in coordinates that outlast it.
const homeAt = new THREE.Vector3()
const planetSpin = {}   // how far round each planet has turned, by id
// A camera move in progress — a flight, a landing or a lift-off, putting in at
// the station or casting off from it — or null.
let transition = null
// At the freight station: the ship stands on its deck and the camera goes
// round it. The planet last visited is still the one "underfoot" — built in
// full, at the origin — only a long way off.
let docked = false
const stationAt = new THREE.Vector3().fromArray(STATION.at)
const stationMast = stationUp()
const berth = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }   // the ship's place on its deck, this frame
const placeById = (id) => (id === STATION.id ? STATION : planetById(id))

let current = null
let walker = null
let quests = null
let planetRef = null
let ocean = null
let clouds = null
let propsRef = null
let worldAssets = null   // the environment art pack, loaded once at startup

/**
 * The lantern upgrade: a warm light carried along, lit as the sun goes down.
 * One entry per upgrade level; level 0 is no lantern at all.
 */
const LANTERN = [null, { intensity: 2.6, distance: 8 }, { intensity: 4.5, distance: 13 }]
const lantern = new THREE.PointLight(0xffc27a, 0, 9, 1.6)
lantern.position.set(0, 2.3, 0)   // held high: right above the head it burns the hood white

const radar = createRadar(document.getElementById('radar'))

// Coins and upgrades belong to the courier, not to a planet: they survive
// rebuilds — and, written to storage after every delivery and purchase, they
// survive closing the page. Remembered the same way the planet and the
// character are (see choosePlanet, rememberCharacter).
const SAVE_KEY = 'planet:save'
function loadProgress() {
  try { return fromSave(JSON.parse(localStorage.getItem(SAVE_KEY))) } catch { return createProgress() }
}
function saveProgress() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(toSave(progress))) } catch { /* private mode */ }
}
const progress = loadProgress()
let effects = effectsOf(progress.levels, PROFILES)
let walkMode = false

/* ---------- the courier's character (kept so planet rebuilds re-apply it) ---------- */
let customAvatarSource = null   // { scene, animations, name, owned }

// The build-your-own character was removed; drop the settings it left behind.
try { localStorage.removeItem('planet:avatar') } catch { /* private mode */ }

function disposeDeep(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose()
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) {
        for (const key of Object.keys(m)) {
          const v = m[key]
          if (v && v.isTexture) v.dispose()
        }
        m.dispose()
      }
    }
  })
}

/** Hand-held gear that ships attached to a rig. A courier carries parcels, not axes. */
const GEAR = /sword|shield|axe|knife|crossbow|staff|wand|spellbook|mug|throwable/i

/**
 * One-time prep of a loaded character, done on the source so every clone
 * inherits it: hide spare gear, and swap PBR materials for the toon material
 * so an artist-made model takes the same stepped light as the rest of the world.
 */
function prepareCharacterSource(scene, { keep = null, hideGear = false } = {}) {
  const converted = new Map()
  scene.traverse((o) => {
    if (!o.isMesh) return
    // Clones made for each planet share this geometry; a rebuild must not free it.
    o.geometry.userData.shared = true
    // Gear filtering is opt-in per library entry: applied blindly to a user's
    // own file it could hide a part that merely has "sword" in its name.
    const label = `${o.name} ${o.parent?.name || ''}`
    if ((hideGear && GEAR.test(label))
      || (keep && !keep.test(o.name) && !keep.test(o.parent?.name || ''))) {
      o.visible = false
      return
    }
    const swap = (old) => {
      if (!old || old.isMeshToonMaterial) return old
      if (!converted.has(old)) {
        converted.set(old, toonMaterial({
          map: old.map || null,
          color: old.color ? old.color.clone() : new THREE.Color(0xffffff),
          vertexColors: !!old.vertexColors,
          transparent: !!old.transparent,
          opacity: old.opacity ?? 1,
          side: old.side,
        }))
        old.dispose()   // the texture lives on in the toon material
        converted.get(old).userData.shared = true
      }
      return converted.get(old)
    }
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material)
  })
}

/**
 * Library characters are fetched and prepared once, then shared: the player
 * may wear one while several villagers are clones of the very same source.
 */
const characterCache = new Map()   // file -> Promise<{ scene, animations }>

function loadCharacterFile(file, opts = {}) {
  if (!characterCache.has(file)) {
    const pending = (async () => {
      const r = await fetch(file)
      if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`)
      const gltf = await new GLTFLoader().parseAsync(await r.arrayBuffer(), '')
      prepareCharacterSource(gltf.scene, opts)
      return { scene: gltf.scene, animations: gltf.animations || [] }
    })()
    pending.catch(() => characterCache.delete(file))   // let a failed load be retried
    characterCache.set(file, pending)
  }
  return characterCache.get(file)
}

/** Put a prepared source on the player. `owned` sources are freed when replaced. */
function wearCharacter(source, name, owned) {
  if (customAvatarSource?.owned) disposeDeep(customAvatarSource.scene)
  customAvatarSource = { scene: source.scene, animations: source.animations, name, owned }
  if (walker) walker.setCustomAvatar(source.scene, source.animations)
  toast(`已載入 ${name}（${source.animations.length} 段動畫）`)
}

/** A file the user supplied themselves — not cached, and freed when replaced. */
async function loadAvatarGLB(arrayBuffer, name = 'avatar.glb', opts = {}) {
  try {
    const gltf = await new GLTFLoader().parseAsync(arrayBuffer, '')
    prepareCharacterSource(gltf.scene, opts)
    wearCharacter({ scene: gltf.scene, animations: gltf.animations || [] }, name, true)
    return true
  } catch (err) {
    console.error('GLB load failed', err)
    toast('GLB 載入失敗 — 檔案格式不支援')
    return false
  }
}
// Exposed for testing and console use.
window.__loadAvatarGLB = loadAvatarGLB
window.__planet = {
  get walker() { return walker },
  get residents() { return residentsRef },
  get villagers() { return villagers },
  get quests() { return quests },
  get props() { return propsRef },
  lantern,
  get effects() { return effects },
  get shopkeepers() { return shopkeepers },
  get talkingTo() { return talkingTo },
  get dragon() { return dragon },
  get home() { return homePlanet },
  get docked() { return docked },
  get neighbours() { return neighbours },
  get choosePlanet() { return choosePlanet },
  get flyTo() { return flyTo },
  get ship() { return ship },
  get shipAt() { return shipAt },
  get shipPose() { return shipPose },
  get shipSolid() { return shipSolid },
  get shipGap() { return shipGap },
  get updateShip() { return updateShip },
  get rocks() { return rocks },
  get drift() { return drift },
  get station() { return station },
  get trail() { return trail },
  get shipSteer() { return shipSteer },
  get shipThrust() { return shipThrust },
  get keys() { return keys },
  get progress() { return progress },
  get skyHot() { return skyHot },
  get travelTo() { return travelTo },
  get beginLanding() { return beginLanding },
  get beginLiftoff() { return beginLiftoff },
  get transition() { return transition },
  get runTransition() { return runTransition },
  get walkMode() { return walkMode },
  params,
  camera,
  progress,
}

/**
 * Free what a discarded planet owned. Loaded art (the environment pack, a
 * character source) is shared across rebuilds and flagged so it is left alone.
 */
function disposeGroup(group) {
  group.traverse((o) => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose()
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      mats.forEach((m) => { if (!m.userData.shared) m.dispose() })
    }
  })
}

function build() {
  if (!worldAssets) return   // the art pack is still loading
  if (villagers) { villagers.dispose(); villagers = null }
  if (current) { world.remove(current); disposeGroup(current) }

  const t0 = performance.now()
  const palette = PALETTES[params.palette]
  worldAssets.setTint(palette.tint)
  const planet = createPlanet({
    radius: 10,
    detail: params.detail,
    seed: params.seed,
    amplitude: params.amplitude,
    seaLevel: params.seaLevel,
    palette,
    climate: homePlanet.climate,
  })
  const props = scatterProps({
    faces: planet.faces,
    rng: planet.rng,
    assets: worldAssets,
    treeDensity: params.treeDensity,
  })
  propsRef = props

  const group = new THREE.Group()
  group.add(planet.mesh)
  group.add(props.group)
  const atmosphere = makeAtmosphere(10, palette.shallow)
  group.add(atmosphere)
  lighting.bindAtmosphere(atmosphere)

  if (ocean) ocean.dispose()
  ocean = createOcean({ radius: 10, seaLevel: params.seaLevel, palette })
  group.add(ocean.mesh)

  if (clouds) clouds.dispose()
  clouds = createClouds({ radius: 10, rng: planet.rng, assets: worldAssets })
  group.add(clouds.group)

  // Drop the walker on a land face so it never starts in the sea.
  const land = planet.faces.filter((f) => f.land > 0.08 && f.land < 0.5)
  const spot = land.length ? land[Math.floor(planet.rng() * land.length)] : null
  walker = createWalker({
    planet,
    palette,
    startDir: spot ? spot.position.clone().normalize() : new THREE.Vector3(0, 1, 0),
    assets: worldAssets,
    colliders: props.colliders,
    gravity: homePlanet.gravity,
  })
  group.add(walker.mesh)
  walker.setTuning(effects)
  walker.mesh.add(lantern)
  walker.update(0, 0, 0)

  // Every building gets a resident; deliveries run between those residents.
  residentsRef = assignResidents(props.buildings, planet.rng)
  quests = createQuests({
    planet, rng: planet.rng, assets: worldAssets, residents: residentsRef, pay: homePlanet.pay,
  })
  group.add(quests.group)
  walker.mesh.add(quests.carried)
  refreshColliders()
  resetShip()

  // Whoever runs a market stall also sells upgrades.
  const stalls = residentsRef.filter((r) => r.type === 'market')
  shopkeepers = stalls.length ? stalls : residentsRef.slice(0, 1)
  closeShop()
  closeTalk()            // the villager you were talking to belongs to the old planet
  lastQuestState = null

  // A loaded GLB look survives planet rebuilds.
  if (customAvatarSource) {
    walker.setCustomAvatar(customAvatarSource.scene, customAvatarSource.animations)
  }
  if (mountSource) walker.setMount(mountSource.scene, mountSource.animations)

  planetRef = planet
  world.add(group)
  current = group
  spawnVillagers()   // no-op until the villager characters have loaded
  spawnDragon()      // likewise

  // Background comes from the gradient sky dome now, not a flat clear colour.

  const tris = planet.mesh.geometry.attributes.position.count / 3
  const ms = (performance.now() - t0).toFixed(0)
  const c = props.counts
  document.getElementById('stats').innerHTML =
    `地形 ${tris.toLocaleString()} 面 · 生成 ${ms} ms<br>樹 ${c.trees} · 石 ${c.rocks} · 建築 ${c.buildings}`

  // Size the canvas here too: rAF is throttled to zero in a hidden tab, so
  // relying on the render loop alone can leave the canvas at its 300x150 default.
  resize()
  lighting.update(0)
  lighting.composer.render()
}

/* ---------- UI ---------- */
function bind(id, key, transform = Number, after = build) {
  const el = document.getElementById(id)
  const out = document.getElementById(id + '-val')
  const sync = () => { if (out) out.textContent = el.value }
  sync()
  el.addEventListener('input', () => { params[key] = transform(el.value); sync(); after() })
  return el
}

bind('detail', 'detail')
bind('amplitude', 'amplitude')
bind('sealevel', 'seaLevel')
bind('trees', 'treeDensity')
// These two only touch lighting — rebuilding the planet for them would be absurd.
bind('dayspeed', 'daySpeed', Number, () => {})

{
  const el = document.getElementById('timeofday')
  const out = document.getElementById('timeofday-val')
  el.addEventListener('input', () => {
    lighting.timeOfDay = Number(el.value)
    out.textContent = el.value
    // Apply and draw immediately so the slider feels instant even when the
    // render loop is throttled (background tab) or the cycle is paused.
    lighting.update(0, 0, observerUp())
    document.getElementById('phase-val').textContent = lighting.phaseName()
    lighting.composer.render()
  })
}

document.getElementById('palette').addEventListener('change', (e) => {
  params.palette = e.target.value
  build()
})
document.getElementById('reseed').addEventListener('click', () => {
  params.seed = Math.floor(Math.random() * 100000)
  document.getElementById('seed-val').textContent = params.seed
  build()
})
document.getElementById('spin').addEventListener('change', (e) => { params.spin = e.target.checked })

// Starting over throws away everything earned, so it takes two presses.
let resetArmed = 0
document.getElementById('save-reset').addEventListener('click', (e) => {
  if (transition) return
  if (performance.now() > resetArmed) {
    resetArmed = performance.now() + 4000
    e.target.textContent = '再按一次：金幣、升級、紀錄全部清空'
    setTimeout(() => { if (performance.now() >= resetArmed) e.target.textContent = '清除存檔，重新開始' }, 4100)
    return
  }
  resetArmed = 0
  e.target.textContent = '清除存檔，重新開始'
  Object.assign(progress, createProgress())
  saveProgress()
  effects = effectsOf(progress.levels, PROFILES)
  sessionDelivered = 0
  questHistory.length = 0
  renderQuestLog()
  renderPlanetPicker()
  build()   // a fresh courier: nothing in hand, nothing bought
  toast('存檔已清空')
})
document.getElementById('seed-val').textContent = params.seed
document.getElementById('mode').addEventListener('click', () => toggleMode())

/* ---------- planets: pick one to land on; the rest hang in its sky ---------- */
const PLANET_KEY = 'planet:world'
const SLIDERS = { detail: 'detail', amplitude: 'amplitude', sealevel: 'seaLevel', trees: 'treeDensity', dayspeed: 'daySpeed' }

/** Put the panel's controls back in step with `params` after a planet sets them. */
function syncControls() {
  for (const [id, key] of Object.entries(SLIDERS)) {
    const el = document.getElementById(id)
    el.value = params[key]
    document.getElementById(id + '-val').textContent = el.value
  }
  document.getElementById('palette').value = params.palette
  document.getElementById('seed-val').textContent = params.seed
}

function renderPlanetPicker() {
  // The station is somewhere to go too, once it is there to be seen.
  document.getElementById('planet-cards').innerHTML = (station ? [...PLANETS, STATION] : PLANETS).map((p) => {
    const c = PALETTES[p.palette]
    const swatch = !c ? p.swatch : `radial-gradient(circle at 34% 30%, ${c.snow} 0 9%, transparent 10%), `
      + `linear-gradient(140deg, ${c.grass} 0 36%, ${c.forest} 36% 52%, ${c.shallow} 52% 78%, ${c.deep} 78%)`
    return `<button class="pp-card${p.id === homePlanet.id ? ' on' : ''}" data-planet="${p.id}">`
      + `<i class="pp-swatch" style="background:${swatch}"></i><span>${p.name}</span></button>`
  }).join('')
  // While a camera move is under way the picker only says where it is going.
  const flyingTo = transition?.kind === 'flight' ? transition.target : null
  const shown = flyingTo ?? (docked ? STATION : homePlanet)
  document.getElementById('planet-pick').classList.toggle('busy', !!transition)
  for (const card of document.querySelectorAll('.pp-card')) {
    card.classList.toggle('on', card.dataset.planet === shown.id)
  }
  document.getElementById('planet-tagline').textContent = !flyingTo ? shown.tagline
    : `飛往${flyingTo.name}…` + (ship && drift ? '　W A S D 操縱太空船，撿航道上的漂流貨箱' : '')
  const record = progress.records[shown.id]
  const done = !record?.delivered ? []
    : [`已送 ${record.delivered} 件`, ...(record.best ? [`最佳 ${record.best.grade} · ${record.best.time.toFixed(1)}s`] : [])]
  document.getElementById('planet-traits').innerHTML =
    shown.traits.map((t) => `<span class="pp-chip">${t}</span>`).join('')
    + done.map((t) => `<span class="pp-chip done">${t}</span>`).join('')
  document.getElementById('planet-land').textContent = shown !== STATION ? `降落到${shown.name} ▶`
    : docked ? '停靠中 · 選一顆星球出發' : '前往貨運站停靠…'
  document.getElementById('planet-name').textContent = homePlanet.name
}

/**
 * Make `id` the planet underfoot, at once: its terrain into the sliders, the
 * others into its sky, and a fresh world built from it. Remembered for next
 * time, the same way the courier's character is (see rememberCharacter).
 *
 * Nothing in space moves: the new planet is built with the face its far-off
 * version was showing, and the old one takes its place in the sky the same way.
 * travelTo() calls this in mid-flight, when neither is close enough to tell.
 */
function choosePlanet(id) {
  if (neighbours) Object.assign(planetSpin, neighbours.angles())
  if (current) planetSpin[homePlanet.id] = current.rotation.y
  homePlanet = planetById(id)
  homeAt.fromArray(homePlanet.at)
  try { localStorage.setItem(PLANET_KEY, homePlanet.id) } catch { /* private mode */ }
  for (const key of ['palette', 'seed', 'amplitude', 'seaLevel', 'treeDensity', 'daySpeed']) {
    params[key] = homePlanet[key]
  }
  syncControls()

  setSkyHot(null)
  if (neighbours) { scene.remove(neighbours.group); neighbours.dispose() }
  neighbours = createNeighbours({ fromId: homePlanet.id, makeAtmosphere, angles: planetSpin })
  scene.add(neighbours.group)

  renderPlanetPicker()
  build()
  if (current && !walkMode) {
    current.rotation.y = planetSpin[homePlanet.id] ?? 0
    resetShip()   // "in front of the camera" depends on how far round the planet is
  }
}

/* ---------- getting about: across space, down to the ground, back up ---------- */
const pose = { position: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }
const ORBIT_HEIGHT = 32
const SETTLE = 0.28     // share of a flight over which a planet's trees and clouds rise into place
const wrapTurn = (a) => Math.atan2(Math.sin(a), Math.cos(a))

function startTransition(next) {
  transition = { t: 0, ...next }
  setSkyHot(null)
  controls.enabled = false
  renderPlanetPicker()
}

/* ---------- the ship ---------- */
let ship = null   // the model, once it has loaded; everything below works without it
/** How the model sits in its own file: nose along +Z already. */
const SHIP_YAW = 0
const AXIS_Y = new THREE.Vector3(0, 1, 0)
// Where it is on this planet, in the planet's own frame (the planet may be
// turning): on the ground at `dir`, or waiting in orbit above it.
const shipAt = { dir: new THREE.Vector3(0, 1, 0), parked: false }
const shipHeading = new THREE.Vector3(1, 0, 0)   // which way its nose points, same frame
let shipSolid = null                             // what the courier bumps into while it is parked
// Where it is drawn this frame, in the scene.
const shipPose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }
const shipGlide = { position: new THREE.Vector3(), look: new THREE.Vector3(), up: new THREE.Vector3() }
const shipTurn = new THREE.Quaternion(), shipLevel = new THREE.Quaternion()
const shipUp = new THREE.Vector3(), shipNose = new THREE.Vector3()
let shipClock = 0, shipBob = 0
let shipThrust = 0   // how hard the engines are burning, 0…1
let shipAway = 0     // on foot: how far the courier has wandered from it

// Out between the planets: the rocks, a crossing's crates and the ship's
// wake. They are kept in the planets' real coordinates (as a flight is), and
// the group is moved so that the planet underfoot stays at the scene's origin.
const spaceGroup = new THREE.Group()
scene.add(spaceGroup)
const trail = createTrail()
spaceGroup.add(trail.points)
let rocks = null, drift = null   // made once the art pack has loaded
let station = null               // …and this once its two models have
const shipSteer = { x: 0, y: 0, roll: 0 }   // where the keys have slid it to, in flight
const shipNow = new THREE.Vector3(), shipWas = new THREE.Vector3()
const eyeNow = new THREE.Vector3(), exhaust = new THREE.Vector3()

/** A camera position in the scene, as the (possibly turned) planet sees it. */
const intoPlanet = (v) => v.applyAxisAngle(AXIS_Y, -(current ? current.rotation.y : 0))

/** A place for the ship beside the courier, where they stand now. */
function shipSpotBesideCourier() {
  const info = walker.update(0, 0, 0)
  return parkSpot({
    planet: planetRef, at: walker.pos, forward: info.fwd, right: info.right,
    colliders: [...propsRef.colliders, ...(quests ? quests.colliders : [])],
  })
}

/** Stand the ship on the ground at `dir`: from now on it is in the way. */
function parkShipAt(dir) {
  shipAt.dir.copy(dir)
  shipAt.parked = true
  shipSolid = cylinderCollider(parkedAt(planetRef, dir), dir, SHIP.room * 0.9, SHIP.height)
  refreshColliders()
}

/**
 * How far the courier is from the ship standing on the ground — 0 when there
 * is no walking back to do (in orbit, or before the ship's model has loaded).
 */
function shipGap() {
  if (!ship || !shipAt.parked || !walker || !planetRef) return 0
  // Over the ground, as the radar and the delivery arrow measure it — so a
  // ship parked up or down a slope is no further than one on the level.
  return sphericalDistance(walker.pos, shipAt.dir, planetRef.radius)
}

/** Put the ship where it belongs on a freshly built world. */
function resetShip() {
  if (!walker || !planetRef || !propsRef) return
  if (walkMode) {
    shipHeading.copy(walker.update(0, 0, 0).fwd)
    parkShipAt(shipSpotBesideCourier().dir)
  } else {
    hoverDir(intoPlanet(camera.position.clone()), shipAt.dir)
    shipAt.parked = false
    shipSolid = null
  }
}

/** Where the ship is this frame, and how much of the courier is to be seen. */
function updateShip(dt) {
  if (!planetRef || !current) return
  const tr = transition
  const s = tr ? Math.min(1, tr.t / tr.duration) : 0
  shipClock += dt

  if (tr?.kind === 'flight') {
    // The keys that walk the courier slide the ship about while it is crossing.
    steerShip(shipSteer, axis('a', 'd') + axis('arrowleft', 'arrowright'), axis('s', 'w') + axis('arrowdown', 'arrowup'), dt)
    tr.escort.at(s, tr.view, shipPose, shipSteer)
    shipPose.position.sub(homeAt)
  } else if (docked) {
    // At the station it stands on the deck and goes round with it; putting in
    // and casting off, it is on its way between there and where a crossing
    // leaves it.
    berthAt(station.turn, berth)
    if (tr?.kind === 'docking') dockPath(s, tr.hover, berth, stationMast, shipPose)
    else if (tr?.kind === 'undocking') dockPath(1 - s, tr.hover, berth, stationMast, shipPose)
    else { shipPose.position.copy(berth.position); shipPose.quaternion.copy(berth.quaternion) }
    shipPose.position.sub(homeAt)
  } else {
    if (tr?.ship) {
      tr.ship.glide.at(s, shipGlide)
      shipPose.position.copy(shipGlide.position)
      shipNose.copy(tr.ship.noseFrom).lerp(tr.ship.noseTo, smoother(s))
    } else {
      if (shipAt.parked) parkedAt(planetRef, shipAt.dir, shipPose.position)
      else shipPose.position.copy(shipAt.dir).multiplyScalar(SHIP.hover)
      shipNose.copy(shipHeading)
    }
    // In orbit it flies on its side to the planet; on the ground it stands
    // level; coming down or going up it rolls from one to the other.
    const level = tr?.ship ? (tr.kind === 'landing' ? smoother(s) : 1 - smoother(s)) : shipAt.parked ? 1 : 0
    shipUp.copy(shipPose.position).normalize()
    sidelongAt(shipUp, shipPose.quaternion).slerp(uprightAt(shipUp, shipNose, shipLevel), level)
    // Into the scene: the planet it is over may be part way round a turn.
    shipPose.position.applyAxisAngle(AXIS_Y, current.rotation.y)
    shipPose.quaternion.premultiply(shipTurn.setFromAxisAngle(AXIS_Y, current.rotation.y))
  }

  // It bobs as it waits in orbit, and holds still for everything else.
  const waiting = !tr && !shipAt.parked && !docked
  shipBob += ((waiting ? 1 : 0) - shipBob) * Math.min(1, dt * 2)
  if (ship) {
    ship.group.position.copy(shipPose.position)
    ship.group.quaternion.copy(shipPose.quaternion)
    ship.lift = Math.sin(shipClock * SHIP.bobRate) * SHIP.bob * shipBob
  }

  // The engines, and the wake they leave while it is going somewhere.
  shipThrust += ((ship ? thrustFor(tr?.kind, s, shipAt.parked || (docked && !tr)) : 0) - shipThrust) * Math.min(1, dt * 5)
  if (ship) { ship.thrust = shipThrust; ship.update(dt) }
  shipNow.copy(shipPose.position).add(homeAt)
  if (ship && tr && shipThrust > 0.4) {
    trail.lay(exhaustAt(shipPose, 1, exhaust).add(homeAt), dt, 0)
    trail.lay(exhaustAt(shipPose, -1, exhaust).add(homeAt), dt, 1)
  } else trail.cut()
  trail.update(dt)
  trail.pixels = canvas.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))

  // Out in space the rocks make way for the camera and the ship, and a crate
  // the ship passes close to is the courier's.
  spaceGroup.position.copy(homeAt).negate()
  eyeNow.copy(camera.position).add(homeAt)
  if (rocks) rocks.update(dt, [eyeNow, shipNow])
  if (drift) {
    const caught = drift.update(dt, tr?.kind === 'flight' ? shipWas : null, shipNow, eyeNow)
    if (caught) {
      progress.coins += caught * DRIFT.coins   // found money: no delivery to record
      saveProgress()
      toast(`撿到漂流貨箱 +${caught * DRIFT.coins} 金幣`)
    }
  }
  shipWas.copy(shipNow)

  // With a ship, the courier is aboard whenever they are not on the ground.
  if (walker) {
    const shown = !ship || walkMode ? 1 : tr ? onGround(tr.kind, s) : 0
    walker.mesh.visible = shown > 0.01
    walker.mesh.scale.setScalar(Math.max(shown, 0.01))
  }
}

/** Where a crossing leaves the ship at the station: out along its mast, over the deck. */
const stationHover = () => ({
  position: stationAt.clone().addScaledVector(stationMast, SHIP.hover),
  quaternion: sidelongAt(stationMast),
})

/**
 * Fly from here — a planet, or the station — to another planet or to the
 * station, through the space between them.
 */
function travelTo(id) {
  const target = placeById(id)
  if (transition || walkMode || !current) return false
  if (target === STATION ? docked || !station : !docked && target.id === homePlanet.id) return false
  if (docked) {
    // Off the deck first: the crossing starts once the ship is clear of it.
    startTransition({ kind: 'undocking', duration: STATION.dock.leave, next: target.id, hover: stationHover() })
    return true
  }
  return setOut(target)
}

/** Start the crossing itself: from the planet underfoot, or from over the station. */
function setOut(target, fromStation = false) {
  const toStation = target === STATION
  const from = fromStation ? stationAt.clone() : homeAt.clone()
  const to = new THREE.Vector3().fromArray(target.at)
  // Everything that is not one end of the trip is gone round, not through.
  const startsAt = fromStation ? STATION : homePlanet
  const avoid = [...PLANETS, STATION].filter((p) => p !== startsAt && p !== target).map((p) => ({
    centre: new THREE.Vector3().fromArray(p.at), room: p === STATION ? STATION.room : CROSSING.room,
  }))
  const flight = createFlight({ start: camera.position.clone().add(homeAt), from, to, leaving: homeAt.clone(), avoid })
  // The ship goes ahead, and ends up waiting over the destination where the
  // camera will come to rest.
  const over = toStation ? stationMast.clone() : hoverDir(flight.end.clone().sub(to))
  const escort = createEscort({
    start: { position: shipPose.position.clone().add(homeAt), quaternion: shipPose.quaternion.clone() },
    end: toStation ? stationHover() : { position: to.clone().addScaledVector(over, SHIP.hover), quaternion: sidelongAt(over) },
    from, to,
  })
  // A few lost crates along the way, for whoever cares to steer into them.
  shipSteer.x = shipSteer.y = shipSteer.roll = 0
  if (drift && ship) drift.set(planDrift({ flight, escort }))
  startTransition({
    kind: 'flight', target, flight, duration: flight.duration, fromStation,
    // Another planet becomes the one underfoot on the way — unless this is a
    // trip to the station, or back from it to the planet it was reached from.
    swap: !toStation && target.id !== homePlanet.id, arrived: false,
    escort, over, view: { position: camera.position.clone().add(homeAt), look: from.clone() },
  })
  return true
}

/** The crossing is over: the ship comes down onto the deck, and the camera closes in to watch. */
function beginDocking() {
  docked = true
  const from = camera.position.clone().add(homeAt).sub(stationAt)
  startTransition({
    kind: 'docking', duration: STATION.dock.time, hover: stationHover(),
    from, to: dockView(from, stationMast),
  })
  toast(`停靠${STATION.name}`)
}

/** Hand the camera back to the mouse: round the station when docked, round the planet otherwise. */
function aimOrbit() {
  camera.up.set(0, 1, 0)
  if (docked) controls.target.copy(stationAt).sub(homeAt); else controls.target.set(0, 0, 0)
  controls.minDistance = docked ? STATION.view.near : ORBIT_RANGE[0]
  controls.maxDistance = docked ? STATION.view.far : ORBIT_RANGE[1]
  controls.enabled = true
  controls.update()
}

/** Come down from orbit to the courier. Walk mode starts when the camera gets there. */
function beginLanding() {
  if (transition || walkMode || !walker || !current) return false
  if (docked) { toast(`${STATION.name}沒有地方可以走 — 先飛到一顆星球再降落`); return false }
  const to = { position: camGoal, look: lookGoal, up: new THREE.Vector3(0, 1, 0) }
  const from = { position: camera.position.clone(), look: controls.target.clone(), up: camera.up.clone() }
  aimFollow(walker.update(0, 0, 0))
  const glide = createGlide({ from, to, floor: (dir) => planetRef.surfaceRadius(dir) + 1.3 })
  // The ship sets down beside them, on the same kind of path as the camera.
  const spot = shipSpotBesideCourier()
  const info = walker.update(0, 0, 0)
  const descent = {
    spot: spot.dir,
    noseFrom: shipHeading.clone(), noseTo: info.fwd.clone(),
    glide: createGlide({
      from: { position: shipAt.dir.clone().multiplyScalar(SHIP.hover), look: new THREE.Vector3(), up: AXIS_Y },
      to: { position: parkedAt(planetRef, spot.dir), look: new THREE.Vector3(), up: AXIS_Y },
      floor: (dir) => planetRef.surfaceRadius(dir),
    }),
  }
  startTransition({
    kind: 'landing', glide, duration: glide.duration, to, spin: wrapTurn(current.rotation.y), ship: descent,
  })
  document.getElementById('planet-pick').style.display = 'none'
  return true
}

/** Leave the ground: the camera rises to orbit and the planet picker comes back. */
function beginLiftoff() {
  if (transition || !walkMode) return false
  // The ship is where it was left: no leaving without walking back to it.
  const away = shipGap()
  if (away > SHIP.board) {
    toast(`太空船在 ${away.toFixed(0)} m 外 — 走回船邊才能起飛`)
    return false
  }
  const from = { position: camera.position.clone(), look: lookAt.clone(), up: camera.up.clone() }
  // Straight up from where the camera is — but not to the pole itself, where an
  // orbit camera with a fixed "up" has no way to say which way round it is.
  const above = camera.position.clone().normalize()
  above.y = THREE.MathUtils.clamp(above.y, -0.9, 0.9)
  const to = { position: above.normalize().multiplyScalar(ORBIT_HEIGHT), look: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) }
  setWalkMode(false)
  const glide = createGlide({ from, to, floor: (dir) => planetRef.surfaceRadius(dir) + 1.3 })
  // The ship leaves the ground, the courier aboard, and goes up to wait where
  // the camera is headed. Nothing is parked from here on.
  const over = hoverDir(to.position)
  const ascent = {
    over,
    noseFrom: shipHeading.clone(), noseTo: shipHeading.clone(),
    glide: createGlide({
      from: { position: parkedAt(planetRef, shipAt.dir), look: new THREE.Vector3(), up: AXIS_Y },
      to: { position: over.clone().multiplyScalar(SHIP.hover), look: new THREE.Vector3(), up: AXIS_Y },
      floor: (dir) => planetRef.surfaceRadius(dir),
    }),
  }
  shipSolid = null
  refreshColliders()
  startTransition({ kind: 'liftoff', glide, duration: glide.duration, to, ship: ascent })
  return true
}

function toggleMode() {
  if (transition) return
  if (walkMode) beginLiftoff(); else beginLanding()
}

/** Go to another planet from wherever you are: on foot, that means lifting off first. */
function flyTo(id) {
  const target = placeById(id)
  if (transition) return false
  if (!walkMode) return travelTo(target.id)
  if (target === STATION ? !station : target.id === homePlanet.id) return false
  if (!beginLiftoff()) return false
  transition.next = target.id
  toast(`起飛，前往${target.name}`)
  return true
}

/** Advance whichever camera move is running. */
function runTransition(dt) {
  const tr = transition
  tr.t += dt
  const s = Math.min(1, tr.t / tr.duration)

  if (tr.kind === 'flight') {
    tr.flight.at(s, pose)
    // Half way there is when the two change roles. Both are far off, and the
    // old one is behind the camera.
    if (tr.swap && !tr.arrived && s >= tr.flight.handOver) {
      tr.arrived = true
      choosePlanet(tr.target.id)
    }
    // The far-off version had bare ground. Rather than have every tree, roof
    // and cloud appear in one frame, they rise into place over the approach:
    // shrunk towards the planet's centre they sit under the terrain.
    if (tr.arrived) {
      const grown = smoother((s - tr.flight.handOver) / SETTLE)
      if (propsRef) propsRef.group.scale.setScalar(THREE.MathUtils.lerp(0.86, 1, grown))
      if (clouds) clouds.group.scale.setScalar(THREE.MathUtils.lerp(0.78, 1, grown))
    }
    tr.view.position.copy(pose.position)
    tr.view.look.copy(pose.look)
    camera.position.copy(pose.position).sub(homeAt)
    camera.up.set(0, 1, 0)
    camera.lookAt(pose.look.sub(homeAt))
    if (params.spin && current) current.rotation.y += dt * 0.08
  } else if (tr.kind === 'docking' || tr.kind === 'undocking') {
    // The camera closes in to watch the ship put in, and stays put to see it off.
    if (tr.kind === 'docking') {
      const e = smoother(s)
      pose.position.copy(tr.from).lerp(tr.to, e)
        .setLength(THREE.MathUtils.lerp(tr.from.length(), tr.to.length(), e))
      camera.position.copy(pose.position).add(stationAt).sub(homeAt)
    }
    camera.up.set(0, 1, 0)
    camera.lookAt(pose.look.copy(stationAt).sub(homeAt))
    if (params.spin && current) current.rotation.y += dt * 0.08
  } else {
    if (tr.kind === 'landing') {
      // The courier is standing there waiting; the view comes round to them,
      // and the planet stops turning as it does.
      const info = walker.update(dt, 0, 0)
      aimFollow(info)
      tr.to.up.copy(info.up)
      current.rotation.y = tr.spin * (1 - smoother(s / 0.7))
    }
    tr.glide.at(s, pose)
    camera.position.copy(pose.position)
    camera.up.copy(pose.up)
    camera.lookAt(pose.look)
  }

  if (s < 1) return
  transition = null
  // The ship stays where the move left it.
  if (tr.kind === 'flight') {
    if (drift) drift.clear()   // whatever was missed is left behind
    if (tr.target === STATION) { beginDocking(); return }
    intoPlanet(shipAt.dir.copy(tr.over)); shipAt.parked = false
  }
  if (tr.kind === 'undocking') { docked = false; setOut(placeById(tr.next), true); return }
  if (tr.kind === 'liftoff') { shipAt.dir.copy(tr.ship.over); shipAt.parked = false }
  if (tr.kind === 'landing') {
    shipHeading.copy(tr.ship.noseTo)
    parkShipAt(tr.ship.spot)
    setWalkMode(true)
    // Already where the follow camera wants to be: carry on from here, no snap.
    lookAt.copy(lookGoal)
    camReady = true
  } else aimOrbit()
  renderPlanetPicker()
  if (tr.next) travelTo(tr.next)
}

document.getElementById('planet-cards').addEventListener('click', (e) => {
  const card = e.target.closest('[data-planet]')
  if (card) travelTo(card.dataset.planet)
})
document.getElementById('planet-land').addEventListener('click', () => beginLanding())

/* ---------- character library: artist-made, CC0 ---------- */
// KayKit Adventurers by Kay Lousberg (CC0) — see public/characters/KayKit-LICENSE.txt.
// RobotExpressive by Tomás Laulhé (CC0), from the three.js examples.
const CHARACTER_KEY = 'planet:character'
const DEFAULT_CHARACTER = 'rogue_hooded'
const CHARACTER_LIBRARY = {
  rogue_hooded: { name: '兜帽旅人', file: '/characters/Rogue_Hooded.glb', keep: /^Rogue_/, hideGear: true },
  rogue: { name: '盜賊', file: '/characters/Rogue.glb', keep: /^Rogue_/, hideGear: true },
  knight: { name: '騎士', file: '/characters/Knight.glb', keep: /^Knight_/, hideGear: true },
  mage: { name: '法師', file: '/characters/Mage.glb', keep: /^Mage_/, hideGear: true },
  barbarian: { name: '野蠻人', file: '/characters/Barbarian.glb', keep: /^Barbarian_/, hideGear: true },
  robot: { name: '機器人', file: '/RobotExpressive.glb' },
  custom: { name: '自訂 GLB' },
}

const charSel = document.getElementById('av-character')
for (const [id, entry] of Object.entries(CHARACTER_LIBRARY)) {
  const opt = document.createElement('option')
  opt.value = id
  opt.textContent = entry.name
  if (id === 'custom') opt.disabled = true   // reached only by loading a file
  charSel.appendChild(opt)
}

let wornCharacter = null   // library id (or 'custom') of what the courier wears now

function rememberCharacter(id) {
  wornCharacter = id
  charSel.value = id
  // A user's own file is not stored anywhere, so it cannot be restored: after
  // a reload the courier is back to the default library character.
  try { localStorage.setItem(CHARACTER_KEY, id === 'custom' ? DEFAULT_CHARACTER : id) } catch { /* private mode */ }
}

async function chooseCharacter(id) {
  // Anything that is not a loadable library entry (an old saved value, the
  // 'custom' placeholder) falls back to the default character.
  const key = CHARACTER_LIBRARY[id]?.file ? id : DEFAULT_CHARACTER
  const entry = CHARACTER_LIBRARY[key]
  try {
    wearCharacter(await loadCharacterFile(entry.file, entry), entry.name, false)
    rememberCharacter(key)
  } catch (err) {
    console.error('character load failed', err)
    toast('角色檔載入失敗')
    // Show what is actually being worn, not the choice that failed.
    if (wornCharacter) charSel.value = wornCharacter
  }
}

/* ---------- villagers: the other library characters, living in the houses ---------- */
let villagerSources = null   // { Knight: source, ... } once loaded
let villagers = null
let residentsRef = null

async function loadVillagerSources() {
  const ids = { Knight: 'knight', Barbarian: 'barbarian', Mage: 'mage', Rogue: 'rogue', Rogue_Hooded: 'rogue_hooded' }
  const out = {}
  await Promise.all(Object.entries(ids).map(async ([model, id]) => {
    const entry = CHARACTER_LIBRARY[id]
    out[model] = await loadCharacterFile(entry.file, entry)
  }))
  return out
}

/** (Re)populate the current planet's village, once both it and the art exist. */
function spawnVillagers() {
  if (!villagerSources || !current || !planetRef || !residentsRef) return
  if (villagers) { current.remove(villagers.group); villagers.dispose() }
  villagers = createVillagers({ planet: planetRef, residents: residentsRef, sources: villagerSources })
  current.add(villagers.group)
  refreshColliders()
}

/* ---------- creatures: the courier's horse, and a dragon overhead ---------- */
let mountSource = null    // { scene, animations } once loaded
let dragonSource = null
let dragon = null
/** How the dragon model sits in its own file: tipped forward into flight. */
const DRAGON_POSE = { pitch: 0.9, yaw: 0 }

function spawnDragon() {
  if (!dragonSource || !current || !planetRef) return
  if (dragon) { current.remove(dragon.group); dragon = null }
  if (!homePlanet.dragon) return   // not every planet has one
  dragon = createDragon({ radius: planetRef.radius, source: dragonSource, pose: DRAGON_POSE })
  current.add(dragon.group)
}

function loadCreatures() {
  loadCharacterFile('/creatures/horse.glb')
    .then((source) => {
      mountSource = source
      if (walker) walker.setMount(source.scene, source.animations)
    })
    .catch((err) => console.error('horse failed to load', err))
  loadCharacterFile('/creatures/dragon.glb')
    .then((source) => { dragonSource = source; spawnDragon() })
    .catch((err) => console.error('dragon failed to load', err))
  loadCharacterFile('/creatures/spaceship.glb')
    .then((source) => { ship = createShip({ source, yaw: SHIP_YAW }); scene.add(ship.group) })
    .catch((err) => console.error('ship failed to load', err))
  Promise.all([loadCharacterFile('/creatures/station-pad.glb'), loadCharacterFile('/creatures/station-depot.glb')])
    .then(([pad, depot]) => {
      station = createStation({ pad, depot })
      spaceGroup.add(station.group)
      renderPlanetPicker()   // somewhere new to go
    })
    .catch((err) => console.error('station failed to load', err))
}

/** What the villagers walk round on their strolls: all of the below but each other. */
let villagerObstacles = []

/** Everything solid: the scenery, the people, and whatever goods and flags are out. */
function refreshColliders() {
  if (!walker || !propsRef) return
  const parked = shipSolid ? [shipSolid] : []
  villagerObstacles = [...propsRef.colliders, ...(quests ? quests.colliders : []), ...parked]
  walker.setColliders([
    ...propsRef.colliders,
    ...(villagers ? villagers.colliders : []),
    ...(quests ? quests.colliders : []),
    ...parked,
  ])
}

charSel.addEventListener('change', () => chooseCharacter(charSel.value))
{
  let saved = null
  try { saved = localStorage.getItem(CHARACTER_KEY) } catch { /* private mode */ }
  charSel.value = CHARACTER_LIBRARY[saved]?.file ? saved : DEFAULT_CHARACTER
  chooseCharacter(charSel.value)
}

/* ---------- GLB in: file picker, drag & drop ---------- */
document.getElementById('av-load').addEventListener('click', () =>
  document.getElementById('av-file').click())

document.getElementById('av-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]
  if (f && await loadAvatarGLB(await f.arrayBuffer(), f.name)) rememberCharacter('custom')
  e.target.value = ''
})

addEventListener('dragover', (e) => e.preventDefault())
addEventListener('drop', async (e) => {
  e.preventDefault()
  const f = [...(e.dataTransfer?.files || [])].find((x) => /\.(glb|gltf)$/i.test(x.name))
  if (f && await loadAvatarGLB(await f.arrayBuffer(), f.name)) rememberCharacter('custom')
})

/* ---------- loop ---------- */
function resize() {
  // Fall back to the viewport: in some embedded panes the canvas reports 0
  // for clientWidth/Height on the first frames, which would leave it 0x0.
  const w = canvas.clientWidth || innerWidth
  const h = canvas.clientHeight || innerHeight
  if (canvas.width !== w || canvas.height !== h) {
    renderer.setSize(w, h, false)
    lighting.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
}

addEventListener('resize', resize)

/* ---------- walk mode: input + follow camera ---------- */
const keys = new Set()
const MOVE_KEYS = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'])

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase()
  if (k === 'c') { if (!e.repeat) toggleMode(); return }
  if (k === 'escape' && shopOpen) { closeShop(); return }
  if (k === 'escape' && talkingTo) { closeTalk(); return }
  if (k === 'e' && walkMode && !e.repeat) {
    if (shopOpen) closeShop()
    else if (shopNearby) openShop(shopNearby)
    return
  }
  if (k === 'v' && walkMode && walker) {
    // The cart holds what the courier cannot carry alone: it cannot be left behind.
    if (walker.profile === 'drive' && quests?.cartLocked(effects.walkCapacity)) {
      toast('車上的貨你一個人背不動 — 送到之前不能放下手推車')
      return
    }
    walker.setProfile(walker.profile === 'drive' ? 'walk' : 'drive')
    updateModeLabels()
    return
  }
  if (k === 'h' && walkMode && walker && !e.repeat) {
    if (!walker.hasMount) { toast('馬還沒到 — 素材載入中'); return }
    // A horse carries what its rider can hold, no more: same rule as leaving the cart.
    if (walker.profile === 'drive' && quests?.cartLocked(effects.walkCapacity)) {
      toast('車上的貨馬馱不動 — 送到之前不能換騎馬')
      return
    }
    walker.setProfile(walker.profile === 'ride' ? 'walk' : 'ride')
    updateModeLabels()
    return
  }
  if ((walkMode || transition?.kind === 'flight') && (MOVE_KEYS.has(k) || k === ' ')) e.preventDefault()
  keys.add(k)
})
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()))
addEventListener('blur', () => keys.clear())

const axis = (neg, pos) => (keys.has(neg) ? -1 : 0) + (keys.has(pos) ? 1 : 0)

const camGoal = new THREE.Vector3()
const lookGoal = new THREE.Vector3()
const lookAt = new THREE.Vector3()
let camReady = false

const camDir = new THREE.Vector3()
const upScratch = new THREE.Vector3()

/** Whose local vertical decides the time of day right now. */
function observerUp() {
  if (walkMode && walker) return walker.up
  // At the station, as out between two planets, there is no "local" time.
  if (docked && transition?.kind !== 'flight') return upScratch.copy(lighting.sunDir)
  upScratch.copy(camera.position).normalize()
  // Out between two planets there is no "local" time: the sun is simply out.
  // (It also means the light does not care which planet counts as home when
  // they change roles half way across.)
  if (transition?.kind === 'flight') {
    upScratch.lerp(lighting.sunDir, openSpace(transition)).normalize()
  } else if (transition && walker) {
    // On foot the time of day is the courier's, in orbit it is the camera's;
    // the camera trails well behind the courier, so near dawn or dusk the two
    // differ. Coming down or going up, one eases into the other.
    const s = smoother(transition.t / transition.duration)
    upScratch.lerp(walker.up, transition.kind === 'landing' ? s : 1 - s).normalize()
  }
  return upScratch
}

const SPACE_TOP = new THREE.Color('#03050b')
const SPACE_HORIZON = new THREE.Color('#080c1a')

/** How far out in space a flight is (see deepSpace): all the way, at whichever end is the station. */
function openSpace(tr) {
  const s = tr.t / tr.duration
  return (s < 0.5 ? tr.fromStation : tr.target === STATION) ? 1 : deepSpace(s)
}

/** 0 near a planet … 1 out in open space, where the sky is black and full of stars. */
function spaceAround() {
  if (docked && transition?.kind !== 'flight') return 1
  let nearest = camera.position.length()
  if (neighbours) for (const b of neighbours.bodies) nearest = Math.min(nearest, camera.position.distanceTo(b.pivot.position))
  const far = THREE.MathUtils.smoothstep(nearest, 40, 70)
  return transition?.kind === 'flight' ? Math.max(far, openSpace(transition)) : far
}

/**
 * Walk-mode camera, driven by the mouse. The camera always sits behind the
 * walker's travel frame, so looking left or right turns that frame — which is
 * also what "forward" means to the movement keys. Only the height above the
 * walker's horizon and the distance are the camera's own.
 */
const CAM_DEFAULT = { pitch: 0.45, zoom: 1 }
const camOrbit = { ...CAM_DEFAULT }
const CLICK_SLOP = 6   // pixels the pointer may wander and still count as a click
let camDrag = null   // { x, y, id } while a drag is in progress

let skyPress = null  // the same, in orbit, where OrbitControls does the dragging

canvas.addEventListener('pointerdown', (e) => {
  if (!walkMode) { skyPress = { x: e.clientX, y: e.clientY, id: e.pointerId, travelled: 0 }; return }
  camDrag = { x: e.clientX, y: e.clientY, id: e.pointerId, travelled: 0 }
  canvas.setPointerCapture(e.pointerId)
  canvas.style.cursor = 'grabbing'
})
canvas.addEventListener('pointermove', (e) => {
  // Not dragging: show that a villager, or a planet in the sky, can be clicked.
  if (!camDrag && !skyPress) {
    const person = walkMode ? villagerUnder(e) : null
    setSkyHot(person ? null : planetUnder(e))
    canvas.style.cursor = person || skyHot ? 'pointer' : walkMode ? 'grab' : 'auto'
  }
  if (skyPress && skyPress.id === e.pointerId) {
    skyPress.travelled += Math.abs(e.clientX - skyPress.x) + Math.abs(e.clientY - skyPress.y)
    skyPress.x = e.clientX
    skyPress.y = e.clientY
    if (skyPress.travelled >= CLICK_SLOP) setSkyHot(null)
  }
  if (!walkMode || !camDrag || camDrag.id !== e.pointerId) return
  camDrag.travelled += Math.abs(e.clientX - camDrag.x) + Math.abs(e.clientY - camDrag.y)
  // Mouse right looks right — and W now walks that way. The courier's body
  // stays as it was, so swinging the view round shows them from the front.
  if (walker) walker.turnView((e.clientX - camDrag.x) * 0.006)
  // Mouse down raises the camera, so you look down on the scene.
  camOrbit.pitch = THREE.MathUtils.clamp(camOrbit.pitch + (e.clientY - camDrag.y) * 0.005, 0.04, 1.42)
  camDrag.x = e.clientX
  camDrag.y = e.clientY
})
const endCamDrag = (e) => {
  if (skyPress && skyPress.id === e.pointerId) {
    const clicked = e.type === 'pointerup' && skyPress.travelled < CLICK_SLOP
    skyPress = null
    const body = clicked && !walkMode ? planetUnder(e) : null
    if (body) flyTo(body.planet.id)
    return
  }
  if (!camDrag || camDrag.id !== e.pointerId) return
  // A press that went nowhere is a click, not a look around.
  const clicked = e.type === 'pointerup' && camDrag.travelled < CLICK_SLOP
  camDrag = null
  canvas.style.cursor = walkMode ? 'grab' : 'auto'
  if (!clicked || !walkMode) return
  // People first: someone standing in front of a planet is who was meant.
  if (villagerUnder(e)) { clickVillager(e); return }
  const body = planetUnder(e)
  if (body) flyTo(body.planet.id)
}
canvas.addEventListener('pointerleave', () => setSkyHot(null))
canvas.addEventListener('pointerup', endCamDrag)
canvas.addEventListener('pointercancel', endCamDrag)
canvas.addEventListener('wheel', (e) => {
  if (!walkMode) return
  e.preventDefault()
  camOrbit.zoom = THREE.MathUtils.clamp(camOrbit.zoom * Math.exp(e.deltaY * 0.0011), 0.45, 2.2)
}, { passive: false })
canvas.addEventListener('dblclick', () => {
  if (!walkMode) return
  Object.assign(camOrbit, CAM_DEFAULT)
  if (walker) walker.faceView()   // back behind the courier, whichever way they face
})

/** Where the walk camera wants to be for this walker state: sets camGoal and lookGoal. */
function aimFollow(info) {
  const dist = ({ drive: 9.8, ride: 8.8 }[info.profile] ?? 7.8) * camOrbit.zoom
  const flat = Math.cos(camOrbit.pitch) * dist
  const lift = Math.sin(camOrbit.pitch) * dist

  // Directly behind the travel frame (−fwd), raised by `pitch`.
  camGoal.copy(info.worldPos)
    .addScaledVector(info.up, lift)
    .addScaledVector(info.fwd, -flat)
  lookGoal.copy(info.worldPos).addScaledVector(info.up, info.profile === 'ride' ? 1.4 : 1.0)

  // Camera collision: ask the terrain how high it is under the camera and push
  // the camera out if it would end up inside a hill. Same function the walker
  // stands on — no raycasting.
  if (planetRef) {
    camDir.copy(camGoal).normalize()
    const minR = planetRef.surfaceRadius(camDir) + 1.3
    if (camGoal.length() < minR) camGoal.setLength(minR)
  }
}

function followCamera(info, dt) {
  aimFollow(info)

  if (!camReady) { camera.position.copy(camGoal); lookAt.copy(lookGoal); camReady = true }
  // Frame-rate independent smoothing; tighter while the mouse is steering so
  // the view tracks the hand instead of trailing behind it.
  const t = 1 - Math.pow(camDrag ? 1e-7 : 0.0015, dt)
  camera.position.lerp(camGoal, t)
  lookAt.lerp(lookGoal, t)

  // Clamp again after the lerp, otherwise the smoothed position can still clip.
  if (planetRef) {
    camDir.copy(camera.position).normalize()
    const minR = planetRef.surfaceRadius(camDir) + 1.1
    if (camera.position.length() < minR) camera.position.setLength(minR)
  }

  camera.up.copy(info.up)
  camera.lookAt(lookAt)
}

function updateModeLabels() {
  const el = document.getElementById('vehicle-state')
  if (el) el.textContent = { drive: '推車', ride: '騎馬' }[walker?.profile] ?? '步行'
}

function setWalkMode(on) {
  walkMode = on
  controls.enabled = !on
  camReady = false
  document.getElementById('mode').textContent = on ? '回太空船起飛 (C)' : '進入行走模式 (C)'
  if (!on) document.getElementById('ship-prompt').style.display = 'none'
  document.getElementById('walk-hint').style.display = on ? 'block' : 'none'
  document.getElementById('hud').style.display = on ? 'flex' : 'none'
  document.getElementById('quest-panel').style.display = on ? 'block' : 'none'
  // Choosing a planet is done from orbit, before landing.
  document.getElementById('planet-pick').style.display = on ? 'none' : 'block'
  if (on) toast(`降落在${homePlanet.name}`)
  if (on && current) { current.rotation.y = 0 }
  if (!on) { camera.up.set(0, 1, 0); controls.target.set(0, 0, 0); closeShop(); closeTalk() }
  camDrag = null
  canvas.style.cursor = on ? 'grab' : 'auto'
  updateModeLabels()
}

/* ---------- quest log (right-side task list) ---------- */
const questHistory = []   // newest first, capped for display
let sessionDelivered = 0
let panelClock = 0        // throttles the panel's HTML rebuild

const FAIL_TEXT = { broken: '貨摔壞了 — 易碎品不能跳', late: '超過時限，這單作廢' }
const kindTag = (kind) => (KINDS[kind].tag ? `<span class="tag t-${kind}">${KINDS[kind].tag}</span>` : '')

function renderQuestLog() {
  document.getElementById('qp-count').textContent = sessionDelivered
  document.getElementById('qp-total').textContent = progress.delivered
  document.getElementById('quest-log').innerHTML = questHistory
    .map((r) => `<li><span class="grade g${r.grade}">${r.grade}</span>`
      + `<span>${r.time.toFixed(1)}s</span>`
      + `<span class="eff">+${r.reward}</span></li>`)
    .join('')
}

/** The jobs in hand, then the offers still waiting at their senders' doors. */
function renderQuestPanel(q) {
  document.getElementById('qp-coins').textContent = progress.coins
  document.getElementById('qp-load').textContent = `${q.carrying.length}/${q.capacity}`
  document.getElementById('qp-active').innerHTML = q.carrying.length
    ? q.carrying.map((a) => `<div class="qp-job on"><div class="qp-title">${a.title}${kindTag(a.kind)}</div>`
      + `<div class="qp-meta">${a.distance.toFixed(1)} m`
      + (a.remaining !== null ? ` · 剩 ${a.remaining.toFixed(0)} 秒` : '')
      + (a.kind === 'fragile' && a.cushion > 0 ? ` · 襯墊 ${a.cushion}` : '')
      + ` · +${a.reward} 起</div></div>`).join('')
    : '<div class="qp-job idle">手上沒有貨 — 走到黃旗貨堆就接單</div>'
  const shop = nearestShop()
  document.getElementById('qp-shop').textContent = shop
    ? `${shop.keeper.title} · ${shop.distance.toFixed(0)} m` : '—'
  document.getElementById('qp-ship').textContent = !ship || !shipAt.parked ? '—'
    : shipAway <= SHIP.board ? '就在旁邊 · 按 C 起飛' : `${shipAway.toFixed(0)} m · 走回去才能起飛`
  document.getElementById('qp-offers').innerHTML = q.offers
    .map((o) => `<li><div class="qp-title">${o.title}${kindTag(o.kind)}</div>`
      + `<div class="qp-meta">找${o.giver.title}拿 ${GOODS[o.goods].name} · ${o.distance.toFixed(0)} m · +${o.reward} 起</div></li>`)
    .join('')
}

/* ---------- shop: spend coins on upgrades at a market stall ---------- */
const SHOP_RADIUS = 3.2   // arc length, world units
let shopkeepers = []
let shopNearby = null     // the stallholder within reach, if any
let shopOpen = false

/** The closest stallholder and how far away their door is. */
function nearestShop() {
  if (!walker || !planetRef) return null
  let best = null
  for (const keeper of shopkeepers) {
    const distance = sphericalDistance(walker.pos, keeper.door, planetRef.radius)
    if (!best || distance < best.distance) best = { keeper, distance }
  }
  return best
}

function renderShop() {
  document.getElementById('shop-coins').textContent = progress.coins
  document.getElementById('shop-list').innerHTML = Object.entries(UPGRADES).map(([id, u]) => {
    const level = progress.levels[id]
    const cost = costOf(progress, id)
    const pips = Array.from({ length: maxLevel(id) }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')
    const action = cost === null
      ? '<button disabled>已滿級</button>'
      : `<button data-buy="${id}"${canBuy(progress, id) ? '' : ' disabled'}>${cost} 金幣</button>`
    return `<li><div class="shop-item"><div class="qp-title">${u.name}<span class="pips">${pips}</span></div>`
      + `<div class="qp-meta">${u.desc}</div></div>${action}</li>`
  }).join('')
}

function openShop(keeper) {
  closeTalk()
  shopOpen = true
  document.getElementById('shop-title').textContent = `${keeper.title}的攤子`
  renderShop()
  document.getElementById('shop').style.display = 'block'
}

function closeShop() {
  shopOpen = false
  document.getElementById('shop').style.display = 'none'
}

document.getElementById('shop-close').addEventListener('click', closeShop)
document.getElementById('shop-list').addEventListener('click', (e) => {
  const id = e.target.closest('[data-buy]')?.dataset.buy
  if (!id || !buy(progress, id)) return
  // New numbers take effect at once, mid-delivery included.
  effects = effectsOf(progress.levels, PROFILES)
  if (walker) walker.setTuning(effects)
  toast(`買了${UPGRADES[id].name}（${progress.levels[id]}/${maxLevel(id)}）`)
  saveProgress()
  renderShop()
})

/* ---------- talk: click a villager to have a word ---------- */
const talk = createTalk()
const raycaster = new THREE.Raycaster()
const pointerNdc = new THREE.Vector2()
let talkingTo = null       // the resident in conversation, if any
let lastQuestState = null  // what quests.update() last reported, for their answers

/** The resident under the pointer, or null. */
function villagerUnder(e) {
  if (!villagers) return null
  const rect = canvas.getBoundingClientRect()
  pointerNdc.set(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  )
  raycaster.setFromCamera(pointerNdc, camera)
  return villagers.pick(raycaster.ray)
}

/* ---------- the sky: click a planet to fly to it ---------- */
const skyTip = document.getElementById('sky-tip')
const skyTarget = new THREE.Sphere()
const skyHit = new THREE.Vector3()
let skyHot = null   // what is under the pointer: one of neighbours.bodies, or one of these two
// The station can be clicked like a planet; and from the station, so can the
// planet underfoot, which is not among the "neighbours".
const stationBody = { planet: STATION, size: STATION.reach, pivot: { position: new THREE.Vector3() } }
const homeBody = { planet: null, pivot: { position: new THREE.Vector3() } }

/**
 * The planet in the sky under the pointer, or null. A far-off planet is a
 * small thing to hit, so the target is a little bigger than it looks; but it
 * has to be sky that is clicked — a hill, tree or roof in the way does not count.
 */
function planetUnder(e) {
  if (!neighbours || transition || !planetRef || !propsRef) return null
  const rect = canvas.getBoundingClientRect()
  pointerNdc.set(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1,
  )
  raycaster.setFromCamera(pointerNdc, camera)
  let found = null, reach = Infinity
  const bodies = [...neighbours.bodies]
  if (docked) { homeBody.planet = homePlanet; bodies.push(homeBody) }
  else if (station) { stationBody.pivot.position.copy(stationAt).sub(homeAt); bodies.push(stationBody) }
  for (const body of bodies) {
    skyTarget.set(body.pivot.position, (body.size ?? PLANET_RADIUS) * 1.3)
    if (!raycaster.ray.intersectSphere(skyTarget, skyHit)) continue
    const d = skyHit.distanceTo(raycaster.ray.origin)
    if (d < reach) { reach = d; found = body }
  }
  if (!found || found === homeBody) return found   // nothing of its own can be in the way of the planet underfoot
  raycaster.far = reach
  const blocked = raycaster.intersectObjects([planetRef.mesh, propsRef.group], true).length > 0
  raycaster.far = Infinity
  return blocked ? null : found
}

function setSkyHot(body) {
  if (body === skyHot) return
  skyHot = body
  if (neighbours) neighbours.highlight(body ? body.planet.id : null)
  skyTip.style.display = body ? 'block' : 'none'
  if (body) skyTip.textContent = `飛往${body.planet.name} ▶`
}

/** Keep the label under the planet it names as the view moves. */
function placeSkyTip() {
  if (!skyHot) return
  skyHit.copy(skyHot.pivot.position).project(camera)
  const rect = canvas.getBoundingClientRect()
  const across = Math.atan((skyHot.size ?? PLANET_RADIUS) * 1.2 / camera.position.distanceTo(skyHot.pivot.position))
  const below = (across / THREE.MathUtils.degToRad(camera.fov / 2)) * (rect.height / 2)
  skyTip.style.left = `${rect.left + (skyHit.x * 0.5 + 0.5) * rect.width}px`
  skyTip.style.top = `${rect.top + (-skyHit.y * 0.5 + 0.5) * rect.height + below + 6}px`
}

const talkDistance = (resident) =>
  sphericalDistance(walker.pos, villagers.whereabouts(resident.index) ?? resident.door, planetRef.radius)

/** What a villager can know about: the jobs going, the stalls, the hour, where you stand. */
function talkContext() {
  return {
    offers: lastQuestState?.offers ?? [],
    carrying: lastQuestState?.carrying ?? [],
    shopkeepers,
    night: lighting.phaseName() === '夜晚',
    radius: planetRef.radius,
    from: { pos: walker.pos, up: walker.up, fwd: walker.fwd, right: walker.right },
  }
}

function clickVillager(e) {
  const resident = villagerUnder(e)
  if (!resident || !walker) return
  if (talkDistance(resident) > TALK_RANGE) {
    toast(`走近一點才能和${resident.title}說話`)
    return
  }
  closeShop()
  talkingTo = resident
  showTalk(talk.open(resident, talkContext()))
}

function showTalk(reply) {
  const keeper = talkingTo
  if (reply.action === 'wave') {
    walker.emote('cheer')
    villagers.cheer(keeper.index)
  }
  if (reply.action === 'shop') {
    if (shopNearby === keeper) { openShop(keeper); return }   // openShop ends the conversation
    reply = { ...reply, text: '到攤子前面來，我拿給你看。' }
  }
  document.getElementById('talk-name').textContent = reply.speaker
  document.getElementById('talk-text').textContent = reply.text
  document.getElementById('talk-topics').innerHTML = reply.topics
    .map((t) => `<button data-topic="${t.id}">${t.label}</button>`).join('')
  document.getElementById('talk').style.display = 'block'
  // The box takes the HUD's place for as long as the conversation lasts, so it
  // sits low enough to leave both speakers in view.
  document.getElementById('hud').style.display = 'none'
  if (reply.action === 'close') talkClosesAt = performance.now() + 900
}

let talkClosesAt = 0   // a goodbye lingers a moment before the box goes

function closeTalk() {
  talkingTo = null
  talkClosesAt = 0
  document.getElementById('talk').style.display = 'none'
  document.getElementById('hud').style.display = walkMode ? 'flex' : 'none'
}

document.getElementById('talk-close').addEventListener('click', closeTalk)
document.getElementById('talk-topics').addEventListener('click', (e) => {
  const id = e.target.closest('[data-topic]')?.dataset.topic
  if (!id || !talkingTo) return
  showTalk(talk.ask(talkingTo, id, talkContext()))
})

let jumpWasDown = false
let toastUntil = 0

function toast(text) {
  const el = document.getElementById('toast')
  el.textContent = text
  el.style.opacity = '1'
  toastUntil = performance.now() + 1600
}

let last = performance.now()
function tick(now) {
  const dt = Math.min((now - last) / 1000, 0.1)
  last = now

  if (transition) {
    runTransition(dt)
  } else if (walkMode && walker) {
    const move = axis('s', 'w') + axis('arrowdown', 'arrowup')
    const strafe = axis('a', 'd') + axis('arrowleft', 'arrowright')
    const jumpDown = keys.has(' ')
    const jumpPressed = jumpDown && !jumpWasDown
    jumpWasDown = jumpDown

    const info = walker.update(
      dt,
      THREE.MathUtils.clamp(move, -1, 1),
      0,   // the view is steered by the mouse, not by keys
      jumpPressed,
      THREE.MathUtils.clamp(strafe, -1, 1),
    )
    followCamera(info, dt)

    document.getElementById('walk-state').textContent =
      info.inWater ? '涉水中'
        : !info.grounded ? '空中'
          : info.blocked ? '坡度過陡' : info.stalled ? '被擋住' : '陸地'

    // The stall is open to anyone standing at its door.
    const shop = nearestShop()
    shopNearby = shop && shop.distance < SHOP_RADIUS ? shop.keeper : null
    if (shopOpen && !shopNearby) closeShop()
    const prompt = document.getElementById('shop-prompt')
    prompt.style.display = shopNearby && !shopOpen && !talkingTo ? 'block' : 'none'
    // Back beside the ship, C takes off; anywhere else it only says how far it is.
    shipAway = shipGap()
    document.getElementById('ship-prompt').style.display =
      ship && shipAt.parked && shipAway <= SHIP.board && !shopNearby && !shopOpen && !talkingTo ? 'block' : 'none'

    // A conversation ends when you step away, or a moment after the goodbye.
    if (talkingTo && (talkDistance(talkingTo) > TALK_LEAVE || (talkClosesAt && now > talkClosesAt))) closeTalk()
    if (shopNearby) document.getElementById('shop-prompt-name').textContent = shopNearby.title

    if (quests) {
      const q = quests.update(dt, walker.pos, info.up, info.fwd, info.right, {
        grounded: info.grounded,
        profile: info.profile,
        capacity: info.profile === 'drive' ? effects.cartCapacity : effects.walkCapacity,
        cushion: effects.cushion,
      })
      lastQuestState = q
      const load = q.carrying
      // With several jobs aboard the clock shows whichever is closest to expiring.
      const urgent = load.filter((j) => j.remaining !== null).sort((x, y) => x.remaining - y.remaining)[0]
      document.getElementById('q-stage').textContent =
        load.length ? `送給${q.targetTitle}` : q.targetTitle ? `找${q.targetTitle}接單` : '沒有可接的單'
      document.getElementById('q-dist').textContent = `${q.distance.toFixed(1)} m`
      document.getElementById('q-time').textContent =
        !load.length ? '—' : urgent ? `剩 ${urgent.remaining.toFixed(1)}s` : `${load[0].elapsed.toFixed(1)}s`
      document.getElementById('q-load').textContent = `${load.length}/${q.capacity}`
      // Bearing is 0 = ahead, positive = right. CSS rotation matches directly.
      document.getElementById('q-arrow').style.transform =
        `rotate(${(q.bearing * 180) / Math.PI}deg)`

      const ev = q.events
      if (ev.picked) {
        const k = KINDS[ev.picked.kind].tag
        toast(`接單：${ev.picked.title}${k ? `（${k}）` : ''}`)
        walker.emote('pickup')
      }
      if (ev.needCart) toast(`${GOODS[ev.needCart.goods].name}太重了 — 按 V 推手推車來載`)
      // A pile taken or a flag planted changes what is in the way.
      if (ev.picked || ev.delivered.length || ev.failed.length) refreshColliders()

      // Radar: everyone's door, the stalls, the piles, and where you are headed.
      const marks = []
      const mark = (kind, dir) => marks.push({
        kind,
        bearing: bearingTo(dir, info.up, info.fwd, info.right),
        distance: sphericalDistance(walker.pos, dir, planetRef.radius),
      })
      for (const r of residentsRef) mark('person', villagers?.whereabouts(r.index) ?? r.door)
      for (const s of shopkeepers) mark('shop', s.door)
      if (ship && shipAt.parked) mark('ship', shipAt.dir)
      for (const o of q.offers) mark('offer', o.giver.depot)
      for (const j of load) mark('drop', j.receiver.door)
      radar.draw({ marks, facing: walker.facing })

      if (ev.full) {
        toast(info.profile !== 'drive'
          ? '手上拿不下了 — 先送掉，或按 V 推手推車多載幾件'
          : `車斗滿了（${load.length}/${q.capacity}）— 先送掉一些`)
      }
      if (ev.cushioned) toast('襯墊擋下了這次震動')
      for (const f of ev.failed) toast(FAIL_TEXT[f.reason])
      for (const r of ev.delivered) {
        toast(`${r.grade} 級 · ${r.time.toFixed(1)}s · +${r.reward} 金幣`)
        walker.emote('cheer')
        if (villagers) villagers.cheer(r.receiver.index)
        sessionDelivered++
        if (noteDelivery(progress, homePlanet.id, r) && progress.records[homePlanet.id].delivered > 1) {
          toast(`${homePlanet.name}新紀錄：${r.grade} 級 · ${r.time.toFixed(1)}s`)
        }
        questHistory.unshift(r)
        if (questHistory.length > 10) questHistory.pop()
        renderQuestLog()
      }
      if (ev.delivered.length) saveProgress()
      if (ev.delivered.length && shopOpen) renderShop()

      // After the events, so a payment shows in the same frame it is earned.
      document.getElementById('q-coins').textContent = progress.coins

      // Rebuilding the list's HTML every frame would be wasteful; 5x a second
      // keeps the distances live, and any event refreshes it at once.
      panelClock -= dt
      if (panelClock <= 0 || ev.picked || ev.failed.length || ev.delivered.length) {
        renderQuestPanel(q)
        panelClock = 0.2
      }
      // The best run shown is this planet's, kept from one visit to the next.
      const best = progress.records[homePlanet.id]?.best
      document.getElementById('q-best-card').style.display = best ? 'flex' : 'none'
      if (best) {
        document.getElementById('q-best').textContent = `${best.grade} · ${best.time.toFixed(1)}s`
        document.getElementById('q-best-eff').textContent = `${(best.efficiency * 100).toFixed(0)}%`
      }
    }
  } else {
    if (params.spin && current) current.rotation.y += dt * 0.08
    controls.update()
  }

  updateShip(dt)

  if (toastUntil && now > toastUntil) {
    document.getElementById('toast').style.opacity = '0'
    toastUntil = 0
  }

  const sky = lighting.update(dt, params.daySpeed, observerUp())

  // The sky is centred on the viewer, wherever they have got to, and turns to
  // open space as the planets fall away.
  placeSkyTip()
  stars.position.copy(camera.position)
  skyDome.position.copy(camera.position)
  const space = spaceAround()
  if (space > 0) {
    skyDome.material.uniforms.uTop.value.lerp(SPACE_TOP, space)
    skyDome.material.uniforms.uHorizon.value.lerp(SPACE_HORIZON, space)
    stars.material.opacity = Math.max(stars.material.opacity, space)
  }
  const phaseEl = document.getElementById('phase-val')
  if (phaseEl) phaseEl.textContent = lighting.phaseName()

  const day = THREE.MathUtils.clamp((sky.elevation + 0.25) / 0.8, 0, 1)
  const lit = LANTERN[effects.lantern]
  lantern.intensity = lit ? lit.intensity * (1 - day) : 0
  if (lit) lantern.distance = lit.distance
  if (ocean) ocean.update(dt, day)
  if (clouds) clouds.update(dt)
  if (propsRef?.smoke) propsRef.smoke.update(dt)
  if (villagers && walker) villagers.update(dt, walker.pos, villagerObstacles, talkingTo?.index ?? null)
  if (dragon) dragon.update(dt)
  if (station) station.update(dt)
  if (neighbours) neighbours.update(dt, sky.sunDir, day * (1 - space))

  resize()
  lighting.composer.render()
  requestAnimationFrame(tick)
}

// The world is dressed with loaded art, so the first planet waits for it.
document.getElementById('stats').textContent = '載入美術素材中…'
loadWorldAssets()
  .then((assets) => {
    for (const g of Object.values(assets.geo)) g.userData.shared = true
    assets.material.userData.shared = true
    assets.cloudMaterial.userData.shared = true
    worldAssets = assets
    rocks = createRocks({ assets, rocks: scatterRocks({ planets: PLANETS }) })
    drift = createDrift({ assets })
    spaceGroup.add(rocks.group, drift.group)
    // Back on the planet that was chosen last time, if there was one.
    let saved = null
    try { saved = localStorage.getItem(PLANET_KEY) } catch { /* private mode */ }
    choosePlanet(saved)
    renderQuestLog()   // the running total from earlier visits
    requestAnimationFrame(tick)
    // The village's people arrive a moment later; the planet is usable meanwhile.
    loadVillagerSources()
      .then((sources) => { villagerSources = sources; spawnVillagers() })
      .catch((err) => console.error('villagers failed to load', err))
    loadCreatures()
  })
  .catch((err) => {
    console.error('world assets failed to load', err)
    document.getElementById('stats').textContent = '美術素材載入失敗 — 請確認 public/world/ 內的檔案'
  })
