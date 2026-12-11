/**
 * The planets a courier can land on, and where each hangs in the others' sky.
 *
 * Pure data and arithmetic — no rendering — so it can be tested headless.
 *
 * A planet is not a new set of art: it is the same generator and the same
 * artist-made props, given a different seed, sea, climate and a few rules of
 * its own (how hard things fall, how long a day is, what a delivery pays).
 *
 *   palette      one of PALETTES in planet.js
 *   seed…trees   what the sliders in the panel set
 *   climate      cold pushes the tundra down from the poles; wet turns
 *                grassland into forest and desert into grassland
 *   gravity      1 is the ordinary pull; 0.5 doubles the height of a jump
 *   daySpeed     share of a full day that passes each second
 *   pay          multiplies every delivery's reward
 *   dragon       whether one circles overhead
 *   at           where it sits in space, in the same units the planets are
 *                built in. Every planet is PLANET_RADIUS across wherever it is
 *                seen from, so flying to one is a camera move and nothing else.
 */
export const PLANET_RADIUS = 10
export const PLANETS = [
  {
    id: 'meadow',
    name: '綠野星',
    tagline: '草原和緩丘，最好上手的一顆',
    traits: ['標準重力', '報酬 ×1.0', '有龍盤旋'],
    palette: 'medieval', seed: 7, amplitude: 1.6, seaLevel: 0.42, treeDensity: 0.22,
    climate: { cold: 0, wet: 0 },
    gravity: 1, daySpeed: 0.012, pay: 1, dragon: true,
    at: [0, 0, 0],
  },
  {
    id: 'isles',
    name: '群島星',
    tagline: '海比陸地多，村子散在一座座小島上',
    traits: ['涉水跨島', '路線繞遠', '報酬 ×1.2'],
    palette: 'verdant', seed: 2024, amplitude: 1.3, seaLevel: 0.58, treeDensity: 0.26,
    climate: { cold: 0, wet: 0.15 },
    gravity: 1, daySpeed: 0.012, pay: 1.2, dragon: false,
    at: [90, 22, -30],
  },
  {
    id: 'autumn',
    name: '秋林星',
    tagline: '整顆星球鋪滿紅葉林，日子過得很慢',
    traits: ['密林擋車馬', '日夜較慢', '報酬 ×1.1'],
    palette: 'autumn', seed: 311, amplitude: 1.2, seaLevel: 0.36, treeDensity: 0.34,
    climate: { cold: 0, wet: 0.2 },
    gravity: 1, daySpeed: 0.009, pay: 1.1, dragon: false,
    at: [-68, -30, -68],
  },
  {
    id: 'amethyst',
    name: '紫晶星',
    tagline: '高山深谷，重力只有一半',
    traits: ['低重力跳得高', '陡坡多', '日夜很快', '報酬 ×1.4', '有龍盤旋'],
    palette: 'alien', seed: 58, amplitude: 2.8, seaLevel: 0.3, treeDensity: 0.16,
    climate: { cold: -0.1, wet: -0.05 },
    gravity: 0.5, daySpeed: 0.03, pay: 1.4, dragon: true,
    at: [22, 68, 82],
  },
  {
    id: 'frost',
    name: '霜原星',
    tagline: '兩極是大片凍原，村莊都擠在赤道暖帶',
    traits: ['凍原少樹', '長夜（提燈有用）', '報酬 ×1.3'],
    palette: 'arctic', seed: 905, amplitude: 2.0, seaLevel: 0.34, treeDensity: 0.14,
    climate: { cold: 0.3, wet: 0 },
    gravity: 1, daySpeed: 0.006, pay: 1.3, dragon: false,
    at: [-60, 40, 120],
  },
]

export const DEFAULT_PLANET = PLANETS[0].id

export const planetById = (id) => PLANETS.find((p) => p.id === id) ?? PLANETS[0]

/**
 * The other planets as seen from one of them: where each really is, relative
 * to this one. Nothing is squeezed or resized, so the skies agree with each
 * other — if A sees B to its north, B sees A exactly to its south, as far away
 * — and a flight from one to the other passes through the space drawn here.
 *
 * @returns [{ planet, offset: [x, y, z], distance, direction: [x, y, z] (unit) }]
 */
export function skyFrom(fromId) {
  const from = planetById(fromId)
  return PLANETS.filter((p) => p.id !== from.id).map((planet) => {
    const offset = planet.at.map((c, i) => c - from.at[i])
    const distance = Math.hypot(...offset)
    return { planet, offset, distance, direction: offset.map((c) => c / distance) }
  })
}

/** The widest gap between any two planets: the stars have to lie beyond it. */
export function widestGap() {
  let widest = 0
  for (const a of PLANETS) for (const b of PLANETS) {
    widest = Math.max(widest, Math.hypot(...a.at.map((c, i) => c - b.at[i])))
  }
  return widest
}
