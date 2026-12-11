import * as THREE from 'three'

/**
 * The two ingredients of the storybook look:
 *
 * 1. Stepped (cel) lighting — a 3-band gradient map quantises the light so
 *    every surface reads as "lit / mid / shade" instead of a smooth ramp.
 * 2. Inverted-hull outlines — a back-facing copy of the mesh, pushed out
 *    along its normals, draws a contour line around the silhouette.
 *
 * Style is a vocabulary, not an asset: these two shader tricks plus a warm
 * palette are what "cartoon planet" games share. Nothing here is copied.
 */

let gradientMap = null

function getGradientMap() {
  if (gradientMap) return gradientMap
  // Three light bands. The dark band is deliberately not black — shadows in
  // storybook rendering stay colourful.
  const data = new Uint8Array([96, 168, 255])
  gradientMap = new THREE.DataTexture(data, 3, 1, THREE.RedFormat)
  gradientMap.minFilter = THREE.NearestFilter
  gradientMap.magFilter = THREE.NearestFilter
  gradientMap.generateMipmaps = false
  gradientMap.needsUpdate = true
  return gradientMap
}

/** Shared toon material factory. Flat facets survive via geometry normals. */
export function toonMaterial(opts = {}) {
  return new THREE.MeshToonMaterial({ gradientMap: getGradientMap(), ...opts })
}

export const OUTLINE_COLOR = 0x241812   // warm near-black, not pure black

/** The back-face hull material. Exported for skinned meshes, which need their own hull type. */
export function outlineMaterial(thickness, color = OUTLINE_COLOR) {
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutline = { value: thickness }
    // Use the raw `normal` attribute: MeshBasicMaterial is unlit, so the
    // objectNormal variable the lit materials define never exists here.
    // The push is scaled by view distance (reference 10 units) so the line
    // keeps a roughly constant screen width instead of thinning to nothing
    // on the far side of the planet. Clamped so close-ups don't balloon.
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'uniform float uOutline;\nvoid main() {')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	{
		vec4 _oPos = vec4( position, 1.0 );
		#ifdef USE_INSTANCING
			_oPos = instanceMatrix * _oPos;
		#endif
		float _oDist = length( ( modelViewMatrix * _oPos ).xyz );
		transformed += normal * uOutline * clamp( _oDist / 10.0, 0.6, 4.0 );
	}`)
  }
  return mat
}

/**
 * Contour a regular mesh. The hull is added as a child so it follows every
 * pivot rotation (swinging legs, rolling wheels) for free.
 */
export function addHullOutline(mesh, thickness = 0.02, color = OUTLINE_COLOR) {
  const hull = new THREE.Mesh(mesh.geometry, outlineMaterial(thickness, color))
  hull.castShadow = false
  hull.receiveShadow = false
  mesh.add(hull)
  return hull
}

/**
 * Contour an InstancedMesh. The hull shares the SAME instanceMatrix buffer,
 * so instances outlined once stay outlined wherever they are placed.
 */
export function addInstancedOutline(inst, thickness = 0.02, color = OUTLINE_COLOR) {
  const hull = new THREE.InstancedMesh(inst.geometry, outlineMaterial(thickness, color), inst.count)
  hull.instanceMatrix = inst.instanceMatrix
  hull.castShadow = false
  hull.receiveShadow = false
  return hull
}
