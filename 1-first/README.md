# Tiny Planet Courier

在一顆顆程式生成的低多邊形小星球上當快遞員：接單、送貨、賺金幣、升級裝備，再開太空船飛到下一顆星球。

用 [Vite](https://vite.dev/) 和 [three.js](https://threejs.org/) 寫成，直接在瀏覽器裡跑，沒有後端。

## 執行

需要 Node.js（開發時用的是 v24）。

```bash
npm install
npm run dev
```

然後開 <http://localhost:5173/>。

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 開發伺服器 |
| `npm run build` | 建置到 `dist/` |
| `npm run preview` | 預覽建置結果 |
| `node verify-walk.mjs` | 跑不需要瀏覽器的規則檢查（見下方） |

## 怎麼玩

遊戲從太空開始，鏡頭繞著一顆星球。

**在太空**

- 拖曳旋轉、滾輪縮放。
- 按 `C`，或按「降落」，下到地面。
- 點下方的星球卡片，或直接點天上的星球，飛過去。
- 飛行途中用 `W` `A` `S` `D` 操縱太空船，撞到航道上的漂流貨箱可以撿金幣。
- 點「貨運站」可以飛去太空站停靠，再從那裡出發到任一顆星球。

**在地面**

| 按鍵 | 動作 |
| --- | --- |
| `W` `S` / `↑` `↓` | 前進、後退 |
| `A` `D` / `←` `→` | 左右走 |
| 空白鍵 | 跳躍 |
| 拖曳滑鼠 | 轉視角（也是前進方向） |
| 滾輪 | 鏡頭遠近 |
| `V` | 推手推車 |
| `H` | 騎馬 |
| `E` | 逛攤子（站在攤位旁） |
| 點村民 | 走近後點一下就能聊天 |
| `C` | 走回太空船旁邊後，登船起飛 |

走到貨堆旁會接單，把貨送到收件人門口就完成。雷達會標出貨堆、收件人、商店和太空船。

## 內容

- **送貨**：一般、限時、易碎（跳躍會摔壞）、重貨（只能用手推車載）四種訂單，依速度評等給報酬，可以同時帶好幾件。
- **商店**：背架、靴子、手推車的車斗／輪胎／輪軸、防震襯墊、提燈，共七種升級。
- **村民**：每個人有自己的職業和家，會在村子裡走動，可以聊天。
- **五顆星球**，在同一個太空裡，各有各的規則：

  | 星球 | 特色 |
  | --- | --- |
  | 綠野星 | 草原和緩丘，最好上手 |
  | 群島星 | 海比陸地多，村子散在小島上 |
  | 秋林星 | 鋪滿紅葉林，密林會擋住車馬 |
  | 紫晶星 | 高山深谷，重力只有一半 |
  | 霜原星 | 兩極凍原、長夜，提燈派得上用場 |

- **太空**：星球之間有隕石帶、漂流貨箱和一座可以停靠的貨運站；航線會繞開擋在路上的星球。
- **日夜循環**、龍、自己載入 GLB 當角色。
- **存檔**：金幣、升級和各星球的最佳紀錄存在瀏覽器的 `localStorage`，左側面板可以清除。

## 程式結構

```
index.html          介面與樣式
src/main.js         主迴圈、輸入、鏡頭、各模組的接線
src/planet.js       星球地形生成
src/planets.js      五顆星球的設定與位置
src/scatter.js      樹、房屋等場景物件的擺放
src/character.js    角色、行走、手推車與騎馬
src/quests.js       訂單與評等
src/progress.js     金幣、升級、存檔格式
src/village.js      居民與住處的分配
src/villagers.js    村民的行動
src/talk.js         村民對話
src/transit.js      星球間飛行、降落與起飛的鏡頭路徑
src/ship.js         太空船：停放、護航、引擎與尾跡
src/space.js        隕石、漂流貨箱、太空站
src/neighbours.js   天上的其他星球
src/lighting.js     日夜與後製
verify-walk.mjs     規則檢查
public/             美術素材
```

遊戲規則（行走、訂單、航線、停靠等）大多寫成不依賴畫面的純函式，`verify-walk.mjs` 在 Node 裡直接檢查它們，目前 32 節、330 項。它不涵蓋畫面和實際操作手感。

## 美術素材與授權

模型都是美術師製作、以 CC0（公眾領域）釋出的素材，未經修改；遊戲在載入時把材質換成卡通材質並加上描邊。

| 素材 | 作者 | 說明檔 |
| --- | --- | --- |
| 角色（Adventurers Character Pack） | [Kay Lousberg (KayKit)](https://kaylousberg.com) | `public/characters/KayKit-LICENSE.txt` |
| 場景（Medieval Hexagon Pack） | Kay Lousberg (KayKit) | `public/world/KayKit-Hexagon-LICENSE.txt` |
| 馬、龍、太空船 | [Quaternius](https://quaternius.com) | `public/creatures/Quaternius-LICENSE.txt` |
| 太空站（Cargo Depot、Landing Pad） | Kay Lousberg (KayKit) | 同上 |
| RobotExpressive | Tomás Laulhé，取自 three.js 範例 | — |

馬、龍、太空船和太空站的模型從 [Poly Pizza](https://poly.pizza) 下載，各自的來源網址記在說明檔裡。
