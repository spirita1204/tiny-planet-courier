/**
 * Who lives where. Pure data — no rendering — so the delivery rules built on
 * it can be tested headless.
 *
 * `model` names a KayKit Adventurers character (public/characters/<model>.glb).
 * `gives` / `wants` are goods ids from quests.js: a miller hands out flour, a
 * tavern keeper wants it.
 */
export const ROLES = {
  tavern: { title: '酒館老闆', model: 'Barbarian', gives: ['ale'], wants: ['flour', 'crate'] },
  windmill: { title: '磨坊主', model: 'Knight', gives: ['flour'], wants: ['crate', 'ale'] },
  market: { title: '市集攤販', model: 'Rogue', gives: ['crate', 'flour'], wants: ['ale', 'crate'] },
  church: { title: '神父', model: 'Mage', gives: ['crate'], wants: ['flour', 'ale'] },
  well: { title: '打水人', model: 'Rogue_Hooded', gives: ['crate'], wants: ['ale', 'flour'] },
}

const HOME = { gives: ['crate', 'flour'], wants: ['flour', 'ale', 'crate'] }
const HOME_MODELS = ['Rogue_Hooded', 'Knight', 'Mage', 'Rogue', 'Barbarian']
const NAMES = ['阿福', '小梅', '老陳', '阿珠', '大牛', '秀英', '阿土', '春嬌', '志明', '美玉']

export const VILLAGER_MODELS = ['Knight', 'Barbarian', 'Mage', 'Rogue', 'Rogue_Hooded']

/**
 * Give every building a resident. Named trades come from ROLES; ordinary
 * homes get a villager with a name, so no two deliveries read the same.
 */
export function assignResidents(buildings, rng = Math.random) {
  const names = NAMES.slice()
  let homes = 0
  return buildings.map((b, index) => {
    const role = ROLES[b.type]
    if (role) return { ...b, index, ...role }
    const name = names.length ? names.splice(Math.floor(rng() * names.length), 1)[0] : `${index + 1} 號`
    return {
      ...b, index,
      title: `村民${name}`,
      model: HOME_MODELS[homes++ % HOME_MODELS.length],
      ...HOME,
    }
  })
}
