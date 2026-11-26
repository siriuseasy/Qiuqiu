# 《打卡喂球球》项目完整交接上下文（给本地 Antigravity 新对话）

> **给本地 Antigravity 的说明**：请先完整阅读本文档，你即可无缝接手之前云端会话的全部设计决策、业务规则、技术架构与后续硬件规划，无需重复向用户确认已敲定的需求。

---

## 1. 项目背景与目标
- **起源**：用户原本在阿里灵光制作了一款给孩子用的每天打卡养仓鼠工具《打卡喂球球》（原链接：`https://www.lingguang.com/share/FLASH_APP-a6c507fc-047a-46ff-b609-334604e4c0ad16`），孩子非常喜欢，但受限于灵光环境且夫妻双端同步易互相覆盖。
- **目标**：迁移为**完全自主可控、夫妻双人 5 秒实时同步、支持 PWA 桌面图标**的通用全栈应用，并预留第二阶段 **微雪 2.16 寸 AMOLED 桌面宠物硬件** 对接能力。

---

## 2. 已敲定的全部核心业务规则（请严格保留，勿回退）

### 2.1 打卡项与孩子当前默认进度
- **停用项**：`运动30分钟`（`feed_14`）默认软停用（`active: false`），保留在「全家」管理后台可随时重新启用。
- **分类调整**：`🧹 帮忙做家务`（`bath_chores`）已移至 **「🛁 洗澡/清洁打卡」**（每项 `+10%` 整洁度）；后台支持一键互换分类。
- **当前活跃项**：共 **24 项**（16 项喂食 + 8 项清洁）。
- **默认初始进度**（对齐孩子真实 2 天进度，定义在 `shared/engine.js` 的 `createInitialState`）：
  - 前两天（`y2`、`y1`）全部 24 项活跃打卡均已完成（48 条打卡记录），周任务进度 `2/3`。
  - 今日默认起始状态：**饱食度 `50%`、整洁度 `50%`、`growth.total = 300`（LV.4，当前级 `0/100`）**。

### 2.2 成长值加速规则
- 基础：每完成 1 项打卡 **`+5`** 点成长值。
- 加成：
  - 若前一天饱食度 & 整洁度 **均达到 `≥ 75%`** → 次日成长速度 **`+25%`**（每项 **`+6.25`**）；
  - 若前一天饱食度 & 整洁度 **均达到 `100%`** → 次日成长速度 **`+50%`**（每项 **`+7.5`**）；
  - 若中断未达双 75% → 次日回归正常速度 **`+5`**。
- 同日撤回打卡严格对称扣回对应成长值与状态值。

### 2.3 144 项全 3D 图鉴与 94 张透明 WebP 素材
- **画风硬性要求**：孩子特别喜欢灵光原版 **3D 毛绒金丝熊仓鼠（Pixar 3D 毛绒质感）**，后续若新增任何职业或伙伴，请保持同一画风并抠图为透明背景 WebP（320–360px 尺寸）。
- **解锁规则**：职业变身与每日礼物全面改为 **「累计达标天数」解锁（`totalFormDays` / `totalGiftDays`），永不清零**，不采用苛刻的“连续天数”。
- **图鉴构成（总计 144 项，素材位于 `public/assets/pets/*.webp` 共 94 张）**：
  1. **🎨 10 种基础与日常状态**：8 种灵光原版饱食/整洁形态 + 新增 **😴 睡觉**（`base_sleeping.webp`，晚 21:00–07:00 自动入睡，轻摸说梦话不吵醒）与 **🎡 玩耍**（`base_playing.webp`，滚沙滩球+木转轮），舞台下方提供 `🌞 平时 / 😴 睡觉 / 🎡 玩耍` 胶囊一键切换。
  2. **🦸 36 种 3D 职业与英雄变身**（`form_*.webp`）：覆盖累计第 1 天 ~ 第 120 天（含第 70 天 `form_captain` 仓鼠航海舰长、第 120 天 `form_archaeologist` 仓鼠考古学家），支持一键换装。
  3. **🥚 48 款 3D 每日盲盒伙伴**（`c_*.webp`）：8 大系列 × 6 只，3D 立体旋转扭蛋保底不重复，可设首页 3D 小跟班。
  4. **🎁 24 种累计达标礼物**（覆盖至第 120 天）。
  5. **🏅 26 枚荣誉成就徽章**：含 **5 枚成长度等级成就**（LV.5 / 10 / 25 / 50 / 100）+ **8 枚周打卡/周任务累计成就** + 13 枚习惯与互动成就。

### 2.4 双 100% 专属无损「全图鉴试穿体验」
- **严格门控**：只有当日 **饱食度 `100%` 且 整洁度 `100%`** 时才解锁「✨ 全图鉴试穿体验」。
- **完全无损**：试穿状态只保存在前端临时 `ui.codexTrialMode / trialFormKey / trialCompanionId`，**绝不修改 `state` 或写入云端**。
- **一键恢复**：首页紫色横幅与图鉴弹窗顶部/底部均提供 **「↩️ 回到正常状态」** 按钮；若撤回打卡导致任一项跌破 100% 自动退出体验模式。

---

## 3. 工程架构与关键文件说明

```text
qiuqiu-checkin/
├── PROJECT_CONTEXT.md          # 本交接文档（本地新对话首读）
├── README.md                   # Cloudflare 部署指南与 ESP32 接口说明
├── CLOUDBASE_HANDOFF.md        # 腾讯云 CloudBase 部署说明（用户也在让 Muse 并行部署）
├── package.json                # npm test / dev / db:init / deploy
├── wrangler.toml.example       # Cloudflare Wrangler 配置模板（本地 CLI 部署时复制为 wrangler.toml 并填 database_id）
├── migrations/0001_init.sql    # 3 张云数据库表：family_state / device_tokens / audit_events
├── shared/engine.js            # 核心同构业务引擎（前后端共用，0 外部依赖）
├── functions/api/[[route]].js  # Cloudflare Pages Functions 后端（CAS 乐观锁 + CORS + ESP32 接口）
├── api-worker.js               # 单文件独立 Cloudflare Worker 后端（含根目录 dbBound 自检）
├── public/
│   ├── index.html              # PWA 入口（加载 /config.js 和 ES Module /app.js）
│   ├── config.js               # 可选独立后端 API 域名配置（同域留空即可）
│   ├── styles.css              # 移动端 + 互动/睡觉/玩耍动画 + 微雪 2.16" 480x480 AMOLED 预览样式
│   ├── app.js                  # 完整前端（5 秒轮询同步、一键伴侣邀请链接、双 100% 试穿、2.16" 方屏预览）
│   ├── engine.js               # 前端 engine 副本（修改 shared/engine.js 后需同步复制到此处）
│   ├── _worker.js              # Pages Advanced Mode 单文件 Worker
│   ├── sw.js                   # 3D WebP 素材缓存 Service Worker（绝不缓存 /api/*）
│   ├── manifest.webmanifest    # PWA 配置
│   ├── icon-192.png / 512.png  # 桌面图标
│   └── assets/pets/*.webp      # 94 张 3D 透明 WebP 素材
└── tests/
    ├── engine.test.mjs         # 核心数值与成就单元测试
    └── api.test.mjs            # 基于 Node 22 内置 node:sqlite 模拟 D1 的全链路集成测试（含 Functions/_worker/api-worker）
```

---

## 4. 重要踩坑记录（请本地 Antigravity 注意避坑）
1. **ES Module 全局绑定**：`public/index.html` 用 `<script type="module" src="/app.js">` 加载，所有内联 `onclick` 引用的 `ui`、`render`、`showToast` 及事件函数**必须显式挂到 `window` 上**（已在 `public/app.js` 末尾挂好，新增按钮时请注意保持）。
2. **`shared/engine.js` 与 `public/engine.js` 同步**：两者需保持内容一致；若修改了 `shared/engine.js` 或 `functions/api/[[route]].js`，记得同步更新 `public/engine.js`、`public/_worker.js` 和 `api-worker.js`，并运行 `npm test` 确保全部 **7/7 测试通过**。
3. **Cloudflare 部署注意事项**：
   - 本地 Antigravity 可以直接使用 **Cloudflare 插件** 或本地 **`wrangler` CLI**（云端会话因插件标 `Local only` 无法直连，GitHub 云端令牌也缺写权限，所以用户迁回本地）。
   - 如果用本地 `wrangler` CLI 部署：复制 `wrangler.toml.example` 为 `wrangler.toml`，运行 `npx wrangler d1 create qiuqiu-db` 填入 `database_id`，执行 `npm run db:init:remote && npm run deploy` 即可一步到位。
   - 如果用 GitHub → Cloudflare Pages 自动部署：仓库根目录**不要提交**含占位符的 `wrangler.toml`（保持 `.example` 即可），在 Cloudflare Pages 控制台把 Output directory 设为 `public`，部署后在 **Settings → Bindings** 绑定 D1（变量名大写 `DB` → `qiuqiu-db`）即可。
4. **用户 GitHub 信息**：账号为 `siriuseasy`，此前建过空仓库 `siriuseasy/Qiuqiu`（用户也可让本地 Antigravity 推到 `Qiuqiu` 或新建私有仓库 `qiuqiu-checkin`）。

---

## 5. 第二阶段硬件规划（暂未动工，等用户买好板子再做）
- **目标硬件**：**微雪 `ESP32-S3-Touch-AMOLED-2.16`**（已明确**不用** 4.3 寸屏！）
  - 核心规格：ESP32-S3R8（8MB PSRAM + 16MB Flash）、2.16 英寸 **480×480 正方形电容触控 AMOLED**（CO5300 + CST9220）、QMI8658 六轴 IMU（支持摇一摇互动）、双麦语音、1000mAh 锂电池。
- **已完成的前置适配**：
  - 网页右上角 **「⌚ 2.16"屏」** 已内置 1:1 纯黑 AMOLED 实寸预览（球球主表盘 + 2×3 分页大格打卡 + 3 状态/6 互动/QMI8658 摇一摇模拟）。
  - 后端 `/api/esp32/summary` 已返回 `screen: "waveshare_2.16_amoled_480x480"`、当前精灵图 `sprite`（自动含晚 9 点睡眠判断）、小跟班 `comp`、`draws` 与紧凑打卡列表（`< 2KB`）；`/api/esp32/checkin` 支持硬件直接打卡同步到手机。
- **后续固件方向**：基于 ESP-IDF / LVGL（微雪官方 2.16 AMOLED 驱动例程），把 94 张素材预转为适合 480×480 AMOLED 的 RGB565 / 压缩格式存入 16MB Flash，通过 Wi-Fi + `X-Device-Token` 与云端同步。
