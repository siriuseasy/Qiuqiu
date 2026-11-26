# 《打卡喂球球》腾讯云 CloudBase（云开发）部署交接说明（给 Muse / AI 助手）

本目录是完整可运行的 **《打卡喂球球》3D 宠物养成打卡应用**（含夫妻双人 5 秒实时同步、144 项 3D 图鉴与每日 3D 盲盒、微雪 2.16 寸 480×480 AMOLED 桌面硬件接口）。
请协助将其部署到 **腾讯云 CloudBase（静态网站托管 + 云函数 HTTP 访问服务 / CloudRun + CloudBase 云数据库 MySQL 或文档数据库）**，实现数据云端保存与夫妻双端实时同步。

---

## 1. 目录文件清单

- `public/` — **完整前端静态网站**（直接部署到 CloudBase 静态网站托管根目录即可）
  - `index.html`, `styles.css`, `app.js`, `engine.js`, `config.js`, `manifest.webmanifest`, `sw.js`, `icon-192.png`, `icon-512.png`
  - `assets/pets/*.webp` — **94 张 3D 高清透明仓鼠与盲盒伙伴素材**（含原版 8 态、睡觉/玩耍 2 态、36 职业、48 盲盒伙伴）
- `shared/engine.js` — **纯 JS 核心业务规则引擎**（无平台依赖，可直接被 Node.js 云函数 `import` 复用！）
  - 内置：前两天 24 项全勤初始数据、停用「运动30分钟」、家务归清洁项、基础成长 `+5` / 前日双 75% `+25%` (`+6.25`) / 前日双 100% `+50%` (`+7.5`)、累计天数永不清零、144 项图鉴与 26 枚成就、3D 盲盒去重抽奖。
- `functions/api/[[route]].js` — **完整后端 API 参考实现**（原为 Cloudflare D1，仅需将 `db.prepare(...)` 替换为 CloudBase MySQL / 文档数据库读写即可，所有业务逻辑直接调用 `shared/engine.js`！）
- `migrations/0001_init.sql` — **3 张标准数据表结构**：
  - `family_state`（主键 `family_id`，存 `passcode_hash`, `state_json`, `version`, `last_actor`, `last_action`, `updated_at`）
  - `device_tokens`（微雪 2.16" ESP32 设备 `token` 鉴权表）
  - `audit_events`（操作审计日志表）

---

## 2. 需要实现的后端 HTTP API 契约（全部挂在 `/api/*` 下）

> 前端 `public/app.js` 已内置 `window.QIUQIU_API_BASE`（位于 `public/config.js`）。
> - 如果后端与前端**同域**（通过 CloudBase 路由将 `/api/*` 转发到云函数），`public/config.js` 保持 `window.QIUQIU_API_BASE = "";` 即可。
> - 如果后端为**独立云函数 HTTP 访问域名**，只需在 `public/config.js` 中填入该域名，并确保云函数返回 CORS 响应头（`Access-Control-Allow-Origin: *`，允许 `GET, POST, OPTIONS` 及请求头 `content-type, x-family-id, x-actor, x-family-passcode, x-device-token`）。

### 家庭同步接口（读取 Header `x-family-id` / Query `familyId`、`x-actor`、`x-family-passcode`）
1. `GET /api/version` — 5 秒轻量心跳，返回 `{ ok, version, lastActor, lastAction, updatedAt, hasPasscode }`
2. `GET /api/state` — 拉取完整状态（首次访问若库中无记录，调用 `createInitialState(getBeijingDateStr())` 自动初始化；跨天自动调用 `settleAll(state, today)`）
3. `POST /api/checkins/toggle` — Body `{ habitId }`，调用 `applyToggleCheckin`，用 `version` 乐观锁更新并返回 `{ ok, version, state, result }`
4. `POST /api/weekly/step` — Body `{ taskId, delta }`，调用 `applyWeeklyStep`
5. `POST /api/gacha/draw` — Body `{ isBonus }`，调用 `applyGachaDraw`
6. `POST /api/pet/action` — Body `{ type: 'poke' | 'equipForm' | 'equipCompanion', formKey?, companionId? }`
7. `POST /api/manage/settings` — Body `{ satietyDecay, cleanDecay, gachaThreshold }`
8. `POST /api/manage/habit` — Body `{ op: 'toggle' | 'moveCategory' | 'save', ... }`
9. `POST /api/manage/task` — Body `{ op: 'toggle' | 'save', ... }`
10. `POST /api/manage/passcode` — Body `{ newPasscode }`（SHA-256 哈希存 `passcode_hash`）
11. `POST /api/manage/device-token` — Body `{ deviceName }`，生成 `qq_...` 设备 Token 写入 `device_tokens`
12. `POST /api/manage/import` — Body `{ state }`，恢复 JSON 备份

### 微雪 2.16 寸 AMOLED（480×480）ESP32 硬件接口（Header `X-Device-Token`）
13. `GET /api/esp32/summary` — 返回 `< 2KB` 精简 JSON（含 `screen: "waveshare_2.16_amoled_480x480"`, `sprite`, `sleep`, `sat`, `cln`, `lv`, `comp`, `draws`, `habits`）
14. `POST /api/esp32/checkin` — Body `{ habitId }`，硬件点击打卡并同步到手机端

---

## 3. 验收标准（部署完请逐项核对）
1. 手机浏览器打开 CloudBase 托管网址，顶部显示绿色 **`🟢 云同步 · 爸爸`**（不再是「📦 本地模式」）。
2. 两台手机分别在「🏡 全家」选身份「爸爸」和「妈妈」，一台打卡，另一台 **5 秒内自动同步**且刷新不丢数据。
3. 94 张 3D 宠物图片（含睡觉/玩耍、36 职业、48 盲盒）全部正常加载，图鉴 144 项切换与 `✕` 关闭正常。
