import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/**
 * Light is where most of the "quality" in a low-poly scene actually lives.
 *
 * The sun orbits the planet, and its ELEVATION (not a clock) drives everything:
 * colour temperature, intensity, sky tint, star opacity. One scalar, -1..1,
 * keeps dawn, noon, dusk and night automatically consistent with each other.
 */

/** Colour ramp keyed on sun elevation. */
const SKY_STOPS = [
  // Night is lit by `fill` standing in for the moon — the sun light is on the
  // far side and contributes nothing. Measured flat black at [0,0,0] before
  // these were raised, which made half the cycle unplayable.
  // skyTop/skyHz drive the gradient dome: the horizon is where sunrise lives.
  { h: -1.00, sun: '#20305e', fill: '#8fb0ff', hemi: '#5a6ea8', ground: '#1e2038', sunI: 0.10, hemiI: 0.95, skyTop: '#04060d', skyHz: '#101830' },
  { h: -0.18, sun: '#45508a', fill: '#9dbaff', hemi: '#6475ab', ground: '#232436', sunI: 0.28, hemiI: 0.86, skyTop: '#0a0e22', skyHz: '#2a3160' },
  { h: 0.00, sun: '#ff8d52', fill: '#5a4a7a', hemi: '#7a6a95', ground: '#241d28', sunI: 1.25, hemiI: 0.50, skyTop: '#16204a', skyHz: '#e8743f' },
  { h: 0.18, sun: '#ffc07a', fill: '#8aa0d0', hemi: '#a8bce0', ground: '#3a3630', sunI: 2.05, hemiI: 0.58, skyTop: '#27416e', skyHz: '#f5b36a' },
  { h: 0.55, sun: '#fff4e0', fill: '#9fc5ff', hemi: '#bcd6ff', ground: '#3a3448', sunI: 2.60, hemiI: 0.62, skyTop: '#35639f', skyHz: '#93c4e0' },
  { h: 1.00, sun: '#ffffff', fill: '#a8caff', hemi: '#c8dcff', ground: '#3f3850', sunI: 2.75, hemiI: 0.64, skyTop: '#3f74b8', skyHz: '#aed6ea' },
]

function rampLookup(h) {
  let a = SKY_STOPS[0]
  let b = SKY_STOPS[SKY_STOPS.length - 1]
  for (let i = 0; i < SKY_STOPS.length - 1; i++) {
    if (h >= SKY_STOPS[i].h && h <= SKY_STOPS[i + 1].h) { a = SKY_STOPS[i]; b = SKY_STOPS[i + 1]; break }
  }
  const span = b.h - a.h || 1
  return { a, b, t: THREE.MathUtils.clamp((h - a.h) / span, 0, 1) }
}

export function createLighting({ scene, renderer, camera }) {
  const sun = new THREE.DirectionalLight(0xffffff, 2.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 90
  sun.shadow.camera.left = -20
  sun.shadow.camera.right = 20
  sun.shadow.camera.top = 20
  sun.shadow.camera.bottom = -20
  sun.shadow.bias = -0.0006
  scene.add(sun, sun.target)

  const fill = new THREE.DirectionalLight(0x9fc5ff, 0.6)
  scene.add(fill)

  const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x3a3448, 0.6)
  scene.add(hemi)

  /* ---------- post processing ---------- */
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0

  const composer = new EffectComposer(renderer)
  composer.addPass(new RenderPass(scene, camera))

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    0.42,  // strength — enough to make markers and snow glow, not a haze
    0.65,  // radius
    0.82,  // threshold: only genuinely bright pixels bloom
  )
  composer.addPass(bloom)
  composer.addPass(new OutputPass())

  /* ---------- day/night ---------- */
  const DIST = 40
  let timeOfDay = 0.26   // 0..1, 0.25 ≈ sunrise
  let paused = false

  const cSun = new THREE.Color()
  const cFill = new THREE.Color()
  const cHemiSky = new THREE.Color()
  const cHemiGround = new THREE.Color()
  const cA = new THREE.Color()
  const cB = new THREE.Color()

  // Tilt the orbit a little so the terminator sweeps across latitudes.
  const AXIS = new THREE.Vector3(0.22, 0, 1).normalize()
  const ORTH = new THREE.Vector3(0, 1, 0)

  const sunDir = new THREE.Vector3()
  const localUp = new THREE.Vector3(0, 1, 0)
  let elevation = 0

  /**
   * On a sphere "what time is it" is a LOCAL question. The observer's up vector
   * is their local vertical, so dot(sun, up) is literally their sun elevation.
   * Using the global sunDir.y instead is a flat-world shortcut, and it shows:
   * it reports "sunset" while the camera is staring at the unlit hemisphere.
   */
  function apply() {
    const ang = timeOfDay * Math.PI * 2
    sunDir.copy(AXIS).multiplyScalar(Math.cos(ang)).addScaledVector(ORTH, Math.sin(ang)).normalize()
    sun.position.copy(sunDir).multiplyScalar(DIST)
    sun.target.position.set(0, 0, 0)
    fill.position.copy(sunDir).multiplyScalar(-DIST).addScaledVector(ORTH, DIST * 0.3)

    const h = sunDir.dot(localUp)            // local elevation, -1..1
    elevation = h
    const { a, b, t } = rampLookup(h)

    cSun.set(a.sun).lerp(cB.set(b.sun), t)
    cFill.set(a.fill).lerp(cB.set(b.fill), t)
    cHemiSky.set(a.hemi).lerp(cB.set(b.hemi), t)
    cHemiGround.set(a.ground).lerp(cB.set(b.ground), t)

    sun.color.copy(cSun)
    sun.intensity = THREE.MathUtils.lerp(a.sunI, b.sunI, t)
    fill.color.copy(cFill)
    // Fill sits opposite the sun, so at night it IS the moon: strongest when
    // the sun is furthest below the horizon, fading to a soft bounce by day.
    const night = THREE.MathUtils.clamp(-h * 1.4 + 0.25, 0, 1)
    fill.intensity = THREE.MathUtils.lerp(0.30, 1.05, night)

    // Open the aperture after dark. ACES crushes shadows hard, and a sphere's
    // unlit hemisphere gets no key light at all — without this, the far side
    // measured [4,5,10], i.e. unplayable.
    renderer.toneMappingExposure = THREE.MathUtils.lerp(1.0, 1.75, night)
    hemi.color.copy(cHemiSky)
    hemi.groundColor.copy(cHemiGround)
    hemi.intensity = THREE.MathUtils.lerp(a.hemiI, b.hemiI, t)

    // The gradient dome rides the same ramp, so dawn tints the horizon first.
    if (skyRef) {
      skyRef.material.uniforms.uTop.value.set(a.skyTop).lerp(cB.set(b.skyTop), t)
      skyRef.material.uniforms.uHorizon.value.set(a.skyHz).lerp(cB.set(b.skyHz), t)
    }

    void cA
    return h
  }

  let starsRef = null
  let atmosphereRef = null
  let skyRef = null

  /**
   * @param observerUp  the viewer's local vertical — the walker's `up` on foot,
   *                    or the camera's own direction from the planet centre in
   *                    orbit mode. Omit to keep the previous one.
   */
  function update(dt, speed = 0.012, observerUp = null) {
    if (observerUp) localUp.copy(observerUp).normalize()
    if (!paused) timeOfDay = (timeOfDay + dt * speed) % 1
    const h = apply()

    // Stars fade in once the sun is below the horizon.
    if (starsRef) {
      starsRef.material.opacity = THREE.MathUtils.clamp(-h * 2.2 + 0.15, 0, 1)
      starsRef.material.transparent = true
    }
    // Atmosphere glow follows the sun so the lit limb reads brighter.
    if (atmosphereRef) {
      atmosphereRef.material.uniforms.uSun.value.copy(sunDir)
      atmosphereRef.material.uniforms.uDay.value = THREE.MathUtils.clamp((h + 0.25) / 0.8, 0, 1)
    }
    return { elevation: h, sunDir, timeOfDay }
  }

  function setSize(w, h) {
    composer.setSize(w, h)
    bloom.setSize(w, h)
  }

  return {
    composer, update, setSize, sun, sunDir,
    bindStars: (s) => { starsRef = s },
    bindAtmosphere: (a) => { atmosphereRef = a },
    bindSkyDome: (s) => { skyRef = s; apply() },
    get timeOfDay() { return timeOfDay },
    set timeOfDay(v) { timeOfDay = ((v % 1) + 1) % 1; apply() },
    get paused() { return paused },
    set paused(v) { paused = v },
    get elevation() { return elevation },
    phaseName() {
      const h = elevation
      if (h < -0.18) return '夜晚'
      if (h < 0.06) return timeOfDay < 0.5 ? '日出' : '日落'
      if (h < 0.35) return timeOfDay < 0.5 ? '清晨' : '黃昏'
      return '白天'
    },
  }
}
