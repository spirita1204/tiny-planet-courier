/**
 * A round radar in the corner of the screen: the courier in the middle, the
 * view's forward at the top. On a sphere there is no north to draw a map
 * against, so everything is placed by bearing and arc distance from where you
 * stand — the same two numbers the delivery arrow already uses.
 *
 * Things further away than the radar's range sit on the rim, which makes the
 * edge of the disc work as a compass.
 */

const COLORS = {
  offer: '#ffd166',   // a goods pile to pick up — same yellow as its flag
  drop: '#6fe3a8',    // a house you owe a delivery to — same green as its flag
  shop: '#ffffff',
  ship: '#7fd4ff',    // where the ship stands: the way off this planet
  person: 'rgba(232, 236, 244, 0.38)',
}

/**
 * Where a target lands on a disc of radius 1 (x right, y down, as on a canvas).
 * @param bearing   0 = dead ahead, +PI/2 = to the right
 */
export function radarPoint(bearing, distance, range) {
  const r = Math.min(1, distance / range)
  return { x: Math.sin(bearing) * r, y: -Math.cos(bearing) * r, beyond: distance > range }
}

/**
 * @param canvas  a square canvas; its CSS size is the size on screen
 * @param range   arc length, in world units, from the middle to the rim
 */
export function createRadar(canvas, { range = 16 } = {}) {
  const ctx = canvas.getContext('2d')
  let size = 0

  function fit() {
    const css = canvas.clientWidth || 104   // 0 while the HUD is hidden
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(css * dpr)) {
      canvas.width = canvas.height = Math.round(css * dpr)
    }
    size = canvas.width
  }

  /**
   * @param marks   [{ kind: 'offer' | 'drop' | 'shop' | 'ship' | 'person', bearing, distance }]
   * @param facing  which way the courier's body is turned, 0 = up the radar
   */
  function draw({ marks, facing = 0 }) {
    fit()
    const c = size / 2
    const u = size / 104        // drawing units, so it looks the same at any size
    const rim = c - 6 * u
    ctx.clearRect(0, 0, size, size)

    // The disc, a half-range ring, and a tick for "this is where W takes you".
    ctx.beginPath()
    ctx.arc(c, c, rim, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(8, 11, 18, 0.55)'
    ctx.fill()
    ctx.lineWidth = 1 * u
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)'
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(c, c, rim / 2, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(c, c - rim)
    ctx.lineTo(c, c - rim + 6 * u)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)'
    ctx.lineWidth = 1.5 * u
    ctx.stroke()

    // People first, so the things you are after are never hidden under them.
    const order = { person: 0, shop: 1, ship: 2, offer: 3, drop: 4 }
    const sorted = [...marks].sort((a, b) => order[a.kind] - order[b.kind])
    for (const m of sorted) {
      const p = radarPoint(m.bearing, m.distance, range)
      if (p.beyond && m.kind === 'person') continue
      const x = c + p.x * rim
      const y = c + p.y * rim
      ctx.fillStyle = COLORS[m.kind]
      ctx.beginPath()
      if (m.kind === 'shop') {
        const s = (p.beyond ? 3.2 : 4.4) * u
        ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y)
        ctx.closePath()
      } else if (m.kind === 'ship') {
        const s = (p.beyond ? 3.6 : 4.8) * u
        ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.9, y + s * 0.8); ctx.lineTo(x - s * 0.9, y + s * 0.8)
        ctx.closePath()
      } else {
        const r = m.kind === 'person' ? 1.8 : p.beyond ? 3 : 4.2
        ctx.arc(x, y, r * u, 0, Math.PI * 2)
      }
      ctx.fill()
      if (m.kind !== 'person') {
        // A dark edge keeps the mark readable over anything else on the disc.
        ctx.lineWidth = 1.2 * u
        ctx.strokeStyle = 'rgba(8, 11, 18, 0.9)'
        ctx.stroke()
      }
    }

    // The courier: an arrowhead turned the way their body faces.
    ctx.save()
    ctx.translate(c, c)
    ctx.rotate(facing)
    ctx.beginPath()
    ctx.moveTo(0, -7 * u)
    ctx.lineTo(5 * u, 6 * u)
    ctx.lineTo(0, 3 * u)
    ctx.lineTo(-5 * u, 6 * u)
    ctx.closePath()
    ctx.fillStyle = '#e8ecf4'
    ctx.fill()
    ctx.lineWidth = 1.2 * u
    ctx.strokeStyle = 'rgba(8, 11, 18, 0.9)'
    ctx.stroke()
    ctx.restore()
  }

  return { draw, range }
}
