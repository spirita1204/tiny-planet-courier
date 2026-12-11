import * as THREE from 'three'

/** Minimal geometry merge that also bakes a flat colour per source geometry. */
export function mergeWithColors(parts) {
  let total = 0
  const nonIndexed = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo
    total += g.attributes.position.count
    return { g, color }
  })

  const position = new Float32Array(total * 3)
  const normal = new Float32Array(total * 3)
  const color = new Float32Array(total * 3)

  let offset = 0
  for (const { g, color: col } of nonIndexed) {
    g.computeVertexNormals()
    const p = g.attributes.position, n = g.attributes.normal
    for (let i = 0; i < p.count; i++) {
      const o = (offset + i) * 3
      position[o] = p.getX(i); position[o + 1] = p.getY(i); position[o + 2] = p.getZ(i)
      normal[o] = n.getX(i); normal[o + 1] = n.getY(i); normal[o + 2] = n.getZ(i)
      color[o] = col.r; color[o + 1] = col.g; color[o + 2] = col.b
    }
    offset += p.count
  }

  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.BufferAttribute(position, 3))
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  out.setAttribute('color', new THREE.BufferAttribute(color, 3))
  return out
}
