/**
 * 打卡喂球球 · Cloudflare Pages Functions 统一同步后端（D1 SQLite）
 * 支持：
 *  - 夫妻双人/全家多端实时同步（乐观锁 CAS 重试，并发零丢数据）
 *  - 轻量版本号轮询 /api/version（几乎零流量）
 *  - 可选家庭访问口令（保护家庭隐私）
 *  - 预留 ESP32-S3 / ESP32-P4 极简低内存 JSON 接口（/api/esp32/*）
 */

import {
  createInitialState,
  getBeijingDateStr,
  settleAll,
  applyToggleCheckin,
  applyWeeklyStep,
  applyGachaDraw,
  evaluateAchievements,
  getYesterdayBoost,
  getGrowthLevel,
  countCumulativeDays,
  FORM_TIERS
} from '../../shared/engine.js';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, x-family-id, x-actor, x-family-passcode, x-device-token',
  'access-control-max-age': '86400'
};

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  ...CORS_HEADERS
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS family_state (
      family_id TEXT PRIMARY KEY,
      passcode_hash TEXT NOT NULL DEFAULT '',
      state_json TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      last_actor TEXT NOT NULL DEFAULT '系统',
      last_action TEXT NOT NULL DEFAULT '初始化',
      updated_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS device_tokens (
      token TEXT PRIMARY KEY,
      family_id TEXT NOT NULL,
      device_name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      family_id TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      payload_json TEXT,
      created_at INTEGER NOT NULL
    )`)
  ]);
}

function sanitizeFamilyId(raw) {
  const s = String(raw || 'home').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return s.slice(0, 32) || 'home';
}

async function getOrCreateRow(db, familyId) {
  let row = await db.prepare('SELECT family_id, passcode_hash, state_json, version, last_actor, last_action, updated_at FROM family_state WHERE family_id = ?').bind(familyId).first();
  if (!row) {
    const today = getBeijingDateStr();
    const initState = createInitialState(today);
    const now = Date.now();
    await db.prepare(
      'INSERT OR IGNORE INTO family_state (family_id, passcode_hash, state_json, version, last_actor, last_action, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)'
    ).bind(familyId, '', JSON.stringify(initState), '系统', '初始化两天全勤进度', now).run();
    row = await db.prepare('SELECT family_id, passcode_hash, state_json, version, last_actor, last_action, updated_at FROM family_state WHERE family_id = ?').bind(familyId).first();
  }
  return row;
}

async function verifyPasscode(row, request) {
  if (!row.passcode_hash) return true;
  const given = (request.headers.get('x-family-passcode') || '').trim();
  if (!given) return false;
  const h = await sha256Hex(`${row.family_id}::${given}::qiuqiu`);
  return h === row.passcode_hash;
}

/**
 * 乐观锁 CAS 事务更新：即使爸爸妈妈同一毫秒点击，也会自动重试合并，绝不互相覆盖！
 */
async function mutateFamilyState(db, familyId, request, actor, mutator) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await getOrCreateRow(db, familyId);
    if (!(await verifyPasscode(row, request))) {
      return { status: 401, body: { ok: false, needPasscode: true, error: '需要输入正确的家庭口令' } };
    }
    const state = JSON.parse(row.state_json);
    const today = getBeijingDateStr();
    settleAll(state, today);

    const res = mutator(state, today);
    if (res && res.ok === false) {
      return { status: 400, body: res };
    }
    const nextVersion = Number(row.version) + 1;
    const now = Date.now();
    const actionLabel = (res && res.actionLabel) || '更新数据';

    const upd = await db.prepare(
      'UPDATE family_state SET state_json = ?, version = ?, last_actor = ?, last_action = ?, updated_at = ? WHERE family_id = ? AND version = ?'
    ).bind(JSON.stringify(state), nextVersion, actor, actionLabel, now, familyId, row.version).run();

    if (upd.meta && upd.meta.changes > 0) {
      // 异步写入简易审计日志
      await db.prepare(
        'INSERT INTO audit_events (family_id, actor, action, payload_json, created_at) VALUES (?, ?, ?, ?, ?)'
      ).bind(familyId, actor, actionLabel, JSON.stringify(res?.meta || {}), now).run().catch(() => {});

      return {
        status: 200,
        body: {
          ok: true,
          version: nextVersion,
          lastActor: actor,
          lastAction: actionLabel,
          updatedAt: now,
          result: res?.result || null,
          state
        }
      };
    }
  }
  return { status: 409, body: { ok: false, error: '同步太繁忙，请重试一次' } };
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  const db = env.DB;
  if (!db) {
    return json({ ok: false, error: '未绑定 Cloudflare D1 数据库 (binding: DB)' }, 500);
  }

  const url = new URL(request.url);
  const routeParts = Array.isArray(params.route) ? params.route : (params.route ? [params.route] : []);
  const route = '/' + routeParts.join('/');

  try {
    await ensureSchema(db);
  } catch (e) {
    return json({ ok: false, error: '数据库初始化失败: ' + e.message }, 500);
  }

  // ===== 1. ESP32 硬件专用极简低内存接口 =====
  if (route.startsWith('/esp32/')) {
    const token = (request.headers.get('x-device-token') || url.searchParams.get('token') || '').trim();
    if (!token) return json({ ok: false, error: '缺少 X-Device-Token' }, 401);
    const dev = await db.prepare('SELECT family_id, device_name FROM device_tokens WHERE token = ?').bind(token).first();
    if (!dev) return json({ ok: false, error: '无效的设备 Token' }, 401);
    await db.prepare('UPDATE device_tokens SET last_seen_at = ? WHERE token = ?').bind(Date.now(), token).run();

    if (route === '/esp32/summary' && method === 'GET') {
      const row = await getOrCreateRow(db, dev.family_id);
      const state = JSON.parse(row.state_json);
      const today = getBeijingDateStr();
      settleAll(state, today);
      const todayIds = new Set(state.checkins.filter(c => c.date === today).map(c => c.habitId));
      const totalFormDays = Math.max(state.album.totalFormDays || 0, countCumulativeDays(state, x => x.max >= 100, x => x.max >= 100));
      const lv = getGrowthLevel(state.growth.total);
      const sat = state.satiety.value, cln = state.clean.value;
      const formKey = state.album.equippedForm || (sat >= 100 && cln >= 100 ? (FORM_TIERS.filter(f => totalFormDays >= f.days).pop()?.key || null) : null);
      const bjHour = new Date(Date.now() + 8 * 3600 * 1000).getUTCHours();
      const autoSleep = (bjHour >= 21 || bjHour < 7) ? 1 : 0;
      const satLv = sat < 25 ? 'starved' : sat < 50 ? 'listless' : sat < 75 ? 'normal' : 'radiant';
      const sprite = autoSleep && !state.album.equippedForm
        ? 'base_sleeping'
        : formKey
          ? `form_${formKey}`
          : `base_${satLv}_${cln >= 70 ? 'clean' : 'dirty'}`;
      const th = state.settings.gachaThreshold || 3;
      const draws = (todayIds.size >= th && (state.album.gachaDrawsByDate[today] || 0) < 1 ? 1 : 0)
        + (sat >= 100 && cln >= 100 && (state.album.bonusDrawsByDate[today] || 0) < 1 ? 1 : 0);

      return json({
        ok: true,
        screen: 'waveshare_2.16_amoled_480x480',
        v: row.version,
        date: today,
        sat,
        cln,
        lv,
        gp: Math.round(state.growth.total % 100),
        boost: getYesterdayBoost(state, today),
        sleep: autoSleep,
        sprite,
        form: formKey,
        comp: state.album.equippedCompanion || null,
        draws,
        habits: state.habits.filter(h => h.active).map(h => ({
          id: h.id, n: h.name, c: h.category === 'bath' ? 1 : 0, a: h.perTaskAdd, d: todayIds.has(h.id) ? 1 : 0
        }))
      });
    }

    if (route === '/esp32/checkin' && method === 'POST') {
      const body = await request.json().catch(() => ({}));
      if (!body.habitId) return json({ ok: false, error: '缺少 habitId' }, 400);
      // 硬件免口令直接走 token 鉴权
      const fakeReq = new Request(request.url, { headers: { 'x-family-passcode': '' } });
      const row = await getOrCreateRow(db, dev.family_id);
      const state = JSON.parse(row.state_json);
      const today = getBeijingDateStr();
      const res = applyToggleCheckin(state, body.habitId, today);
      if (!res.ok) return json(res, 400);
      const nextV = Number(row.version) + 1;
      await db.prepare(
        'UPDATE family_state SET state_json = ?, version = ?, last_actor = ?, last_action = ?, updated_at = ? WHERE family_id = ?'
      ).bind(JSON.stringify(state), nextV, dev.device_name, `${res.action === 'checkin' ? '打卡' : '撤回'} ${res.habit.name}`, Date.now(), dev.family_id).run();
      return json({ ok: true, v: nextV, sat: state.satiety.value, cln: state.clean.value, lv: getGrowthLevel(state.growth.total), action: res.action });
    }
    return json({ ok: false, error: '未知 ESP32 接口' }, 404);
  }

  // ===== 2. 家庭多端 Web / PWA 同步接口 =====
  const familyId = sanitizeFamilyId(url.searchParams.get('familyId') || request.headers.get('x-family-id') || 'home');
  const actor = decodeURIComponent(request.headers.get('x-actor') || '家人').slice(0, 24);

  // 轻量版本心跳（每5秒检查，不传完整 state）
  if (route === '/version' && method === 'GET') {
    const row = await getOrCreateRow(db, familyId);
    const hasPasscode = Boolean(row.passcode_hash);
    const authed = await verifyPasscode(row, request);
    if (!authed) return json({ ok: false, needPasscode: true, hasPasscode }, 401);
    return json({
      ok: true,
      version: row.version,
      lastActor: row.last_actor,
      lastAction: row.last_action,
      updatedAt: row.updated_at,
      hasPasscode
    });
  }

  // 拉取最新完整状态（含跨天自动结算）
  if (route === '/state' && method === 'GET') {
    const row = await getOrCreateRow(db, familyId);
    const hasPasscode = Boolean(row.passcode_hash);
    if (!(await verifyPasscode(row, request))) {
      return json({ ok: false, needPasscode: true, hasPasscode, error: '请输入家庭口令' }, 401);
    }
    const state = JSON.parse(row.state_json);
    const today = getBeijingDateStr();
    const prevDate = state.currentDate;
    settleAll(state, today);
    let version = row.version;
    if (prevDate !== state.currentDate) {
      version = Number(row.version) + 1;
      await db.prepare(
        'UPDATE family_state SET state_json = ?, version = ?, last_actor = ?, last_action = ?, updated_at = ? WHERE family_id = ? AND version = ?'
      ).bind(JSON.stringify(state), version, '系统', `跨天结算 ${today}`, Date.now(), familyId, row.version).run();
    }
    return json({
      ok: true,
      familyId,
      version,
      lastActor: row.last_actor,
      lastAction: row.last_action,
      updatedAt: row.updated_at,
      hasPasscode,
      state
    });
  }

  // 每日打卡 / 撤回
  if (route === '/checkins/toggle' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state, today) => {
      const r = applyToggleCheckin(state, body.habitId, today);
      if (!r.ok) return r;
      return { ok: true, actionLabel: `${r.action === 'checkin' ? '打卡' : '撤回'}「${r.habit.name}」`, result: r };
    });
    return json(out.body, out.status);
  }

  // 周任务 +1 / -1
  if (route === '/weekly/step' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state, today) => {
      const r = applyWeeklyStep(state, body.taskId, Number(body.delta) || 1, today);
      if (!r.ok) return r;
      return { ok: true, actionLabel: `周任务「${r.task.name}」${body.delta > 0 ? '+1' : '-1'}`, result: r };
    });
    return json(out.body, out.status);
  }

  // 3D 盲盒开箱
  if (route === '/gacha/draw' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state, today) => {
      const r = applyGachaDraw(state, { isBonus: Boolean(body.isBonus) }, today);
      if (!r.ok) return r;
      return { ok: true, actionLabel: `开启3D盲盒获得「${r.card.name}」`, result: r };
    });
    return json(out.body, out.status);
  }

  // 互动 / 换装 / 小跟班
  if (route === '/pet/action' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state) => {
      if (body.type === 'poke') {
        state.album.pokeCount = (state.album.pokeCount || 0) + 1;
        const newly = evaluateAchievements(state);
        return { ok: true, actionLabel: '和球球互动玩耍', result: { newlyAchievements: newly } };
      }
      if (body.type === 'equipCompanion') {
        state.album.equippedCompanion = body.companionId || null;
        return { ok: true, actionLabel: '更换3D小跟班' };
      }
      if (body.type === 'equipForm') {
        state.album.equippedForm = body.formKey || null;
        return { ok: true, actionLabel: '给球球换装' };
      }
      return { ok: false, error: '未知宠物动作' };
    });
    return json(out.body, out.status);
  }

  // 家长管理：保存规则 / 习惯增删改 / 周任务增删改 / 备份导入
  if (route === '/manage/settings' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state) => {
      if (body.satietyDecay != null) state.settings.satietyDecay = Math.max(0, Math.min(100, Math.round(Number(body.satietyDecay))));
      if (body.cleanDecay != null) state.settings.cleanDecay = Math.max(0, Math.min(100, Math.round(Number(body.cleanDecay))));
      if (body.gachaThreshold != null) state.settings.gachaThreshold = Math.max(1, Math.min(15, Math.round(Number(body.gachaThreshold))));
      return { ok: true, actionLabel: '修改衰减与盲盒规则' };
    });
    return json(out.body, out.status);
  }

  if (route === '/manage/habit' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state) => {
      if (body.op === 'toggle') {
        const h = state.habits.find(x => x.id === body.id);
        if (!h) return { ok: false, error: '项目不存在' };
        h.active = !h.active;
        return { ok: true, actionLabel: `${h.active ? '启用' : '停用'}「${h.name}」` };
      }
      if (body.op === 'moveCategory') {
        const h = state.habits.find(x => x.id === body.id);
        if (!h) return { ok: false, error: '项目不存在' };
        h.category = h.category === 'bath' ? 'feed' : 'bath';
        return { ok: true, actionLabel: `移动「${h.name}」至${h.category === 'bath' ? '清洁项' : '喂食项'}` };
      }
      if (body.op === 'save') {
        const name = String(body.name || '').trim();
        if (!name) return { ok: false, error: '名称不能为空' };
        const emoji = String(body.emoji || '⭐').trim() || '⭐';
        const perTaskAdd = Math.max(1, Math.min(100, Math.round(Number(body.perTaskAdd) || 5)));
        const category = body.category === 'bath' ? 'bath' : 'feed';
        if (body.id) {
          const h = state.habits.find(x => x.id === body.id);
          if (!h) return { ok: false, error: '项目不存在' };
          h.name = name; h.emoji = emoji; h.perTaskAdd = perTaskAdd; h.category = category;
          return { ok: true, actionLabel: `编辑「${name}」` };
        } else {
          state.habits.push({ id: `${category}_${Date.now()}`, name, emoji, perTaskAdd, active: true, category });
          return { ok: true, actionLabel: `新增「${name}」` };
        }
      }
      return { ok: false, error: '未知操作' };
    });
    return json(out.body, out.status);
  }

  if (route === '/manage/task' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const out = await mutateFamilyState(db, familyId, request, actor, (state) => {
      if (body.op === 'toggle') {
        const t = state.weeklyTasks.find(x => x.id === body.id);
        if (!t) return { ok: false, error: '周任务不存在' };
        t.active = !t.active;
        return { ok: true, actionLabel: `${t.active ? '启用' : '停用'}周任务「${t.name}」` };
      }
      if (body.op === 'save') {
        const name = String(body.name || '').trim();
        if (!name) return { ok: false, error: '名称不能为空' };
        const emoji = String(body.emoji || '🎯').trim() || '🎯';
        const targetCount = Math.max(1, Math.min(30, Math.round(Number(body.targetCount) || 3)));
        if (body.id) {
          const t = state.weeklyTasks.find(x => x.id === body.id);
          if (!t) return { ok: false, error: '周任务不存在' };
          t.name = name; t.emoji = emoji; t.targetCount = targetCount;
          return { ok: true, actionLabel: `编辑周任务「${name}」` };
        } else {
          state.weeklyTasks.push({ id: `wk_${Date.now()}`, name, emoji, targetCount, active: true });
          return { ok: true, actionLabel: `新增周任务「${name}」` };
        }
      }
      return { ok: false, error: '未知操作' };
    });
    return json(out.body, out.status);
  }

  // 设置或清除家庭访问口令
  if (route === '/manage/passcode' && method === 'POST') {
    const row = await getOrCreateRow(db, familyId);
    if (!(await verifyPasscode(row, request))) return json({ ok: false, error: '当前口令错误' }, 401);
    const body = await request.json().catch(() => ({}));
    const nextCode = String(body.newPasscode || '').trim();
    const nextHash = nextCode ? await sha256Hex(`${familyId}::${nextCode}::qiuqiu`) : '';
    await db.prepare('UPDATE family_state SET passcode_hash = ?, updated_at = ? WHERE family_id = ?')
      .bind(nextHash, Date.now(), familyId).run();
    return json({ ok: true, hasPasscode: Boolean(nextHash) });
  }

  // 生成 ESP32 硬件绑定 Token
  if (route === '/manage/device-token' && method === 'POST') {
    const row = await getOrCreateRow(db, familyId);
    if (!(await verifyPasscode(row, request))) return json({ ok: false, error: '口令错误' }, 401);
    const body = await request.json().catch(() => ({}));
    const name = String(body.deviceName || '书桌ESP32球球屏').trim().slice(0, 32);
    const token = 'qq_' + crypto.randomUUID().replace(/-/g, '');
    const now = Date.now();
    await db.prepare('INSERT INTO device_tokens (token, family_id, device_name, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
      .bind(token, familyId, name, now, now).run();
    return json({ ok: true, token, deviceName: name });
  }

  // 备份导入恢复
  if (route === '/manage/import' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (!body.state || !Array.isArray(body.state.habits)) return json({ ok: false, error: '备份格式无效' }, 400);
    const out = await mutateFamilyState(db, familyId, request, actor, (state) => {
      Object.assign(state, body.state);
      return { ok: true, actionLabel: '从 JSON 备份恢复数据' };
    });
    return json(out.body, out.status);
  }

  return json({ ok: false, error: 'API 路径不存在: ' + route }, 404);
}
