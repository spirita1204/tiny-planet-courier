/**
 * What the courier owns: coins, and upgrades bought with them.
 *
 * Pure data and rules — no rendering — so the economy can be tested headless.
 * Each upgrade widens what a delivery run can look like: more goods at once,
 * steeper ground, a sturdier load.
 */

/** `costs[n]` is the price of going from level n to n+1; its length is the cap. */
export const UPGRADES = {
  satchel: { name: '背架', desc: '步行時可以多背一件貨', costs: [150] },
  boots: { name: '好走的靴子', desc: '步行更快、跳得更高', costs: [80, 180] },
  cartBed: { name: '加大車斗', desc: '手推車多載一件貨', costs: [120, 260] },
  cartWheel: { name: '寬胎輪', desc: '手推車爬得上更陡的坡', costs: [90, 200] },
  cartAxle: { name: '上油輪軸', desc: '手推車推得更快', costs: [100, 220] },
  padding: { name: '防震襯墊', desc: '易碎品可多承受一次跳躍', costs: [70, 160] },
  lantern: { name: '提燈', desc: '天黑後照亮身邊的路', costs: [110, 240] },
}

export function createProgress() {
  return {
    coins: 0,
    levels: Object.fromEntries(Object.keys(UPGRADES).map((id) => [id, 0])),
    delivered: 0,   // deliveries made, ever
    records: {},    // by planet id: { delivered, best: { grade, time, efficiency, ratio } | null }
  }
}

/** One planet's tally, made on first use. */
export function recordFor(progress, planetId) {
  return (progress.records[planetId] ??= { delivered: 0, best: null })
}

/**
 * Book a finished delivery: the pay, the counts, and the planet's best run.
 * @param result  what quests.update() reports in events.delivered
 * @returns true if it is that planet's new best
 */
export function noteDelivery(progress, planetId, result) {
  progress.coins += result.reward
  progress.delivered += 1
  const record = recordFor(progress, planetId)
  record.delivered += 1
  const better = !record.best || result.ratio < record.best.ratio
  if (better) {
    record.best = { grade: result.grade, time: result.time, efficiency: result.efficiency, ratio: result.ratio }
  }
  return better
}

/* ---------- saving ---------- */
export const SAVE_VERSION = 1

/** Progress as plain data, ready for JSON. */
export function toSave(progress) {
  return {
    v: SAVE_VERSION,
    coins: progress.coins,
    levels: { ...progress.levels },
    delivered: progress.delivered,
    records: Object.fromEntries(Object.entries(progress.records).map(
      ([id, r]) => [id, { delivered: r.delivered, best: r.best ? { ...r.best } : null }],
    )),
  }
}

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)
const plain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o)

/**
 * Progress from saved data. Whatever comes back from storage may be missing,
 * from another version, or edited by hand, so nothing in it is trusted: what
 * does not make sense is dropped, and a save that makes no sense at all gives
 * a fresh start rather than an error.
 */
export function fromSave(data) {
  const progress = createProgress()
  if (!plain(data) || data.v !== SAVE_VERSION) return progress

  progress.coins = count(data.coins)
  progress.delivered = count(data.delivered)
  if (plain(data.levels)) {
    for (const id of Object.keys(UPGRADES)) {
      progress.levels[id] = Math.min(count(data.levels[id]), maxLevel(id))
    }
  }
  if (plain(data.records)) {
    for (const [id, r] of Object.entries(data.records).slice(0, 64)) {
      if (!plain(r)) continue
      const b = r.best
      const sound = plain(b) && typeof b.grade === 'string' && b.grade.length <= 2
        && [b.time, b.efficiency, b.ratio].every((n) => Number.isFinite(n) && n > 0)
      progress.records[id] = {
        delivered: count(r.delivered),
        best: sound ? { grade: b.grade, time: b.time, efficiency: b.efficiency, ratio: b.ratio } : null,
      }
    }
  }
  return progress
}

export function maxLevel(id) { return UPGRADES[id].costs.length }

/** Price of the next level, or null once the upgrade is maxed out. */
export function costOf(progress, id) {
  const level = progress.levels[id]
  return level < maxLevel(id) ? UPGRADES[id].costs[level] : null
}

export function canBuy(progress, id) {
  const cost = costOf(progress, id)
  return cost !== null && progress.coins >= cost
}

/** Buy one level. Returns false (and changes nothing) if it cannot be afforded. */
export function buy(progress, id) {
  if (!canBuy(progress, id)) return false
  progress.coins -= costOf(progress, id)
  progress.levels[id] += 1
  return true
}

/**
 * Turn upgrade levels into the numbers the game actually uses.
 * @param base  the un-upgraded movement profiles ({ walk, drive } from character.js)
 */
export function effectsOf(levels, base) {
  return {
    walk: {
      speed: base.walk.speed + 0.6 * levels.boots,
      jump: base.walk.jump + 0.6 * levels.boots,
    },
    drive: {
      speed: base.drive.speed + 1.25 * levels.cartAxle,
      maxSlope: base.drive.maxSlope + 0.2 * levels.cartWheel,
    },
    walkCapacity: 1 + levels.satchel,
    cartCapacity: 2 + levels.cartBed,
    cushion: levels.padding,
    lantern: levels.lantern,
  }
}
