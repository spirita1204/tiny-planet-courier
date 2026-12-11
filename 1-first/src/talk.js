import { GOODS, bearingTo, sphericalDistance } from './quests.js'

/**
 * What the villagers have to say.
 *
 * Pure rules — no DOM, no rendering — so the conversation can be tested
 * headless. Each answer is `{ text, topics, action }`: what they say, what the
 * courier can say next, and anything the game should do about it.
 *
 * A villager's lines come from three places: who they are (their trade), what
 * is going on (a parcel in your hands with their name on it, goods of theirs
 * waiting to go), and what you ask.
 */

export const TALK_RANGE = 3.6   // arc length within which you can start a conversation
/**
 * ...and beyond which it ends: a few steps back, not out of sight. Wider than
 * TALK_RANGE so that shuffling about on the edge does not cut anyone off.
 */
export const TALK_LEAVE = 4.4

const DIRECTIONS = ['前方', '右前方', '右邊', '右後方', '後方', '左後方', '左邊', '左前方']

/** A bearing in the courier's frame (0 ahead, + to the right) as a word. */
export function directionWord(bearing) {
  const step = Math.round(bearing / (Math.PI / 4))
  return DIRECTIONS[((step % 8) + 8) % 8]
}

const LINES = {
  tavern: {
    hello: '歡迎！可惜你還在上工，不然真想請你喝一杯。',
    chat: [
      '磨坊主每次都說只喝一杯，最後都是我扶他回去。',
      '酒桶比看起來重得多，沒有手推車別想搬。',
      '晚上店裡最熱鬧，連神父都會來坐坐——別說是我講的。',
    ],
  },
  windmill: {
    hello: '喲，送貨的。今天風不錯，磨坊轉得正順。',
    chat: [
      '風大的日子磨得快，風小的日子我就出來走走。',
      '麵粉袋不怕摔，就怕送得慢，酒館老闆會唸我一整天。',
      '這顆星球小歸小，繞一圈也夠你喘的。',
    ],
  },
  market: {
    hello: '來得好！靴子、車斗、提燈，要什麼有什麼。',
    chat: [
      '我得顧攤子，走不開。你看其他人到處晃，多悠哉。',
      '金幣別存著發霉，換成裝備跑起來才快。',
      '生意好不好，就看你們送貨的勤不勤快。',
    ],
  },
  church: {
    hello: '願你一路平安，孩子。',
    chat: [
      '鐘樓上看得到整座村子，也看得到誰送貨偷懶。',
      '易碎的東西要輕拿輕放，人心也是。',
      '夜裡的星星特別亮，值得停下來看一眼。',
    ],
  },
  well: {
    hello: '要喝口水嗎？剛打上來的，還涼著。',
    chat: [
      '海水不能喝，井水才行。別問我怎麼知道的。',
      '我每天打水，手臂比酒館老闆還粗。',
      '大家都從我這裡取水，所以村裡的事我多少知道一點。',
    ],
  },
  home: {
    hello: '你好啊，今天也在送貨？',
    chat: [
      '最近天氣好，我都在門口散步。',
      '聽說市集攤販進了新貨，有空去看看。',
      '住在小星球上的好處，就是鄰居都不遠。',
      '有你在，東西寄出去都放心。',
    ],
  },
}

/** Things worth knowing about the job. Every one of these is a real rule. */
const TIPS = [
  '易碎的貨別跳，一跳就碎。攤販賣的防震襯墊可以替你擋一次。',
  '重貨要推手推車才載得動，按 V 就能推車。',
  '限時的貨從你拿起來那一刻開始倒數，接了就先送它。',
  '手上可以同時拿好幾單，順路的一起送比較划算。',
  '手推車跑得比走路快，想拿 S 級就靠它；只是太陡的坡它上不去。',
  '天黑看不清路的話，攤販那邊有賣提燈。',
  '背架能讓你走路時多背一件，車斗也可以再加大。',
]

const KIND_NOTE = {
  normal: '',
  timed: '這件是限時的，拿了就得趕路。',
  fragile: '這件易碎，路上千萬別跳。',
  heavy: '這件很重，得推手推車來載。',
}

const linesOf = (resident) => LINES[resident.type] || LINES.home

/**
 * @param ctx {
 *   offers, carrying      from quests.update(): open jobs and the ones in hand
 *   shopkeepers           residents who run an upgrade stall
 *   night                 true after dark
 *   radius                the planet's
 *   from                  { pos, up, fwd, right } — the courier's frame, for directions
 * }
 */
export function createTalk() {
  const turn = new Map()   // which line comes next, per speaker and per kind
  const next = (key, lines) => {
    const i = turn.get(key) || 0
    turn.set(key, i + 1)
    return lines[i % lines.length]
  }

  const keepsShop = (resident, ctx) => (ctx.shopkeepers || []).some((s) => s.index === resident.index)
  const offerOf = (resident, ctx) => (ctx.offers || []).find((o) => o.giver.index === resident.index)
  const parcelFor = (resident, ctx) => (ctx.carrying || []).find((j) => j.receiver.index === resident.index)

  const way = (dir, ctx) => {
    const d = sphericalDistance(ctx.from.pos, dir, ctx.radius)
    if (d < 3) return '就在旁邊，幾步路而已'
    const word = directionWord(bearingTo(dir, ctx.from.up, ctx.from.fwd, ctx.from.right))
    return `往你的${word}走，大約 ${Math.round(d)} 公尺`
  }

  const mainTopics = (resident, ctx) => [
    { id: 'chat', label: '閒聊' },
    { id: 'work', label: '有工作嗎？' },
    { id: 'where', label: '問路' },
    { id: 'tip', label: '送貨有什麼訣竅？' },
    { id: 'wave', label: '揮手打招呼' },
    ...(keepsShop(resident, ctx) ? [{ id: 'shop', label: '看看攤子' }] : []),
    { id: 'bye', label: '再見' },
  ]

  /** People worth asking the way to right now, nobody twice, never the speaker. */
  function places(resident, ctx) {
    const seen = new Set([resident.index])
    const list = []
    const add = (who, note) => {
      if (seen.has(who.index)) return
      seen.add(who.index)
      list.push({ who, label: `${who.title}（${note}）` })
    }
    for (const j of ctx.carrying || []) add(j.receiver, '收件人')
    for (const s of ctx.shopkeepers || []) add(s, '升級商店')
    for (const o of ctx.offers || []) add(o.giver, '有貨要寄')
    return list.slice(0, 6)
  }

  const say = (resident, ctx, text, extra = {}) => ({
    speaker: resident.title, text, topics: mainTopics(resident, ctx), action: null, ...extra,
  })

  /** What they say when you walk up and start the conversation. */
  function open(resident, ctx) {
    const parcel = parcelFor(resident, ctx)
    if (parcel) {
      return say(resident, ctx, `啊，是給我的${GOODS[parcel.goods].name}嗎？放到我門口的綠旗那邊就好。`)
    }
    const offer = offerOf(resident, ctx)
    if (offer) {
      return say(resident, ctx, `你來得正好，我有${GOODS[offer.goods].name}要寄，就堆在黃旗那邊。`)
    }
    if (ctx.night) return say(resident, ctx, '這麼晚還在送貨？辛苦了，路上小心。')
    return say(resident, ctx, linesOf(resident).hello)
  }

  function ask(resident, id, ctx) {
    if (id === 'chat') return say(resident, ctx, next(`chat:${resident.index}`, linesOf(resident).chat))
    if (id === 'tip') return say(resident, ctx, next('tip', TIPS))
    if (id === 'wave') return say(resident, ctx, '（對你揮了揮手）哈，你也好！', { action: 'wave' })
    if (id === 'bye') return say(resident, ctx, '慢走，下次再聊。', { topics: [], action: 'close' })
    if (id === 'shop' && keepsShop(resident, ctx)) return say(resident, ctx, '儘管看，價錢公道。', { action: 'shop' })

    if (id === 'work') {
      const offer = offerOf(resident, ctx)
      if (offer) {
        return say(resident, ctx,
          `有，${GOODS[offer.goods].name}要送給${offer.receiver.title}，報酬 ${offer.reward} 金幣起。`
          + `${KIND_NOTE[offer.kind]}貨在黃旗那邊，走過去就接得到。`)
      }
      const parcel = parcelFor(resident, ctx)
      if (parcel) return say(resident, ctx, '你手上那件就是給我的！放到門口的綠旗那邊，我就收到了。')
      const others = (ctx.offers || []).slice().sort((a, b) =>
        sphericalDistance(ctx.from.pos, a.giver.depot, ctx.radius)
        - sphericalDistance(ctx.from.pos, b.giver.depot, ctx.radius))
      if (others.length) {
        const o = others[0]
        return say(resident, ctx, `我這邊暫時沒有。${o.giver.title}好像有貨要寄，${way(o.giver.depot, ctx)}。`)
      }
      return say(resident, ctx, '現在大家都沒東西要寄，晚點再來問問吧。')
    }

    if (id === 'where') {
      const list = places(resident, ctx)
      if (!list.length) return say(resident, ctx, '這一帶我都熟，可是你現在好像沒有要找的人。')
      return say(resident, ctx, '你要找誰？', {
        topics: [
          ...list.map((p) => ({ id: `where:${p.who.index}`, label: p.label })),
          { id: 'back', label: '問別的' },
        ],
      })
    }
    if (id.startsWith('where:')) {
      const index = Number(id.slice(6))
      const place = places(resident, ctx).find((p) => p.who.index === index)
      if (place) return say(resident, ctx, `${place.who.title}？${way(place.who.door, ctx)}。`)
    }

    return say(resident, ctx, '還想聊點什麼？')   // 'back', or anything gone stale
  }

  return { open, ask }
}
