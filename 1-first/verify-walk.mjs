// 球面行走數學的數值驗收。跑法: node verify-walk.mjs
import * as THREE from 'three'
import { createWalker, PROFILES, footprintAlong } from './src/character.js'
import {
  sphericalDistance, bearingTo, gradeRun, REFERENCE_SPEED,
  GOODS, KINDS, baseReward, rewardFor, timeLimitFor, pickKind, canPickUp, checkCarry,
  makeOffer, createQuests,
} from './src/quests.js'
import { assignResidents, ROLES } from './src/village.js'
import { mulberry32, createPlanet, PALETTES } from './src/planet.js'
import { PLANETS, DEFAULT_PLANET, planetById, skyFrom, widestGap, PLANET_RADIUS } from './src/planets.js'
import { createFlight, createGlide, deepSpace, smoother, CROSSING, GLIDE } from './src/transit.js'
import {
  SHIP, TRAIL, createEscort, hoverDir, parkSpot, parkedAt, onGround, uprightAt, sidelongAt,
  steerShip, thrustFor, exhaustAt, createTrail,
} from './src/ship.js'
import {
  SPACE, DRIFT, STATION, scatterRocks, rockShown, createRocks, planDrift, passedWithin,
  stationUp, berthAt, dockPath, dockView,
} from './src/space.js'
import { createNeighbours } from './src/neighbours.js'
import { cylinderCollider, boxCollider, pushOut } from './src/colliders.js'
import { radarPoint } from './src/radar.js'
import { createWanderer, WANDER } from './src/wander.js'
import { createTalk, directionWord, TALK_RANGE, TALK_LEAVE } from './src/talk.js'
import { flightAt, FLIGHT } from './src/dragon.js'
import {
  UPGRADES, createProgress, maxLevel, costOf, canBuy, buy, effectsOf,
  recordFor, noteDelivery, toSave, fromSave, SAVE_VERSION,
} from './src/progress.js'

const R = 10
const SPEED = 5.2 // 與 character.js 內的常數一致
const planet = {
  radius: R,
  seaLevel: 0.3,
  surfaceRadius: () => R, // 完美球，排除地形變因
  heightAt: () => 0.5,    // 永遠是陸地
}
const palette = { trunk: '#5a4632' }

const fail = []
const ok = (cond, label, detail) => {
  console.log(`${cond ? '  ✓' : '  ✗'} ${label}${detail ? '  ' + detail : ''}`)
  if (!cond) fail.push(label)
}

/* 1. 走一圈後回到起點，且全程不脫離球面 ---------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  const start = w.pos.clone()
  const dt = 1 / 60
  const steps = Math.round((2 * Math.PI * R) / (SPEED * dt)) // 走滿一個大圓

  let maxRadiusErr = 0
  let maxOrthoErr = 0
  for (let i = 0; i < steps; i++) {
    w.update(dt, 1, 0)
    maxRadiusErr = Math.max(maxRadiusErr, Math.abs(w.pos.length() - 1))
    maxOrthoErr = Math.max(maxOrthoErr, Math.abs(w.fwd.dot(w.up)))
  }
  const back = w.pos.distanceTo(start)

  ok(maxRadiusErr < 1e-6, '位置恆在單位球面上', `最大偏差 ${maxRadiusErr.toExponential(2)}`)
  ok(maxOrthoErr < 1e-6, 'forward 恆垂直於 up', `最大內積 ${maxOrthoErr.toExponential(2)}`)
  ok(back < 0.02, `走滿一圈 (${steps} 步) 回到起點`, `距離 ${back.toFixed(5)}`)
}

/* 2. 純轉向不該移動位置 --------------------------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(1, 1, 0).normalize() })
  const start = w.pos.clone()
  for (let i = 0; i < 600; i++) w.update(1 / 60, 0, 1)
  ok(w.pos.distanceTo(start) < 1e-9, '純轉向不改變位置', `位移 ${w.pos.distanceTo(start).toExponential(2)}`)
}

/* 3. 轉 360 度後朝向回到原處 ---------------------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 0, 1) })
  w.update(0, 0, 0)
  const f0 = w.fwd.clone()
  const dt = 1 / 60
  const steps = Math.round((2 * Math.PI) / (1.9 * dt)) // 轉速 1.9 rad/s
  for (let i = 0; i < steps; i++) w.update(dt, 0, 1)
  ok(w.fwd.angleTo(f0) < 0.02, `轉滿 360 度 (${steps} 步) 朝向復原`, `誤差 ${(w.fwd.angleTo(f0) * 180 / Math.PI).toFixed(3)}°`)
}

/* 4. 極點附近不應該爆掉（經緯度做法會在這裡出事） ------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  let finite = true
  // 直直往前走會經過兩極
  for (let i = 0; i < 3000; i++) {
    w.update(1 / 60, 1, 0.3)
    if (!Number.isFinite(w.pos.x + w.pos.y + w.pos.z + w.fwd.x + w.fwd.y + w.fwd.z)) { finite = false; break }
    if (Math.abs(w.pos.length() - 1) > 1e-5) { finite = false; break }
  }
  ok(finite, '穿越極點 3000 步無數值崩潰')
}

/* 5. 移動速度與星球大小無關（弧長補償） ----------------------------------- */
{
  const dist = (radius) => {
    const p = { ...planet, radius, surfaceRadius: () => radius }
    const w = createWalker({ planet: p, palette, startDir: new THREE.Vector3(0, 1, 0) })
    const a = w.pos.clone()
    for (let i = 0; i < 60; i++) w.update(1 / 60, 1, 0) // 一秒
    return w.pos.angleTo(a) * radius // 走過的弧長
  }
  const small = dist(5), big = dist(40)
  ok(Math.abs(small - big) < 0.05, '大小星球上的地面速度一致', `5R=${small.toFixed(3)} 40R=${big.toFixed(3)}`)
}

/* 6. 跳躍：起跳離地，重力把它帶回來 --------------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  w.update(1 / 60, 0, 0, false)
  ok(w.grounded, '初始貼地')

  w.update(1 / 60, 0, 0, true) // 起跳
  ok(!w.grounded, '按下跳躍後離地')

  let peak = 0
  let airFrames = 0
  for (let i = 0; i < 400 && !w.grounded; i++) {
    w.update(1 / 60, 0, 0, false)
    peak = Math.max(peak, w.altitude)
    airFrames++
  }
  // v²/2g = 7²/40 = 1.225
  ok(Math.abs(peak - 1.225) < 0.12, '跳躍最高點符合 v²/2g', `實測 ${peak.toFixed(3)} 理論 1.225`)
  ok(w.grounded, `重力把它帶回地面 (${airFrames} 幀滯空)`)
  ok(w.altitude === 0, '落地後高度歸零')
}

/* 7. 空中不能二段跳 -------------------------------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  w.update(1 / 60, 0, 0, true)
  for (let i = 0; i < 10; i++) w.update(1 / 60, 0, 0, true) // 狂按
  const h1 = w.altitude
  for (let i = 0; i < 25; i++) w.update(1 / 60, 0, 0, true)
  // 若能二段跳，高度會一路飆升而非受 v²/2g 限制
  ok(w.altitude < 1.5 && h1 < 1.5, '空中重複按跳躍無效', `高度 ${w.altitude.toFixed(3)}`)
}

/* 8. 手推車 profile：更快、轉向更鈍 --------------------------------------- */
{
  const runOneSecond = (profileName) => {
    const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.setProfile(profileName)
    const a = w.pos.clone()
    for (let i = 0; i < 60; i++) w.update(1 / 60, 1, 0)
    return w.pos.angleTo(a) * R
  }
  const turnOneSecond = (profileName) => {
    const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.setProfile(profileName)
    w.update(0, 0, 0)
    const f = w.fwd.clone()
    for (let i = 0; i < 60; i++) w.update(1 / 60, 0, 1)
    return w.fwd.angleTo(f)
  }
  const dWalk = runOneSecond('walk'), dDrive = runOneSecond('drive')
  const tWalk = turnOneSecond('walk'), tDrive = turnOneSecond('drive')
  ok(dDrive > dWalk * 1.5, '推手推車明顯比步行快', `${dWalk.toFixed(2)} → ${dDrive.toFixed(2)}`)
  ok(Math.abs(dDrive - PROFILES.drive.speed) < 0.01, '推車一秒走的弧長 = 設定速度', `${dDrive.toFixed(3)}`)
  ok(tDrive < tWalk, '推車轉向比步行鈍', `${tWalk.toFixed(2)} → ${tDrive.toFixed(2)} rad/s`)
  ok(w8SphereOk(), '切換 profile 後位置仍在球面上')
  function w8SphereOk() {
    const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
    for (let i = 0; i < 120; i++) {
      w.setProfile(i % 20 === 0 ? (w.profile === 'walk' ? 'drive' : 'walk') : w.profile)
      w.update(1 / 60, 1, 0.4)
      if (Math.abs(w.pos.length() - 1) > 1e-6) return false
    }
    return true
  }
}

/* 9. 球面距離：弧長而非穿心直線 ------------------------------------------- */
{
  const a = new THREE.Vector3(0, 1, 0)
  const b = new THREE.Vector3(0, -1, 0)   // 對蹠點
  const c = new THREE.Vector3(1, 0, 0)    // 正交
  ok(sphericalDistance(a, a, R) < 1e-9, '自身距離為 0')
  ok(Math.abs(sphericalDistance(a, b, R) - Math.PI * R) < 1e-6,
    '對蹠點距離 = πR', `${sphericalDistance(a, b, R).toFixed(4)} vs ${(Math.PI * R).toFixed(4)}`)
  ok(Math.abs(sphericalDistance(a, c, R) - (Math.PI / 2) * R) < 1e-6, '正交點距離 = πR/2')
  ok(Math.abs(sphericalDistance(a, c, R) - sphericalDistance(c, a, R)) < 1e-9, '距離對稱')
  // 穿心直線會低估：對蹠點的直線距離是 2R < πR
  ok(sphericalDistance(a, b, R) > 2 * R, '弧長大於穿心直線（確實沒走捷徑）')
}

/* 10. 按前進就要往 fwd 走（曾經是反的） ------------------------------------ */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0.3, 1, -0.2).normalize() })
  w.update(0, 0, 0)
  const p0 = w.pos.clone(), f0 = w.fwd.clone(), u0 = w.up.clone(), r0 = w.right.clone()

  w.update(0.2, 1, 0)
  const d = w.pos.clone().sub(p0).normalize()
  ok(d.dot(f0) > 0.99, '前進鍵讓角色往 fwd 移動', `位移·fwd = ${d.dot(f0).toFixed(4)}`)

  // right 必須真的在右手邊：cross(fwd, up)，不是 cross(up, fwd)
  const trueRight = new THREE.Vector3().crossVectors(f0, u0).normalize()
  ok(r0.dot(trueRight) > 0.999, 'right 向量指向真正的右邊', `dot = ${r0.dot(trueRight).toFixed(4)}`)

  const w2 = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  w2.update(0, 0, 0)
  const fBefore = w2.fwd.clone(), rBefore = w2.right.clone()
  w2.update(0.2, 0, 1)
  ok(w2.fwd.dot(rBefore) > 0.1, '右轉鍵讓朝向轉向右邊', `fwd·right = ${w2.fwd.dot(rBefore).toFixed(4)}`)
  const w3 = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  w3.update(0, 0, 0)
  const rB3 = w3.right.clone()
  w3.update(0.2, 0, -1)
  ok(w3.fwd.dot(rB3) < -0.1, '左轉鍵讓朝向轉向左邊', `fwd·right = ${w3.fwd.dot(rB3).toFixed(4)}`)
  void fBefore
}

/* 11. 方位角：HUD 箭頭的正確性 -------------------------------------------- */
{
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0.4, 0.8, 0.2).normalize() })
  w.update(0, 0, 0)
  const p = w.pos.clone(), up = w.up.clone(), fwd = w.fwd.clone(), right = w.right.clone()

  // 沿切向量踏出一步再投影回球面 — 不依賴任何旋轉方向慣例
  const step = (v, s = 0.3) => p.clone().addScaledVector(v, s).normalize()

  const bAhead = bearingTo(step(fwd), up, fwd, right)
  const bRight = bearingTo(step(right), up, fwd, right)
  const bLeft = bearingTo(step(right, -0.3), up, fwd, right)
  const bBack = bearingTo(step(fwd, -0.3), up, fwd, right)

  ok(Math.abs(bAhead) < 0.02, '正前方 → 0', bAhead.toFixed(4))
  ok(Math.abs(bRight - Math.PI / 2) < 0.02, '正右方 → +π/2', bRight.toFixed(4))
  ok(Math.abs(bLeft + Math.PI / 2) < 0.02, '正左方 → -π/2', bLeft.toFixed(4))
  ok(Math.abs(Math.abs(bBack) - Math.PI) < 0.02, '正後方 → ±π', bBack.toFixed(4))
}

/* 12. 坡度限制 ------------------------------------------------------------ */
{
  // 地表沿 +x 線性抬升，斜率約為 k。起始 fwd 正好是 +x，所以前進＝上坡。
  const ramp = (k) => ({
    radius: R, seaLevel: 0.3, heightAt: () => 0.5,
    surfaceRadius: (d) => R + k * d.x * R,
  })
  const climb = (k, profileName = 'walk', move = 1) => {
    const w = createWalker({ planet: ramp(k), palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.setProfile(profileName)
    const a = w.pos.clone()
    let blocked = false
    for (let i = 0; i < 30; i++) blocked = w.update(1 / 60, move, 0).blocked
    return { moved: w.pos.angleTo(a) * R, blocked }
  }

  const gentle = climb(0.5)               // walk maxSlope = 1.15
  ok(!gentle.blocked && gentle.moved > 1, '步行可上緩坡 (0.5)', `前進 ${gentle.moved.toFixed(2)}`)

  const wall = climb(2.0)
  ok(wall.blocked && wall.moved < 1e-6, '步行被陡坡擋下 (2.0)', `前進 ${wall.moved.toFixed(4)}`)

  // 同一道 0.8 的坡：腿爬得上去，輪子爬不上去
  const legs = climb(0.8, 'walk')
  const wheels = climb(0.8, 'drive')
  ok(!legs.blocked, '0.8 坡：步行通過')
  ok(wheels.blocked, '0.8 坡：手推車被擋（輪子不如腿）', `上限 ${PROFILES.drive.maxSlope}`)
  ok(!climb(0.4, 'drive').blocked, '0.4 緩坡：手推車推得上去')

  const downhill = climb(2.0, 'walk', -1) // 後退＝往下坡走
  ok(!downhill.blocked && downhill.moved > 1, '陡坡只擋上坡，下坡放行', `後退 ${downhill.moved.toFixed(2)}`)

  // 空中不受坡度限制
  {
    const w = createWalker({ planet: ramp(2.0), palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.update(1 / 60, 0, 0, true)          // 起跳
    const info = w.update(1 / 60, 1, 0)
    ok(!info.blocked && !info.grounded, '空中不受坡度限制')
  }
}

/* 13. 路線評分 ------------------------------------------------------------ */
{
  const optimal = 52
  const ideal = optimal / REFERENCE_SPEED

  const perfect = gradeRun({ time: ideal, distance: optimal, optimal })
  ok(Math.abs(perfect.efficiency - 1) < 1e-9, '完美路線效率 = 1', perfect.efficiency.toFixed(4))
  ok(perfect.grade === 'S', '理論最佳時間 → S 級', `ratio ${perfect.ratio.toFixed(2)}`)

  const detour = gradeRun({ time: ideal, distance: optimal * 2, optimal })
  ok(Math.abs(detour.efficiency - 0.5) < 1e-9, '繞兩倍路 → 效率 50%', detour.efficiency.toFixed(4))

  // 評級門檻 1.5 / 2.2 / 3.2
  const at = (ratio) => gradeRun({ time: ideal * ratio, distance: optimal, optimal }).grade
  ok(at(1.49) === 'S' && at(1.51) === 'A', 'S/A 分界在 1.5', `${at(1.49)}/${at(1.51)}`)
  ok(at(2.19) === 'A' && at(2.21) === 'B', 'A/B 分界在 2.2', `${at(2.19)}/${at(2.21)}`)
  ok(at(3.19) === 'B' && at(3.21) === 'C', 'B/C 分界在 3.2', `${at(3.19)}/${at(3.21)}`)

  // 抄到比大圓更短的捷徑時效率夾在 1，不應超過
  const shortcut = gradeRun({ time: ideal, distance: optimal * 0.5, optimal })
  ok(shortcut.efficiency === 1, '效率上限夾在 1', shortcut.efficiency.toFixed(4))

  // 推車比步行快，走直線理應拿 S
  const byCart = gradeRun({ time: optimal / PROFILES.drive.speed, distance: optimal, optimal })
  ok(byCart.grade === 'S', '以推車速度跑完 → S 級', `ratio ${byCart.ratio.toFixed(2)}`)

  ok(gradeRun({ time: 10, distance: 0, optimal: 0 }).efficiency === 0, '零距離任務不會 NaN')
}

/* 14. 村民與任務規則 ------------------------------------------------------ */
// 六棟建築散在球面上；門口、貨堆、旗子各偏一點，模擬 scatter 給的錨點。
const TYPES = ['tavern', 'windmill', 'market', 'church', 'homeA_blue', 'homeB_red']
const DIRS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]]
const mockBuildings = TYPES.map((type, i) => {
  const dir = new THREE.Vector3(...DIRS[i]).normalize()
  const nudge = (a, b, c) => dir.clone().add(new THREE.Vector3(a, b, c)).normalize()
  return { type, dir, door: nudge(0.05, 0.03, 0.02), depot: nudge(-0.04, 0.02, 0.06), flag: nudge(0.02, -0.05, 0.03) }
})
{
  const residents = assignResidents(mockBuildings, mulberry32(3))
  ok(residents.length === 6 && residents.every((r, i) => r.index === i), '每棟建築都有一位居民')
  ok(residents[0].title === ROLES.tavern.title && residents[1].title === ROLES.windmill.title,
    '特殊建築拿到對應身分', `${residents[0].title} / ${residents[1].title}`)
  const homeTitles = residents.filter((r) => r.type.startsWith('home')).map((r) => r.title)
  ok(homeTitles.every((t) => t.startsWith('村民')) && new Set(homeTitles).size === homeTitles.length,
    '一般民宅是有名字的村民，且不重名', homeTitles.join(' '))

  // 抽 300 張單，逐張檢查不變量
  const rng = mulberry32(11)
  let allOk = true, wantsHit = 0, kinds = new Set()
  for (let i = 0; i < 300; i++) {
    const o = makeOffer({ residents, rng, radius: R, id: i })
    kinds.add(o.kind)
    if (o.receiver.wants.includes(o.goods)) wantsHit++
    const good = o.giver.index !== o.receiver.index
      && o.giver.gives.includes(o.goods)
      && Math.abs(o.optimal - sphericalDistance(o.giver.depot, o.receiver.door, R)) < 1e-9
      && o.reward === baseReward(o.optimal, o.kind)
      && (o.kind === 'timed') === (o.limit !== null)
      && o.title === `把${GOODS[o.goods].name}送給${o.receiver.title}`
    if (!good) { allOk = false; break }
  }
  ok(allOk, '300 張單：寄收件人不同、貨是寄件人出產的、距離與報酬一致、只有限時單有時限')
  ok(wantsHit === 300, '收件人都是需要這項貨的人', `${wantsHit}/300`)
  ok(kinds.size === 4, '四種單都抽得到', [...kinds].join(' '))

  const busy = new Set([0, 1, 2, 3, 4])
  ok(makeOffer({ residents, rng, radius: R, busy }).giver.index === 5, '已有單的寄件人不會重複出單')

  ok(pickKind(0) === 'normal' && pickKind(0.6) === 'timed' && pickKind(0.7) === 'fragile' && pickKind(0.9) === 'heavy',
    '單種抽籤分界正確')
  ok(canPickUp('heavy', 'drive') && !canPickUp('heavy', 'walk') && canPickUp('fragile', 'walk'), '重貨只有推車能載')
  ok(checkCarry({ kind: 'fragile', tookOff: true }) === 'broken'
    && checkCarry({ kind: 'fragile', tookOff: false }) === null
    && checkCarry({ kind: 'normal', tookOff: true }) === null, '易碎品離地就摔壞，其他貨不會')
  ok(checkCarry({ kind: 'fragile', tookOff: true, cushion: 1 }) === 'cushioned'
    && checkCarry({ kind: 'fragile', tookOff: false, cushion: 1 }) === null, '有襯墊的易碎品：離地時由襯墊吸收')
  ok(checkCarry({ kind: 'timed', remaining: 0 }) === 'late' && checkCarry({ kind: 'timed', remaining: 0.1 }) === null,
    '限時單歸零才算逾時')

  ok(baseReward(20, 'timed') > baseReward(20, 'normal') && baseReward(20, 'heavy') > baseReward(20, 'normal')
    && baseReward(40, 'normal') > baseReward(20, 'normal'), '報酬：特殊單與遠單給得多')
  ok(rewardFor({ optimal: 20, kind: 'normal', grade: 'S' }) > rewardFor({ optimal: 20, kind: 'normal', grade: 'C' }),
    '報酬：評級越高拿越多')
  // 限時單必須用走的也來得及，否則就是不公平的單
  const fair = [5, 15, 31].every((d) => timeLimitFor(d) > d / REFERENCE_SPEED)
  ok(fair, '限時單以步行速度走直線一定來得及', `31m 給 ${timeLimitFor(31).toFixed(1)}s，步行需 ${(31 / REFERENCE_SPEED).toFixed(1)}s`)
  void KINDS
}

/* 15. 整段任務流程（假素材，真邏輯） ------------------------------------- */
{
  const box = new THREE.BoxGeometry(0.2, 0.2, 0.2)
  const assets = {
    geo: Object.fromEntries(['pallet', 'flagYellow', 'flagGreen', 'sack', 'barrel', 'crateBig'].map((k) => [k, box])),
    material: new THREE.MeshBasicMaterial(),
  }
  const world = { radius: R, surfaceRadius: () => R }
  const U = new THREE.Vector3(0, 1, 0), F = new THREE.Vector3(0, 0, 1), RT = new THREE.Vector3(1, 0, 0)
  const far = new THREE.Vector3(1, 1, 1).normalize()

  /** 換種子直到三張單裡出現想要的單種。 */
  const withKind = (kind) => {
    for (let seed = 1; seed < 400; seed++) {
      const residents = assignResidents(mockBuildings, mulberry32(seed))
      const q = createQuests({ planet: world, rng: mulberry32(seed * 7 + 1), assets, residents })
      const offer = q.update(0, far, U, F, RT).offers.find((o) => o.kind === kind)
      if (offer) return { q, offer }
    }
    return null
  }
  const at = (q, pos, state) => q.update(0.1, pos, U, F, RT, state)

  // 一般單：走到貨堆接單 → 走到收件人門口送達
  {
    const { q, offer } = withKind('normal')
    const open = at(q, far)
    ok(open.offers.length === 4 && open.carrying.length === 0 && open.stage === 'seek', '開局掛四張單，手上沒有貨')
    const picked = at(q, offer.giver.depot)
    ok(picked.events.picked?.id === offer.id && picked.carrying[0]?.id === offer.id && picked.stage === 'deliver',
      '走到貨堆 → 接到那一張單')
    ok(picked.offers.length === 4 && picked.offers.every((o) => o.id !== offer.id
      && o.giver.index !== offer.giver.index), '接走的單離開清單並補上新單，同一位寄件人不會再出單')
    ok(Math.abs(picked.distance - sphericalDistance(offer.giver.depot, offer.receiver.door, R)) < 1e-6,
      '接單後箭頭改指收件人')
    const done = at(q, offer.receiver.door)
    const r = done.events.delivered[0]
    ok(done.events.delivered.length === 1 && r.receiver.index === offer.receiver.index && r.reward > 0,
      '走到收件人門口 → 送達並回報金幣', `+${r?.reward}`)
    ok(done.delivered === 1 && done.carrying.length === 0 && q.load === 0, '件數入帳，手上清空')
    ok(done.offers.length === 4, '送達後仍是四張單')
  }

  // 易碎單：途中離地就失敗
  {
    const { q, offer } = withKind('fragile')
    at(q, offer.giver.depot)
    const mid = far.clone()
    ok(!at(q, mid, { grounded: true }).events.failed.length, '易碎單：好好走沒事')
    const broke = at(q, mid, { grounded: false })
    ok(broke.events.failed[0]?.reason === 'broken' && broke.carrying.length === 0 && !broke.events.delivered.length,
      '易碎單：跳起來就摔壞，沒有報酬')
  }

  // 防震襯墊：一層襯墊吸收一次起跳，而且一次起跳只算一次
  {
    const { q, offer } = withKind('fragile')
    at(q, offer.giver.depot, { cushion: 1 })
    const mid = far.clone()
    const hop = at(q, mid, { grounded: false, cushion: 1 })
    ok(hop.events.cushioned && !hop.events.failed.length && hop.carrying[0]?.cushion === 0, '襯墊：第一次起跳被吸收')
    const air = at(q, mid, { grounded: false, cushion: 1 })
    ok(!air.events.cushioned && !air.events.failed.length, '襯墊：還在空中不會重複扣')
    at(q, mid, { grounded: true, cushion: 1 })
    const again = at(q, mid, { grounded: false, cushion: 1 })
    ok(again.events.failed[0]?.reason === 'broken', '襯墊：用完後再跳就摔壞')
  }

  // 重貨單：走路接不了，推車才行，且車被鎖住
  {
    const { q, offer } = withKind('heavy')
    const refused = at(q, offer.giver.depot, { profile: 'walk' })
    ok(refused.events.needCart?.id === offer.id && refused.carrying.length === 0, '重貨：走路去接會被擋，提示要推車')
    ok(!at(q, offer.giver.depot, { profile: 'walk' }).events.needCart, '重貨：提示不會每幀洗版')
    const taken = at(q, offer.giver.depot, { profile: 'drive', capacity: 2 })
    ok(taken.carrying[0]?.id === offer.id && q.cartLocked(1) && q.cartLocked(2),
      '重貨：推著車就接得到，而且送達前不能放下車（背架再大也一樣）')
    at(q, offer.receiver.door, { profile: 'drive', capacity: 2 })
    ok(!q.cartLocked(1), '重貨：送達後手推車解鎖')
  }

  // 限時單：時間到就作廢
  {
    const { q, offer } = withKind('timed')
    const start = at(q, offer.giver.depot)
    ok(start.carrying[0].remaining > 0 && start.carrying[0].remaining <= offer.limit, '限時單：接單後開始倒數',
      `${start.carrying[0].remaining.toFixed(1)}s`)
    let late = null
    for (let i = 0; i < 2000 && !late; i++) late = at(q, far).events.failed[0]
    ok(late?.reason === 'late', '限時單：倒數歸零作廢')
  }

  // 一次送多件：手推車載兩件，滿了就接不了第三件，兩件各自送達
  {
    // 假村子很擠（門口與貨堆相鄰），挑三張互不順路的單，免得路過就順手送達
    let q, first, second, third
    for (let seed = 1; seed < 400 && !third; seed++) {
      const residents = assignResidents(mockBuildings, mulberry32(seed))
      q = createQuests({ planet: world, rng: mulberry32(seed * 7 + 1), assets, residents })
      const open = q.update(0, far, U, F, RT).offers.filter((o) => o.kind !== 'heavy')
      for (const a of open) for (const b of open) for (const c of open) {
        if (third || a === b || b === c || a === c) continue
        const stops = [a.receiver.index, b.receiver.index]
        if (b.giver.index === a.receiver.index || stops.includes(c.giver.index)) continue
        first = a; second = b; third = c
      }
    }
    const cart = { profile: 'drive', capacity: 2 }
    at(q, first.giver.depot, cart)
    const two = at(q, second.giver.depot, cart)
    ok(two.carrying.length === 2 && two.events.picked?.id === second.id && q.load === 2, '手推車：第二件也接得起來')
    ok(q.cartLocked(1) && !q.cartLocked(2), '車上兩件：步行只背得動一件時不能放下車，有背架就可以')
    const full = at(q, third.giver.depot, cart)
    ok(full.events.full && full.carrying.length === 2 && full.offers.some((o) => o.id === third.id),
      '載滿：第三件留在原地並提示已滿')
    ok(!at(q, third.giver.depot, cart).events.full, '載滿：提示不會每幀洗版')
    const nearer = [first, second].reduce((a, b) =>
      (sphericalDistance(far, a.receiver.door, R) <= sphericalDistance(far, b.receiver.door, R) ? a : b))
    const aim = at(q, far, cart)
    ok(Math.abs(aim.distance - sphericalDistance(far, nearer.receiver.door, R)) < 1e-6
      && aim.targetTitle === nearer.receiver.title, '箭頭指向最近的那位收件人', aim.targetTitle)
    const a = at(q, first.receiver.door, cart)
    const gotFirst = a.events.delivered.some((r) => r.receiver.index === first.receiver.index)
    const b = at(q, second.receiver.door, cart)
    const total = a.events.delivered.length + b.events.delivered.length
    ok(gotFirst && total === 2 && b.carrying.length === 0 && b.delivered === 2, '兩件各自送到各自的收件人', `共 ${total} 件`)
  }

  // 步行預設只拿一件
  {
    const { q, offer } = withKind('normal')
    const one = at(q, offer.giver.depot)
    const other = one.offers.find((o) => o.giver.index !== offer.receiver.index)
    const no = at(q, other.giver.depot)
    ok(no.events.full && no.carrying.length === 1, '步行：手上有貨就接不了第二件')
  }
}

/* 16. 商店：金幣與升級 ---------------------------------------------------- */
{
  const p = createProgress()
  ok(p.coins === 0 && Object.keys(p.levels).length === Object.keys(UPGRADES).length
    && Object.values(p.levels).every((l) => l === 0), '開局沒有金幣、升級全是 0 級')
  ok(costOf(p, 'boots') === UPGRADES.boots.costs[0] && !canBuy(p, 'boots') && !buy(p, 'boots') && p.levels.boots === 0,
    '錢不夠買不了，也不會被扣')
  p.coins = UPGRADES.boots.costs[0] + 5
  ok(buy(p, 'boots') && p.levels.boots === 1 && p.coins === 5, '買得起：扣款並升一級')
  ok(costOf(p, 'boots') === UPGRADES.boots.costs[1], '下一級比較貴', `${costOf(p, 'boots')}`)
  p.coins = 9999
  while (buy(p, 'boots')) { /* 買到滿 */ }
  ok(p.levels.boots === maxLevel('boots') && costOf(p, 'boots') === null && !canBuy(p, 'boots'), '升到頂就不能再買')

  const base = effectsOf(createProgress().levels, PROFILES)
  ok(base.walk.speed === PROFILES.walk.speed && base.drive.maxSlope === PROFILES.drive.maxSlope
    && base.walkCapacity === 1 && base.cartCapacity === 2 && base.cushion === 0, '沒升級時數值等於原始設定')
  const maxed = createProgress()
  for (const id of Object.keys(UPGRADES)) maxed.levels[id] = maxLevel(id)
  const top = effectsOf(maxed.levels, PROFILES)
  ok(top.walk.speed > base.walk.speed && top.walk.jump > base.walk.jump && top.drive.speed > base.drive.speed
    && top.drive.maxSlope > base.drive.maxSlope, '升級讓步行與手推車的數值變好')
  ok(top.walkCapacity === 2 && top.cartCapacity === 4 && top.cushion === 2, '滿級：背 2 件、車載 4 件、襯墊 2 層',
    `${top.walkCapacity}/${top.cartCapacity}/${top.cushion}`)
  ok(top.drive.maxSlope < PROFILES.walk.maxSlope, '寬胎輪升滿，手推車還是爬不贏雙腿',
    `${top.drive.maxSlope.toFixed(2)} < ${PROFILES.walk.maxSlope}`)
  ok(top.cartCapacity <= 4, '車斗上限不超過綠旗數量')

  // 升級真的改到角色：setTuning 後一秒走的弧長跟著變
  const w = createWalker({ planet, palette, startDir: new THREE.Vector3(0, 1, 0) })
  w.setTuning(top)
  const before = w.pos.clone()
  for (let i = 0; i < 60; i++) w.update(1 / 60, 1, 0, false)
  const walked = before.angleTo(w.pos) * R
  ok(Math.abs(walked - top.walk.speed) < 0.02, '靴子升滿：一秒走的弧長 = 升級後速度', walked.toFixed(3))
  ok(PROFILES.walk.speed === 5.2, '升級不會改到共用的原始設定')
}

/* 17. 實體碰撞：樹、石頭、建築、村民都走不進去 --------------------------- */
{
  const top = new THREE.Vector3(0, 1, 0)
  const REACH = 0.3   // 與 character.js 的 BODY_RADIUS 一致
  const base = top.clone().multiplyScalar(R)
  const across = (p, c) => { const v = p.clone().sub(c.center); return v.addScaledVector(c.axis, -v.dot(c.axis)).length() }

  // 圓柱（樹、石頭、人）
  const tree = cylinderCollider(base, top, 0.5, 2)
  const inside = base.clone().add(new THREE.Vector3(0.2, 0, 0))
  ok(pushOut(inside, REACH, [tree]) && Math.abs(across(inside, tree) - 0.8) < 1e-9, '站進樹裡會被推到樹幹外緣', across(inside, tree).toFixed(3))
  const clear = base.clone().add(new THREE.Vector3(0.9, 0, 0))
  const clearWas = clear.clone()
  ok(!pushOut(clear, REACH, [tree]) && clear.equals(clearWas), '沒碰到的不會被移動')
  const above = base.clone().add(new THREE.Vector3(0.1, 2.3, 0))
  ok(!pushOut(above, REACH, [tree]), '跳得比它高就不算撞到')
  const dead = base.clone()
  ok(pushOut(dead, REACH, [tree]) && Math.abs(across(dead, tree) - 0.8) < 1e-9, '剛好站在正中心也推得出來')
  const antipode = base.clone().negate()
  ok(!pushOut(antipode, REACH, [tree]), '星球另一面的東西不會擋到你')

  // 盒子（建築）：轉了 30 度、放大 1.5 倍
  const bbox = new THREE.Box3(new THREE.Vector3(-1, 0, -0.6), new THREE.Vector3(1, 2, 0.6))
  const spin = new THREE.Quaternion().setFromAxisAngle(top, Math.PI / 6)
  const m = new THREE.Matrix4().compose(base, spin, new THREE.Vector3(1.5, 1.5, 1.5))
  const house = boxCollider(m, bbox, 1.5)
  const toLocal = (p) => p.clone().applyMatrix4(house.inverse)
  const nearFront = new THREE.Vector3(0.3, 0, 0.5).applyMatrix4(m)
  pushOut(nearFront, REACH, [house])
  const lf = toLocal(nearFront)
  ok(Math.abs(lf.z - (0.6 + REACH / 1.5)) < 1e-9 && Math.abs(lf.x - 0.3) < 1e-9, '靠近正面牆 → 從正面被推出，沿牆的位置不變',
    `z=${lf.z.toFixed(3)}`)
  const nearSide = new THREE.Vector3(-0.9, 0, 0).applyMatrix4(m)
  pushOut(nearSide, REACH, [house])
  ok(Math.abs(toLocal(nearSide).x - (-1 - REACH / 1.5)) < 1e-9, '靠近側牆 → 從側面被推出')
  const door = new THREE.Vector3(0, 0, 0.6 + 0.8).applyMatrix4(m)
  ok(!pushOut(door.clone(), REACH, [house]), '門口（牆外 0.8）站得住人')
  const inset = boxCollider(m, bbox, 1.5, 0.12)
  ok(inset.maxX === 0.88 && inset.minZ === -0.48, '屋簷內縮：實體比外框小一圈')

  // 夾在兩個東西之間：兩個都要推乾淨
  const a = cylinderCollider(base.clone().add(new THREE.Vector3(-0.5, 0, 0)), top, 0.4, 2)
  const b = cylinderCollider(base.clone().add(new THREE.Vector3(0.5, 0, 0)), top, 0.4, 2)
  const wedged = base.clone().add(new THREE.Vector3(0.05, 0, 0.3))
  pushOut(wedged, REACH, [a, b])
  // 交替推開是逐步收斂的：四輪後殘餘重疊要小到看不出來（< 1 公分）
  ok(across(wedged, a) >= 0.7 - 0.01 && across(wedged, b) >= 0.7 - 0.01, '卡在兩棵樹之間：兩棵都不會穿進去',
    `${across(wedged, a).toFixed(4)} / ${across(wedged, b).toFixed(4)}，界線 0.7000`)

  // 角色實際走過去
  const ahead = (w, d) => w.pos.clone().multiplyScalar(R).addScaledVector(w.fwd, d)
  {
    const w = createWalker({ planet, palette, startDir: top })
    w.update(0, 0, 0)
    const rock = cylinderCollider(ahead(w, 3).setLength(R), ahead(w, 3).normalize(), 0.5, 2)
    w.setColliders([rock])
    let closest = Infinity, last = null
    for (let i = 0; i < 240; i++) {
      last = w.update(1 / 60, 1, 0, false)
      closest = Math.min(closest, across(w.pos.clone().multiplyScalar(R), rock))
    }
    ok(closest >= 0.8 - 1e-3, '正面走向石頭 4 秒：始終進不去', `最近 ${closest.toFixed(3)}，界線 0.800`)
    ok(last.bumped && last.stalled, '頂著石頭走：回報被擋住（腳不會原地空跑）')
    ok(Math.abs(w.pos.length() - 1) < 1e-9 && Math.abs(w.fwd.dot(w.pos)) < 1e-9, '被推開後仍在球面上、朝向仍貼地')
  }
  {
    // 擦邊：偏一點撞上去會沿著邊滑過去，不是黏住
    const w = createWalker({ planet, palette, startDir: top })
    w.update(0, 0, 0)
    const c = ahead(w, 3).addScaledVector(w.right, 0.5)
    const rock = cylinderCollider(c.clone().setLength(R), c.clone().normalize(), 0.5, 2)
    w.setColliders([rock])
    let closest = Infinity
    for (let i = 0; i < 180; i++) {
      w.update(1 / 60, 1, 0, false)
      closest = Math.min(closest, across(w.pos.clone().multiplyScalar(R), rock))
    }
    const travelled = top.angleTo(w.pos) * R
    ok(closest >= 0.8 - 1e-3 && travelled > 8, '擦邊撞上：沿著邊滑過去繼續走', `3 秒走了 ${travelled.toFixed(1)}`)
  }
  {
    // 跳過矮石頭
    const w = createWalker({ planet, palette, startDir: top })
    w.update(0, 0, 0)
    const low = cylinderCollider(ahead(w, 1.2).setLength(R), ahead(w, 1.2).normalize(), 0.3, 0.4)
    w.setColliders([low])
    w.update(1 / 60, 1, 0, true)
    let bumpedInAir = false
    for (let i = 0; i < 20; i++) { const info = w.update(1 / 60, 1, 0, false); if (info.bumped && info.altitude > 0.4) bumpedInAir = true }
    ok(!bumpedInAir, '矮石頭跳得過去')
  }
  {
    // 推車：車身在前面，比人先碰到
    const w = createWalker({ planet, palette, startDir: top })
    w.setProfile('drive')
    w.update(0, 0, 0)
    const wall = cylinderCollider(ahead(w, 4).setLength(R), ahead(w, 4).normalize(), 0.5, 2)
    w.setColliders([wall])
    for (let i = 0; i < 240; i++) w.update(1 / 60, 1, 0, false)
    const body = across(w.pos.clone().multiplyScalar(R), wall)
    ok(body > 0.8 + 0.5, '推車撞牆：車先頂到，人停在更後面', `人離中心 ${body.toFixed(2)}`)
  }
  {
    // 出生在樹裡：第一幀就被放到外面
    const tree2 = cylinderCollider(base, top, 0.5, 2)
    const w = createWalker({ planet, palette, startDir: top, colliders: [tree2] })
    w.update(0, 0, 0)
    // 推出去後貼回球面會短少約 0.3%，下一幀補齊
    const first = across(w.pos.clone().multiplyScalar(R), tree2)
    w.update(1 / 60, 0, 0, false)
    const second = across(w.pos.clone().multiplyScalar(R), tree2)
    ok(first >= 0.8 - 0.01 && second >= 0.8 - 1e-3, '出生點剛好在樹裡 → 一開始就被移到樹外',
      `第一幀 ${first.toFixed(4)}，第二幀 ${second.toFixed(4)}`)
  }
}

/* 18. 往後走是轉身走，不是倒退 ------------------------------------------- */
{
  const top = new THREE.Vector3(0, 1, 0)
  const run = (w, move, seconds, turn = 0) => { for (let i = 0; i < seconds * 60; i++) w.update(1 / 60, move, turn, false) }
  const w = createWalker({ planet, palette, startDir: top })
  w.update(0, 0, 0)
  const fwd0 = w.fwd.clone()
  run(w, -1, 1)
  ok(Math.abs(w.facing - Math.PI) < 0.01, '按住後退 1 秒：身體轉了 180 度', `${(w.facing * 180 / Math.PI).toFixed(1)}°`)
  ok(w.pos.clone().sub(top).dot(fwd0) < 0, '位置確實往後移動')
  ok(w.fwd.dot(fwd0) > 0.8, '行進座標（鏡頭與轉向的基準）沒有跟著翻面', w.fwd.dot(fwd0).toFixed(3))
  run(w, 0, 0.5)
  ok(Math.abs(w.facing - Math.PI) < 0.01, '放開後停在原地：維持面向後方，不會自己轉回去')
  run(w, 1, 1)
  ok(Math.abs(w.facing) < 0.01, '再往前走：轉回正面', `${(w.facing * 180 / Math.PI).toFixed(1)}°`)

  const quick = createWalker({ planet, palette, startDir: top })
  run(quick, -1, 0.3)
  ok(quick.facing > Math.PI * 0.8, '轉身夠快：0.3 秒內轉過大半', `${(quick.facing * 180 / Math.PI).toFixed(0)}°`)

  const cart = createWalker({ planet, palette, startDir: top })
  cart.setProfile('drive')
  run(cart, -1, 0.3)
  const cartEarly = cart.facing
  run(cart, -1, 0.9)
  ok(Math.abs(cart.facing - Math.PI) < 0.05 && cartEarly < quick.facing, '推手推車往後：整台車跟著掉頭，只是轉得比人慢',
    `0.3 秒時 車 ${(cartEarly * 180 / Math.PI).toFixed(0)}° / 人 ${(quick.facing * 180 / Math.PI).toFixed(0)}°`)
  const swap = createWalker({ planet, palette, startDir: top })
  run(swap, -1, 1)
  swap.setProfile('drive')
  run(swap, 0, 1)
  ok(Math.abs(swap.facing - Math.PI) < 0.01, '面向後方時改推車：維持原本朝向，車出現在身前')
}

/* 19. 左右是走，不是轉向；視角由滑鼠帶動 --------------------------------- */
{
  const top = new THREE.Vector3(0, 1, 0)
  const step = (w, move, strafe, seconds) => { for (let i = 0; i < seconds * 60; i++) w.update(1 / 60, move, 0, false, strafe) }
  const deg = (a) => `${(a * 180 / Math.PI).toFixed(1)}°`

  const w = createWalker({ planet, palette, startDir: top })
  w.update(0, 0, 0)
  const fwd0 = w.fwd.clone(), right0 = w.right.clone()
  step(w, 0, 1, 1)
  const moved = w.pos.clone().sub(top)
  ok(moved.dot(right0) > 0.4 && Math.abs(moved.dot(fwd0)) < 1e-6, '按右：往右邊走，沒有前後偏移')
  ok(Math.abs(top.angleTo(w.pos) * R - SPEED) < 0.01, '橫走一秒的弧長 = 步行速度', (top.angleTo(w.pos) * R).toFixed(3))
  ok(Math.abs(w.facing - Math.PI / 2) < 0.01, '身體轉向右邊（面向行進方向）', deg(w.facing))
  ok(Math.abs(w.fwd.dot(fwd0) - 1) < 1e-9, '行進座標的「前方」完全沒轉：左右不再是轉向', w.fwd.dot(fwd0).toFixed(6))
  ok(Math.abs(w.pos.length() - 1) < 1e-9 && Math.abs(w.fwd.dot(w.pos)) < 1e-9, '橫走後仍在球面上、座標仍貼地')

  step(w, 0, -1, 1)
  ok(top.angleTo(w.pos) * R < 0.01, '再按左一秒：走回原點', `差 ${(top.angleTo(w.pos) * R).toFixed(4)}`)
  ok(Math.abs(w.facing + Math.PI / 2) < 0.01, '身體轉向左邊', deg(w.facing))

  // 斜走不會比較快
  const d = createWalker({ planet, palette, startDir: top })
  step(d, 1, 1, 1)
  ok(Math.abs(top.angleTo(d.pos) * R - SPEED) < 0.01, '斜走（前＋右）一秒的弧長仍是步行速度', (top.angleTo(d.pos) * R).toFixed(3))
  ok(Math.abs(d.facing - Math.PI / 4) < 0.01, '斜走時身體朝 45 度', deg(d.facing))

  // 轉身一定走近路：從右（+90）到左（-90）不會繞一大圈
  const t = createWalker({ planet, palette, startDir: top })
  step(t, -1, 1, 1)
  const from = t.facing
  step(t, -1, -1, 1 / 60)
  ok(from > 2.3 && (t.facing > from || t.facing < -2.3), '從右後轉到左後：經過正後方（近路），不是繞過正面',
    `${deg(from)} → ${deg(t.facing)}`)

  // 滑鼠轉視角：前方跟著轉，身體留在原本的世界方向
  const v = createWalker({ planet, palette, startDir: top })
  v.update(0, 0, 0)
  const f0 = v.fwd.clone(), r0 = v.right.clone()
  v.turnView(Math.PI / 2)
  ok(v.fwd.distanceTo(r0) < 1e-9, '視角右轉 90 度：新的前方 = 原本的右邊')
  ok(Math.abs(v.facing + Math.PI / 2) < 1e-9, '身體沒跟著轉：相對新視角是朝左 90 度（所以看得到側面）', deg(v.facing))
  step(v, 1, 0, 1)
  ok(v.pos.clone().sub(top).dot(r0) > 0.4 && Math.abs(v.facing) < 0.01, '轉完視角按前：朝新視角的前方走，身體跟著轉正')
  void f0

  // 雙擊回正：鏡頭回到角色背後
  const b = createWalker({ planet, palette, startDir: top })
  step(b, 0, 1, 1)
  const bodyDir = b.fwd.clone().multiplyScalar(Math.cos(b.facing)).addScaledVector(b.right, Math.sin(b.facing))
  b.faceView()
  ok(Math.abs(b.facing) < 1e-9 && b.fwd.distanceTo(bodyDir) < 1e-6, '鏡頭回到背後：前方對齊角色面向，角色本身沒動')

  // 鍵盤轉向參數仍可用（整個座標連同身體一起轉）
  const k = createWalker({ planet, palette, startDir: top })
  k.update(0, 0, 0)
  const kf = k.fwd.clone()
  for (let i = 0; i < 30; i++) k.update(1 / 60, 0, 1, false, 0)
  ok(k.fwd.dot(kf) < 0.9 && Math.abs(k.facing) < 1e-9, '舊的轉向輸入保留：座標轉了，身體相對朝向不變')

  // 橫著走也會被坡度擋
  const steep = { ...planet, surfaceRadius: (dir) => R + Math.max(0, dir.dot(right0)) * 40 }
  const c = createWalker({ planet: steep, palette, startDir: top })
  c.update(0, 0, 0)
  let info = null
  for (let i = 0; i < 20; i++) info = c.update(1 / 60, 0, 0, false, 1)
  ok(info.blocked, '往右是陡坡：橫著走一樣被坡度擋下')
  ok(c.facing > 1.2, '被擋住時身體仍會轉向想去的方向', deg(c.facing))
  for (let i = 0; i < 20; i++) info = c.update(1 / 60, 0, 0, false, -1)
  ok(!info.blocked, '往左是下坡：可以走')
}

/* 20. 雷達、貨堆與旗子的實體、提燈 --------------------------------------- */
{
  // 雷達：方位 0 在正上方，右邊在右，超出範圍貼邊
  const near = (a, b) => Math.abs(a - b) < 1e-9
  const ahead = radarPoint(0, 8, 16)
  ok(near(ahead.x, 0) && near(ahead.y, -0.5) && !ahead.beyond, '雷達：正前方 8（範圍 16）→ 畫在中心正上方一半處')
  const toRight = radarPoint(Math.PI / 2, 4, 16)
  ok(near(toRight.x, 0.25) && near(toRight.y, 0), '雷達：右邊的目標畫在右邊')
  const behind = radarPoint(Math.PI, 16, 16)
  ok(near(behind.y, 1) && !behind.beyond, '雷達：正後方剛好在範圍邊界 → 畫在正下方邊緣')
  const far = radarPoint(-Math.PI / 2, 40, 16)
  ok(near(far.x, -1) && near(far.y, 0) && far.beyond, '雷達：超出範圍的貼在邊緣，方向不變（當羅盤用）')

  // 提燈
  const fresh = createProgress()
  ok(fresh.levels.lantern === 0 && effectsOf(fresh.levels, PROFILES).lantern === 0, '開局沒有提燈')
  fresh.coins = UPGRADES.lantern.costs[0]
  ok(buy(fresh, 'lantern') && effectsOf(fresh.levels, PROFILES).lantern === 1 && fresh.coins === 0, '買了提燈：等級 1，金幣扣掉')
  ok(maxLevel('lantern') === 2, '提燈可升兩級')

  // 貨堆與旗子的實體
  const box = new THREE.BoxGeometry(1, 0.2, 1)
  const assets = {
    geo: Object.fromEntries(['pallet', 'flagYellow', 'flagGreen', 'sack', 'barrel', 'crateBig'].map((k) => [k, box])),
    material: new THREE.MeshBasicMaterial(),
  }
  const world = { radius: R, surfaceRadius: () => R }
  const U = new THREE.Vector3(0, 1, 0), F = new THREE.Vector3(0, 0, 1), RT = new THREE.Vector3(1, 0, 0)
  const away = new THREE.Vector3(1, 1, 1).normalize()
  const residents = assignResidents(mockBuildings, mulberry32(5))
  const q = createQuests({ planet: world, rng: mulberry32(36), assets, residents })
  const open = q.update(0, away, U, F, RT)
  ok(q.colliders.length === open.offers.length * 2, '每個貨堆有兩個實體：棧板和黃旗桿', `${q.colliders.length} 個`)
  const first = open.offers[0]
  const pileAt = first.giver.depot.clone().multiplyScalar(R)
  const pile = q.colliders.find((c) => c.center.distanceTo(pileAt) < 1e-6)
  ok(!!pile && Math.abs(pile.radius - 0.425) < 1e-9 && pile.radius + 0.3 < 2.2, '棧板實體在貨堆正中央，而且比接單距離小（碰到之前就接得到）',
    `半徑 ${pile?.radius.toFixed(3)}`)

  const before = q.colliders
  q.update(0.1, first.giver.depot, U, F, RT)
  ok(q.colliders !== before && !q.colliders.some((c) => c.center.distanceTo(pileAt) < 1e-6), '接走的貨堆不再擋路')
  const flagAt = first.receiver.flag.clone().multiplyScalar(R)
  ok(q.colliders.some((c) => c.center.distanceTo(flagAt) < 1e-6 && c.radius === 0.1), '收件人門口插上的綠旗有實體')
  q.update(0.1, first.receiver.door, U, F, RT)
  ok(!q.colliders.some((c) => c.center.distanceTo(flagAt) < 1e-6 && c.radius === 0.1), '送達後綠旗收走，實體也消失')

  // 手上滿了，貨堆留在原地：走過去會被擋住，不會穿過去
  const q2 = createQuests({ planet: world, rng: mulberry32(36), assets, residents })
  const o2 = q2.update(0, away, U, F, RT).offers[0]
  const w = createWalker({ planet, palette, startDir: o2.giver.depot, colliders: q2.colliders })
  w.update(0, 0, 0)
  const centre = o2.giver.depot.clone().multiplyScalar(R)
  const gap = w.pos.clone().multiplyScalar(R).distanceTo(centre)
  ok(gap >= 0.425 + 0.3 - 0.01, '站在貨堆上會被推到棧板外', gap.toFixed(3))
}

/* 21. 村民在家門口附近走動 ----------------------------------------------- */
{
  const home = new THREE.Vector3(0, 1, 0)
  const dt = 1 / 30
  const minutes = (m) => Math.round((m * 60) / dt)
  const across = (dir, c) => { const v = dir.clone().multiplyScalar(R).sub(c.center); return v.addScaledVector(c.axis, -v.dot(c.axis)).length() }

  // 空地上晃五分鐘
  {
    const w = createWanderer({ home, planet, rng: mulberry32(7) })
    let far = 0, walked = 0, fastest = 0, strolls = 0, was = false
    const prev = w.at.clone()
    for (let i = 0; i < minutes(5); i++) {
      const moving = w.step(dt)
      if (moving) walked++
      if (moving && !was) strolls++
      was = moving
      fastest = Math.max(fastest, prev.angleTo(w.at) * R / dt)
      prev.copy(w.at)
      far = Math.max(far, home.angleTo(w.at) * R)
    }
    const share = walked / minutes(5)
    ok(far <= WANDER.radius + 1e-6 && far > 1, '晃五分鐘：有離開門口，但沒走出活動範圍', `最遠 ${far.toFixed(2)} / 範圍 ${WANDER.radius}`)
    ok(share > 0.1 && share < 0.7 && strolls >= 10, '走走停停：不是一直走，也不是一直站著', `${(share * 100).toFixed(0)}% 的時間在走，共 ${strolls} 趟`)
    ok(fastest <= WANDER.speed + 1e-6, '是散步的速度，不是跑', `最快 ${fastest.toFixed(2)}`)
    ok(Math.abs(w.at.length() - 1) < 1e-9 && Math.abs(w.heading.dot(w.at)) < 1e-3, '位置一直在球面上，朝向貼地')
  }

  // 每個人有自己的節奏；同一個種子可以重現
  {
    const a = createWanderer({ home, planet, rng: mulberry32(7) })
    const b = createWanderer({ home, planet, rng: mulberry32(7) })
    const c = createWanderer({ home, planet, rng: mulberry32(8) })
    for (let i = 0; i < minutes(1); i++) { a.step(dt); b.step(dt); c.step(dt) }
    ok(a.at.distanceTo(b.at) < 1e-12 && a.at.distanceTo(c.at) > 1e-3, '同種子走法相同、不同種子各走各的')
  }

  // 有人靠近（或正在歡呼）就停下來
  {
    const w = createWanderer({ home, planet, rng: mulberry32(7) })
    let i = 0
    while (!w.step(dt) && i++ < 2000) { /* 等到開始走 */ }
    const here = w.at.clone()
    let moved = false
    for (let j = 0; j < 300; j++) moved = w.step(dt, { hold: true }) || moved
    ok(!moved && w.at.distanceTo(here) < 1e-12 && !w.walking, '被叫住時立刻停在原地')
    let resumed = false
    for (let j = 0; j < minutes(0.5) && !resumed; j++) resumed = w.step(dt)
    ok(resumed, '人走開後過一會兒又繼續走動')
  }

  // 門口旁邊有棵樹、一堆貨：繞過去，不穿過去
  {
    const tree = cylinderCollider(new THREE.Vector3(0.9, R, 0), home, 0.5, 2)
    const pile = cylinderCollider(new THREE.Vector3(-0.6, R, 0.8), home, 0.4, 0.7)
    const w = createWanderer({ home, planet, rng: mulberry32(3) })
    let nearTree = Infinity, nearPile = Infinity
    for (let i = 0; i < minutes(5); i++) {
      w.step(dt, { obstacles: [tree, pile] })
      nearTree = Math.min(nearTree, across(w.at, tree))
      nearPile = Math.min(nearPile, across(w.at, pile))
    }
    ok(nearTree >= 0.5 + WANDER.reach - 0.02 && nearPile >= 0.4 + WANDER.reach - 0.02, '五分鐘內從沒走進樹或貨堆裡',
      `離樹最近 ${nearTree.toFixed(3)}（界線 ${(0.5 + WANDER.reach).toFixed(2)}）、離貨堆 ${nearPile.toFixed(3)}（界線 ${(0.4 + WANDER.reach).toFixed(2)}）`)
  }

  // 一邊是海：不下水
  {
    const coast = { ...planet, heightAt: (dir) => (dir.x > 0.08 ? 0.1 : 0.5) }   // x 超過 0.8 單位就是水
    const w = createWanderer({ home, planet: coast, rng: mulberry32(5) })
    let wettest = -Infinity
    for (let i = 0; i < minutes(5); i++) { w.step(dt); wettest = Math.max(wettest, w.at.x) }
    ok(wettest <= 0.08, '門口一側是海：五分鐘都沒下水', `最靠海 x=${wettest.toFixed(3)}，海從 0.080 開始`)
  }

  // 一邊是陡坡：不硬爬
  {
    const hill = { ...planet, surfaceRadius: (dir) => R + Math.max(0, dir.z - 0.05) * 60 }
    const w = createWanderer({ home, planet: hill, rng: mulberry32(9) })
    let highest = 0
    for (let i = 0; i < minutes(5); i++) { w.step(dt); highest = Math.max(highest, hill.surfaceRadius(w.at) - R) }
    ok(highest < 0.5, '門口一側是陡坡：不會硬爬上去', `最高只到 ${highest.toFixed(2)}`)
  }
}

/* 22. 和村民說話 ---------------------------------------------------------- */
{
  ok(directionWord(0) === '前方' && directionWord(Math.PI / 2) === '右邊'
    && directionWord(-Math.PI / 2) === '左邊' && directionWord(Math.PI) === '後方'
    && directionWord(-Math.PI) === '後方' && directionWord(-Math.PI / 4) === '左前方',
    '方位說成人話：前、右、左、後、左前')
  ok(TALK_LEAVE > TALK_RANGE && TALK_LEAVE - TALK_RANGE <= 1, '走開幾步對話就結束，但比開口的距離寬一點，站在邊界不會一開就關',
    `開口 ${TALK_RANGE}、結束 ${TALK_LEAVE}`)
  ok(TALK_LEAVE < 5, '結束距離不到半個星球半徑：不用走到看不見人才關', `${TALK_LEAVE} / 半徑 ${R}`)

  const at = (x, z) => new THREE.Vector3(x, 1, z).normalize()
  const who = (index, type, title, x, z) => ({ index, type, title, door: at(x, z), depot: at(x + 0.02, z) })
  const miller = who(0, 'windmill', '磨坊主', 0, 0)
  const keeper = who(1, 'market', '市集攤販', 0, 0.9)        // 正前方
  const priest = who(2, 'church', '神父', 0.9, 0)             // 右邊
  const mei = who(3, 'house', '村民小梅', -0.9, 0)            // 左邊
  const from = { pos: at(0, 0), up: at(0, 0), fwd: new THREE.Vector3(0, 0, 1), right: new THREE.Vector3(1, 0, 0) }
  const base = { offers: [], carrying: [], shopkeepers: [keeper], night: false, radius: R, from }
  const ids = (r) => r.topics.map((t) => t.id)

  const t = createTalk()

  // 開場白看情況
  const plain = t.open(miller, base)
  ok(plain.speaker === '磨坊主' && plain.text.includes('磨坊') && plain.action === null, '平常：用自己那一行的話打招呼', plain.text)
  ok(t.open(miller, { ...base, night: true }).text.includes('這麼晚'), '晚上：換成晚上的招呼')
  const job = { giver: miller, receiver: priest, goods: 'flour', kind: 'fragile', reward: 42 }
  const withJob = { ...base, offers: [job] }
  ok(t.open(miller, withJob).text.includes('麵粉') && t.open(miller, withJob).text.includes('黃旗'), '他有貨要寄：一開口就說')
  const carryingForPriest = { ...base, carrying: [{ receiver: priest, goods: 'ale', kind: 'normal' }] }
  ok(t.open(priest, carryingForPriest).text.includes('麥酒') && t.open(priest, carryingForPriest).text.includes('綠旗'),
    '你手上有他的貨：他認得出來，叫你放到綠旗')

  // 話題
  ok(ids(plain).join() === 'chat,work,where,tip,wave,bye', '一般村民的話題：閒聊、工作、問路、訣竅、揮手、再見')
  ok(ids(t.open(keeper, base)).includes('shop') && !ids(plain).includes('shop'), '只有攤販多一個「看看攤子」')

  // 閒聊：每次不同，講完一輪再從頭
  const said = [1, 2, 3, 4].map(() => t.ask(miller, 'chat', base).text)
  ok(new Set(said.slice(0, 3)).size === 3 && said[3] === said[0], '閒聊三句都不同，第四句回到第一句')
  ok(t.ask(mei, 'chat', base).text !== said[0], '不同身分講的話不同')

  // 工作
  const work = t.ask(miller, 'work', withJob).text
  ok(work.includes('麵粉') && work.includes('神父') && work.includes('42') && work.includes('別跳'),
    '問工作：說出貨、收件人、報酬，易碎還會提醒別跳', work)
  const elsewhere = t.ask(mei, 'work', withJob).text
  ok(elsewhere.includes('磨坊主') && elsewhere.includes('就在旁邊'), '他沒貨：指給你最近有貨的人', elsewhere)
  ok(t.ask(priest, 'work', carryingForPriest).text.includes('給我的'), '問收件人有沒有工作：他說你手上那件就是他的')
  ok(t.ask(mei, 'work', base).text.includes('沒東西要寄'), '全村都沒貨：照實說')

  // 問路
  const busy = { ...base, offers: [job], carrying: [{ receiver: priest, goods: 'ale', kind: 'normal' }] }
  const list = t.ask(mei, 'where', busy)
  ok(ids(list).join() === 'where:2,where:1,where:0,back', '問路：列出收件人、商店、有貨的人，最後是「問別的」', list.topics.map((x) => x.label).join('、'))
  ok(!ids(t.ask(keeper, 'where', busy)).includes('where:1'), '不會叫你去找正在跟你說話的人')
  const toPriest = t.ask(mei, 'where:2', busy).text
  ok(toPriest.includes('神父') && toPriest.includes('右邊') && toPriest.includes(`${Math.round(Math.atan(0.9) * R)} 公尺`), '問神父在哪：右邊，距離是沿球面的弧長', toPriest)
  ok(t.ask(mei, 'where:1', busy).text.includes('前方'), '問商店在哪：前方')
  ok(ids(t.ask(mei, 'back', busy)).includes('chat'), '「問別的」回到主話題')
  ok(t.ask(mei, 'where', { ...base, shopkeepers: [] }).text.includes('沒有要找的人'), '沒有可問的地方：不會給空選單')
  ok(ids(t.ask(mei, 'where:99', busy)).includes('chat'), '選項過期（那一單已被接走）：不出錯，回到主話題')

  // 訣竅、揮手、看攤子、再見
  const tips = [1, 2, 3].map(() => t.ask(miller, 'tip', base).text)
  ok(new Set(tips).size === 3, '訣竅每問一次換一條')
  ok(t.ask(mei, 'wave', base).action === 'wave', '揮手：遊戲要播動作')
  ok(t.ask(keeper, 'shop', base).action === 'shop' && t.ask(mei, 'shop', base).action === null, '看攤子只對攤販有效')
  const bye = t.ask(mei, 'bye', base)
  ok(bye.action === 'close' && bye.topics.length === 0, '再見：沒有後續話題，對話結束')
}

/* 23. 騎馬 ---------------------------------------------------------------- */
{
  const flat = { radius: R, surfaceRadius: () => R, heightAt: () => 1, seaLevel: 0 }
  const run = (profile, seconds = 1) => {
    const w = createWalker({ planet: flat, palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.setProfile(profile)
    const from = w.pos.clone()
    for (let i = 0; i < seconds * 120; i++) w.update(1 / 120, 1, 0)
    return { w, dist: from.angleTo(w.pos) * R }
  }
  const onHorse = run('ride')
  ok(onHorse.w.profile === 'ride' && Math.abs(onHorse.dist - PROFILES.ride.speed) < 0.01, '騎馬一秒跑的弧長 = 設定速度', onHorse.dist.toFixed(3))

  const best = effectsOf(Object.fromEntries(Object.keys(UPGRADES).map((id) => [id, maxLevel(id)])), PROFILES)
  ok(PROFILES.ride.speed > best.drive.speed && best.drive.speed > best.walk.speed,
    '馬比升滿級的手推車還快，手推車比走路快', `馬 ${PROFILES.ride.speed}、車 ${best.drive.speed.toFixed(1)}、走 ${best.walk.speed.toFixed(1)}`)
  ok(PROFILES.ride.maxSlope < PROFILES.walk.maxSlope && PROFILES.ride.maxSlope > PROFILES.drive.maxSlope,
    '爬坡：雙腿 > 馬 > 手推車', `${PROFILES.walk.maxSlope} > ${PROFILES.ride.maxSlope} > ${PROFILES.drive.maxSlope}`)
  ok(!canPickUp('heavy', 'ride') && canPickUp('fragile', 'ride') && canPickUp('timed', 'ride') && canPickUp('heavy', 'drive'),
    '馬不載重貨（那還是手推車的事），其他貨都能載')

  // 坡度：0.7 的坡馬上得去、手推車不行；1.0 的坡馬上不去、走路可以
  const slope = (grade) => ({ ...flat, surfaceRadius: (d) => R + Math.max(0, Math.atan2(d.z, d.y)) * R * grade })
  const climbs = (profile, grade) => {
    const w = createWalker({ planet: slope(grade), palette, startDir: new THREE.Vector3(0, 1, 0) })
    w.fwd.set(0, 0, 1)
    w.setProfile(profile)
    return !w.update(1 / 60, 1, 0).blocked
  }
  ok(climbs('ride', 0.7) && !climbs('drive', 0.7), '0.7 的坡：馬上得去，手推車上不去')
  ok(!climbs('ride', 1.0) && climbs('walk', 1.0), '1.0 的坡：馬上不去，下馬用走的可以')

  // 馬身比人寬：同一棵樹，騎馬被擋得比較遠
  const tree = cylinderCollider(new THREE.Vector3(0, R, 1.2), new THREE.Vector3(0, 1, 0), 0.4, 2)
  const gapTo = (profile) => {
    const w = createWalker({ planet: flat, palette, startDir: new THREE.Vector3(0, 1, 0), colliders: [tree] })
    w.fwd.set(0, 0, 1)
    w.setProfile(profile)
    for (let i = 0; i < 240; i++) w.update(1 / 120, 1, 0)
    const v = w.pos.clone().multiplyScalar(R).sub(tree.center)
    return v.addScaledVector(tree.axis, -v.dot(tree.axis)).length()
  }
  const afoot = gapTo('walk'), mounted = gapTo('ride')
  ok(Math.abs(afoot - 0.7) < 0.02 && Math.abs(mounted - 1.2) < 0.02, '撞樹：走路停在 0.7，騎馬停在 1.2（馬鼻子在前面 0.8，不穿進樹）',
    `走路 ${afoot.toFixed(3)}、騎馬 ${mounted.toFixed(3)}`)

  // 換回走路一切照舊
  const back = run('ride', 0.2).w
  back.setProfile('walk')
  const p = back.pos.clone()
  for (let i = 0; i < 120; i++) back.update(1 / 120, 1, 0)
  ok(Math.abs(p.angleTo(back.pos) * R - PROFILES.walk.speed) < 0.01, '下馬後回到走路的速度')
}

/* 25. 手推車和馬整個身體都是實心的 ---------------------------------------- */
{
  console.log('\n25. 手推車和馬不穿進東西')
  const flat = { radius: R, seaLevel: 0, heightAt: () => 0, surfaceRadius: () => R }
  const up = new THREE.Vector3(0, 1, 0)

  // 一排圓：頭尾都蓋到、中間沒有縫
  for (const [from, to, radius] of [[0.38, 1.6, 0.36], [-1.05, 1.05, 0.42], [0.38, 1.59, 0.35], [0, 0.5, 0.4]]) {
    const row = footprintAlong(from, to, radius)
    const reach = (z) => Math.max(...row.map((c) => Math.sqrt(Math.max(0, c.radius ** 2 - (z - c.ahead) ** 2))))
    let thinnest = Infinity
    for (let z = from + radius; z <= to - radius + 1e-9; z += 0.01) thinnest = Math.min(thinnest, reach(z))
    const front = Math.max(...row.map((c) => c.ahead + c.radius)), rear = Math.min(...row.map((c) => c.ahead - c.radius))
    // 比半徑還短的東西就是一個圓，會稍微超出頭尾；夠長的則剛好切齊
    const flush = row.length === 1 ? front >= to && rear <= from : Math.abs(front - to) < 1e-9 && Math.abs(rear - from) < 1e-9
    ok(flush && (thinnest === Infinity || thinnest > radius * 0.86),
      `一排圓蓋住 ${from}～${to}，中間最窄處仍有 0.86 個半徑寬`,
      `${row.length} 個圓，最窄 ${thinnest === Infinity ? '—' : thinnest.toFixed(3)}`)
  }

  // 身體軸線上每一點離障礙物多遠（最近的那一點）
  const clearance = (w, solid, from, to) => {
    const heading = w.fwd.clone().multiplyScalar(Math.cos(w.facing)).addScaledVector(w.right, Math.sin(w.facing))
    let least = Infinity
    for (let z = from; z <= to + 1e-9; z += 0.02) {
      const v = w.pos.clone().multiplyScalar(R).addScaledVector(heading, z).sub(solid.center)
      const h = v.dot(solid.axis)
      if (h < -1 || h > solid.height) continue   // 繞到星球另一邊就不算了
      least = Math.min(least, v.addScaledVector(solid.axis, -h).length() - solid.radius)
    }
    return least
  }
  const SPAN = { drive: [0, 1.6], ride: [-0.8, 0.8] }

  for (const profile of ['drive', 'ride']) {
    const [from, to] = SPAN[profile]
    const label = profile === 'drive' ? '推車' : '騎馬'

    // 正面撞樹
    const tree = cylinderCollider(new THREE.Vector3(0, R, 3), up, 0.4, 2)
    const w = createWalker({ planet: flat, palette, startDir: up.clone(), colliders: [tree] })
    w.fwd.set(0, 0, 1)
    w.setProfile(profile)
    for (let i = 0; i < 360; i++) w.update(1 / 120, 1, 0)
    const head = clearance(w, tree, from, to)
    ok(head > -0.01, `${label}正面撞樹：最前端停在樹外`, `最近處離樹皮 ${head.toFixed(3)}`)

    // 樹在斜前方，車身側面擦過去
    for (const offset of [0.25, 0.5]) {
      const side = cylinderCollider(new THREE.Vector3(offset, R, 3), up, 0.4, 2)
      const s = createWalker({ planet: flat, palette, startDir: up.clone(), colliders: [side] })
      s.fwd.set(0, 0, 1)
      s.setProfile(profile)
      // 頭尾是圓的，樹可以貼著圓角；車身中段則要讓出半個車寬
      let least = Infinity, flank = Infinity
      for (let i = 0; i < 120; i++) {
        s.update(1 / 120, 1, 0)
        least = Math.min(least, clearance(s, side, from, to))
        flank = Math.min(flank, clearance(s, side, from + 0.36, to - 0.36))
      }
      const passed = s.pos.z * R > 4
      ok(flank > 0.2, `${label}擦過偏 ${offset} 的樹：車身中段和樹皮保持半個車寬`, `中段最近 ${flank.toFixed(3)}`)
      ok(least > -0.06 && passed, `${label}擦過偏 ${offset} 的樹：滑過去了，全程沒有穿進去`, `最近處離樹皮 ${least.toFixed(3)}`)
    }

    // 停在樹旁邊原地掉頭：前端掃過去時把人往後推，而不是穿過樹
    const post = cylinderCollider(new THREE.Vector3(0.9, R, 0.2), up, 0.3, 2)
    const t = createWalker({ planet: flat, palette, startDir: up.clone(), colliders: [post] })
    t.fwd.set(0, 0, 1)
    t.setProfile(profile)
    let least = Infinity
    for (let i = 0; i < 480; i++) { t.update(1 / 120, 0, 1); least = Math.min(least, clearance(t, post, from, to)) }
    for (let i = 0; i < 480; i++) { t.update(1 / 120, 0, -1); least = Math.min(least, clearance(t, post, from, to)) }
    ok(least > -0.06, `${label}在柱子旁左右橫移轉身：沒有掃進柱子`, `最近處 ${least.toFixed(3)}`)
  }

  // 走路不受影響：還是只有身體一個圓
  const afoot = createWalker({ planet: flat, palette, startDir: up.clone() })
  ok(afoot.footprint.length === 1 && afoot.footprint[0].ahead === 0, '走路只有身體一個圓')
  afoot.setProfile('drive')
  const cartNose = Math.max(...afoot.footprint.map((c) => c.ahead + c.radius))
  ok(afoot.footprint.length >= 4 && Math.abs(cartNose - 1.6) < 1e-9, '推車：身體加上一路排到車頭的圓', `${afoot.footprint.length} 個圓，最前端 ${cartNose.toFixed(2)}`)
}

/* 24. 龍在天上盤旋 -------------------------------------------------------- */
{
  const at = {}
  const orbit = R + FLIGHT.height
  let low = Infinity, high = -Infinity, skew = 0, jump = 0, off = 0, slowest = Infinity, fastest = 0
  const prev = new THREE.Vector3()
  const corners = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((c) => new THREE.Vector3(...c))
  const nearest = corners.map(() => Infinity)
  const dt = 0.05
  for (let i = 0; i <= (20 * 60) / dt; i++) {
    flightAt(i * dt, R, at)
    const r = at.position.length()
    low = Math.min(low, r); high = Math.max(high, r)
    skew = Math.max(skew, Math.abs(at.forward.dot(at.up)), Math.abs(at.forward.length() - 1), Math.abs(at.up.length() - 1))
    off = Math.max(off, Math.abs(at.up.angleTo(at.centre) - FLIGHT.spread))
    if (i > 0) {
      const step = prev.distanceTo(at.position)
      jump = Math.max(jump, step)
      slowest = Math.min(slowest, step / dt); fastest = Math.max(fastest, step / dt)
      // 朝向要跟實際移動方向一致
      skew = Math.max(skew, 1 - at.position.clone().sub(prev).normalize().dot(at.forward) > 0.05 ? 1 : 0)
    }
    prev.copy(at.position)
    corners.forEach((c, k) => { nearest[k] = Math.min(nearest[k], at.up.angleTo(c)) })
  }
  ok(low >= orbit - FLIGHT.swell - 1e-6 && high <= orbit + FLIGHT.swell + 1e-6 && low > R + 4,
    '龍一直在高空，不會撞山也不會飛走', `離地心 ${low.toFixed(1)}～${high.toFixed(1)}，星球半徑 ${R}`)
  ok(skew < 1e-6, '朝向是單位向量、貼著球面，而且和實際飛的方向一致')
  ok(off < 1e-6, '一直繞著一個中心點轉圈（所以看起來是盤旋，不是直直飛過）')
  ok(jump < 0.5 && slowest > 2 && fastest < 7, '飛得連續，速度穩定', `每秒 ${slowest.toFixed(1)}～${fastest.toFixed(1)}`)
  ok(Math.max(...nearest) < 0.35, '二十分鐘內飛過星球的每一面，包括南北極',
    `離六個方向最近分別 ${nearest.map((a) => (a * 180 / Math.PI).toFixed(0) + '°').join('、')}`)
}

/* 26. 不同的星球 ---------------------------------------------------------- */
{
  console.log('\n26. 不同的星球，以及彼此的天空')
  const up = new THREE.Vector3(0, 1, 0)

  // 資料本身站得住
  ok(new Set(PLANETS.map((p) => p.id)).size === PLANETS.length && new Set(PLANETS.map((p) => p.name)).size === PLANETS.length
    && PLANETS.length >= 4, '每顆星球的代號和名字都不重複', `${PLANETS.length} 顆：${PLANETS.map((p) => p.name).join('、')}`)
  ok(PLANETS.every((p) => PALETTES[p.palette]) && new Set(PLANETS.map((p) => p.palette)).size === PLANETS.length,
    '每顆用一組存在的配色，而且彼此不同')
  // 預設值要落在面板滑桿的範圍和刻度上，不然滑桿會顯示成別的數字
  const onGrid = (v, min, max, step) => v >= min - 1e-9 && v <= max + 1e-9 && Math.abs(v / step - Math.round(v / step)) < 1e-6
  ok(PLANETS.every((p) => onGrid(p.amplitude, 0.4, 4, 0.1) && onGrid(p.seaLevel, 0, 0.8, 0.02)
    && onGrid(p.treeDensity, 0, 0.6, 0.02) && onGrid(p.daySpeed, 0, 0.09, 0.003)), '地形和時間的設定都在滑桿的範圍與刻度上')
  ok(planetById(DEFAULT_PLANET) === PLANETS[0] && planetById('沒有這顆') === PLANETS[0] && planetById(null) === PLANETS[0],
    '認不得的代號（例如舊存檔）回到預設星球')
  const RULES = (p) => [p.amplitude, p.seaLevel, p.treeDensity, p.gravity, p.daySpeed, p.pay, p.dragon, p.climate.cold, p.climate.wet]
  let fewest = Infinity
  for (const a of PLANETS) for (const b of PLANETS) {
    if (a === b) continue
    const ra = RULES(a), rb = RULES(b)
    fewest = Math.min(fewest, ra.filter((v, i) => v !== rb[i]).length)
  }
  ok(fewest >= 4, '任兩顆星球至少有四項設定不同', `最像的一對差 ${fewest} 項`)

  // 真的生成出來量：特色不是只寫在說明文字裡
  const survey = (p, climate = p.climate) => {
    const planet = createPlanet({
      radius: R, detail: 9, seed: p.seed, amplitude: p.amplitude, seaLevel: p.seaLevel,
      palette: PALETTES[p.palette], climate,
    })
    const total = planet.mesh.geometry.attributes.position.count / 3
    const share = (biome) => planet.faces.filter((f) => f.biome === biome).length / planet.faces.length
    let peak = 0
    const pos = planet.mesh.geometry.attributes.position
    for (let i = 0; i < pos.count; i++) peak = Math.max(peak, Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i)) - R)
    return { land: planet.faces.length / total, tundra: share('tundra'), forest: share('forest'), desert: share('desert'), peak }
  }
  const S = Object.fromEntries(PLANETS.map((p) => [p.id, survey(p)]))
  const most = (key) => PLANETS.reduce((a, b) => (S[a.id][key] >= S[b.id][key] ? a : b)).id
  const least = (key) => PLANETS.reduce((a, b) => (S[a.id][key] <= S[b.id][key] ? a : b)).id
  const pct = (v) => (v * 100).toFixed(0) + '%'
  ok(least('land') === 'isles' && S.isles.land < S.meadow.land * 0.75, '群島星陸地最少',
    PLANETS.map((p) => `${p.name} ${pct(S[p.id].land)}`).join('、'))
  ok(most('forest') === 'autumn' && S.autumn.forest > S.meadow.forest * 1.4, '秋林星森林比例最高',
    PLANETS.map((p) => `${p.name} ${pct(S[p.id].forest)}`).join('、'))
  ok(most('tundra') === 'frost' && S.frost.tundra > 0.4, '霜原星凍原最多，佔陸地四成以上',
    PLANETS.map((p) => `${p.name} ${pct(S[p.id].tundra)}`).join('、'))
  ok(most('peak') === 'amethyst' && S.amethyst.peak > S.meadow.peak * 1.5, '紫晶星的山最高',
    PLANETS.map((p) => `${p.name} ${S[p.id].peak.toFixed(2)}`).join('、'))

  // 氣候只移動分界，不改規則：同一顆星球調冷、調濕
  const base = survey(PLANETS[0], { cold: 0, wet: 0 })
  const colder = survey(PLANETS[0], { cold: 0.3, wet: 0 })
  const wetter = survey(PLANETS[0], { cold: 0, wet: 0.2 })
  ok(colder.tundra > base.tundra + 0.15 && Math.abs(colder.land - base.land) < 1e-9, '調冷：凍原變多，海陸不變',
    `凍原 ${pct(base.tundra)} → ${pct(colder.tundra)}`)
  ok(wetter.forest > base.forest + 0.1 && wetter.desert < base.desert, '調濕：森林變多、沙漠變少',
    `森林 ${pct(base.forest)} → ${pct(wetter.forest)}，沙漠 ${pct(base.desert)} → ${pct(wetter.desert)}`)
  const same = survey(PLANETS[0], undefined), again = survey({ ...PLANETS[0], climate: undefined })
  ok(Math.abs(same.tundra - base.tundra) < 1e-9 && Math.abs(again.forest - base.forest) < 1e-9, '沒給氣候時和原本的星球一模一樣')

  // 重力
  const flat = { radius: R, seaLevel: 0, heightAt: () => 0.5, surfaceRadius: () => R }
  const hop = (gravity) => {
    const w = createWalker({ planet: flat, palette, startDir: up.clone(), gravity })
    let apex = 0, air = 0
    w.update(1 / 240, 0, 0, true)
    for (let i = 0; i < 2400; i++) {
      const info = w.update(1 / 240, 0, 0)
      apex = Math.max(apex, w.altitude)
      if (info.grounded) break
      air += 1 / 240
    }
    return { apex, air }
  }
  const normal = hop(1), light = hop(0.5), unset = hop(undefined)
  ok(Math.abs(light.apex / normal.apex - 2) < 0.05 && Math.abs(light.air / normal.air - 2) < 0.05,
    '重力減半：跳兩倍高、滯空兩倍久', `高度 ${normal.apex.toFixed(2)} → ${light.apex.toFixed(2)}，滯空 ${normal.air.toFixed(2)}s → ${light.air.toFixed(2)}s`)
  ok(Math.abs(unset.apex - normal.apex) < 1e-9, '沒給重力時就是原本的重力')

  // 報酬倍率
  const residents = assignResidents(mockBuildings, mulberry32(5))
  const offerAt = (pay) => makeOffer({ residents, rng: mulberry32(11), radius: R, pay })
  const plain = offerAt(undefined), rich = offerAt(1.4)
  ok(rich.reward === Math.round(baseReward(rich.optimal, rich.kind) * 1.4) && rich.optimal === plain.optimal
    && rich.kind === plain.kind && plain.reward === baseReward(plain.optimal, plain.kind),
    '報酬倍率只改金額，不改單子本身', `同一張單 ${plain.reward} → ${rich.reward}`)

  // 天空
  const deg = (r) => (r * 180) / Math.PI
  const ORBIT_MAX = 48, STARS_FROM = 400   // main.js: 軌道鏡頭最遠、星星最近
  let asymmetry = 0, tightest = Infinity, wrong = 0, closest = Infinity, smallest = Infinity, biggest = 0
  for (const here of PLANETS) {
    const sky = skyFrom(here.id)
    if (sky.length !== PLANETS.length - 1 || sky.some((s) => s.planet.id === here.id)) wrong++
    for (const s of sky) {
      if (Math.abs(Math.hypot(...s.direction) - 1) > 1e-9 || Math.abs(Math.hypot(...s.offset) - s.distance) > 1e-9) wrong++
      // 是真實位置，沒有壓縮：偏移就是兩顆的座標差
      if (s.offset.some((c, i) => Math.abs(c - (s.planet.at[i] - here.at[i])) > 1e-9)) wrong++
      // 從那一顆看回來，剛好是反方向、同樣遠
      const back = skyFrom(s.planet.id).find((o) => o.planet.id === here.id)
      asymmetry = Math.max(asymmetry, Math.hypot(...s.offset.map((c, i) => c + back.offset[i])))
      closest = Math.min(closest, s.distance)
      const across = deg(2 * Math.asin(PLANET_RADIUS / s.distance))
      smallest = Math.min(smallest, across); biggest = Math.max(biggest, across)
    }
    for (const a of sky) for (const b of sky) {
      if (a === b) continue
      const between = Math.acos(THREE.MathUtils.clamp(a.direction.reduce((sum, c, i) => sum + c * b.direction[i], 0), -1, 1))
      tightest = Math.min(tightest, deg(between - Math.asin(PLANET_RADIUS / a.distance) - Math.asin(PLANET_RADIUS / b.distance)))
    }
  }
  ok(wrong === 0, `每顆星球的天空裡都有另外 ${PLANETS.length - 1} 顆，位置就是它們在太空中真正的位置`)
  ok(asymmetry < 1e-9, '天空彼此一致：甲看乙在哪裡，乙看甲就在正反方向、一樣遠')
  ok(closest > ORBIT_MAX + PLANET_RADIUS * 2 + 5, '軌道鏡頭拉到最遠也碰不到隔壁星球',
    `最近的兩顆相距 ${closest.toFixed(0)}，鏡頭最遠 ${ORBIT_MAX}`)
  ok(widestGap() + ORBIT_MAX + PLANET_RADIUS * 1.2 < STARS_FROM, '從軌道上看，最遠的星球也比星星近，不會有星星透出來',
    `最遠相距 ${widestGap().toFixed(0)}，星星從 ${STARS_FROM} 起`)
  ok(smallest > 4 && biggest < 16, '遠方星球看起來不會小到看不見，也不會大到佔滿天空',
    `視角寬 ${smallest.toFixed(1)}°～${biggest.toFixed(1)}°`)
  ok(tightest > 5, '任何一片天空裡，兩顆星球的邊緣都不會疊在一起', `最近的一對邊緣相隔 ${tightest.toFixed(0)}°`)

  // 掛在天上的就是那顆星球的縮小版
  const made = createNeighbours({ fromId: 'meadow', angles: { frost: 1.25 } })
  ok(made.bodies.length === 4 && made.group.children.length === 4
    && made.bodies.every((b) => b.pivot.position.distanceTo(new THREE.Vector3().fromArray(b.planet.at)) < 1e-9),
    '站在綠野星上，天上掛著另外四顆，各在自己的位置', made.bodies.map((b) => `${b.planet.name} ${b.pivot.position.length().toFixed(0)}`).join('、'))
  // 和降落後是同一顆、同樣大：同一個方向的海陸高度一致
  const amethyst = planetById('amethyst')
  const full = createPlanet({ radius: R, detail: 12, seed: amethyst.seed, amplitude: amethyst.amplitude, seaLevel: amethyst.seaLevel, palette: PALETTES.alien, climate: amethyst.climate })
  const far = made.bodies.find((b) => b.planet.id === 'amethyst').mesh.geometry.attributes.position
  let worst = 0
  const probe = new THREE.Vector3()
  for (let i = 0; i < far.count; i += 7) {
    probe.set(far.getX(i), far.getY(i), far.getZ(i))
    const r = probe.length()
    worst = Math.max(worst, Math.abs(r - full.surfaceRadius(probe.normalize())))
  }
  ok(worst < 0.25, '遠方的紫晶星和降落後的紫晶星一樣大、山海在同樣的地方', `地表高度最多差 ${worst.toFixed(3)}（山高約 2）`)
  ok(Math.abs(made.angles().frost - 1.25) < 1e-9 && made.angles().isles === 0, '星球轉到哪一面會被記住，換角色時不會跳回原位')
  const frostBody = made.bodies.find((b) => b.planet.id === 'frost')
  const colours = new Set()
  const col = frostBody.mesh.geometry.attributes.color
  for (let i = 0; i < col.count; i += 3) colours.add(new THREE.Color(col.getX(i), col.getY(i), col.getZ(i)).getHexString())
  const tundraHex = new THREE.Color(PALETTES.arctic.tundra).getHexString()
  const grassHex = new THREE.Color(PALETTES.medieval.grass).getHexString()
  ok(colours.has(tundraHex) && !colours.has(grassHex), '遠處的霜原星用的是它自己的配色和氣候', `${colours.size} 種顏色`)
  made.update(1, new THREE.Vector3(1, 0, 0), 1)
  const byDay = made.bodies[0].mesh.material.opacity
  made.update(1, new THREE.Vector3(1, 0, 0), 0)
  ok(byDay < 0.7 && made.bodies[0].mesh.material.opacity === 1 && made.bodies[0].mesh.rotation.y > 0.05,
    '白天變淡、晚上清楚，而且會慢慢自轉', `白天不透明度 ${byDay}`)
  ok(made.bodies.every((b) => !b.mesh.castShadow), '遠處的星球不投影子到腳下的星球上')
}

/* 27. 轉場：飛過太空、降落、起飛 ------------------------------------------ */
{
  console.log('\n27. 轉場：鏡頭一路飛過去，不切畫面')
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  const deg = (r) => (r * 180) / Math.PI
  const STARS_FROM = 400
  const pose = { position: V(0, 0, 0), look: V(0, 0, 0), up: V(0, 1, 0) }

  ok(smoother(0) === 0 && smoother(1) === 1 && Math.abs(smoother(0.5) - 0.5) < 1e-12 && smoother(-3) === 0 && smoother(9) === 1
    && smoother(0.01) < 1e-4 && 1 - smoother(0.99) < 1e-4, '緩動曲線：頭尾速度都是零，超出範圍就停住')
  ok(deepSpace(0) === 0 && deepSpace(1) === 0 && deepSpace(0.3) === 1 && deepSpace(0.5) === 1 && deepSpace(0.7) === 1,
    '飛行中段完全算在太空裡，兩頭才回到星球的光線')

  // 從每顆星球飛到每顆星球，鏡頭從各種角度、各種高度出發
  const starts = []
  for (const y of [-0.9, -0.4, 0, 0.4, 0.9]) for (let k = 0; k < 8; k++) {
    const ring = Math.sqrt(1 - y * y), ang = (k / 8) * Math.PI * 2 + y
    starts.push(V(Math.cos(ang) * ring, y, Math.sin(ang) * ring))
  }
  let trips = 0, nearest = Infinity, endOff = 0, startOff = 0, jerk = 0, lookOff = 0, shortest = Infinity, longest = 0
  let handNear = Infinity, handView = Infinity, handDark = 0, inView = 0, sharpest = 0, farthestSeen = 0
  const everyone = PLANETS.map((p) => V(...p.at))
  const prev = V(0, 0, 0), step = V(0, 0, 0), prevStep = V(0, 0, 0)
  for (const A of PLANETS) for (const B of PLANETS) {
    if (A === B) continue
    const from = V(...A.at), to = V(...B.at)
    for (const dir of starts) for (const height of [14, 32, 48]) {
      const start = from.clone().addScaledVector(dir, height)
      const flight = createFlight({ start, from, to })
      trips++
      shortest = Math.min(shortest, flight.duration); longest = Math.max(longest, flight.duration)
      const N = 400
      for (let i = 0; i <= N; i++) {
        const s = i / N
        flight.at(s, pose)
        nearest = Math.min(nearest, pose.position.distanceTo(from) - Math.min(CROSSING.clear, height), pose.position.distanceTo(to) - CROSSING.clear)
        if (i === 0) { startOff = Math.max(startOff, pose.position.distanceTo(start), pose.look.distanceTo(from)) }
        if (i % 20 === 0) for (const p of everyone) farthestSeen = Math.max(farthestSeen, pose.position.distanceTo(p))
        if (i > 0) {
          step.subVectors(pose.position, prev)
          jerk = Math.max(jerk, step.length() * N / flight.duration)   // 這一步換算成每秒的速度
          // 轉彎不能太急：相鄰兩步的方向差
          if (i > 1 && step.length() > 1e-3 && prevStep.length() > 1e-3) sharpest = Math.max(sharpest, step.angleTo(prevStep))
          prevStep.copy(step)
        }
        prev.copy(pose.position)
      }
      endOff = Math.max(endOff, Math.abs(pose.position.distanceTo(to) - CROSSING.standOff), pose.position.distanceTo(flight.end))
      lookOff = Math.max(lookOff, pose.look.distanceTo(to))
      // 換手那一刻：兩顆都夠遠，而且被留下的那顆在鏡頭背後（看不到它變成簡化版）
      if (deepSpace(flight.handOver) < 1) handDark++
      flight.at(flight.handOver, pose)
      handNear = Math.min(handNear, pose.position.distanceTo(to))
      const gaze = pose.look.clone().sub(pose.position).normalize()
      const toOld = from.clone().sub(pose.position)
      const edge = toOld.angleTo(gaze) - Math.asin(Math.min(1, PLANET_RADIUS * 1.2 / toOld.length()))
      handView = Math.min(handView, edge)
      if (edge < CROSSING.outOfView) inView++
    }
  }
  ok(startOff < 1e-9, `${trips} 趟飛行都從鏡頭原本的位置、看著原本的星球開始`)
  ok(endOff < 1e-6 && lookOff < 1e-9, `都停在目的地上空 ${CROSSING.standOff}，正對著它`)
  ok(nearest > -1e-6, `全程不穿過任何一顆星球（離球心至少 ${CROSSING.clear}）`)
  ok(jerk < 110 && sharpest < 0.35, '飛得平順：沒有瞬間移動，也沒有急轉彎', `最快每秒 ${jerk.toFixed(0)}，相鄰兩步最多轉 ${deg(sharpest).toFixed(1)}°`)
  ok(farthestSeen + PLANET_RADIUS * 1.2 < STARS_FROM, '飛行途中離任何一顆星球都比星星近', `最遠 ${farthestSeen.toFixed(0)}，星星從 ${STARS_FROM} 起`)
  ok(shortest >= CROSSING.minTime && longest <= CROSSING.maxTime, '飛行時間不會短到看不清，也不會久到無聊', `${shortest.toFixed(1)}～${longest.toFixed(1)} 秒`)
  ok(handDark === 0 && handNear > 40, '兩顆星球在飛行中段換手：那時光線和天空已是太空的樣子，目的地還在遠處（樹和房子長出來時看不出來）',
    `換手時離目的地至少 ${handNear.toFixed(0)}`)
  // 16:9 畫面的半對角視角約 40°
  ok(inView === 0, '換手時被留下的星球已經在畫面之外（看不到它變成簡化版）',
    `${trips} 趟裡有 ${inView} 趟還看得到；它的邊緣離視線中心至少 ${deg(handView).toFixed(0)}°`)

  // 降落：從軌道降到角色背後。地面起伏用假的山來測。
  const bumpy = (dir) => R + 1.5 * Math.max(0, Math.sin(dir.x * 5) * Math.cos(dir.z * 4)) + 1.3
  let glides = 0, under = 0, snap = 0, landOff = 0, upOff = 0, fastestGlide = 0, slowLand = Infinity, longLand = 0
  for (const camDir of starts) for (const spotDir of starts.filter((_, i) => i % 5 === 0)) {
    const from = { position: camDir.clone().multiplyScalar(32), look: V(0, 0, 0), up: V(0, 1, 0) }
    const feet = spotDir.clone().multiplyScalar(R)
    const goal = spotDir.clone().multiplyScalar(R + 3.4).addScaledVector(V(0, 1, 0).cross(spotDir).normalize(), 7)
    if (goal.length() < bumpy(goal.clone().normalize())) goal.setLength(bumpy(goal.clone().normalize()))
    const to = { position: goal, look: feet.clone().addScaledVector(spotDir, 1), up: spotDir.clone() }
    const glide = createGlide({ from, to, floor: bumpy })
    glides++
    slowLand = Math.min(slowLand, glide.duration); longLand = Math.max(longLand, glide.duration)
    const N = 300
    for (let i = 0; i <= N; i++) {
      glide.at(i / N, pose)
      if (i === 0) snap = Math.max(snap, pose.position.distanceTo(from.position), pose.look.distanceTo(from.look), pose.up.distanceTo(from.up))
      if (pose.position.length() < bumpy(pose.position.clone().normalize()) - 1e-6) under++
      if (Math.abs(pose.up.length() - 1) > 1e-9) upOff = 1
      if (i > 0) fastestGlide = Math.max(fastestGlide, pose.position.distanceTo(prev) * N / glide.duration)
      prev.copy(pose.position)
    }
    landOff = Math.max(landOff, pose.position.distanceTo(to.position), pose.look.distanceTo(to.look), pose.up.distanceTo(to.up))
  }
  ok(snap < 1e-9 && landOff < 1e-9, `${glides} 次降落都從軌道鏡頭原位開始，停在角色背後的跟隨鏡頭位置（之後不會跳一下）`)
  ok(under === 0, '降落途中鏡頭不會鑽進地面，角色在星球背面時是繞過去而不是穿過去')
  ok(upOff === 0 && fastestGlide < 60, '鏡頭的「上方」一路轉正，速度平順', `最快每秒 ${fastestGlide.toFixed(0)}`)
  ok(slowLand >= GLIDE.time - 1e-9 && longLand <= GLIDE.time + Math.PI * GLIDE.perRadian + 1e-9, '降落時間隨要繞多遠而定',
    `${slowLand.toFixed(1)}～${longLand.toFixed(1)} 秒`)

  // 目標在途中移動（角色身後的鏡頭位置每一格都重算）也接得上
  const moving = { position: V(0, R + 3, 7), look: V(0, R + 1, 0), up: V(0, 1, 0) }
  const chase = createGlide({ from: { position: V(30, 8, 0), look: V(0, 0, 0), up: V(0, 1, 0) }, to: moving })
  for (let i = 0; i <= 100; i++) { moving.position.x = i * 0.01; moving.look.x = i * 0.01; chase.at(i / 100, pose) }
  ok(pose.position.distanceTo(moving.position) < 1e-9 && pose.look.distanceTo(moving.look) < 1e-9, '目標邊降邊動，最後仍然剛好接上')

  // 起飛是反過來：原地升到軌道
  const ground = { position: V(2, R + 3, 6), look: V(0, R + 1, 0), up: V(0, 1, 0).applyAxisAngle(V(1, 0, 0), 0.2) }
  const orbit = { position: ground.position.clone().setLength(32), look: V(0, 0, 0), up: V(0, 1, 0) }
  const rise = createGlide({ from: ground, to: orbit })
  let lowest = Infinity
  for (let i = 0; i <= 100; i++) { rise.at(i / 100, pose); lowest = Math.min(lowest, pose.position.length()) }
  ok(pose.position.distanceTo(orbit.position) < 1e-9 && pose.look.length() < 1e-9 && pose.up.distanceTo(orbit.up) < 1e-9
    && lowest >= ground.position.length() - 1e-9 && Math.abs(rise.duration - GLIDE.time) < 1e-6,
    '起飛：直直升到軌道高度，看回星球中心，不會先往下掉')
}

/* 28. 存檔，以及天上那顆被指到的星球 -------------------------------------- */
{
  console.log('\n28. 存檔：金幣、升級、各星球的紀錄')
  const run = (reward, ratio, grade = 'A', time = 20) => ({ reward, ratio, grade, time, efficiency: 1 / ratio })

  const p = createProgress()
  ok(p.delivered === 0 && Object.keys(p.records).length === 0, '新的進度：沒送過貨，沒有任何星球的紀錄')

  const first = noteDelivery(p, 'meadow', run(40, 1.6, 'B', 31))
  const worse = noteDelivery(p, 'meadow', run(30, 2.1, 'C', 40))
  const better = noteDelivery(p, 'meadow', run(55, 1.2, 'S', 18))
  noteDelivery(p, 'frost', run(70, 1.9, 'B', 44))
  ok(p.coins === 195 && p.delivered === 4, '每送一件：金幣入帳，累計件數加一', `${p.coins} 金幣、${p.delivered} 件`)
  ok(first && !worse && better && p.records.meadow.best.grade === 'S' && p.records.meadow.best.time === 18,
    '同一顆星球只留最好的一趟（繞路最少的）')
  ok(p.records.meadow.delivered === 3 && p.records.frost.delivered === 1 && p.records.frost.best.grade === 'B',
    '各星球的件數和紀錄分開算', `綠野 ${p.records.meadow.delivered} 件、霜原 ${p.records.frost.delivered} 件`)
  ok(recordFor(p, 'isles').delivered === 0 && recordFor(p, 'isles').best === null, '還沒去過的星球：零件、沒有紀錄')

  p.coins += 1000
  buy(p, 'boots'); buy(p, 'boots'); buy(p, 'lantern'); buy(p, 'cartBed')
  const text = JSON.stringify(toSave(p))
  const back = fromSave(JSON.parse(text))
  ok(JSON.stringify(toSave(back)) === text && back.coins === p.coins && back.levels.boots === 2 && back.levels.lantern === 1
    && back.records.meadow.best.time === 18 && back.delivered === 4,
    '存起來再讀回來一模一樣', `${text.length} 個字元`)
  ok(JSON.stringify(effectsOf(back.levels, PROFILES)) === JSON.stringify(effectsOf(p.levels, PROFILES)),
    '讀回來的升級效果和存之前相同')
  back.coins = 0; back.records.meadow.best.time = 1; back.levels.boots = 0
  ok(p.coins > 0 && p.records.meadow.best.time === 18 && p.levels.boots === 2, '存檔資料和遊戲中的進度互不牽連')

  // 壞掉的、別的版本的、被亂改過的存檔
  const fresh = JSON.stringify(toSave(createProgress()))
  const same = (data) => JSON.stringify(toSave(fromSave(data))) === fresh
  ok([null, undefined, 42, 'x', [], {}, { v: SAVE_VERSION + 1, coins: 999 }, { coins: 999 }].every(same),
    '沒有存檔、格式不對、版本不同：都當作重新開始，不會出錯')
  const odd = fromSave({
    v: SAVE_VERSION, coins: -50, delivered: 'many',
    levels: { boots: 99, satchel: -3, lantern: 1.7, cheat: 5, cartBed: null },
    records: { meadow: { delivered: 2.9, best: { grade: 'S', time: -1, efficiency: 1, ratio: 1 } }, x: 'no', frost: { delivered: 7 } },
  })
  ok(odd.coins === 0 && odd.delivered === 0, '負的金幣、不是數字的件數：歸零')
  ok(odd.levels.boots === maxLevel('boots') && odd.levels.satchel === 0 && odd.levels.lantern === 1
    && odd.levels.cartBed === 0 && !('cheat' in odd.levels),
    '升級等級不會超過上限，不認識的升級丟掉', `靴子 ${odd.levels.boots}/${maxLevel('boots')}`)
  ok(odd.records.meadow.delivered === 2 && odd.records.meadow.best === null && !('x' in odd.records)
    && odd.records.frost.delivered === 7 && odd.records.frost.best === null,
    '紀錄裡不合理的最佳成績丟掉，件數照留')
  ok(costOf(odd, 'boots') === null && canBuy(odd, 'satchel') === false, '讀回來的進度照常能用在商店規則上')
  const huge = fromSave({ v: SAVE_VERSION, coins: Infinity, levels: {}, records: Object.fromEntries(Array.from({ length: 500 }, (_, i) => ['p' + i, { delivered: 1 }])) })
  ok(huge.coins === 0 && Object.keys(huge.records).length <= 64, '無限大的金幣、塞爆的紀錄表都擋下來')

  // 天上被指到的那一顆要看得出來
  const sky = createNeighbours({ fromId: 'meadow', makeAtmosphere: () => new THREE.Mesh(
    new THREE.SphereGeometry(1, 4, 4),
    new THREE.ShaderMaterial({ uniforms: { uSun: { value: new THREE.Vector3() }, uDay: { value: 1 } } }),
  ) })
  const sun = new THREE.Vector3(1, 0, 0)
  sky.update(0.1, sun, 1)
  const dim = sky.bodies.map((b) => [b.mesh.material.opacity, b.air.material.uniforms.uDay.value])
  sky.highlight('frost')
  sky.update(0.1, sun, 1)
  const lit = sky.bodies.find((b) => b.planet.id === 'frost')
  const rest = sky.bodies.filter((b) => b.planet.id !== 'frost')
  ok(lit.mesh.material.opacity === 1 && lit.air.material.uniforms.uDay.value > dim[0][1] * 2
    && rest.every((b) => b.mesh.material.opacity === dim[0][0] && b.air.material.uniforms.uDay.value === dim[0][1]),
    '大白天被指到的那顆星球變清楚、光暈變亮，其他幾顆不變')
  sky.highlight(null)
  sky.update(0.1, sun, 1)
  ok(lit.mesh.material.opacity === dim[0][0] && lit.air.material.uniforms.uDay.value === dim[0][1], '滑鼠移開就恢復原狀')
  sky.dispose()
}

/* 29. 太空船 -------------------------------------------------------------- */
{
  console.log('\n29. 太空船：停哪裡、怎麼飛')
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  const deg = (r) => (r * 180) / Math.PI

  // 在軌道上等的位置：在鏡頭這一側，偏離視線一點
  let offLine = [], wrongSide = 0, notUnit = 0
  for (const cam of [V(0, 10, 30), V(32, 0, 0), V(-5, -20, 12), V(0, 32, 0), V(0, -32, 0), V(1e-9, 14, 0)]) {
    const d = hoverDir(cam)
    if (Math.abs(d.length() - 1) > 1e-9) notUnit++
    if (d.dot(cam.clone().normalize()) < 0.9) wrongSide++
    offLine.push(deg(d.angleTo(cam)))
  }
  ok(notUnit === 0 && wrongSide === 0 && Math.min(...offLine) > 12 && Math.max(...offLine) < 22,
    '在軌道上等的位置：在鏡頭這一側、偏離正中央一點（鏡頭在南北極正上方也算得出來）',
    `偏離視線 ${Math.min(...offLine).toFixed(0)}°～${Math.max(...offLine).toFixed(0)}°`)
  // 鏡頭在 32、船在 15.5：畫面上離中心多遠（半視角 22.5°）
  const seenAt = (camR) => {
    const cam = V(0, 0, camR), at = hoverDir(cam).multiplyScalar(SHIP.hover)
    return deg(at.sub(cam).angleTo(V(0, 0, -1)))
  }
  ok(seenAt(32) > 6 && seenAt(32) < 20 && seenAt(48) < 20, '從軌道鏡頭看出去，船在畫面內、不在正中央',
    `離畫面中心 ${seenAt(32).toFixed(0)}°（鏡頭拉最遠時 ${seenAt(48).toFixed(0)}°）`)

  // 停在角色旁邊：五顆星球、各 40 個落腳點
  let tried = 0, clean = 0, wet = 0, far = 0, near = 0, steep = 0
  for (const P of PLANETS) {
    const planet = createPlanet({ radius: R, detail: 12, seed: P.seed, amplitude: P.amplitude, seaLevel: P.seaLevel, palette: PALETTES[P.palette], climate: P.climate })
    const land = planet.faces.filter((f) => f.land > 0.08 && f.land < 0.5)
    for (let i = 0; i < 40; i++) {
      const at = land[Math.floor((i / 40) * land.length)].position.clone().normalize()
      const forward = V(0, 1, 0).cross(at).normalize()
      if (forward.lengthSq() < 0.5) continue
      const right = forward.clone().cross(at).normalize()
      const spot = parkSpot({ planet, at, forward, right })
      tried++
      const gap = at.angleTo(spot.dir) * R
      if (Math.abs(gap - SHIP.reach) > 1e-6) far++
      if (gap < SHIP.room + 0.3) near++
      if (spot.score === 0) {
        clean++
        if (planet.heightAt(spot.dir) <= planet.seaLevel) wet++
        const g = planet.surfaceRadius(spot.dir)
        for (const t of [forward, right]) for (const sign of [1, -1]) {
          const rim = spot.dir.clone().addScaledVector(t, sign * SHIP.room / R).normalize()
          if (Math.abs(planet.surfaceRadius(rim) - g) > SHIP.tilt + 0.15) steep++
        }
      }
      if (Math.abs(parkedAt(planet, spot.dir).length() - planet.surfaceRadius(spot.dir)) > 1e-9) far++
    }
  }
  ok(far === 0 && near === 0, `${tried} 個落腳點：船都停在角色旁邊 ${SHIP.reach} 的地方，貼著地面，不會壓到人`)
  ok(wet === 0 && steep === 0 && clean / tried > 0.7, '找到的停機位是乾的、夠平的',
    `${clean}/${tried} 個找到乾淨的位置，其餘退而求其次（落水 ${wet}、太斜 ${steep}）`)

  // 右手邊被東西佔住就換一邊
  const flat = { radius: R, seaLevel: 0, heightAt: () => 1, surfaceRadius: () => R }
  const at = V(0, 1, 0), forward = V(0, 0, 1), right = V(1, 0, 0)
  const open = parkSpot({ planet: flat, at, forward, right })
  const tree = { center: open.dir.clone().multiplyScalar(R), bound: 0.8 }
  const moved = parkSpot({ planet: flat, at, forward, right, colliders: [tree] })
  ok(open.score === 0 && open.dir.dot(right) > 0.2 && Math.abs(open.dir.dot(forward)) < 0.05, '空地上：停在角色右手邊')
  ok(moved.score === 0 && moved.dir.clone().multiplyScalar(R).distanceTo(tree.center) >= tree.bound + SHIP.room - 1e-9,
    '右手邊有棵樹：換到旁邊沒東西的位置', `離樹 ${moved.dir.clone().multiplyScalar(R).distanceTo(tree.center).toFixed(2)}`)
  const sea = { ...flat, heightAt: () => -1 }
  const stuck = parkSpot({ planet: sea, at, forward, right })
  ok(stuck.score > 0 && Math.abs(stuck.dir.length() - 1) < 1e-9, '四周全是水：還是給一個位置，不會卡住')

  // 角色上下船
  let jump = 0, last = null
  for (let i = 0; i <= 100; i++) { const k = onGround('landing', i / 100); if (last !== null) jump = Math.max(jump, Math.abs(k - last), last - k); last = k }
  ok(onGround('landing', 0) === 0 && onGround('landing', SHIP.outFrom) === 0 && onGround('landing', 1) === 1 && jump < 0.12,
    '降落：角色在最後一段才慢慢出現，不是突然冒出來')
  ok(onGround('liftoff', 0) === 1 && onGround('liftoff', SHIP.aboardBy) === 0 && onGround('liftoff', 1) === 0
    && onGround('flight', 0.5) === 0, '起飛：角色一開始就上船；飛行途中都在船上')

  // 姿態
  const axes = (q) => [V(1, 0, 0), V(0, 1, 0), V(0, 0, 1)].map((a) => a.applyQuaternion(q))
  let badPose = 0
  for (const up of [V(0, 1, 0), V(1, 0, 0), V(0.3, -0.8, 0.5).normalize(), V(0, -1, 0)]) {
    for (const heading of [V(0, 0, 1), V(1, 1, 0).normalize(), up.clone()]) {
      const [, y, z] = axes(uprightAt(up, heading))
      if (y.distanceTo(up) > 1e-6 || Math.abs(z.dot(up)) > 1e-6 || Math.abs(z.length() - 1) > 1e-6) badPose++
      const tangent = heading.clone().addScaledVector(up, -heading.dot(up))
      if (tangent.length() > 0.1 && z.dot(tangent.normalize()) < 0.999) badPose++
    }
    const [x, y, z] = axes(sidelongAt(up))
    if (x.distanceTo(up.clone().negate()) > 1e-6 || Math.abs(y.dot(up)) > 1e-6 || Math.abs(z.dot(up)) > 1e-6) badPose++
  }
  ok(badPose === 0, '停在地上時船身直立、機鼻朝角色面對的方向；在軌道上側身對著星球（從外面看到側面）')

  // 飛行：帶著鏡頭飛
  const out = { position: V(0, 0, 0), quaternion: new THREE.Quaternion() }
  const cam = { position: V(0, 0, 0), look: V(0, 0, 0) }
  let trips = 0, startOff = 0, endOff = 0, inside = Infinity, behind = 0, offView = 0, noseOff = 0, fastest = 0
  const prev = V(0, 0, 0), f = V(0, 0, 0)
  for (const A of PLANETS) for (const B of PLANETS) {
    if (A === B) continue
    const from = V(...A.at), to = V(...B.at)
    for (const dir of [V(0, 0.3, 1), V(1, 0, 0.2), V(-0.4, -0.7, -0.5), V(0, 1, 0.01)]) for (const height of [14, 32, 48]) {
      const camStart = from.clone().addScaledVector(dir.clone().normalize(), height)
      const flight = createFlight({ start: camStart, from, to })
      const waitDir = hoverDir(camStart.clone().sub(from)), over = hoverDir(flight.end.clone().sub(to))
      const start = { position: from.clone().addScaledVector(waitDir, SHIP.hover), quaternion: sidelongAt(waitDir) }
      const end = { position: to.clone().addScaledVector(over, SHIP.hover), quaternion: sidelongAt(over) }
      const escort = createEscort({ start, end, from, to })
      trips++
      const N = 300
      for (let i = 0; i <= N; i++) {
        const s = i / N
        flight.at(s, cam)
        escort.at(s, cam, out)
        if (i === 0) startOff = Math.max(startOff, out.position.distanceTo(start.position), out.quaternion.angleTo(start.quaternion))
        inside = Math.min(inside, out.position.distanceTo(from), out.position.distanceTo(to))
        if (i > 0) fastest = Math.max(fastest, out.position.distanceTo(prev) * N / flight.duration)
        prev.copy(out.position)
        if (s >= SHIP.joinBy && s <= SHIP.partFrom) {
          // 「前方」是朝目的地的方向；被星球擋到時改成貼著星球外圍繞過去
          f.subVectors(to, cam.position).normalize()
          const rel = out.position.clone().sub(cam.position)
          const pushed = Math.min(out.position.distanceTo(from), out.position.distanceTo(to)) < SHIP.clear + 1e-6
          if (!pushed && Math.abs(rel.dot(f) - SHIP.lead.ahead) > 1e-6) behind++
          noseOff = Math.max(noseOff, deg(V(0, 0, 1).applyQuaternion(out.quaternion).angleTo(f)))
          // 鏡頭轉向目的地之後（全程 40% 起），船要在畫面裡
          if (s >= CROSSING.turnBy && !pushed) offView = Math.max(offView, deg(rel.angleTo(f.subVectors(cam.look, cam.position))))
        }
      }
      endOff = Math.max(endOff, out.position.distanceTo(end.position), out.quaternion.angleTo(end.quaternion))
    }
  }
  ok(startOff < 1e-6 && endOff < 1e-6, `${trips} 趟飛行：船從原本等的位置出發，到目的地上空等著，頭尾都沒有跳動`)
  ok(behind === 0 && offView < 16 && noseOff < 1e-3, '飛行中段船一直在鏡頭正前方、機鼻朝著飛的方向',
    `在鏡頭前 ${SHIP.lead.ahead}，離畫面中心最多 ${offView.toFixed(0)}°`)
  ok(inside > SHIP.clear - 1e-6 && fastest < 140, '船不會穿過任何一顆星球，也沒有瞬間移動',
    `離球心最近 ${inside.toFixed(1)}，最快每秒 ${fastest.toFixed(0)}`)

  // 升降：和鏡頭走同一種路線，落點就是停機位
  const hill = (d) => R + 1.2 * Math.max(0, Math.sin(d.x * 4))
  const bumpy = { radius: R, seaLevel: 0, heightAt: () => 1, surfaceRadius: hill }
  const spotDir = V(0.2, 0.5, 0.84).normalize()
  const down = createGlide({
    from: { position: hoverDir(V(-20, 5, -24)).multiplyScalar(SHIP.hover), look: V(0, 0, 0), up: V(0, 1, 0) },
    to: { position: parkedAt(bumpy, spotDir), look: V(0, 0, 0), up: V(0, 1, 0) },
    floor: hill,
  })
  const p = { position: V(0, 0, 0), look: V(0, 0, 0), up: V(0, 1, 0) }
  let under = 0
  for (let i = 0; i <= 200; i++) { down.at(i / 200, p); if (p.position.length() < hill(p.position.clone().normalize()) - 1e-6) under++ }
  ok(under === 0 && p.position.distanceTo(parkedAt(bumpy, spotDir)) < 1e-9, '降落：船從星球另一側繞過來也不會鑽進地面，最後剛好落在停機位上')
}

/* 30. 走回船上、太空中的東西、引擎 ------------------------------------------ */
{
  console.log('\n30. 走回船上才能起飛、隕石與漂流貨箱、引擎火焰與尾跡')
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  const deg = (r) => (r * 180) / Math.PI

  // 登船距離
  ok(SHIP.board > SHIP.reach + 0.5 && SHIP.board < SHIP.reach * 2,
    '登船距離比停機距離大一點：剛降落時站的地方一定在範圍內，走遠幾步就不在了',
    `停機 ${SHIP.reach}、登船 ${SHIP.board}`)

  // 操縱
  const steer = { x: 0, y: 0, roll: 0 }
  let over = 0, maxRoll = 0
  for (let i = 0; i < 60; i++) {
    steerShip(steer, 2, -1, 1 / 60)   // A 和 ← 一起按也只算一份
    if (Math.abs(steer.x) > SHIP.steer.x + 1e-9 || Math.abs(steer.y) > SHIP.steer.y + 1e-9) over++
    maxRoll = Math.max(maxRoll, Math.abs(steer.roll))
  }
  const held = { ...steer }
  for (let i = 0; i < 60; i++) steerShip(steer, 0, 0, 1 / 60)
  ok(over === 0 && held.x > SHIP.steer.x * 0.99 && held.y < -SHIP.steer.y * 0.99 && Math.abs(held.roll) < 0.02,
    '按住方向鍵一秒：船滑到邊界就停，不會超出範圍，到位後機身擺正', `右 ${held.x.toFixed(2)}、下 ${held.y.toFixed(2)}`)
  ok(maxRoll > 0.25 && maxRoll <= SHIP.steer.bank + 1e-9 && Math.abs(steer.x) < 0.01 && Math.abs(steer.roll) < 0.01,
    '移動途中機身會側傾，放開按鍵後回到正中', `最大側傾 ${deg(maxRoll).toFixed(0)}°`)
  const slow = { x: 0, y: 0, roll: 0 }
  for (let i = 0; i < 10; i++) steerShip(slow, 1, 1, 0.1)
  ok(slow.x <= SHIP.steer.x + 1e-9 && slow.x > SHIP.steer.x * 0.99, '畫面很卡（每秒 10 格）時操縱也不會衝過頭')

  // 引擎
  let outOfRange = 0
  for (const kind of ['flight', 'liftoff', 'landing', undefined]) for (let i = 0; i <= 100; i++) {
    const k = thrustFor(kind, i / 100, false)
    if (!(k >= 0 && k <= 1)) outOfRange++
  }
  ok(outOfRange === 0 && thrustFor(undefined, 0, true) === 0 && thrustFor(undefined, 0, false) === SHIP.idle,
    '引擎出力永遠在 0～1 之間：停在地上熄火，在軌道上怠速')
  ok(thrustFor('liftoff', 0.15) > 0.9 && thrustFor('flight', 0.5) === 1 && thrustFor('landing', 1) === 0
    && Math.abs(thrustFor('flight', 0) - SHIP.idle) < 1e-9 && Math.abs(thrustFor('flight', 1) - SHIP.idle) < 1e-6
    && Math.abs(thrustFor('liftoff', 1) - SHIP.idle) < 1e-9 && Math.abs(thrustFor('landing', 0) - SHIP.idle) < 1e-9,
    '起飛和飛行中段全開，落地時熄火；每段的頭尾都接得上怠速，不會突然變大變小')
  const back = SHIP.engines.every((e) => e.z < 0 && e.r > 0 && e.length > 0)
  const mirrored = SHIP.engines.every((e) => SHIP.engines.some((o) => o.x === -e.x && o.y === e.y && o.z === e.z))
  ok(SHIP.engines.length === 4 && back && mirrored, '四個噴口都在機尾、左右對稱')
  const pose = { position: V(5, 6, 7), quaternion: uprightAt(V(0, 1, 0), V(1, 0, 1).normalize()) }
  const nose = V(0, 0, 1).applyQuaternion(pose.quaternion)
  const left = exhaustAt(pose, 1).sub(pose.position), right = exhaustAt(pose, -1).sub(pose.position)
  ok(left.dot(nose) < -0.5 && right.dot(nose) < -0.5 && Math.abs(left.distanceTo(right) - SHIP.exhaust.x * 2) < 1e-9,
    '兩道尾跡從機尾左右兩側出發')

  // 尾跡
  const trail = createTrail({ count: 64 })
  const first = trail.lay(V(0, 0, 0), 1 / 60, 0)
  const laid = trail.lay(V(TRAIL.spacing * 10.5, 0, 0), 1 / 60, 0)
  const other = trail.lay(V(0, 3, 0), 1 / 60, 1)
  ok(first === 0 && laid === 10 && other === 0 && trail.alive === 10, '尾跡：船每移動一小段就留下一個光點，兩道各算各的',
    `移動 ${(TRAIL.spacing * 10.5).toFixed(2)} 留下 ${laid} 個`)
  const ages = [...trail.age].filter((a) => a < 1)
  ok(ages[0] > ages[ages.length - 1] && ages.every((a) => a >= 0 && a < 1), '同一格裡補上的光點，離船越遠的越「老」（畫面卡頓時尾跡也是漸層）')
  trail.update(TRAIL.life / 2)
  const half = trail.alive
  trail.update(TRAIL.life / 2 + 0.01)
  ok(half === 10 && trail.alive === 0, `光點 ${TRAIL.life} 秒後消失`)
  trail.cut()
  const afterCut = trail.lay(V(500, 0, 0), 1 / 60, 0)
  const big = trail.lay(V(900, 0, 0), 1 / 60, 0)
  ok(afterCut === 0 && big === TRAIL.perStep && trail.alive <= 64, '船瞬間換位置（重建星球）不會拉出一條橫跨太空的線；一格最多補固定數量')

  // 隕石
  const rocks = scatterRocks({ planets: PLANETS })
  const again = scatterRocks({ planets: PLANETS })
  const centres = PLANETS.map((p) => V(...p.at))
  let tooNear = 0, tooFar = 0, badSize = 0, nearest = Infinity
  for (const r of rocks) {
    const d = Math.min(...centres.map((c) => c.distanceTo(r.position)))
    nearest = Math.min(nearest, d)
    if (d < SPACE.keepOff) tooNear++
    if (Math.max(...centres.map((c) => c.distanceTo(r.position))) > 400 - 48) tooFar++
    if (r.size < SPACE.size[0] || r.size > SPACE.size[1] || Math.abs(r.axis.length() - 1) > 1e-9) badSize++
  }
  ok(rocks.length > SPACE.rocks * 0.75 && rocks.length <= SPACE.rocks * 1.1 && tooNear === 0,
    `${rocks.length} 顆隕石：都離星球夠遠，在軌道上轉鏡頭不會撞進去`, `離球心最近 ${nearest.toFixed(0)}（軌道鏡頭最遠 48）`)
  ok(tooFar === 0 && badSize === 0, '隕石都在星空以內、大小在設定範圍')
  ok(rocks.length === again.length && rocks.every((r, i) => r.position.equals(again[i].position) && r.size === again[i].size),
    '每次開遊戲隕石都在同樣的位置')
  const kinds = new Set(rocks.map((r) => r.kind))
  const lanes = new Set()
  for (const r of rocks) {
    const by = centres.map((c, i) => [c.distanceTo(r.position), i]).sort((a, b) => a[0] - b[0])
    lanes.add(`${Math.min(by[0][1], by[1][1])}-${Math.max(by[0][1], by[1][1])}`)
  }
  ok(kinds.size === 5 && lanes.size >= 6, '五種石頭模型都用到，分散在多條航道上', `${lanes.size} 個區域`)
  const rock = rocks[0]
  const out = rock.position.clone().addScaledVector(V(1, 0, 0), rock.size / 2 + SPACE.part[1] + 0.01)
  const at = rock.position.clone().addScaledVector(V(1, 0, 0), rock.size / 2 + SPACE.part[0])
  ok(rockShown(rock, out) === 1 && rockShown(rock, at) === 0 && rockShown(rock, rock.position) === 0,
    '鏡頭或船快撞上時，隕石會縮小讓路；離開後恢復')
  {
    const box = new THREE.BoxGeometry(2, 1, 1).translate(0, 0.5, 0)   // 像素材一樣，原點在底部
    box.computeBoundingBox()
    const assets = { geo: { rockA: box, rockB: box, rockC: box, rockD: box, rockE: box }, material: { map: null } }
    const few = rocks.slice(0, 12).map((r) => ({ ...r, position: r.position.clone() }))
    const drawn = createRocks({ assets, rocks: few })
    const eye = few[0].position.clone()
    drawn.update(0.5, [eye])
    const m = new THREE.Matrix4(), p = V(0, 0, 0), q = new THREE.Quaternion(), s = V(0, 0, 0)
    let offCentre = 0, wrongSize = 0, hidden = 0, n = 0
    for (const mesh of drawn.group.children.filter((c) => c.isInstancedMesh && c.material.isMeshToonMaterial)) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m)
        const centre = V(0, 0.5, 0).applyMatrix4(m)
        m.decompose(p, q, s)
        const r = few.find((f) => f.position.distanceTo(centre) < 1e-3)   // 矩陣存成 32 位元浮點數
        if (!r) { offCentre++; continue }
        n++
        if (r === few[0]) { if (s.x < 1e-3) hidden++ } else if (Math.abs(s.x * box.boundingBox.getSize(V(0, 0, 0)).length() / Math.sqrt(3) - r.size) > 1e-4) wrongSize++
      }
    }
    ok(n === few.length && offCentre === 0 && wrongSize === 0 && hidden === 1,
      '畫出來的隕石繞著自己的中心轉（不是繞底部甩），大小正確；鏡頭所在的那顆縮到看不見')
  }

  // 漂流貨箱
  ok(passedWithin(V(0, 0, 0), V(10, 0, 0), V(5, 2, 0)) === 2 && passedWithin(V(0, 0, 0), V(10, 0, 0), V(13, 4, 0)) === 5
    && passedWithin(V(1, 1, 1), V(1, 1, 1), V(1, 1, 3)) === 2, '「船這一格經過的路線離貨箱多近」算得對（船很快時不會整個跳過貨箱）')
  const cam = { position: V(0, 0, 0), look: V(0, 0, 0) }
  const shipOut = { position: V(0, 0, 0), quaternion: new THREE.Quaternion() }
  let seed = 7
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  let trips = 0, crates = 0, badOrder = 0, outOfReach = 0, freebies = 0, inPlanet = 0, sameSide = 0, shortGap = Infinity
  let offPath = 0, steerLeak = 0, flown = 0, caughtAll = 0, caughtNone = 0
  for (const A of PLANETS) for (const B of PLANETS) {
    if (A === B) continue
    const from = V(...A.at), to = V(...B.at)
    for (const dir of [V(0, 0.3, 1), V(1, 0, 0.2), V(-0.4, -0.7, -0.5)]) for (const height of [14, 32, 48]) {
      const camStart = from.clone().addScaledVector(dir.clone().normalize(), height)
      const flight = createFlight({ start: camStart, from, to })
      const waitDir = hoverDir(camStart.clone().sub(from)), overDir = hoverDir(flight.end.clone().sub(to))
      const start = { position: from.clone().addScaledVector(waitDir, SHIP.hover), quaternion: sidelongAt(waitDir) }
      const end = { position: to.clone().addScaledVector(overDir, SHIP.hover), quaternion: sidelongAt(overDir) }
      const escort = createEscort({ start, end, from, to })
      const plan = planDrift({ flight, escort, rand })
      trips++
      crates += plan.length
      // 方向鍵對操縱沒有影響的地方：出發和抵達
      for (const s of [0, 1]) {
        flight.at(s, cam)
        const plain = escort.at(s, cam, shipOut).position.clone()
        if (escort.at(s, cam, shipOut, { x: SHIP.steer.x, y: SHIP.steer.y, roll: 0.5 }).position.distanceTo(plain) > 1e-9) steerLeak++
      }
      plan.forEach((c, i) => {
        if (c.s <= SHIP.joinBy || c.s >= SHIP.partFrom || (i && c.s <= plan[i - 1].s)) badOrder++
        if (i) {
          if (Math.sign(c.offset.x) === Math.sign(plan[i - 1].offset.x)) sameSide++
          shortGap = Math.min(shortGap, (c.s - plan[i - 1].s) * flight.duration)
        }
        if (Math.abs(c.offset.x) > SHIP.steer.x || Math.abs(c.offset.y) > SHIP.steer.y) outOfReach++
        if (Math.min(c.position.distanceTo(from), c.position.distanceTo(to)) < SHIP.clear - 1e-6) inPlanet++
        flight.at(c.s, cam)
        // 不操縱：撿不到。把方向鍵按到底：撿得到。
        if (escort.at(c.s, cam, shipOut).position.distanceTo(c.position) <= DRIFT.reach) freebies++
        const keys = { x: Math.sign(c.offset.x) * SHIP.steer.x, y: Math.abs(c.offset.y) > SHIP.steer.y / 2 ? Math.sign(c.offset.y) * SHIP.steer.y : 0, roll: 0 }
        if (escort.at(c.s, cam, shipOut, keys).position.distanceTo(c.position) > DRIFT.reach) offPath++
      })
      // 整趟實際飛一次：一個只會「按住／放開」的駕駛，和一個完全不碰按鍵的
      for (const fps of [60, 10]) for (const pilot of [true, false]) {
        const hand = { x: 0, y: 0, roll: 0 }
        const was = V(0, 0, 0), now = V(0, 0, 0)
        const got = new Set()
        const dt = 1 / fps
        for (let t = 0, first = true; t <= flight.duration + dt; t += dt, first = false) {
          const s = Math.min(1, t / flight.duration)
          const next = plan.find((c) => !got.has(c) && c.s > s - 0.01)
          const ix = pilot && next ? Math.sign(next.offset.x) : 0
          const iy = pilot && next && Math.abs(next.offset.y) > SHIP.steer.y / 2 ? Math.sign(next.offset.y) : 0
          steerShip(hand, ix, iy, dt)
          flight.at(s, cam)
          now.copy(escort.at(s, cam, shipOut, hand).position)
          if (!first) for (const c of plan) if (!got.has(c) && passedWithin(was, now, c.position) <= DRIFT.reach) got.add(c)
          was.copy(now)
        }
        flown++
        if (pilot && got.size === plan.length) caughtAll++
        if (!pilot && got.size === 0) caughtNone++
      }
    }
  }
  ok(crates >= trips * 2 && crates <= trips * DRIFT.count && badOrder === 0 && outOfReach === 0 && inPlanet === 0 && steerLeak === 0,
    `${trips} 趟飛行共 ${crates} 個漂流貨箱（短程 2 個、長程 ${DRIFT.count} 個）：都在船帶路的那一段、操縱範圍內、不在星球裡；出發和抵達時方向鍵不影響船`)
  ok(sameSide === 0 && shortGap > 0.55, '貨箱左右交錯出現，一個接一個之間來得及換邊', `最短間隔 ${shortGap.toFixed(2)} 秒`)
  ok(freebies === 0 && offPath === 0, '每個貨箱：不操縱一定撿不到，把對的方向鍵按到底一定撿得到')
  ok(caughtAll === flown / 2 && caughtNone === flown / 2,
    `實際飛 ${flown} 趟（每秒 60 格和 10 格）：照著按就全部撿到，不碰按鍵就一個也沒有`,
    `全撿到 ${caughtAll}/${flown / 2}、放著不管零個 ${caughtNone}/${flown / 2}`)
}

/* 31. 太空站 -------------------------------------------------------------- */
{
  console.log('\n31. 太空站：放在哪裡')
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  const deg = (r) => (r * 180) / Math.PI
  const at = V(...STATION.at)
  const centres = PLANETS.map((p) => V(...p.at))
  const nearestPlanet = Math.min(...centres.map((c) => c.distanceTo(at)))
  const farthestPlanet = Math.max(...centres.map((c) => c.distanceTo(at)))
  ok(nearestPlanet > 48 + STATION.reach + 10 && farthestPlanet + 48 < 400,
    '離每顆星球都夠遠（軌道鏡頭拉到最遠也碰不到），又都在星空以內、每顆星球上都看得到',
    `最近 ${nearestPlanet.toFixed(0)}、最遠 ${farthestPlanet.toFixed(0)}`)

  // 開場鏡頭：(0,10,30) 看向綠野星
  const eye = V(0, 10, 30), f = V(0, -10, -30).normalize()
  const r = V(0, 0, 0).crossVectors(f, V(0, 1, 0)).normalize(), u = V(0, 0, 0).crossVectors(r, f)
  const rel = at.clone().sub(eye)
  const right = deg(Math.atan2(rel.dot(r), rel.dot(f))), up = deg(Math.atan2(rel.dot(u), rel.dot(f)))
  const rim = deg(Math.asin((PLANET_RADIUS * 1.18) / eye.length()))
  ok(PLANETS[0].at.every((v) => v === 0) && right > 0 && right < 28 && up > 0 && up < 21 && deg(rel.angleTo(f)) > rim,
    '一開遊戲就在畫面右上方，沒有被綠野星和它的大氣擋住',
    `偏右 ${right.toFixed(0)}°、偏上 ${up.toFixed(0)}°（星球邊緣在 ${rim.toFixed(0)}°）、看起來寬 ${deg(12 / rel.length()).toFixed(1)}°`)
  const deckHalf = (STATION.pad * (1.9 / 0.5) * 0.68) / 2, depotHalf = (STATION.depot * (2.1 / 1.02)) / 2
  ok(Math.abs(STATION.pad * (1.9 / 0.5) - 12) < 0.05 && Math.abs(depotHalf * 2 - 4.47) < 0.05
    && STATION.depotAt - depotHalf > -deckHalf
    && Math.hypot(6, (STATION.pad + STATION.depot) / 2) <= STATION.reach,
    '兩個模型的比例：停機坪 12 寬、倉庫 4.5 寬，倉庫偏在甲板一邊、沒有超出去；整座站在「最遠角落」的範圍內',
    `甲板半寬 ${deckHalf.toFixed(2)}，倉庫佔 ${(STATION.depotAt - depotHalf).toFixed(2)} … ${(STATION.depotAt + depotHalf).toFixed(2)}`)

  // 任何一趟飛行都不會撞上它
  const cam = { position: V(0, 0, 0), look: V(0, 0, 0) }
  const shipOut = { position: V(0, 0, 0), quaternion: new THREE.Quaternion() }
  const dirs = []
  for (let i = 0; i < 40; i++) { const y = 1 - (i + 0.5) / 20, w = Math.sqrt(1 - y * y), a = i * 2.39996; dirs.push(V(Math.cos(a) * w, y * 0.9, Math.sin(a) * w).normalize()) }
  let trips = 0, camNear = Infinity, shipNear = Infinity, crateNear = Infinity
  let thirdCam = Infinity, thirdShip = Infinity, bent = 0, cutBefore = 0, fastest = 0, slower = 0
  let seed = 11
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (const A of PLANETS) for (const B of PLANETS) {
    if (A === B) continue
    const from = V(...A.at), to = V(...B.at)
    for (const dir of dirs) for (const height of [14, 32, 48]) {
      const camStart = from.clone().addScaledVector(dir, height)
      // 和遊戲裡一樣：不是起點也不是終點的星球、還有太空站，都要繞開
      const third = PLANETS.filter((p) => p !== A && p !== B).map((p) => V(...p.at))
      const avoid = [...third.map((centre) => ({ centre, room: CROSSING.room })), { centre: at, room: STATION.room }]
      const flight = createFlight({ start: camStart, from, to, avoid })
      const plain = createFlight({ start: camStart, from, to })
      if (plain.end.distanceTo(flight.end) > 1e-6) { bent++; slower = Math.max(slower, flight.duration - plain.duration) }
      let cut = false
      for (let i = 0; i <= 150; i++) { plain.at(i / 150, cam); if (third.some((c) => c.distanceTo(cam.position) < PLANET_RADIUS)) cut = true }
      if (cut) cutBefore++
      const waitDir = hoverDir(camStart.clone().sub(from)), overDir = hoverDir(flight.end.clone().sub(to))
      const escort = createEscort({
        start: { position: from.clone().addScaledVector(waitDir, SHIP.hover), quaternion: sidelongAt(waitDir) },
        end: { position: to.clone().addScaledVector(overDir, SHIP.hover), quaternion: sidelongAt(overDir) },
        from, to,
      })
      trips++
      const prev = V(0, 0, 0)
      for (let i = 0; i <= 150; i++) {
        flight.at(i / 150, cam)
        if (i) fastest = Math.max(fastest, cam.position.distanceTo(prev) / (flight.duration / 150))
        prev.copy(cam.position)
        camNear = Math.min(camNear, cam.position.distanceTo(at))
        shipNear = Math.min(shipNear, escort.at(i / 150, cam, shipOut).position.distanceTo(at))
        for (const c of third) {
          thirdCam = Math.min(thirdCam, cam.position.distanceTo(c))
          thirdShip = Math.min(thirdShip, shipOut.position.distanceTo(c))
        }
      }
      for (const c of planDrift({ flight, escort, rand })) crateNear = Math.min(crateNear, c.position.distanceTo(at))
    }
  }
  const steered = shipNear - Math.hypot(SHIP.steer.x, SHIP.steer.y)
  ok(camNear > STATION.passBy && shipNear > STATION.passBy && steered > STATION.reach + 1.5 && crateNear > STATION.reach + 2,
    `${trips} 趟飛行（每顆星球 40 個出發方向）：鏡頭和船都不會穿過太空站，把船往它那邊開到底也碰不到，貨箱也不會出現在站裡`,
    `鏡頭最近 ${camNear.toFixed(1)}、船最近 ${shipNear.toFixed(1)}（開到底 ${steered.toFixed(1)}）、貨箱最近 ${crateNear.toFixed(1)}；站的半徑 ${STATION.reach}`)

  const reachOfShip = Math.hypot(SHIP.steer.x, SHIP.steer.y)
  ok(cutBefore > 0 && thirdCam > CROSSING.room - 0.5 && thirdShip - reachOfShip > PLANET_RADIUS + 2 && fastest < 100 && slower < 2,
    '星球之間的飛行會繞開擋在路上的第三顆星球（不繞的話有些會直接穿過去），船開到底也碰不到',
    `不繞時 ${cutBefore} 趟鏡頭穿進別的星球；現在 ${bent} 趟改走彎路（最多慢 ${slower.toFixed(1)} 秒），鏡頭離它們中心最近 ${thirdCam.toFixed(1)}、船 ${thirdShip.toFixed(1)}（開到底 ${(thirdShip - reachOfShip).toFixed(1)}），最快每秒 ${fastest.toFixed(0)}`)

  const rocks = scatterRocks({ planets: PLANETS })
  const rockNear = Math.min(...rocks.map((k) => k.position.distanceTo(at) - k.size / 2))
  const without = scatterRocks({ planets: PLANETS, avoid: [] })
  ok(rockNear > STATION.reach + 3 && rocks.length > SPACE.rocks * 0.75 && without.length >= rocks.length,
    '隕石會避開太空站', `最近的一顆離站心 ${rockNear.toFixed(1)}；隕石 ${rocks.length} 顆（不避開的話 ${without.length} 顆）`)
}

/* 32. 停靠太空站 ---------------------------------------------------------- */
{
  console.log('\n32. 停靠太空站：停機位、進場、來回的航線')
  const V = (x, y, z) => new THREE.Vector3(x, y, z)
  const deg = (r) => (r * 180) / Math.PI
  const at = V(...STATION.at), up = stationUp()
  const centres = PLANETS.map((p) => V(...p.at))
  const deckY = STATION.pad - (STATION.pad + STATION.depot) / 2          // 甲板在站心上方多高（沿桅杆）
  const deckHalf = (STATION.pad * (1.9 / 0.5) * 0.68) / 2
  const depotHalf = (STATION.depot * (2.1 / 1.02)) / 2
  const mk = () => ({ position: V(0, 0, 0), quaternion: new THREE.Quaternion() })
  const hover = { position: at.clone().addScaledVector(up, SHIP.hover), quaternion: sidelongAt(up) }

  // 停機位
  let offAxis = 0, offDeck = 0, tilt = 0
  const b = mk()
  for (let i = 0; i < 360; i++) {
    berthAt((i / 360) * Math.PI * 2, b)
    const rel = b.position.clone().sub(at)
    const h = rel.dot(up)
    offDeck = Math.max(offDeck, Math.abs(h - deckY))
    offAxis = Math.max(offAxis, Math.abs(rel.addScaledVector(up, -h).length() - STATION.dock.x))
    tilt = Math.max(tilt, V(0, 1, 0).applyQuaternion(b.quaternion).angleTo(up))
  }
  const a0 = berthAt(0, mk()).position, a1 = berthAt(Math.PI, mk()).position
  ok(offDeck < 1e-6 && offAxis < 1e-6 && tilt < 1e-6 && Math.abs(a0.distanceTo(a1) - STATION.dock.x * 2) < 1e-6
    && STATION.dock.x + SHIP.room <= deckHalf && STATION.dock.x - SHIP.room >= STATION.depotAt + depotHalf + 0.5,
    '停機位：船的龍骨貼著甲板、順著桅杆站直，跟著站一起轉；整個船身在甲板內，和倉庫隔開',
    `船佔 ${(STATION.dock.x - SHIP.room).toFixed(2)} … ${(STATION.dock.x + SHIP.room).toFixed(2)}，倉庫到 ${(STATION.depotAt + depotHalf).toFixed(2)}，甲板到 ${deckHalf.toFixed(2)}`)

  // 進場路線
  let ends = 0, lowest = Infinity, jump = 0, nearDepot = Infinity, mirror = 0
  const p = mk(), q = mk(), prev = V(0, 0, 0)
  for (const turn of [0, 1.1, 2.3, 3.6, 5.2]) {
    berthAt(turn, b)
    ends = Math.max(ends,
      dockPath(0, hover, b, up, p).position.distanceTo(hover.position), p.quaternion.angleTo(hover.quaternion),
      dockPath(1, hover, b, up, p).position.distanceTo(b.position), p.quaternion.angleTo(b.quaternion))
    // 倉庫的中心（同一個轉角）
    const depot = V(STATION.depotAt, deckY, 0).applyQuaternion(b.quaternion).add(at)
    for (let i = 0; i <= 400; i++) {
      dockPath(i / 400, hover, b, up, p)
      const rel = p.position.clone().sub(at)
      lowest = Math.min(lowest, rel.dot(up) - deckY)
      if (i) jump = Math.max(jump, p.position.distanceTo(prev))
      prev.copy(p.position)
      // 在倉庫屋頂以下的高度時，離倉庫的水平距離
      const side = p.position.clone().sub(depot)
      const high = side.dot(up)
      if (high < STATION.depot + 0.2) nearDepot = Math.min(nearDepot, side.addScaledVector(up, -high).length())
      mirror = Math.max(mirror, dockPath(1 - i / 400, hover, b, up, q).position.distanceTo(dockPath(1 - i / 400, hover, b, up, p).position))
    }
  }
  ok(ends < 1e-6 && lowest > -1e-6 && jump < 0.2 && nearDepot > depotHalf + SHIP.room && mirror === 0,
    '進場：從桅杆上方的等待點飛到停機位正上方，再直直降到甲板上；不穿過甲板、不擦到倉庫，離站就是同一條路倒著走',
    `最低離甲板 ${lowest.toFixed(2)}、一步最多 ${jump.toFixed(2)}、低於屋頂時離倉庫中心 ${nearDepot.toFixed(2)}（倉庫半寬 ${depotHalf.toFixed(2)}）`)

  // 停靠時鏡頭去哪裡
  const dirs = []
  for (let i = 0; i < 40; i++) { const y = 1 - (i + 0.5) / 20, w = Math.sqrt(1 - y * y), a = i * 2.39996; dirs.push(V(Math.cos(a) * w, y * 0.9, Math.sin(a) * w).normalize()) }
  let viewOff = 0, riseOff = 0, swing = 0, thin = Infinity
  for (const d of [...dirs, up.clone(), up.clone().negate()]) {
    const from = d.clone().multiplyScalar(CROSSING.standOff)
    const to = dockView(from, up)
    viewOff = Math.max(viewOff, Math.abs(to.length() - STATION.view.distance))
    riseOff = Math.max(riseOff, Math.abs(Math.asin(to.clone().normalize().dot(up)) - STATION.view.rise))
    swing = Math.max(swing, from.angleTo(to))
    for (let i = 0; i <= 20; i++) thin = Math.min(thin, from.clone().lerp(to, i / 20).length())
  }
  ok(viewOff < 1e-6 && riseOff < 1e-6 && swing < 2.3 && thin > 8
    && STATION.view.near > STATION.reach + 3 && STATION.view.distance > STATION.view.near && STATION.view.distance < STATION.view.far
    && Math.min(...centres.map((c) => c.distanceTo(at))) - STATION.view.far > 14,
    '停靠時鏡頭繞到甲板這一面、斜著往下看；不管從哪一面飛來都不會穿過站，拉到最遠也離星球很遠',
    `離站 ${STATION.view.distance}、高出甲板 ${deg(STATION.view.rise).toFixed(0)}°、最多轉 ${deg(swing).toFixed(0)}°`)

  // 來回的航線
  const cam = { position: V(0, 0, 0), look: V(0, 0, 0) }, shipOut = mk()
  let seed = 23
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  let trips = 0, endOff = 0, shipEnd = 0, camPlanet = Infinity, shipPlanet = Infinity, camStation = Infinity, shipStation = Infinity
  let crateStation = Infinity, crates = 0, shortest = Infinity, longest = 0, lookOff = 0, shown = 0, swaps = 0
  const fly = ({ start, from, to, leaving, shipFrom, shipTo, others }) => {
    const avoid = others.map((centre) => ({ centre, room: CROSSING.room }))
    const flight = createFlight({ start, from, to, leaving, avoid })
    const escort = createEscort({ start: shipFrom, end: shipTo(flight), from, to })
    trips++
    shortest = Math.min(shortest, flight.duration); longest = Math.max(longest, flight.duration)
    for (let i = 0; i <= 150; i++) {
      const s = i / 150
      flight.at(s, cam)
      escort.at(s, cam, shipOut)
      for (const c of others) {
        camPlanet = Math.min(camPlanet, cam.position.distanceTo(c))
        shipPlanet = Math.min(shipPlanet, shipOut.position.distanceTo(c))
      }
      camStation = Math.min(camStation, cam.position.distanceTo(at))
      shipStation = Math.min(shipStation, shipOut.position.distanceTo(at))
    }
    flight.at(1, cam)
    escort.at(1, cam, shipOut)
    lookOff = Math.max(lookOff, cam.look.distanceTo(to))
    for (const c of planDrift({ flight, escort, rand })) { crates++; crateStation = Math.min(crateStation, c.position.distanceTo(at)) }
    return flight
  }
  for (const A of PLANETS) {
    const centre = V(...A.at)
    // 去：從這顆星球的軌道上任何一處
    for (const dir of dirs) for (const height of [14, 32, 48]) {
      const start = centre.clone().addScaledVector(dir, height)
      const waitDir = hoverDir(start.clone().sub(centre))
      const flight = fly({
        start, from: centre, to: at, leaving: centre, others: centres.filter((c) => !c.equals(centre)),
        shipFrom: { position: centre.clone().addScaledVector(waitDir, SHIP.hover), quaternion: sidelongAt(waitDir) },
        shipTo: () => hover,
      })
      endOff = Math.max(endOff, Math.abs(flight.end.distanceTo(at) - CROSSING.standOff))
      shipEnd = Math.max(shipEnd, shipOut.position.distanceTo(hover.position))
    }
    // 回：鏡頭繞著站的任何一處，從任何一顆星球來的（那顆在半路換成別顆時最好不在畫面裡）
    for (const dir of dirs) for (const far of [STATION.view.near, STATION.view.distance, STATION.view.far]) {
      for (const Home of PLANETS) {
        if (far !== STATION.view.distance && Home !== PLANETS[0]) continue
        const leaving = V(...Home.at)
        const flight = fly({
          start: at.clone().addScaledVector(dir, far), from: at, to: centre, leaving, others: centres.filter((c) => !c.equals(centre)),
          shipFrom: hover,
          shipTo: (f) => { const over = hoverDir(f.end.clone().sub(centre)); return { position: centre.clone().addScaledVector(over, SHIP.hover), quaternion: sidelongAt(over) } },
        })
        if (Home === A) continue
        swaps++
        flight.at(flight.handOver, cam)
        const gaze = cam.look.clone().sub(cam.position).normalize(), back = leaving.clone().sub(cam.position)
        if (back.angleTo(gaze) - Math.asin(Math.min(1, CROSSING.body / back.length())) < 0.5 && back.length() < 70) shown++
      }
    }
  }
  ok(endOff < 1e-6 && shipEnd < 1e-6 && lookOff < 1e-6 && shortest >= CROSSING.minTime && longest <= CROSSING.maxTime,
    `${trips} 趟來回太空站的飛行：鏡頭停在離站 ${CROSSING.standOff} 的地方看著它，船停在桅杆上方的等待點`,
    `飛行 ${shortest.toFixed(1)}–${longest.toFixed(1)} 秒`)
  const shipSlack = shipPlanet - Math.hypot(SHIP.steer.x, SHIP.steer.y)
  ok(camPlanet > CROSSING.room - 0.5 && shipSlack > PLANET_RADIUS + 2 && camStation >= STATION.view.near - 1e-6 && shipStation >= SHIP.clear - 1e-6,
    '來回的路上鏡頭和船都繞開路過的星球（船開到底也碰不到），也不撞進太空站',
    `離路過的星球中心：鏡頭最近 ${camPlanet.toFixed(1)}、船最近 ${shipPlanet.toFixed(1)}（開到底 ${shipSlack.toFixed(1)}；星球半徑 ${PLANET_RADIUS}）；離站心：鏡頭 ${camStation.toFixed(1)}、船 ${shipStation.toFixed(1)}`)
  ok(crates > trips && crateStation > STATION.reach + 2,
    '來回太空站的路上一樣有漂流貨箱，不會出現在站裡', `${crates} 個，離站心最近 ${crateStation.toFixed(1)}`)
  ok(shown / swaps < 0.05,
    '從太空站飛去別顆星球：原本那顆換成遠景的那一刻，幾乎都不在畫面裡或已經很遠',
    `${swaps} 趟裡有 ${shown} 趟在 70 以內又看得到`)
}

console.log(fail.length ? `\n${fail.length} 項失敗` : '\n全部通過')
process.exit(fail.length ? 1 : 0)
