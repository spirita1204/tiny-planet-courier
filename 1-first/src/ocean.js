import * as THREE from 'three'

/**
 * Water and clouds.
 *
 * The ocean is just a sphere sitting at sea level. It needs no mask: terrain
 * above sea level is further from the centre, so land pokes through on its own.
 * That is the same "position is the up vector" property the walker relies on.
 */

export function createOcean({ radius, seaLevel, palette }) {
  const geo = new THREE.SphereGeometry(radius + 0.03, 96, 96)

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(palette.deep) },
      uShallow: { value: new THREE.Color(palette.shallow) },
      uDay: { value: 1 },
    },
    vertexShader: `
      uniform float uTime;
      varying vec3 vNormalV;
      varying float vWave;
      void main() {
        vec3 n = normalize(position);
        // Two crossed waves: cheap, and the interference reads as swell.
        float w = sin(position.x * 2.6 + uTime * 1.1) * 0.5
                + cos(position.z * 2.1 + uTime * 0.83) * 0.5;
        vWave = w;
        vec3 p = position + n * w * 0.035;
        vNormalV = normalize(normalMatrix * n);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform float uDay;
      varying vec3 vNormalV;
      varying float vWave;
      void main() {
        // Fresnel: steeper viewing angle at the limb reads as lighter water.
        float f = pow(1.0 - abs(dot(normalize(vNormalV), vec3(0.0, 0.0, 1.0))), 2.2);
        vec3 col = mix(uDeep, uShallow, clamp(f * 0.85 + vWave * 0.12 + 0.12, 0.0, 1.0));
        col *= mix(0.45, 1.0, uDay);
        gl_FragColor = vec4(col, 0.88);
      }`,
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.renderOrder = 1
  void seaLevel

  return {
    mesh,
    update(dt, day = 1) {
      mat.uniforms.uTime.value += dt
      mat.uniforms.uDay.value = day
    },
    dispose() { geo.dispose(); mat.dispose() },
  }
}

/* ---------------- clouds ---------------- */

/**
 * Clouds are the art pack's own cloud models, instanced. They ride well above
 * the tallest building so nothing pokes through one.
 */
export function createClouds({ radius, rng, assets, count = 22, height = 5.6 }) {
  const up = new THREE.Vector3(0, 1, 0)
  const dir = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const spin = new THREE.Quaternion()
  const scale = new THREE.Vector3()
  const matrix = new THREE.Matrix4()

  const group = new THREE.Group()
  const split = Math.round(count * 0.4)
  for (const [key, n] of [['cloudBig', split], ['cloudSmall', count - split]]) {
    const mesh = new THREE.InstancedMesh(assets.geo[key], assets.cloudMaterial, n)
    mesh.castShadow = true          // clouds drop shadows on the ground below
    mesh.receiveShadow = false
    for (let i = 0; i < n; i++) {
      // Uniform-ish on the sphere, biased away from the poles so the bands read.
      const u = rng() * 2 - 1
      const theta = rng() * Math.PI * 2
      const r = Math.sqrt(1 - u * u)
      dir.set(r * Math.cos(theta), u * 0.85, r * Math.sin(theta)).normalize()

      quat.setFromUnitVectors(up, dir)
      spin.setFromAxisAngle(up, rng() * Math.PI * 2)
      quat.multiply(spin)

      const s = 0.45 + rng() * 0.4
      scale.set(s, s, s)
      matrix.compose(dir.clone().multiplyScalar(radius + height + rng() * 1.8), quat, scale)
      mesh.setMatrixAt(i, matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    group.add(mesh)
  }

  return {
    group,
    update(dt) {
      // Whole cloud deck drifts; individual clouds keep their relation.
      group.rotation.y += dt * 0.014
    },
    // Geometry and material belong to the shared asset set — nothing to free.
    dispose() {},
  }
}
