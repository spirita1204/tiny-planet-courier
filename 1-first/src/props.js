import * as THREE from 'three'
import { mergeWithColors } from './geo.js'

/**
 * The only procedural prop left: a thin glowing pole that marks a quest target
 * from across the planet. It is a UI signal rather than a piece of scenery —
 * the scenery itself is artist-made (see world-assets.js).
 */
export function beaconGeometry(hex) {
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.4, 5)
  pole.translate(0, 1.2, 0)
  return mergeWithColors([{ geo: pole, color: new THREE.Color(hex) }])
}
