import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/[[route]].js';

/**
 * 使用 Node 22 内置真实 SQLite 模拟 Cloudflare D1 绑定，做完整后端 API 端到端集成测试
 */
function createD1Mock() {
  const sqlite = new DatabaseSync(':memory:');
  function wrapStmt(sql, bound = []) {
    return {
      bind(...args) { return wrapStmt(sql, args); },
      async first() {
        const stmt = sqlite.prepare(sql);
        return stmt.get(...bound) || null;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        return { results: stmt.all(...bound) };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...bound);
        return { success: true, meta: { changes: info.changes } };
      }
    };
  }
  return {
    prepare(sql) { return wrapStmt(sql, []); },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    }
  };
}

async function callApi(db, path, { method = 'GET', body, headers = {} } = {}) {
  const url = `https://qiuqiu.test/api${path}`;
  const req = new Request(url, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const route = path.split('?')[0].replace(/^\//, '').split('/');
  const resp = await onRequest({ request: req, env: { DB: db }, params: { route } });
  return { status: resp.status, data: await resp.json() };
}

test('Cloudflare Functions API 端到端测试：夫妻双人实时同步 + 口令保护 + ESP32 轻量接口', async () => {
  const db = createD1Mock();

  // 1. 爸爸首次打开，自动初始化两天全勤 & 今日双 50%
  const init = await callApi(db, '/state?familyId=myhome', { headers: { 'x-actor': encodeURIComponent('爸爸') } });
  assert.equal(init.status, 200);
  assert.equal(init.data.ok, true);
  assert.equal(init.data.version, 1);
  assert.equal(init.data.state.satiety.value, 50);
  assert.equal(init.data.state.clean.value, 50);

  // 2. 爸爸打卡 feed_1（享受昨日双100%带来的 +50% 成长加速 = +7.5）
  const rDad = await callApi(db, '/checkins/toggle?familyId=myhome', {
    method: 'POST',
    headers: { 'x-actor': encodeURIComponent('爸爸') },
    body: { habitId: 'feed_1' }
  });
  assert.equal(rDad.status, 200);
  assert.equal(rDad.data.version, 2);
  assert.equal(rDad.data.state.growth.total, 307.5);

  // 3. 妈妈轮询 /version，立刻感知到版本从 1 升到 2 及操作人「爸爸」
  const ver = await callApi(db, '/version?familyId=myhome', { headers: { 'x-actor': encodeURIComponent('妈妈') } });
  assert.equal(ver.status, 200);
  assert.equal(ver.data.version, 2);
  assert.equal(ver.data.lastActor, '爸爸');

  // 4. 妈妈打卡清洁项「帮忙做家务」(bath_chores)，整洁度 50% -> 60%
  const rMom = await callApi(db, '/checkins/toggle?familyId=myhome', {
    method: 'POST',
    headers: { 'x-actor': encodeURIComponent('妈妈') },
    body: { habitId: 'bath_chores' }
  });
  assert.equal(rMom.status, 200);
  assert.equal(rMom.data.version, 3);
  assert.equal(rMom.data.state.clean.value, 60);

  // 5. 设置家庭口令后，未带口令返回 401，带正确口令返回 200
  const setP = await callApi(db, '/manage/passcode?familyId=myhome', {
    method: 'POST',
    body: { newPasscode: '8888' }
  });
  assert.equal(setP.data.hasPasscode, true);
  const blocked = await callApi(db, '/state?familyId=myhome');
  assert.equal(blocked.status, 401);
  const allowed = await callApi(db, '/state?familyId=myhome', { headers: { 'x-family-passcode': '8888' } });
  assert.equal(allowed.status, 200);

  // 6. 生成 ESP32 设备 Token 并验证超轻量接口 (< 2KB)
  const tokRes = await callApi(db, '/manage/device-token?familyId=myhome', {
    method: 'POST',
    headers: { 'x-family-passcode': '8888' },
    body: { deviceName: '书桌球球屏' }
  });
  assert.equal(tokRes.status, 200);
  const token = tokRes.data.token;

  const espSum = await callApi(db, '/esp32/summary', { headers: { 'x-device-token': token } });
  assert.equal(espSum.status, 200);
  assert.equal(espSum.data.cln, 60);
  assert.ok(JSON.stringify(espSum.data).length < 2200, 'ESP32 响应体应保持紧凑低内存');

  const espChk = await callApi(db, '/esp32/checkin', {
    method: 'POST',
    headers: { 'x-device-token': token },
    body: { habitId: 'bath_brush' }
  });
  assert.equal(espChk.status, 200);
  assert.equal(espChk.data.cln, 70, 'ESP32 打卡后整洁度同步升至 70%');
});

test('Cloudflare 网页手动上传专用 public/_worker.js 端到端测试：静态资源透传 + 空库自动建表 + 双人同步', async () => {
  const { default: worker } = await import('../public/_worker.js');
  const db = createD1Mock();
  const mockAssets = {
    async fetch(req) {
      return new Response(`STATIC:${new URL(req.url).pathname}`, { status: 200 });
    }
  };
  const env = { DB: db, ASSETS: mockAssets };

  // 1. 非 /api 路径直接交由 env.ASSETS.fetch 返回静态网页与图片
  const homeResp = await worker.fetch(new Request('https://qiuqiu.pages.dev/'), env, {});
  assert.equal(homeResp.status, 200);
  assert.equal(await homeResp.text(), 'STATIC:/');

  // 2. 首次访问 /api/state：在完全空白的 D1 数据库中自动建表并初始化
  const stateResp = await worker.fetch(new Request('https://qiuqiu.pages.dev/api/state?familyId=home'), env, {});
  assert.equal(stateResp.status, 200);
  const stateJson = await stateResp.json();
  assert.equal(stateJson.ok, true);
  assert.equal(stateJson.version, 1);
  assert.equal(stateJson.state.satiety.value, 50);

  // 3. 打卡一次并检查版本递增到 2
  const chkResp = await worker.fetch(new Request('https://qiuqiu.pages.dev/api/checkins/toggle?familyId=home', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-actor': encodeURIComponent('妈妈') },
    body: JSON.stringify({ habitId: 'bath_chores' })
  }), env, {});
  assert.equal(chkResp.status, 200);
  const chkJson = await chkResp.json();
  assert.equal(chkJson.version, 2);
  assert.equal(chkJson.state.clean.value, 60);

  // 4. 生成 ESP32 Token 并验证返回微雪 2.16" 屏幕标识和精灵图 key
  const tokResp = await worker.fetch(new Request('https://qiuqiu.pages.dev/api/manage/device-token?familyId=home', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deviceName: '微雪2.16方屏' })
  }), env, {});
  const tokJson = await tokResp.json();
  const sumResp = await worker.fetch(new Request('https://qiuqiu.pages.dev/api/esp32/summary', {
    headers: { 'x-device-token': tokJson.token }
  }), env, {});
  const sumJson = await sumResp.json();
  assert.equal(sumJson.ok, true);
  assert.equal(sumJson.screen, 'waveshare_2.16_amoled_480x480');
  assert.ok(typeof sumJson.sprite === 'string' && sumJson.sprite.length > 0);
});

test('独立后端 api-worker.js 测试（适配2026 Cloudflare 网页粘贴部署）：CORS 预检 + 健康检查 + D1 同步', async () => {
  const { default: apiWorker } = await import('../api-worker.js');
  const db = createD1Mock();

  // 1. OPTIONS 跨域预检直接放行
  const optResp = await apiWorker.fetch(new Request('https://qiuqiu-api.test/api/state', { method: 'OPTIONS' }), {}, {});
  assert.equal(optResp.status, 204);
  assert.equal(optResp.headers.get('access-control-allow-origin'), '*');

  // 2. 根目录健康检查：未绑定 DB 返回 dbBound: false，绑定后返回 dbBound: true
  const noDbResp = await apiWorker.fetch(new Request('https://qiuqiu-api.test/'), {}, {});
  assert.equal((await noDbResp.json()).dbBound, false);
  const okDbResp = await apiWorker.fetch(new Request('https://qiuqiu-api.test/'), { DB: db }, {});
  assert.equal((await okDbResp.json()).dbBound, true);

  // 3. 跨域访问 /api/state 自动建表并返回 CORS 头
  const stResp = await apiWorker.fetch(new Request('https://qiuqiu-api.test/api/state?familyId=home'), { DB: db }, {});
  assert.equal(stResp.status, 200);
  assert.equal(stResp.headers.get('access-control-allow-origin'), '*');
  assert.equal((await stResp.json()).version, 1);
});
