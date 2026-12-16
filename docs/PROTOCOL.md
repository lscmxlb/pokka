# 接口与实时协议（PROTOCOL）v1.2

## 1. 通用
- Base URL：`/api`（开发环境 Vite 代理到后端 `http://127.0.0.1:4000`）。
- 鉴权：`Authorization: Bearer <JWT>`；JWT 载荷 `{ sub: userId, role, name }`，默认 7 天有效。
- 错误响应：`{ "error": "中文错误信息" }`，HTTP 状态码 400/401/403/404/409/429/500。
- 时间均为毫秒时间戳（UTC）。

## 2. REST API

### 认证
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/auth/guest` | `{displayName}` | `{token, user}` |
| POST | `/api/auth/request-otp` | `{identifier}` | `{ok, devCode?}` |
| POST | `/api/auth/verify-otp` | `{identifier, code, displayName?}` | `{token, user}` |
| GET | `/api/me` | - | `{user}` |
| PATCH | `/api/me` | `{displayName?, avatar?}` | `{user}` |

`identifier` 规则：含 `@` 视为邮箱，否则须为 5–20 位数字手机号。

### 钱包
| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/api/wallet/ledger?limit=50` | `{balance, entries:[{id, delta, balanceAfter, reason, refId, createdAt}]}` |

### 房间
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/rooms` | - | `{rooms: RoomSummary[]}` |
| POST | `/api/rooms` | `{name?, smallBlind, bigBlind, startingChips, maxPlayers, turnTimeoutSec, allowRebuy, isPrivate, password?}` | `{room}` |
| GET | `/api/rooms/:id` | - | `{room}` |
| DELETE | `/api/rooms/:id` | - | `{ok}`（房主或管理员） |

`RoomSummary`: `{id, name, smallBlind, bigBlind, startingChips, maxPlayers, turnTimeoutSec, allowRebuy, isPrivate, status, playerCount, hostName, createdAt}`

### 历史与统计
| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/api/history?limit=30` | `{hands: HandSummary[]}` |
| GET | `/api/history/:id` | `{hand: HandDetail}`（仅参与者或管理员） |
| GET | `/api/stats` | `{handsPlayed, handsWon, netChips, biggestWin}` |

### 积分、等级、排行榜与道具
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/levels` | - | `{levels: UserLevel[], rules: PointsRules}` |
| GET | `/api/points/summary` | - | `{points, level, levelName, onlineSeconds, nextLevelPoints, levels, rules}` |
| GET | `/api/points/ledger?limit=20` | - | `{entries: PointsEntry[]}`（个人积分流水） |
| GET | `/api/items` | - | `{items: (ItemDefinition & {owned})[], owned: string[], equipped: {frame,title,theme}}` |
| POST | `/api/items/:id/purchase` | `{method?: 'chips'\|'points'}`（默认 `chips`） | `{ok, item, awarded, spent, method, points, balance, user}` |
| POST | `/api/items/equip` | `{type:'frame'\|'title'\|'theme', itemId: string\|null}` | `{items, owned, equipped, user}`（`null` 为卸下） |
| GET | `/api/rankings?period=overall\|daily\|weekly&limit=50` | - | `{period, entries: RankingEntry[], me: RankingEntry\|null}` |

`ItemDefinition`: `{id, name, description, type: 'frame'|'title'|'theme', price, pointsPrice, pointsAward, active, payload, sortOrder?}`。`pointsPrice = 0` 表示该道具不开放积分购买（默认 0），由管理后台按道具自定义。

道具购买语义：
- `method=chips`：扣减虚拟筹码 `price`，写钱包流水并发放 `pointsAward` 积分；响应 `spent=0`、`awarded=pointsAward`。
- `method=points`：需 `pointsPrice > 0` 且积分充足，扣减积分 `pointsPrice` 并写 `points_ledger(item_purchase)`，不改钱包余额、不发放奖励积分；响应 `spent=pointsPrice`、`awarded=0`。
- 已拥有道具重复购买返回 409；筹码不足、积分不足、道具未开放积分购买或非法 `method` 返回 400。

积分来源与幂等：`points_ledger` 记录 `delta/points_after/reason/ref_id/note/operator_id`，同一 `(user_id, reason, ref_id)` 唯一，重复结算不会重复计分。`reason`：`hand_result`（`ref_id=hand:{handId}`）、`online_duration`（`ref_id=online:{day}:{points}`）、`item_purchase`（`ref_id=item:{itemId}`，筹码购买正/零向奖励或积分购买负向扣减）、`recharge`（管理员充值，`ref_id=recharge:{uuid}`）、`admin_adjust`（`ref_id=adjust:{uuid}`）。排行榜仅统计 `role='player'` 且未封禁用户；同分按创建时间、用户 ID 稳定排序。

### 管理后台（需 `role=admin`）
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/overview` | `{users, guests, rooms, hands, onlineSockets}` |
| GET | `/api/admin/users?search=` | 用户列表 |
| POST | `/api/admin/users/:id/ban` / `unban` | 封禁/解封并断开在线连接 |
| GET | `/api/admin/rooms` | 全部房间含状态 |
| POST | `/api/admin/rooms/:id/close` | 强制关闭房间 |
| GET | `/api/admin/hands?roomId=` | 手牌审计列表 |
| GET | `/api/admin/settings` / PUT `/api/admin/settings` | 平台公告等配置 |
| GET | `/api/admin/points/rules` / PUT `/api/admin/points/rules` | 积分规则 `{handWinPointsPer100, handLossPointsPer100, onlinePointsPerMinute, onlineDailyCapMinutes}` |
| GET | `/api/admin/levels` / PUT `/api/admin/levels` | 等级配置 `{levels:[{level,name,minPoints}]}`；PUT 提交 `{levels:[{name,minPoints}]}`，保存后重算全员等级 |
| POST | `/api/admin/points/adjust` | `{userId, delta, note}` 手动调整积分（`delta` 非零整数，备注必填），响应 `{ok, ...ApplyPointsResult, user}` |
| POST | `/api/admin/points/recharge` | `{userId, amount, note}` 管理员充值虚拟积分：`amount` 为 1–1000000 的正整数，`note` 必填（≤200 字）；写入 `recharge` 流水并记录操作人，响应 `{ok, ...ApplyPointsResult, user}`；不涉及任何真实支付 |
| GET | `/api/admin/points/ledger?userId=&limit=100` | 积分流水审计（含用户、操作人与备注） |
| GET | `/api/admin/items` | 道具列表（含已下架） |
| POST | `/api/admin/items` / PUT `/api/admin/items/:id` | 新增 / 编辑道具（`name, description, type, price, pointsPrice, pointsAward, active, payload, sortOrder`）；`pointsPrice` 为 ≥0 整数，默认 0 表示不开放积分购买 |

## 3. 实时协议（Socket.IO）

连接：`io('/', { auth: { token } })`（游客/已登录均需 token）。
房间广播组：`lobby`（所有连接）、`room:<roomId>`（牌桌内）。

### 客户端 → 服务端
| 事件 | 载荷 | 说明 |
|---|---|---|
| `table:join` | `{roomId, buyIn?, password?}` | 入座（自动扣款）/ 重连恢复 |
| `table:leave` | `{}` | 离桌结算 |
| `table:start` | `{roomId}` | 请求开始下一手（任意已入座玩家） |
| `table:action` | `{action: {type: 'fold'|'check'|'call'|'raise', to?: number}}` | 玩家行动 |
| `table:rebuy` | `{amount?}` | 补码至初始筹码（仅允许补码且非行动中） |
| `table:chat` | `{text}` | 牌桌闲聊（≤120 字，限频） |

### 服务端 → 客户端
| 事件 | 载荷 | 说明 |
|---|---|---|
| `lobby:rooms` | `{rooms: RoomSummary[]}` | 房间列表更新 |
| `table:state` | `{state: ClientTableState}` | 个人视角牌桌状态快照（每次变化推送） |
| `table:kicked` | `{reason}` | 被移出/超时踢出/房间关闭；客户端必须清空牌桌返回大厅 |
| `table:error` | `{message}` | 操作失败提示 |
| `table:toast` | `{message, kind}` | 轻量通知（入座、离桌、买入等） |
| `chat:message` | `{id, userId, name, text, at}` | 牌桌消息 |

### `ClientTableState`
```ts
{
  roomId, roomName, phase: 'waiting'|'preflop'|'flop'|'turn'|'river'|'showdown',
  handNumber, pot, currentBet, minRaise, smallBlind, bigBlind,
  communityCards: string[],           // 'As' 'Td' ...
  currentTurnPlayerId: string|null, turnDeadline: number|null,
  dealerPlayerId: string|null, smallBlindPlayerId: string|null, bigBlindPlayerId: string|null,
  maxPlayers, startingChips, allowRebuy, turnTimeoutSec, autoNextAt: number|null,
  hostId, hostName,
  players: [{
    id, name, avatar, seatIndex, stack, currentBet, totalContributed,
    folded, allIn, connected, pendingLeave,
    holeCards: string[]|null,          // 仅自己或摊牌时可见
    handLabel: string|null,            // 摊牌时
    lastActionLabel: string|null,
    frame: string|null,                // 佩戴的头像边框道具 ID
    title: string|null,                // 佩戴的称号道具 ID
  }],
  viewer: { playerId, holeCards: string[], bestHandLabel: string|null },
  yourTurn: boolean,
  availableActions: { fold: boolean, check: boolean, call: boolean, callAmount: number,
                      raise: boolean, minRaiseTo: number, maxRaiseTo: number } | null,
  result: { showdown: [{playerId, name, holeCards, handLabel, won}], pots: [{amount, winners:[id]}], message } | null,
  serverNow: number
}
```

## 4. 行动金额约定
- `raise.to` 为**本轮街的目标总下注额**（非增量）：例如当前下注 100，最小加注到 200，则 `to=200`。
- 若 `to` 超过玩家「当前下注 + 剩余筹码」，按全下处理（服务端钳制）；若不足最小加注且非全下，返回错误。
- 结算后结果中的 `won` 为该玩家本手净变动，摊牌信息含所有未弃牌玩家的底牌。

## 5. 错误语义（关键）
- 牌桌内所有操作（含 AFK 踢出、管理员关桌）必须保证客户端收到明确终态消息（`table:kicked`）或最新 `table:state`，不允许出现“客户端仍显示旧操作栏但服务端已移除玩家”的冻结状态。
- 重连后 `table:join` 幂等：若用户已在房内，直接回传当前 `table:state`，不重复扣款。
