import * as THREE from 'three'
import { createNoise3D } from 'simplex-noise'
import { toonMaterial } from './toon.js'

/** Seeded PRNG so the same seed always rebuilds the same planet. */
export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * The palette is the whole trick. Five committed colours beat any amount of
 * polygon detail — swap these and the planet reads as a different world.
 */
export const PALETTES = {
  // Every colour here was SAMPLED from the KayKit palette texture at the UVs
  // its own models use, so the procedural ground and the artist-made props
  // standing on it are literally the same paints:
  //   grass  = top face of hex_grass        water = hex_water top / sides
  //   forest = hex_grass side (darker)      rock  = mountain_A_grass
  //   sand   = sack / tent canvas           snow  = cloud highlights
  medieval: {
    deep: '#1f3b85', shallow: '#2583c1', sand: '#e4c092',
    grass: '#c0c537', forest: '#9a9f1c', rock: '#70797e', snow: '#e8eced',
    desert: '#d3a26f', tundra: '#a8b6bc',
    trunk: '#8e4d3a', leaf: '#007d52', leafAlt: '#00a95d', sky: '#0b1020',
    tint: '#ffffff',
  },
  // The alternates recolour the ground only; `tint` is multiplied into the
  // props so they shift along with it instead of clashing.
  verdant: {
    deep: '#1b4a6b', shallow: '#2d7da8', sand: '#d9c08c',
    grass: '#5a9e45', forest: '#3d7a3a', rock: '#7a6f63', snow: '#eef2f0',
    desert: '#cbab63', tundra: '#8d9a8b',
    trunk: '#5a4632', leaf: '#4a8c3f', leafAlt: '#6fae4a', sky: '#0b1020',
    tint: '#e6f2dc',
  },
  autumn: {
    deep: '#2a3b52', shallow: '#4a6b85', sand: '#d8bd90',
    grass: '#a87b3c', forest: '#8a4f2a', rock: '#6f6256', snow: '#f0ece2',
    desert: '#c9a055', tundra: '#9a8f78',
    trunk: '#4e3a28', leaf: '#c4612a', leafAlt: '#e08a35', sky: '#120d0a',
    tint: '#ffc98f',
  },
  alien: {
    deep: '#2b1b4a', shallow: '#5a3d9e', sand: '#c9a0dc',
    grass: '#7d5ba6', forest: '#9b5de5', rock: '#4a4458', snow: '#e8e0f5',
    desert: '#b98fcf', tundra: '#7e7496',
    trunk: '#3d2b4e', leaf: '#00c2a8', leafAlt: '#45e0c4', sky: '#0a0612',
    tint: '#d2b0ff',
  },
  arctic: {
    deep: '#16384f', shallow: '#3f7f9e', sand: '#cfd8db',
    grass: '#9fb3b8', forest: '#6e8c94', rock: '#5e6a6e', snow: '#ffffff',
    desert: '#bcc6c4', tundra: '#a9b7b8',
    trunk: '#4a4a4a', leaf: '#8fb0b5', leafAlt: '#a9c6c9', sky: '#060d14',
    tint: '#d5ecff',
  },
}

/**
 * Which biome sits at a point. Elevation wins at the extremes (nothing grows
 * on a snowcap), climate decides the middle. `lat` is 0 at the equator and 1
 * at the poles; `humid` is an independent noise field, so deserts and forests
 * form bands rather than rings.
 */
export function classifyBiome(land, lat, humid) {
  if (land < 0) return 'water'
  if (land > 0.80) return 'snow'
  if (land > 0.58) return 'rock'
  if (land < 0.05) return 'sand'
  if (lat > 0.72) return 'tundra'
  if (humid < 0.33) return 'desert'
  if (humid > 0.62) return 'forest'
  return 'grass'
}

/**
 * What stands in each biome, and how densely relative to the slider.
 * `treeA` is the share of tree_single_A among the trees there. The art pack
 * has no cactus or shrub, so dry and cold ground is dressed with stones.
 */
export const BIOME_FLORA = {
  water: null,
  sand: { kind: 'rock', density: 0.08 },
  desert: { kind: 'rock', density: 0.30 },
  grass: { kind: 'tree', density: 0.70, treeA: 0.30 },
  forest: { kind: 'tree', density: 1.35, treeA: 0.65 },
  tundra: { kind: 'rock', density: 0.40 },
  rock: { kind: 'rock', density: 0.30 },
  snow: null,
}

/** Fractal brownian motion — stacked noise octaves give ridges and plains. */
function makeFbm(noise3D, octaves, lacunarity, gain) {
  return (x, y, z) => {
    let amp = 1, freq = 1, sum = 0, norm = 0
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise3D(x * freq, y * freq, z * freq)
      norm += amp
      amp *= gain
      freq *= lacunarity
    }
    return sum / norm
  }
}

/**
 * Build a low-poly planet.
 *
 * Flat shading plus per-FACE colour (not per-vertex) is what produces the
 * faceted look: all three corners of a triangle get the same colour, so the
 * edges stay visible instead of blending away.
 */
export function createPlanet({
  radius = 10,
  detail = 5,
  seed = 1,
  amplitude = 1.6,
  seaLevel = 0.02,
  octaves = 5,
  palette = PALETTES.medieval,
  // The planet's own weather: `cold` brings the tundra down from the poles,
  // `wet` turns grassland to forest (and desert to grassland). Both shift the
  // inputs of classifyBiome, which itself stays the same for every planet.
  climate = { cold: 0, wet: 0 },
} = {}) {
  const cold = climate?.cold ?? 0, wet = climate?.wet ?? 0
  const rng = mulberry32(seed)
  const fbm = makeFbm(createNoise3D(rng), octaves, 2.0, 0.5)
  // A second, independent field for climate. Lower octaves so humidity forms
  // broad regions instead of speckle.
  const humidFbm = makeFbm(createNoise3D(rng), 3, 2.1, 0.55)
  const humidityAt = (dir) =>
    THREE.MathUtils.clamp(humidFbm(dir.x * 1.1 + 4.2, dir.y * 1.1 - 2.7, dir.z * 1.1 + 1.3) * 0.9 + 0.5, 0, 1)

  // PolyhedronGeometry is already non-indexed: every triangle owns its vertices,
  // which is exactly what per-face colouring needs.
  const geo = new THREE.IcosahedronGeometry(radius, detail)
  const pos = geo.attributes.position
  const count = pos.count

  const dir = new THREE.Vector3()
  const raw = new Float32Array(count)

  // 1a. Sample noise per vertex. Using the direction as the noise input means
  //     vertices sharing a position get identical values, so no cracks appear.
  let lo = Infinity, hi = -Infinity
  for (let i = 0; i < count; i++) {
    dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize()
    let h = fbm(dir.x * 1.6, dir.y * 1.6, dir.z * 1.6)
    h = Math.sign(h) * Math.pow(Math.abs(h), 1.25) // sharpen peaks, flatten plains
    raw[i] = h
    if (h < lo) lo = h
    if (h > hi) hi = h
  }

  // 1b. Normalise to 0..1 against the ACTUAL range this seed produced.
  //     Without this, fixed colour thresholds silently never fire: fbm averages
  //     its octaves, so raw values cluster near zero and "rock"/"snow" bands
  //     above 0.7 would be unreachable for every seed.
  const span = hi - lo || 1
  const heights = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const n = (raw[i] - lo) / span
    heights[i] = n
    dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize()
    const land = Math.max(n, seaLevel) - seaLevel
    const r = radius + land * amplitude
    pos.setXYZ(i, dir.x * r, dir.y * r, dir.z * r)
  }

  // 2. Colour per triangle using its mean height.
  const C = Object.fromEntries(
    Object.entries(palette).map(([k, v]) => [k, new THREE.Color(v)]),
  )
  const colors = new Float32Array(count * 3)
  const faces = []

  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const centroid = new THREE.Vector3(), normal = new THREE.Vector3()
  const ab = new THREE.Vector3(), ac = new THREE.Vector3()

  // `land` is height expressed as 0..1 *above sea level*, so the bands below
  // keep their proportions no matter where the sea sits.
  const landOf = (h) => (h <= seaLevel ? -1 : (h - seaLevel) / (1 - seaLevel || 1))

  const faceDir = new THREE.Vector3()

  for (let f = 0; f < count; f += 3) {
    const h = (heights[f] + heights[f + 1] + heights[f + 2]) / 3
    const land = landOf(h)

    faceDir.set(
      pos.getX(f) + pos.getX(f + 1) + pos.getX(f + 2),
      pos.getY(f) + pos.getY(f + 1) + pos.getY(f + 2),
      pos.getZ(f) + pos.getZ(f + 1) + pos.getZ(f + 2),
    ).normalize()

    const lat = Math.abs(faceDir.y) + cold
    const humid = humidityAt(faceDir) + wet
    const biome = classifyBiome(land, lat, humid)

    let col
    if (biome === 'water') col = h < seaLevel * 0.55 ? C.deep : C.shallow
    else if (biome === 'sand') col = C.sand
    else if (biome === 'desert') col = C.desert
    else if (biome === 'tundra') col = C.tundra
    else if (biome === 'grass') col = C.grass
    else if (biome === 'forest') col = C.forest
    else if (biome === 'rock') col = C.rock
    else col = C.snow

    for (let k = 0; k < 3; k++) {
      colors[(f + k) * 3 + 0] = col.r
      colors[(f + k) * 3 + 1] = col.g
      colors[(f + k) * 3 + 2] = col.b
    }

    // Remember land faces so props can be scattered on them later.
    if (land >= 0.04 && land < 0.82) {
      a.set(pos.getX(f), pos.getY(f), pos.getZ(f))
      b.set(pos.getX(f + 1), pos.getY(f + 1), pos.getZ(f + 1))
      c.set(pos.getX(f + 2), pos.getY(f + 2), pos.getZ(f + 2))
      centroid.copy(a).add(b).add(c).divideScalar(3)
      ab.subVectors(b, a); ac.subVectors(c, a)
      normal.crossVectors(ab, ac).normalize()
      const area = ab.cross(ac).length() * 0.5
      faces.push({
        position: centroid.clone(),
        normal: normal.clone(),
        land,
        area,
        biome,
      })
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geo.computeVertexNormals()

  // Toon steps + per-face colours: the facets survive because the non-indexed
  // geometry already carries flat normals.
  const mesh = new THREE.Mesh(geo, toonMaterial({ vertexColors: true }))
  mesh.castShadow = true
  mesh.receiveShadow = true

  /**
   * Surface radius for any direction — the same noise the mesh was built from,
   * so a walker stays glued to the ground without raycasting a single triangle.
   * `dir` must be normalised.
   */
  function surfaceRadius(dir) {
    let h = fbm(dir.x * 1.6, dir.y * 1.6, dir.z * 1.6)
    h = Math.sign(h) * Math.pow(Math.abs(h), 1.25)
    const n = (h - lo) / span
    const land = Math.max(n, seaLevel) - seaLevel
    return radius + land * amplitude
  }

  /** Normalised height 0..1; <= seaLevel means water. */
  function heightAt(dir) {
    let h = fbm(dir.x * 1.6, dir.y * 1.6, dir.z * 1.6)
    h = Math.sign(h) * Math.pow(Math.abs(h), 1.25)
    return (h - lo) / span
  }

  return {
    mesh, faces, rng, radius, palette, surfaceRadius, heightAt, seaLevel,
    humidityAt,
    biomeAt(dir) {
      const n = heightAt(dir)
      return classifyBiome(
        n <= seaLevel ? -1 : (n - seaLevel) / (1 - seaLevel || 1),
        Math.abs(dir.y) + cold,
        humidityAt(dir) + wet,
      )
    },
  }
}
