import * as THREE from 'three'
import { buildRig, playEmote, driveRig } from './character.js'
import { cylinderCollider } from './colliders.js'
import { createWanderer } from './wander.js'
import { mulberry32 } from './planet.js'

/**
 * The people of the village: one resident at each building's door, pottering
 * about the yard until the courier comes close enough to be worth a look.
 *
 * They are the same artist-made characters as the player, put through the same
 * buildRig(), so they share its scale, facing and outline handling.
 */

const NEAR = 5.5      // arc length within which a villager turns to look at you
const GREET = 3.6     // ...and within which they stop walking to do it
/** These keep to their post instead of wandering: a stall wants minding. */
const STAYS_PUT = new Set(['market'])
const LABEL_RANGE = 16
const ANIM_RANGE = 26 // beyond this a villager is not worth animating
const BODY = { radius: 0.28, height: 1.3 }   // a villager is solid: walk around them

function makeLabel(text) {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 80
  const ctx = canvas.getContext('2d')
  ctx.font = '600 34px "Microsoft JhengHei", "PingFang TC", system-ui, sans-serif'
  const w = Math.min(300, ctx.measureText(text).width + 44)
  const x = (canvas.width - w) / 2
  ctx.fillStyle = 'rgba(20, 24, 36, 0.82)'
  ctx.beginPath()
  ctx.roundRect(x, 12, w, 56, 28)
  ctx.fill()
  ctx.fillStyle = '#f4f6fb'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, 42)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
  sprite.scale.set(2.2, 0.55, 1)
  sprite.renderOrder = 5
  return { sprite, texture }
}

/**
 * @param residents  from village.js assignResidents()
 * @param sources    { [model]: { scene, animations } } — prepared character sources
 */
export function createVillagers({ planet, residents, sources }) {
  const group = new THREE.Group()
  const list = []
  const textures = []
  const colliders = []

  const up = new THREE.Vector3()
  const fwd = new THREE.Vector3()
  const right = new THREE.Vector3()
  const basisX = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  const target = new THREE.Quaternion()

  /** Orientation standing at `dir` and facing along `toward` (both unit vectors). */
  const facing = (dir, toward, out) => {
    up.copy(dir)
    fwd.copy(toward).addScaledVector(up, -toward.dot(up))
    if (fwd.lengthSq() < 1e-8) return false
    fwd.normalize()
    right.crossVectors(fwd, up).normalize()
    basisX.copy(right).negate()
    basis.makeBasis(basisX, up, fwd)
    out.setFromRotationMatrix(basis)
    return true
  }

  for (const r of residents) {
    const source = sources[r.model]
    if (!source) continue

    const rig = buildRig(source.scene, source.animations, { height: 1.2 })
    const node = new THREE.Group()
    node.add(rig.group)
    node.position.copy(r.door).multiplyScalar(planet.surfaceRadius(r.door))

    // They start with their back to the house, looking out, and from then on
    // keep facing whichever way they last walked.
    const wanderer = createWanderer({
      home: r.door, planet, rng: mulberry32(1000 + r.index * 7919),
    })
    wanderer.heading.copy(r.door).sub(r.dir)
    if (!facing(r.door, wanderer.heading, node.quaternion)) {
      node.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), r.door)
    }

    const label = makeLabel(r.title)
    label.sprite.position.y = 1.85
    label.sprite.visible = false
    node.add(label.sprite)
    textures.push(label.texture)

    if (rig.mixer) driveRig(rig, 0)
    const collider = cylinderCollider(node.position, r.door, BODY.radius, BODY.height)
    colliders.push(collider)
    group.add(node)
    list.push({
      resident: r, rig, node, label: label.sprite, collider,
      wanderer, roams: !STAYS_PUT.has(r.type),
    })
  }

  const byIndex = new Map(list.map((v) => [v.resident.index, v]))
  const localRay = new THREE.Ray()
  const toLocal = new THREE.Matrix4()
  const feet = new THREE.Vector3()
  const head = new THREE.Vector3()
  const onRay = new THREE.Vector3()

  return {
    group,
    colliders,
    count: list.length,

    /**
     * @param playerDir  unit vector of where the courier stands
     * @param obstacles  colliders the villagers walk round: scenery, goods, flags
     * @param talkingTo  index of the resident the courier is in conversation with
     */
    update(dt, playerDir, obstacles = [], talkingTo = null) {
      const k = 1 - Math.pow(0.004, dt)
      for (const v of list) {
        const at = v.wanderer.at
        const d = at.angleTo(playerDir) * planet.radius
        v.label.visible = d < LABEL_RANGE
        if (d > ANIM_RANGE && !v.rig.emote) continue

        // Stroll about — unless minding a stall, mid-cheer, or the courier has
        // come up close, which is worth stopping for.
        const hold = !v.roams || d < GREET || !!v.rig.emote || v.resident.index === talkingTo
        const walking = v.wanderer.step(dt, { obstacles, hold })
        if (walking) {
          v.node.position.copy(at).multiplyScalar(planet.surfaceRadius(at))
          // Their solid body goes where they go.
          v.collider.center.copy(v.node.position)
          v.collider.axis.copy(at)
        }

        // Walking: face the way you are going. Standing near the courier:
        // watch them. Otherwise stay as you were.
        const look = !walking && d < NEAR && d > 0.4 ? playerDir : v.wanderer.heading
        if (facing(at, look, target)) v.node.quaternion.slerp(target, walking ? 1 - Math.pow(0.0001, dt) : k)
        driveRig(v.rig, dt, { speed: walking ? 1 : 0, stroll: true })
      }
    },

    /**
     * Who is under the pointer? A villager counts as a standing line from feet
     * to head with some girth — steadier than testing an animated skinned mesh.
     *
     * @param ray  THREE.Ray in world space (from Raycaster.setFromCamera)
     * @returns the resident nearest the camera along the ray, or null
     */
    pick(ray, girth = 0.42) {
      group.updateWorldMatrix(true, false)
      localRay.copy(ray).applyMatrix4(toLocal.copy(group.matrixWorld).invert())
      let best = null, nearest = Infinity
      for (const v of list) {
        const at = v.wanderer.at
        feet.copy(v.node.position).addScaledVector(at, 0.1)
        head.copy(v.node.position).addScaledVector(at, BODY.height)
        if (localRay.distanceSqToSegment(feet, head, onRay) > girth * girth) continue
        const along = onRay.distanceTo(localRay.origin)
        if (along < nearest) { nearest = along; best = v.resident }
      }
      return best
    },

    /** Where a resident is standing right now (unit vector), or null. */
    whereabouts(residentIndex) {
      const v = byIndex.get(residentIndex)
      return v ? v.wanderer.at : null
    },

    /** The resident who just received a delivery celebrates. */
    cheer(residentIndex) {
      const v = byIndex.get(residentIndex)
      return v ? playEmote(v.rig, 'cheer') : false
    },

    dispose() { for (const t of textures) t.dispose() },
  }
}
