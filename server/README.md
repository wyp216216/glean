# 拾穗 · 云端同步后台（server/）

把 PC 端库里的 **原样文件** 同步到云端，让手机 / 别的设备 / 浏览器后台按账号密码登录后能看、能取。
独立于主工程（Electron 桌面端），**不参与**主工程构建与门禁，也不改动 `main.js` / `renderer.js` 一行。

---

## 1. 30 秒跑起来

```bash
cd server
pnpm install                 # 首次
cp .env.example .env         # 然后改 JWT_SECRET（见下）
#   JWT_SECRET 生成：node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
pnpm db:push                 # 建表（SQLite 文件默认落在 server/data/glean.db）
pnpm build && pnpm start     # http://localhost:8090
```

打开 <http://localhost:8090> 即是后台页。**第一个注册的账号自动成为管理员**，并自动获得一个默认库。

自测（改完代码必跑）：

```bash
pnpm verify     # 类型检查 → 编译 → 单元测试(16) → 端到端(39)
```

端到端会真起一个服务进程（临时库 + 临时存储），把注册→登录→建库→上传→增量清单→下载→跨账号隔离→设备令牌→吊销→软删→登出整条链路跑一遍。

---

## 2. 环境变量

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `JWT_SECRET` | ✅ | — | 至少 32 字符，短于 32 直接拒绝启动 |
| `DATABASE_URL` | ✅ | — | 见下节。SQLite 用 `file:../data/glean.db` |
| `PORT` | | 8090 | |
| `ACCESS_TOKEN_TTL_SEC` | | 900 | access token 有效期（15 分钟） |
| `REFRESH_TOKEN_TTL_DAYS` | | 30 | refresh 有效期 |
| `STORAGE_DIR` | ✅ | — | 原样文件落盘根目录 |
| `MAX_UPLOAD_BYTES` | | 20MB | 单文件上限 |
| `ALLOW_REGISTER` | | true | 关掉后只能由已有账号在库里手工开号 |
| `REGISTER_INVITE` | | 空 | 填了就要求注册带邀请码 |
| `CORS_ORIGINS` | | 空 | 逗号分隔的显式来源；为空 = 只允许同源（后台页同源托管，通常留空） |
| `COOKIE_SECURE` | | 生产 true | 走 HTTPS 时必须 true |
| `TRUST_PROXY` | | false | 部署在 Nginx 后设 true（限流按真实 IP） |

生产启动不要用 `pnpm start`（它带 `--env-file=.env`），直接把 env 注入进程：`node dist/server.js`。

---

## 3. 切 MySQL

schema 里字段类型已按跨库安全选型（无 enum、时间用 DateTime、`mtimeMs` 用 BigInt）。

1. `server/prisma/schema.prisma` 的 datasource 改 `provider = "mysql"`
2. `.env` 的 `DATABASE_URL="mysql://user:pass@127.0.0.1:3306/glean_cloud"`
3. `pnpm exec prisma db push`（生产建议改用 `prisma migrate deploy` + 迁移文件入库）

代码层没有任何 SQL 方言，切库不用改业务代码。

---

## 4. 接口一览（前缀 `/api/v1`）

鉴权：`Authorization: Bearer <accessToken>`；移动端可改用设备令牌 `Bearer dt_...`。
除注册/登录/刷新/登出外，全部需要鉴权。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/register` | 注册（首个用户 = admin，并自动建默认库） |
| POST | `/auth/login` | 登录 → `{accessToken, expiresIn, user, deviceId}` + httpOnly refresh cookie |
| POST | `/auth/refresh` | 刷新（轮换；旧 refresh 立刻作废）。浏览器用 cookie，客户端可放 body |
| POST | `/auth/logout` | 登出（作废 refresh） |
| GET | `/auth/me` | 当前账号 |
| POST | `/auth/password` | 改密（会踢掉所有会话，需重新登录） |
| GET | `/libraries` | 我的库（含 `version` / `docCount`） |
| POST | `/libraries` | 新建库 `{name}` |
| GET | `/libraries/:id/documents?since=<版本>` | 文档清单；带 `since` 即**增量**（含墓碑 `deletedAt`） |
| PUT | `/libraries/:id/documents?path=<相对路径>` | 上传**原始字节**（幂等：内容 hash 相同 → `unchanged: true`，版本不涨） |
| GET | `/libraries/:id/documents/content?path=<相对路径>` | 下载原样字节（附 `X-Content-Hash` / `X-Doc-Version`） |
| DELETE | `/libraries/:id/documents?path=<相对路径>` | 软删（索引打墓碑 + 文件移入 `.trash/`，可恢复） |
| GET | `/devices` | 我的设备 |
| POST | `/devices/:id/token` | 签发设备令牌（**明文只返回一次**） |
| POST | `/devices/:id/revoke` | 吊销设备（令牌 + 该设备的 refresh 会话 + 已签发的 access token 一起失效） |
| GET | `/captures?status=pending` | 移动端捕捉暂存区 |
| POST | `/captures` | 移动端捕捉 `{libraryId, text, source?}` |
| POST | `/captures/:id/merge` | PC 拉取合并后回调标记 |
| GET | `/logs?limit=100` | 同步日志（登录/上传/下载/删除/捕捉） |
| GET | `/health` `/ready` | 存活 / 就绪（`/ready` 会真查一次库） |

### 同步器（PC 端）建议调用顺序

```
登录（platform: "pc"）→ 拿 accessToken（内存）+ 设备记录
GET  /libraries                                  选库 / 首次建库
GET  /libraries/:id/documents?since=<本地记录>    拉增量（首次 since=0）
PUT  /libraries/:id/documents?path=...           推变更（原样字节，带 X-File-Mtime）
GET  /captures?status=pending                    拉手机捕捉 → 合并回 md 真源 → POST /captures/:id/merge
```

失败重试规则：**4xx 不重试**（除 401 → 刷新一次再重试一次），5xx / 网络错误按 1s、4s、16s 退避重试 3 次；
上传天然幂等，重推同一份内容不会产生第二个版本。

---

## 5. 安全口径（都是代码里真的做了，不是口号）

- **密码**：node 内置 `scrypt`（N=16384, r=8, p=1，随机盐），参数随哈希存以便将来升级；口令先 NFKC 归一；比对用 `timingSafeEqual`；账号不存在时也跑一遍等成本校验（防「不存在响应更快」枚举账号）。
- **令牌**：access = HS256 JWT（15 分钟，**只放内存**，禁 localStorage/URL）；refresh = 不透明随机串，库里只存 sha256，**每次刷新轮换**，重放旧令牌直接 401。access token 里签了设备归属 `did`，**吊销设备时它的 access 也立刻失效**（不等自然过期）。
- **归属**：所有资源查询都带 `ownerId/userId`；越权返回 **404** 而非 403（不泄露资源是否存在）。
- **上传**：只收 md / markdown / txt / json / png / jpg / jpeg / webp / gif；按**原始字节**落盘（`express.json` 对上传路径显式跳过，避免把 .json 文件改写成 JS 序列化结果）；单文件大小上限；路径经 `path.resolve` 归一后断言仍在库根内（防 `../` 穿越与绝对路径）。
- **限流**：登录/注册 20 次 / 15 分钟 / IP；上传 240 次 / 分钟 / IP（进程内滑动窗口，多实例部署需换 Redis）。
- **响应**：统一 `{ok:false, error:{code, message, requestId, details?}}`，**不返回堆栈**；每个响应带 `X-Request-Id`，日志里同 id 可串起全链路。
- **日志**：结构化 JSON，password / token / cookie / 正文等键名自动脱敏。
- **头**：CSP（`script-src 'self'`）、`X-Content-Type-Options`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`；生产可开 HSTS。CORS 只认显式来源，**不用 `*`**。
- **密钥**：只进 `server/.env`（已 gitignore）；仓库里只有 `.env.example` 占位。

---

## 6. 目录

```
server/
├── prisma/schema.prisma        数据模型（User/Library/Document/Device/RefreshToken/SyncLog/Capture）
├── src/
│   ├── config.ts               环境变量集中校验（快速失败）
│   ├── http.ts                 requestId / 安全头 / CORS / 错误收口
│   ├── validate.ts             zod 边界校验（含文档相对路径规则）
│   ├── rateLimit.ts            滑动窗口限流
│   ├── errors.ts               类型化错误 + 错误码→HTTP 状态
│   ├── logger.ts               JSON 日志（键名脱敏）
│   ├── modules/
│   │   ├── auth/               密码 scrypt / 令牌 / 注册登录刷新 / 路由
│   │   ├── documents/          库与文档服务 + 原样文件存储
│   │   ├── devices/            设备列表 / 吊销 / 签发设备令牌
│   │   └── captures/           移动端捕捉暂存区 + 同步日志
│   ├── app.ts                  中间件顺序与路由装配
│   └── server.ts               启动 / 优雅停机
├── web/                        后台页（零构建：index.html + app.js + styles.css，亮色系）
├── test/unit.test.mjs          16 项单测（密码/令牌/路径/校验）
└── scripts/e2e.mjs             39 项端到端（真起服务）
```

## 7. 已知边界 / 下一步

- **单实例限流**：进程内 Map。多实例要换 Redis（接口已收敛在 `rateLimit.ts`）。
- **文件存本地盘**：要上对象存储，替换 `modules/documents/storage.ts` 三个函数即可，DB 里的 `storageKey` 已是「库/相对路径」这种可迁移的键。
- **后台页是原生实现**（零构建，5 屏以内）：要改成 Vue3 + Element Plus 时接口不变，只换 `web/` 三个文件。
- **PC 端同步器尚未接入**：本轮交付的是云端与后台；同步器要在 Electron 侧新增一个独立模块（走 HTTP，不新增 IPC 通道前先确认计数门禁影响）。
- **多用户隔离已就绪但未做「共享库」**：要团队共看一个库，需加 `LibraryMember` 表与权限位。
