import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { toonMaterial } from './toon.js'

/**
 * Environment art: KayKit Medieval Hexagon Pack by Kay Lousberg (CC0),
 * see public/world/KayKit-Hexagon-LICENSE.txt.
 *
 * Every model in the pack is painted from ONE shared palette texture. That is
 * what makes the world read as a single style, and it lets every prop share a
 * single material here.
 *
 * The pack is authored at strategy-map scale (a tree is taller than a house),
 * so each category gets its own factor to suit a third-person walker who is
 * 1.25 units tall: buildings tower over them, trees sit in between.
 */
const BUILDING = 2.6
const TREE = 1.8
const ROCK = 2.2
const PROP = 3.2

const MODELS = {
  treeA: ['tree_single_A', TREE],
  treeB: ['tree_single_B', TREE],
  rockA: ['rock_single_A', ROCK],
  rockB: ['rock_single_B', ROCK],
  rockC: ['rock_single_C', ROCK],
  rockD: ['rock_single_D', ROCK],
  rockE: ['rock_single_E', ROCK],

  homeA_blue: ['building_home_A_blue', BUILDING],
  homeB_blue: ['building_home_B_blue', BUILDING],
  homeA_red: ['building_home_A_red', BUILDING],
  homeB_red: ['building_home_B_red', BUILDING],
  homeA_green: ['building_home_A_green', BUILDING],
  homeB_green: ['building_home_B_green', BUILDING],
  homeA_yellow: ['building_home_A_yellow', BUILDING],
  tavern: ['building_tavern_blue', BUILDING],
  windmill: ['building_windmill_blue', BUILDING],
  market: ['building_market_yellow', BUILDING],
  church: ['building_church_blue', BUILDING],
  well: ['building_well_blue', BUILDING * 0.7],

  crateBig: ['crate_A_big', PROP],
  crateSmall: ['crate_A_small', PROP],
  barrel: ['barrel', PROP],
  sack: ['sack', PROP],
  pallet: ['pallet', PROP],
  flagYellow: ['flag_yellow', 5.0],
  flagGreen: ['flag_green', 5.0],
  // Sized against the 1.25-unit courier who pushes it, not the scenery.
  wheelbarrow: ['wheelbarrow', 2.4],

  cloudBig: ['cloud_big', 0.9],
  cloudSmall: ['cloud_small', 0.9],
}

/** Buildings that plausibly have a fire lit inside. */
export const SMOKY = new Set([
  'homeA_blue', 'homeB_blue', 'homeA_red', 'homeB_red',
  'homeA_green', 'homeB_green', 'homeA_yellow', 'tavern',
])

/**
 * Load every model once and bake it down to one world-scaled geometry each.
 * Multi-part models (the windmill's sails are a separate node) are merged with
 * their node transforms applied, so anything can be instanced directly.
 */
export async function loadWorldAssets(base = '/world/') {
  const loader = new GLTFLoader()
  const geo = {}
  let map = null

  await Promise.all(Object.entries(MODELS).map(async ([key, [file, scale]]) => {
    const gltf = await loader.loadAsync(`${base}${file}.gltf`)
    gltf.scene.updateMatrixWorld(true)

    const parts = []
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      const g = o.geometry.clone().applyMatrix4(o.matrixWorld)
      for (const name of Object.keys(g.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name)
      }
      parts.push(g)

      // Keep exactly one copy of the shared palette texture; free the rest.
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m.map) { if (!map) map = m.map; else if (m.map !== map) m.map.dispose() }
        m.dispose()
      }
      o.geometry.dispose()
    })

    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false)
    merged.scale(scale, scale, scale)
    merged.computeBoundingBox()
    geo[key] = merged
  }))

  // The texture is flat colour swatches: filtering or mipmaps would bleed
  // neighbouring swatches into each other at a distance.
  map.magFilter = THREE.NearestFilter
  map.minFilter = THREE.NearestFilter
  map.generateMipmaps = false
  map.needsUpdate = true

  const material = toonMaterial({ map })
  const cloudMaterial = toonMaterial({ map, transparent: true, opacity: 0.9 })

  return {
    geo,
    material,
    cloudMaterial,
    /** Multiply every prop by a palette tint so alternate palettes stay coherent. */
    setTint(hex = '#ffffff') {
      material.color.set(hex)
      cloudMaterial.color.set(hex)
    },
  }
}

/**
 * Where smoke should leave a building: the centroid of its very highest
 * vertices — the chimney when there is one, the roof ridge otherwise.
 */
export function topPoint(geometry) {
  const p = geometry.attributes.position
  const box = geometry.boundingBox || (geometry.computeBoundingBox(), geometry.boundingBox)
  const cut = box.min.y + (box.max.y - box.min.y) * 0.94
  let x = 0, z = 0, n = 0
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) >= cut) { x += p.getX(i); z += p.getZ(i); n++ }
  }
  return new THREE.Vector3(n ? x / n : 0, box.max.y, n ? z / n : 0)
}
