import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  addDays,
  settleAll,
  getYesterdayBoost,
  getPointsPerCheckin,
  applyToggleCheckin,
  applyWeeklyStep,
  applyGachaDraw,
  getGrowthLevel,
  FORM_TIERS,
  COMPANION_POOL,
  GIFT_TIERS,
  ACHIEVEMENTS
} from '../shared/engine.js';

test('默认初始化：前两天全勤(24活跃项)，停用运动30分钟，家务在清洁项，今日双50%且LV.4', () => {
  const s = createInitialState('2026-11-24');
  const sport30 = s.habits.find(h => h.name === '运动30分钟');
  assert.equal(sport30.active, false, '运动30分钟应为停用状态');

  const chores = s.habits.find(h => h.name === '帮忙做家务');
  assert.equal(chores.category, 'bath', '帮忙做家务应在清洁项');
  assert.equal(chores.active, true);

  assert.equal(s.satiety.value, 50);
  assert.equal(s.clean.value, 50);
  assert.equal(s.growth.total, 300);
  assert.equal(getGrowthLevel(s.growth.total), 4);
  assert.equal(s.checkins.length, 48, '前两天各24项活跃打卡 = 48条记录');
  assert.equal(getYesterdayBoost(s, '2026-11-24'), 50, '昨天双100% -> 今日+50%成长加速');
  assert.equal(getPointsPerCheckin(s, '2026-11-24'), 7.5);
});

test('成长值加速规则：前天双75% -> +25%(+6.25)；前天双100% -> +50%(+7.5)；断了 -> 正常(+5)', () => {
  const s = createInitialState('2026-11-24');
  // 1) 前一天双100% -> +50% (+7.5)
  const r1 = applyToggleCheckin(s, 'feed_1', '2026-11-24');
  assert.equal(r1.ok, true);
  assert.equal(r1.gained, 7.5);
  assert.equal(s.growth.total, 307.5);

  // 撤回完全对称回退
  const rUndo = applyToggleCheckin(s, 'feed_1', '2026-11-24');
  assert.equal(rUndo.action, 'undo');
  assert.equal(s.growth.total, 300);

  // 2) 模拟前一天双75% -> +25% (+6.25)
  s.satiety.history['2026-11-24'] = { max: 80, end: 80 };
  s.clean.history['2026-11-24'] = { max: 75, end: 75 };
  settleAll(s, '2026-11-25');
  assert.equal(getYesterdayBoost(s, '2026-11-25'), 25);
  assert.equal(getPointsPerCheckin(s, '2026-11-25'), 6.25);

  // 3) 模拟断了一天（未达双75%） -> 回归正常 +0% (+5)
  s.satiety.history['2026-11-25'] = { max: 60, end: 60 };
  s.clean.history['2026-11-25'] = { max: 70, end: 70 };
  settleAll(s, '2026-11-26');
  assert.equal(getYesterdayBoost(s, '2026-11-26'), 0);
  assert.equal(getPointsPerCheckin(s, '2026-11-26'), 5);
});

test('图鉴累计天数永不清零 + 144项完整规模(含睡觉/玩耍) + 第70天航海舰长存在', () => {
  assert.equal(FORM_TIERS.length, 36);
  assert.equal(COMPANION_POOL.length, 48);
  assert.equal(GIFT_TIERS.length, 24);
  assert.equal(ACHIEVEMENTS.length, 26);
  assert.equal(10 + FORM_TIERS.length + COMPANION_POOL.length + GIFT_TIERS.length + ACHIEVEMENTS.length, 144);

  const day70 = FORM_TIERS.find(f => f.days === 70);
  assert.ok(day70 && day70.key === 'captain', '第70天应为仓鼠航海舰长');

  // 跳过两天不打卡后，再拉满一天，累计天数应变为 3（不会归零！）
  const s = createInitialState('2026-11-24');
  settleAll(s, '2026-11-27');
  s.satiety.value = 95;
  s.clean.value = 95;
  applyToggleCheckin(s, 'feed_1', '2026-11-27');
  const res = applyToggleCheckin(s, 'bath_chores', '2026-11-27');
  assert.equal(s.album.totalFormDays, 3, '断签后再双满，累计双满天数应累计到3天');
  assert.equal(res.newForm?.key, 'scientist', '累计第3天解锁仓鼠科学家');
});

test('周打卡成就与成长度 LV.5 成就正确触发 + 3D 盲盒保底不重复', () => {
  const s = createInitialState('2026-11-24');
  // 周任务默认2/3，全加1次触发单周大满贯 & 首个满格周任务
  const w1 = applyWeeklyStep(s, 'wk_1', 1, '2026-11-24');
  assert.ok(w1.newlyAchievements.some(a => a.id === 'ach_wk_one_done'));
  applyWeeklyStep(s, 'wk_2', 1, '2026-11-24');
  const w3 = applyWeeklyStep(s, 'wk_3', 1, '2026-11-24');
  assert.ok(w3.newlyAchievements.some(a => a.id === 'ach_wk_sweep1'));

  // 成长值达到 400 -> LV.5 成就
  s.growth.total = 395;
  const rLv = applyToggleCheckin(s, 'feed_1', '2026-11-24');
  assert.ok(rLv.newlyAchievements.some(a => a.id === 'ach_lv5'));

  // 再打2项满3项触发盲盒不重复
  applyToggleCheckin(s, 'feed_2', '2026-11-24');
  applyToggleCheckin(s, 'feed_3', '2026-11-24');
  const prevLen = s.album.unlockedCompanions.length;
  const gacha = applyGachaDraw(s, { isBonus: false }, '2026-11-24');
  assert.equal(gacha.ok, true);
  assert.equal(s.album.unlockedCompanions.length, prevLen + 1);
  assert.equal(new Set(s.album.unlockedCompanions).size, s.album.unlockedCompanions.length, '盲盒伙伴绝不重复');
});
