import * as THREE from 'three'
import { createPlanet, PALETTES } from './planet.js'
import { skyFrom, PLANET_RADIUS } from './planets.js'

/**
 * The other planets, hanging in the sky of the one you are standing on.
 *
 * Each is the real thing at a coarser subdivision: the same generator, seed,
 * sea, climate and SIZE that build it when you land, standing where it really
 * is. So the continents you can make out from here are the ones you would
 * land on, and a flight across can swap the far-off version for the full one
 * without anything moving.
 *
 * They are lit by the same sun as everything else, which gives them phases
 * for free — a neighbour near the sun in the sky shows as a thin crescent.
 */

const DETAIL = 6          // 20 * 7^2 = 980 faces each
const SPIN = 0.03         // radians a second

/**
 * @param fromId          the planet being stood on
 * @param makeAtmosphere  (radius, colour) => the rim-glow shell main.js already makes
 * @param angles          { planetId: radians } — how far round each has already
 *                        turned, so a planet keeps its face when it changes
 *                        from the one underfoot to one in the sky, or back
 */
export function createNeighbours({ fromId, makeAtmosphere = null, angles = {} }) {
  const group = new THREE.Group()

  const bodies = skyFrom(fromId).map(({ planet, offset, distance, direction }) => {
    const palette = PALETTES[planet.palette]
    const body = createPlanet({
      radius: PLANET_RADIUS,
      detail: DETAIL,
      seed: planet.seed,
      amplitude: planet.amplitude,
      seaLevel: planet.seaLevel,
      palette,
      climate: planet.climate,
    })
    body.mesh.castShadow = false      // far outside the sun's shadow box anyway
    body.mesh.receiveShadow = false
    body.mesh.material.transparent = true   // so daylight can wash them out
    body.mesh.rotation.y = angles[planet.id] ?? 0

    const pivot = new THREE.Group()
    pivot.position.fromArray(offset)
    pivot.add(body.mesh)

    const air = makeAtmosphere ? makeAtmosphere(PLANET_RADIUS, palette.shallow) : null
    if (air) pivot.add(air)

    group.add(pivot)
    return { planet, pivot, mesh: body.mesh, air, direction, distance }
  })

  let hot = null   // id of the one being pointed at

  return {
    group,
    bodies,
    /** Make one stand out — the planet under the pointer — or none (null). */
    highlight(id) { hot = id },
    /**
     * @param sunDir  where the sun is, so each rim glows on its lit side
     * @param haze    0 out in space or at night … 1 under a bright noon sky
     */
    update(dt, sunDir = null, haze = 0) {
      for (const b of bodies) {
        b.mesh.rotation.y += dt * SPIN
        // Under a bright sky a far-off world pales into it, the way the moon
        // does; after dark, or seen from space, it stands out sharp.
        const lit = b.planet.id === hot
        b.mesh.material.opacity = lit ? 1 : THREE.MathUtils.lerp(1, 0.6, haze)
        if (b.air) {
          if (sunDir) b.air.material.uniforms.uSun.value.copy(sunDir)
          b.air.material.uniforms.uDay.value = (lit ? 2.2 : 1) * THREE.MathUtils.lerp(1, 0.5, haze)
        }
      }
    },
    /** How far round each has turned, to hand to the next createNeighbours(). */
    angles() {
      return Object.fromEntries(bodies.map((b) => [b.planet.id, b.mesh.rotation.y]))
    },
    dispose() {
      for (const b of bodies) {
        b.mesh.geometry.dispose()
        b.mesh.material.dispose()
        if (b.air) { b.air.geometry.dispose(); b.air.material.dispose() }
      }
    },
  }
}
