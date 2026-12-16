# 接口与实时协议（PROTOCOL）v1.4

## 1. 通用
- Base URL：`/api`（开发环境 Vite 代理到后端 `http://127.0.0.1:4000`）。
- 鉴权：`Authorization: Bearer <JWT>`；JWT 载荷 `{ sub: userId, role, name }`，默认 7 天有效。
- 登录设备标识（已注册用户）：登录请求与 Socket 握手可携带客户端生成的 `X-Device-Id` 请求头 / `auth.deviceId`，格式 `^[A-Za-z0-9_-]{8,100}$`。服务端在注册用户 `verify-otp` 成功前与 Socket 鉴权时记录设备；同一用户已登记设备数达到 `MAX_DEVICES_PER_USER`（默认 5）且为新设备时返回 403「登录设备数已达上限（N 台），请联系管理员解绑旧设备后再试」。游客及未携带设备标识的请求不做设备限制。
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

### 公开配置
| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/api/settings` | `{announcement: {text, enabled}, activities: Activity[]}`，无需登录；仅返回启用且处于生效时间窗口内的活动（最多 10 条） |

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

`RoomSummary`: `{id, name, smallBlind, bigBlind, startingChips, maxPlayers, turnTimeoutSec, allowRebuy, isPrivate, status, playerCount, hostId, hostName, kind: 'cash'|'tournament', tournamentId: string|null, createdAt}`。

`GET /api/rooms` 与大厅推送仅包含 `kind='cash'` 的公开房间；锦标赛房间为私密房间，不出现在公开列表。锦标赛房间调用 `DELETE /api/rooms/:id` 或后台 `POST /api/admin/rooms/:id/close` 返回 409「赛事牌桌请通过赛事管理操作」。

### 订房预约（需登录）
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/bookings` | - | `{bookings: RoomBooking[]}`（我的预约，按开始时间倒序，最多 50 条） |
| POST | `/api/bookings` | `{title, smallBlind, startingChips, maxPlayers, turnTimeoutSec, allowRebuy?, isPrivate?, startAt, endAt}` | `{booking: RoomBooking}` |
| DELETE | `/api/bookings/:id` | - | `{booking: RoomBooking}`（仅待开始，本人或管理员；状态置为 `cancelled`） |

预约校验：`title` 1–30 字；`smallBlind` 1–5000（大盲 = 2×小盲）；`startingChips` 200–200000 且 ≥20×大盲；`maxPlayers` 2–10；`turnTimeoutSec` 10–180；`startAt` 不早于当前时间 60 秒以上且不超过当前时间 7 天；时长 10 分钟–4 小时；同一用户 `scheduled` 预约时间重叠返回 409；待开始预约最多 20 条。到点由后台定时任务创建牌桌并将状态置为 `started`、写入 `roomId`；超过结束时间未开始置为 `expired`；用户不存在/被封禁自动 `cancelled`。

`RoomBooking`: `{id, userId, userName?, title, smallBlind, bigBlind, startingChips, maxPlayers, turnTimeoutSec, allowRebuy, isPrivate, startAt, endAt, status: 'scheduled'|'started'|'cancelled'|'expired', roomId, remindedAt, createdAt}`。

### 俱乐部 / 房间群组（需登录）
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/clubs` | - | `{clubs: ClubSummary[]}`（我加入的俱乐部，含 `myRole`） |
| POST | `/api/clubs` | `{name, description?}` | `{club: ClubSummary}`（名称 1–30 字、简介 ≤200 字；单用户最多创建 10 个） |
| POST | `/api/clubs/join` | `{code}` | `{club: ClubSummary}`（邀请码大小写不敏感；无效 404、重复 409、满 200 人 409） |
| GET | `/api/clubs/:id` | - | `ClubDetail`（仅成员；非成员 403） |
| PATCH | `/api/clubs/:id` | `{name?, description?}` | `{club: ClubSummary}`（仅所有者） |
| DELETE | `/api/clubs/:id` | - | `{ok: true}`（仅所有者，解散） |
| PATCH | `/api/clubs/:id/members/:userId` | `{role: 'admin'\|'member'}` | `{ok: true, role}`（仅所有者；不可修改所有者） |
| DELETE | `/api/clubs/:id/members/:userId` | - | `{ok: true}`（所有者可移除除自己外任意成员；管理员仅可移除普通成员） |
| POST | `/api/clubs/:id/leave` | - | `{ok: true}`（所有者不可退出，返回 400） |

`ClubSummary`: `{id, name, description, ownerId, ownerName, inviteCode: string|null, memberCount, myRole: 'owner'|'admin'|'member'|null, createdAt}`；`inviteCode` 仅所有者/管理员可见，其他情况为 `null`。`ClubDetail`: `{club, members: ClubMemberInfo[], rankings: ClubRankingEntry[]}`，成员按角色/加入时间排序，排行按积分降序、等级降序、加入时间升序、用户 ID 升序稳定排序。

### 玩家举报与反馈（需登录）
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/reports` | `{targetType: 'user'\|'room'\|'hand'\|'other', targetId?, reason, description?}` | `{report: ReportItem}` |
| GET | `/api/reports/mine` | - | `{reports: ReportItem[]}`（最近 100 条） |

校验：`targetType` 为 `other` 以外时 `targetId` 必填（≤64 字）；`reason` 1–100 字；`description` ≤500 字；单用户 `open` 举报最多 20 条。`ReportItem`: `{id, reporterId, reporterName, targetType, targetId, reason, description, status: 'open'|'resolved'|'rejected', adminNote, handledById, handledByName, createdAt, handledAt}`。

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

### 锦标赛（需登录；管理员创建与管理）
| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/tournaments` | - | `{tournaments: TournamentSummary[]}`（按 running / registering / finished / cancelled 优先与创建时间倒序，最多 100 条；含 `myEntry`） |
| GET | `/api/tournaments/:id` | - | `{tournament: TournamentDetail}`（含全部 `entries` 与 `myEntry`） |
| POST | `/api/tournaments/:id/register` | - | `{tournament: TournamentDetail}`（扣除报名费并写 `tournament_buyin` 流水；不合法状态 409） |
| POST | `/api/tournaments/:id/unregister` | - | `{tournament: TournamentDetail}`（仅 `registering` 且已报名；退款并写 `tournament_refund` 流水，条目状态 `refunded`） |

`CreateTournamentRequest`: `{name, type, buyIn, startingChips, maxPlayers, turnTimeoutSec, blindLevels, blindLevelSec, prizePercentages?, startAt?}`；`name` 1–30 字、`buyIn` 0–1,000,000、`startingChips` 100–1,000,000 且 ≥10×首级大盲、`maxPlayers` 2–10、`turnTimeoutSec` 5–180、`blindLevels` 1–20 级且大盲=2×小盲且级别与盲注严格递增、`blindLevelSec` 1–3600、`prizePercentages` 1–10 个百分比且总和 (0,100]、MTT 的 `startAt` 必填且晚于当前时间。

`TournamentSummary`: `{id, name, type: 'sng'|'mtt', status: 'registering'|'running'|'finished'|'cancelled', buyIn, startingChips, maxPlayers, turnTimeoutSec, blindLevels: [{level, smallBlind, bigBlind}], blindLevelSec, prizePercentages: number[], prizePool, startAt: number|null, roomId: string|null, entryCount, registeredCount, createdBy: string|null, createdAt, startedAt: number|null, finishedAt: number|null, myEntry: TournamentEntry|null}`。`TournamentDetail` 在其上增加 `entries: TournamentEntry[]`。`TournamentEntry`: `{tournamentId, userId, displayName, status: 'registered'|'active'|'eliminated'|'finished'|'refunded', rank: number|null, prize, registeredAt, eliminatedAt: number|null}`。

报名规则：赛事须为 `registering`；同一用户仅可有一条有效报名（`refunded` 可再次报名并复用原记录回 `registered`）；人数达到 `maxPlayers` 返回 409。SNG 报名人数达到 `maxPlayers` 后自动开赛；MTT 到 `startAt` 时报名人数 ≥2 自动开赛，否则自动取消并退款。淘汰/完赛玩家发放 `tournament_prize` 流水，取消/退款写入 `tournament_refund`。

### 进阶防伙牌（需 `role=admin`）
| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/api/admin/risk/collusion?days=30&minHands=5&minScore=40` | `{rows: RiskCollusionRow[], criteria}` |

`days` 默认 30（钳制 1–180）、`minHands` 默认 5（钳制 1–500）、`minScore` 默认 40（钳制 0–100）。查询统计周期内最近 5000 手牌（`played_at DESC, id DESC`），按玩家两两组合计算启发式风险分。

`criteria`: `{days, minHands, minScore, weights: {overlap: 30, opposite: 20, transfer: 25, direction: 15}, modelVersion: 'collusion-heuristic-v1'}`。`RiskCollusionRow`: `{userIdA, nameA, userIdB, nameB, sharedHands, sharedRooms, oppositeHands, offsetChips, overlapRate, oppositeRate, transferRate, directionConsistency, score, flagged, factors: {overlap, opposite, transfer, direction}, lastPlayedAt}`；`score = min(100, round((factor.overlap + factor.opposite + factor.transfer + factor.direction) × min(1, sharedHands/minHands)))`，`flagged = score >= minScore`，按风险分、共同手数、最近同桌时间降序最多返回 100 行。结果仅供人工复核，不自动处罚。

### 管理后台（需 `role=admin`）
| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/overview` | `{users, guests, rooms, hands, onlineSockets}` |
| GET | `/api/admin/dashboard` | `AdminDashboard`：在 overview 基础上增加 `{clubs, scheduledBookings, openReports, activities, trends: [{date:'YYYY-MM-DD', newUsers, hands, pointsDelta, walletVolume}]}`（近 7 日含今日，按日期升序） |
| GET | `/api/admin/bookings` | `{bookings: RoomBooking[]}`（全部预约含 `userName`，按开始时间倒序，最多 200 条） |
| GET | `/api/admin/tournaments` | `{tournaments: TournamentSummary[]}`（全部赛事，按创建时间倒序，最多 100 条） |
| POST | `/api/admin/tournaments` | 创建赛事，请求体 `CreateTournamentRequest` → `{tournament: TournamentDetail}` |
| GET | `/api/admin/tournaments/:id` | `{tournament: TournamentDetail}` |
| POST | `/api/admin/tournaments/:id/start` | 手动开赛（报名中且报名人数 ≥2，否则 400/409）→ `{tournament: TournamentDetail}` |
| POST | `/api/admin/tournaments/:id/cancel` | 取消报名中赛事并全额退款 → `{tournament: TournamentDetail}`（仅 `registering`，否则 409） |
| GET | `/api/admin/reports?status=open\|resolved\|rejected` | `{reports: ReportItem[]}`（最多 200 条，待处理优先） |
| PATCH | `/api/admin/reports/:id` | `{status: 'resolved'\|'rejected', adminNote?}`（备注 ≤300 字）→ `{report: ReportItem}`，记录处理管理员与时间 |
| GET/POST `/api/admin/activities` | GET 列表 / POST `{title, description?, enabled?, startAt?, endAt?}` → `{activity: Activity}`（标题 1–40 字、描述 ≤300 字；同时提供起止时间时结束须晚于开始） |
| PUT/DELETE `/api/admin/activities/:id` | PUT 同 POST 请求体 → `{activity}`；DELETE → `{ok: true}` |
| GET | `/api/admin/risk/same-table?days=30&minHands=5` | `{rows: RiskSameTableRow[], criteria: {days, minHands}}`：`days` 1–180、`minHands` 1–500；`RiskSameTableRow = {userIdA, nameA, userIdB, nameB, sharedHands, sharedRooms, lastPlayedAt}`（无向玩家对，最多 100 行） |
| GET | `/api/admin/risk/win-rates?days=30&minHands=10` | `{rows: RiskWinRateRow[], criteria: {days, minHands, abnormalWinRate: 0.65}}`；`RiskWinRateRow = {userId, displayName, handsPlayed, handsWon, winRate, netChips, biggestWin, abnormal}`，`handsPlayed >= minHands && winRate >= 0.65` 时 `abnormal = true` |
| GET | `/api/admin/risk/devices` | `{devices: LoginDevice[], limitPerUser}`；`LoginDevice = {userId, userName, deviceId, userAgent, firstSeenAt, lastSeenAt}`（最多 300 条） |
| DELETE | `/api/admin/risk/devices/:userId` | 解绑该用户全部设备 → `{ok: true, removed}` |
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

连接：`io('/', { auth: { token, deviceId? } })`（游客/已登录均需 token；已注册用户可附带设备标识 `deviceId`，超出设备上限时握手拒绝并返回错误信息）。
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
| `booking:reminder` | `{booking: RoomBooking, roomId: string, message: string}` | 仅推送给预约玩家：到点已自动创建牌桌，客户端显示提醒横幅/提示并可进入房间 |
| `tournament:update` | `{tournamentId: string}` | 赛事列表/详情有变更（报名、取消、开赛、结束等），客户端据此刷新赛事数据 |
| `tournament:finished` | `{tournamentId, name, rank: number|null, prize: number}` | 仅推送给参赛玩家：赛事结束后的个人名次与奖励，客户端弹出提示；被淘汰/完赛同时收到 `table:kicked` |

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
  kind: 'cash'|'tournament', tournamentId: string|null, tournamentLevel: number|null, nextBlindUpAt: number|null,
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

### P2 协议类型摘要
- `TournamentSummary` / `TournamentDetail` / `TournamentEntry` / `CreateTournamentRequest` 见上方锦标赛章节；`RiskCollusionRow` / `RiskCollusionFactors` 见进阶防伙牌章节。
- `ClientTableState.kind` 区分普通现金牌桌与锦标赛牌桌；`tournamentLevel` / `nextBlindUpAt` 为锦标赛当前盲注级别与下一级升级时间（最后一级时为 `null`）。

### P1 协议类型摘要
- `Activity`: `{id, title, description, enabled, startAt: number|null, endAt: number|null, active, createdAt}`（`active` 表示启用且当前处于时间窗口内）。
- `ClubMemberInfo`: `{userId, displayName, avatar, level, levelName, points, role, joinedAt}`；`ClubRankingEntry`: `{rank, userId, displayName, avatar, level, levelName, points, role}`。
- `DashboardTrendPoint`: `{date, newUsers, hands, pointsDelta, walletVolume}`；`AdminDashboard` 扩展 `AdminOverview`。
- 客户端列表渲染数据（道具样式、活动、预约、举报、风控结果）均由接口下发，不硬编码业务标识。

## 4. 行动金额约定
- `raise.to` 为**本轮街的目标总下注额**（非增量）：例如当前下注 100，最小加注到 200，则 `to=200`。
- 若 `to` 超过玩家「当前下注 + 剩余筹码」，按全下处理（服务端钳制）；若不足最小加注且非全下，返回错误。
- 结算后结果中的 `won` 为该玩家本手净变动，摊牌信息含所有未弃牌玩家的底牌。

## 5. 错误语义（关键）
- 牌桌内所有操作（含 AFK 踢出、管理员关桌）必须保证客户端收到明确终态消息（`table:kicked`）或最新 `table:state`，不允许出现“客户端仍显示旧操作栏但服务端已移除玩家”的冻结状态。
- 重连后 `table:join` 幂等：若用户已在房内，直接回传当前 `table:state`，不重复扣款。
- 预约到点创建牌桌后必须向预约玩家推送 `booking:reminder`（含 `roomId` 与 `message`）；若更新预约状态失败则关闭刚创建的牌桌。
- 公开配置 `GET /api/settings` 仅暴露公告与生效活动；其余 `/api/*` 除健康检查与认证接口外均需有效 JWT。
- 俱乐部/举报/预约/赛事接口的越权与状态冲突分别返回 403/404/409；设备超限返回 403。
- 锦标赛牌桌：非参赛玩家 `table:join` 被拒绝；`table:leave` 与 `table:rebuy` 返回错误（`table:chat` 允许）；管理员关房/删除房间返回 409「赛事牌桌请通过赛事管理操作」；赛事结束/淘汰必须通过 `table:kicked` 与 `tournament:finished` 明确通知客户端，避免停留旧牌桌。
