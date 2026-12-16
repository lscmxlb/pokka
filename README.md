# 德州扑克商用平台（Poker Hall）

独立自研的在线真人对战德州扑克 Web 平台：玩家可创建牌局、凭房号/邀请链接订房入座、实时对战，并配套运营管理后台。

> 视觉风格参考 Velvet Hold'em 的暗绿金色高级牌室气质；**代码、协议、素材、数据库设计全部自建**，未复制参考项目任何源码或资源。
> 参考项目源码保留在 `reference/velvet-holdem/` 仅作对照，不参与构建。

## 功能

**玩家端**
- 游客试玩 / 手机号或邮箱验证码登录（开发模式直接返回验证码）
- 大厅：公开牌桌列表、在线人数、按盲注筛选、房号加入
- 开牌局 / 订房间：创建房间（盲注、初始筹码、人数、倒计时、补码开关、私密密码）、房号与邀请链接
- 真人对战：2–10 人无限注德州（标准规则：庄位/盲注轮转、单挑规则、最小加注、短全下、多级边池、平分底池、未跟注退还、全下自动发完公共牌）
- 实时同步：Socket.IO 推送、行动倒计时、超时自动过牌/弃牌、连续 3 次超时自动离座并清空桌面
- 断线重连：凭账号自动恢复座位、手牌与操作
- 虚拟筹码钱包：双录流水账本（入座买入、补码、离桌结算）
- 牌局记录：个人视角手牌历史与回放
- 玩家统计：手数、胜率、净赢筹码、最近战绩
- 积分与等级：积分规则（牌局输赢折算、在线时长每分钟积分与每日上限）、等级阈值与名称、道具奖励积分/积分价格均为后台可配变量；积分来源包括牌局输赢、在线时长（已入座且在线，按日封顶）、购买道具、管理员充值/调整；积分流水不可变且按业务来源幂等，按积分阈值自动定级（Lv1 新手 → Lv5 传奇）
- 排行榜：总榜 / 日榜 / 周榜（仅统计普通玩家），展示等级、积分与佩戴外观
- 道具商店：头像边框 / 称号 / 牌桌主题三类道具，支持虚拟筹码购买（按道具配置奖励积分）或积分购买（消耗道具配置的积分价格），支持佩戴/卸下；边框与称号在牌桌座位展示，主题应用于本人牌桌界面

**管理后台（`/admin`）**
- 平台概览：用户数、牌桌数、已完成手牌数、在线连接数
- 用户管理：搜索、封禁 / 解封
- 牌桌监控：查看并强制关闭牌桌
- 牌局审计：按房间查手牌，查看完整事件流
- 积分与等级：配置积分规则变量、维护等级阈值与名称（保存后重算全员等级）、后台积分充值（仅增加、必填备注）与手动调整积分并审计（记录操作人与备注）、查看积分流水
- 道具管理：自定义新增 / 编辑道具（类型、筹码价格、积分价格、筹码购买奖励积分、样式载荷、上下架）
- 排行榜：后台切换总榜 / 日榜 / 周榜查看
- 平台配置：公告管理

**管理端账号**：开发模式下用 `admin@poker.local` 验证码登录即成为管理员（`ADMIN_IDENTIFIERS` 可配）。

## 技术栈

- **语言**：TypeScript 全栈
- **前端**：React 19 + Vite + Tailwind CSS 4 + Zustand + socket.io-client（`front`）
- **后端**：Node.js 22 + Fastify 5 + Socket.IO 4（`back`）
- **规则引擎**：纯 TypeScript 确定性状态机（`back/packages/engine`，前后端共用）
- **协议**：共享 WS/REST 类型（`back/packages/protocol`）
- **数据**：PostgreSQL 16 + Redis 7（本机开发用 Docker 容器）

## 快速开始

```bash
# 1. 启动数据库依赖（本机已映射 55432 / 56379 端口）
docker start dezhou-pg dezhou-redis

# 2. 安装依赖
npm install

# 3. 初始化数据库（建表 + 管理员种子）
npm run migrate

# 4. 启动后端（4000）
npm run dev:server

# 5. 另开终端启动前端（5173，已代理 /api 与 /socket.io 到 4000）
npm run dev:web
```

打开 http://localhost:5173 即可体验。

### 环境变量

`back/.env`（示例见 `back/.env.example`）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | 4000 | 后端端口 |
| `DATABASE_URL` | `postgres://poker:poker_dev_pass@127.0.0.1:55432/poker_platform` | PostgreSQL |
| `REDIS_URL` | `redis://127.0.0.1:56379` | Redis（验证码限流/健康检查） |
| `JWT_SECRET` | 开发默认值 | 生产必须替换 |
| `ALLOW_OTP_DEV` | `true`（非生产） | 接口返回 `devCode` 方便本地验证 |
| `ADMIN_IDENTIFIERS` | `admin@poker.local` | 管理员登录标识 |
| `STARTING_CHIPS` | 10000 | 新用户初始虚拟筹码 |
| `ONLINE_TICK_MS` | 15000 | 在线时长积分统计周期（毫秒） |

## 测试

```bash
npm test              # 引擎单测 + 后端集成测试
npm run test:engine   # 仅规则引擎
npm run test:server   # 仅后端集成（需 PG/Redis 已启动）
npm run build         # 构建前后端
```

测试报告见 [docs/TEST_REPORT.md](docs/TEST_REPORT.md)。

## 目录结构

```
front/         前端 React 玩家端 + /admin 管理后台
back/          后端 Fastify REST + Socket.IO + 房间服务 + 数据库迁移
  packages/
    engine/    德州扑克规则引擎（纯函数，无 IO）
    protocol/  前后端共享协议与类型
  sql/         数据库建表脚本
docs/          SPEC / 设计规范 / 协议 / 进度 / 测试报告 / 开发计划
reference/     参考项目 Velvet Hold'em（仅对照，不参与构建）
```

## 文档

- [开发计划](docs/DEVELOPMENT_PLAN.md)
- [功能规格 SPEC](docs/SPEC.md)
- [视觉与交互规范 DESIGN](docs/DESIGN.md)
- [接口与实时协议 PROTOCOL](docs/PROTOCOL.md)
- [开发进度 PROGRESS](docs/PROGRESS.md)
- [测试报告 TEST_REPORT](docs/TEST_REPORT.md)

## 合规声明

全平台仅使用无现金价值的虚拟筹码与积分：不提供真实货币充值/支付、提现、兑换或抽水，不提供任何真钱赌博功能；后台管理员「积分充值」仅为虚拟积分的内部记账发放，不接入真实支付渠道；道具可使用虚拟筹码或积分购买，积分不可交易或提现，请勿用于违法违规用途。
