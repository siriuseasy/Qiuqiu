import {
  BASE_LEVELS,
  FORM_TIERS,
  COMPANION_POOL,
  GIFT_TIERS,
  ACHIEVEMENTS,
  pad2,
  addDays,
  getMonday,
  round2,
  createInitialState,
  settleAll,
  getYesterdayBoost,
  getPointsPerCheckin,
  countCumulativeDays,
  getGrowthLevel,
  applyToggleCheckin,
  applyWeeklyStep,
  applyGachaDraw,
  evaluateAchievements
} from '/engine.js';

const LOCAL_KEY = 'qiuqiu_cf_fallback_v2';
const PREF_KEY = 'qiuqiu_client_prefs_v1';

const petImgUrl = key => `/assets/pets/${key}.webp`;
const fmtCNDate = s => { const d = new Date(s + 'T00:00:00'); return `${d.getMonth() + 1}月${d.getDate()}日 ${['周日','周一','周二','周三','周四','周五','周六'][d.getDay()]}`; };
const fmtWeekRange = mon => { const d1 = new Date(mon + 'T00:00:00'), d2 = new Date(mon + 'T00:00:00'); d2.setDate(d2.getDate() + 6); return `${d1.getMonth()+1}月${d1.getDate()}日 - ${d2.getMonth()+1}月${d2.getDate()}日`; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
const fmtNum = n => Number(round2(n).toFixed(2)).toString();

// 客户端偏好（家庭空间ID、当前操作人：爸爸/妈妈/宝贝、家庭口令、独立后端 API 网址）
let prefs = loadPrefs();
function loadPrefs() {
  let base = { familyId: 'home', actor: '爸爸', passcode: '', apiBase: '', soundOn: true };
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
    base = {
      familyId: p.familyId || 'home',
      actor: p.actor || '爸爸',
      passcode: p.passcode || '',
      apiBase: p.apiBase || '',
      soundOn: p.soundOn !== false
    };
  } catch {}
  try {
    const sp = new URLSearchParams(window.location.search);
    let touched = false;
    if (sp.get('api')) { base.apiBase = sp.get('api').trim().replace(/\/+$/, ''); touched = true; }
    if (sp.get('family')) { base.familyId = sp.get('family').trim() || 'home'; touched = true; }
    if (sp.get('actor')) { base.actor = sp.get('actor').trim() || base.actor; touched = true; }
    if (touched) {
      localStorage.setItem(PREF_KEY, JSON.stringify(base));
      window.history.replaceState(null, '', window.location.pathname);
    }
  } catch {}
  return base;
}
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch {} }
function getApiBase() {
  return String(prefs.apiBase || window.QIUQIU_API_BASE || '').trim().replace(/\/+$/, '');
}

// Web Audio 可爱合成音效
const SoundEngine = {
  ctx: null,
  ensure() {
    if (!prefs.soundOn) return null;
    if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  tone(freq, dur, type = 'sine', vol = 0.14, delay = 0) {
    const ctx = this.ensure(); if (!ctx) return;
    const t = ctx.currentTime + delay, osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.001, t); gain.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain); gain.connect(ctx.destination); osc.start(t); osc.stop(t + dur + 0.02);
  },
  checkin() { this.tone(587.3, 0.09, 'triangle', 0.15, 0); this.tone(880, 0.14, 'triangle', 0.16, 0.07); },
  undo() { this.tone(440, 0.09, 'sine', 0.1, 0); this.tone(330, 0.11, 'sine', 0.08, 0.06); },
  poke() { this.tone(660, 0.07, 'sine', 0.12, 0); this.tone(990, 0.09, 'sine', 0.12, 0.05); },
  flip() { [440, 587, 784, 1046].forEach((f,i)=>this.tone(f, 0.07, 'sine', 0.12, i*0.05)); },
  eat() { [360, 520, 390, 560].forEach((f,i)=>this.tone(f, 0.07, 'triangle', 0.13, i*0.09)); },
  dance() { [523, 659, 784, 659, 880, 784, 1046].forEach((f,i)=>this.tone(f, 0.11, 'triangle', 0.13, i*0.11)); },
  bubble() { [420, 560, 740, 920, 1120].forEach((f,i)=>this.tone(f, 0.08, 'sine', 0.11, i*0.06)); },
  fanfare() { [523.25, 659.25, 783.99, 1046.5].forEach((f,i)=>this.tone(f, 0.18, 'triangle', 0.16, i*0.09)); },
  gachaShake() { this.tone(320, 0.06, 'square', 0.05, 0); this.tone(480, 0.06, 'square', 0.05, 0.07); },
  sleep() { [523.25, 440, 392, 329.63].forEach((f,i)=>this.tone(f, 0.22, 'sine', 0.09, i*0.14)); }
};

// ===== 云端同步通信层（Cloudflare Worker + D1） =====
let cloudMode = true;
let cloudVersion = 0;
let cloudHasPasscode = false;
let cloudLastSyncInfo = '';
let state = loadLocalFallback();

function loadLocalFallback() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (raw) { const p = JSON.parse(raw); if (p && Array.isArray(p.habits)) return p; }
  } catch {}
  return createInitialState();
}
function saveLocalFallback() { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)); } catch {} }

async function apiFetch(path, opts = {}) {
  const headers = {
    'x-family-id': prefs.familyId,
    'x-actor': encodeURIComponent(prefs.actor || '家人'),
    'x-family-passcode': prefs.passcode || '',
    ...(opts.body ? { 'content-type': 'application/json' } : {})
  };
  const apiBase = getApiBase();
  const resp = await fetch(`${apiBase}/api${path}${path.includes('?') ? '&' : '?'}familyId=${encodeURIComponent(prefs.familyId)}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const data = await resp.json().catch(() => ({ ok: false, error: '响应解析失败' }));
  return { status: resp.status, data };
}

async function syncFromCloud(silent = false) {
  try {
    const { status, data } = await apiFetch('/state');
    if (status === 401 && data.needPasscode) {
      cloudMode = true;
      cloudHasPasscode = true;
      ui.passcodeModal = { error: silent ? '' : (prefs.passcode ? '口令不正确，请重新输入' : '') };
      render();
      return false;
    }
    if (data && data.ok && data.state) {
      cloudMode = true;
      cloudHasPasscode = Boolean(data.hasPasscode);
      const prevV = cloudVersion;
      cloudVersion = data.version || 1;
      state = data.state;
      saveLocalFallback();
      cloudLastSyncInfo = `${data.lastActor || '家人'} · ${data.lastAction || '已同步'}`;
      if (silent && prevV > 0 && cloudVersion > prevV && data.lastActor !== prefs.actor) {
        showToast(`👨‍👩‍👧 ${data.lastActor} 刚刚${data.lastAction}，已自动同步！`);
      }
      render();
      return true;
    }
    cloudMode = false;
  } catch {
    cloudMode = false;
  }
  render();
  return false;
}

// 每 5 秒极轻量心跳检查另一端（爸爸/妈妈）是否有更新
async function pollCloudVersion() {
  if (!cloudMode || document.visibilityState !== 'visible' || ui.passcodeModal) return;
  try {
    const { status, data } = await apiFetch('/version');
    if (status === 401 && data.needPasscode) { ui.passcodeModal = { error: '' }; render(); return; }
    if (data && data.ok && data.version > cloudVersion) {
      await syncFromCloud(true);
    }
  } catch {}
}

let ui = {
  tab: 'home', deskMode: false, deskCat: 'feed', deskTab: 'pet', deskPage: 0, calView: 'day', calMonthOffset: 0,
  calDetail: null, codexOpen: false, codexTab: 'companions', gachaModal: null,
  giftModal: null, celebOverlay: null, speechText: null, speechTimer: null,
  interactAnim: null, interactTimer: null, fxItems: [],
  parentUnlocked: false, gateModal: null, editModal: null, confirmDel: null,
  passcodeModal: null, generatedToken: null,
  codexTrialMode: false, trialFormKey: null, trialCompanionId: null,
  petActivity: 'auto' // 'auto' | 'normal' | 'sleeping' | 'playing'
};

function showToast(msg) {
  const root = document.getElementById('toast-root');
  root.innerHTML = `<div class="toast-msg">${esc(msg)}</div>`;
  clearTimeout(window.__toastT);
  window.__toastT = setTimeout(() => { root.innerHTML = ''; }, 2700);
}
function showSpeech(text) {
  ui.speechText = text; clearTimeout(ui.speechTimer);
  ui.speechTimer = setTimeout(() => { ui.speechText = null; render(); }, 2800);
}

function getSatietyLevel(val) { return val < 25 ? 'starved' : val < 50 ? 'listless' : val < 75 ? 'normal' : 'radiant'; }
function getEffectiveActivity() {
  if (ui.petActivity === 'auto') {
    const h = new Date().getHours();
    return (h >= 21 || h < 7) ? 'sleeping' : 'normal';
  }
  return ui.petActivity;
}

function getPetDerived() {
  const today = state.currentDate, sat = state.satiety.value, cln = state.clean.value;
  const level = getSatietyLevel(sat), isClean = cln >= 70;
  const growthLevel = getGrowthLevel(state.growth.total);
  const growthProgress = round2(state.growth.total % 100);
  const boost = getYesterdayBoost(state, today);
  const ptsPerTask = getPointsPerCheckin(state, today);

  // 严格门控：只有今天饱食度和整洁度均达到 100% 才允许开启全图鉴试穿体验
  const canTrialCodex = sat >= 100 && cln >= 100;
  if (!canTrialCodex && ui.codexTrialMode) {
    ui.codexTrialMode = false;
    ui.trialFormKey = null;
    ui.trialCompanionId = null;
  }
  const isTrial = ui.codexTrialMode && canTrialCodex;

  const totalFormDays = Math.max(state.album.totalFormDays || 0, countCumulativeDays(state, x => x.max >= 100, x => x.max >= 100));
  const totalGiftDays = Math.max(state.album.totalGiftDays || 0, countCumulativeDays(state, x => x.max >= 75, x => x.max >= 70));
  const todaySatMax = state.satiety.history[today]?.max ?? sat;
  const todayClnMax = state.clean.history[today]?.max ?? cln;

  let autoForm = null;
  if (todaySatMax >= 100 && todayClnMax >= 100) for (const f of FORM_TIERS) if (totalFormDays >= f.days) autoForm = f;
  let equippedFormObj = null;
  if (state.album.equippedForm) {
    const found = FORM_TIERS.find(f => f.key === state.album.equippedForm && totalFormDays >= f.days);
    if (found) equippedFormObj = found;
  }
  const realActiveForm = equippedFormObj || autoForm;
  const trialFormObj = isTrial && ui.trialFormKey ? FORM_TIERS.find(f => f.key === ui.trialFormKey) || null : null;
  const activeForm = trialFormObj || realActiveForm;

  const realCompanion = COMPANION_POOL.find(c => c.id === state.album.equippedCompanion) || null;
  const trialCompanion = isTrial && ui.trialCompanionId ? COMPANION_POOL.find(c => c.id === ui.trialCompanionId) || null : null;
  const displayCompanion = trialCompanion || realCompanion;

  const byDate = new Map();
  for (const c of state.checkins) { if (!byDate.has(c.date)) byDate.set(c.date, new Set()); byDate.get(c.date).add(c.habitId); }
  const todaySet = byDate.get(today) || new Set(), activeHabits = state.habits.filter(h => h.active), totalDays = byDate.size;
  let activeStreak = 0, cursor = byDate.has(today) ? today : addDays(today, -1);
  for (let i = 0; i < 365; i++) { if (!byDate.has(cursor) || byDate.get(cursor).size === 0) break; activeStreak++; cursor = addDays(cursor, -1); }

  let totalWeeklySteps = 0;
  for (const [, obj] of Object.entries(state.weeklyProgress || {})) for (const [, cnt] of Object.entries(obj || {})) totalWeeklySteps += (cnt || 0);

  const threshold = state.settings.gachaThreshold || 3;
  const normalDrawsUsed = state.album.gachaDrawsByDate[today] || 0;
  const bonusDrawsUsed = state.album.bonusDrawsByDate[today] || 0;
  const remainingCompanions = COMPANION_POOL.filter(c => !state.album.unlockedCompanions.includes(c.id));
  const normalAvailable = todaySet.size >= threshold && normalDrawsUsed < 1 && remainingCompanions.length > 0;
  const bonusAvailable = todaySatMax >= 100 && todayClnMax >= 100 && bonusDrawsUsed < 1 && remainingCompanions.length > (normalAvailable ? 1 : 0);
  const availableDraws = (normalAvailable ? 1 : 0) + (bonusAvailable ? 1 : 0);

  const baseTotal = 10; // 8 种饱食/整洁基础形态 + 睡觉 + 玩耍
  const formsUnlocked = FORM_TIERS.filter(f => totalFormDays >= f.days).length;
  const giftsUnlocked = GIFT_TIERS.filter(g => totalGiftDays >= g.days).length;
  const compUnlocked = state.album.unlockedCompanions.length;
  const achUnlocked = (state.album.unlockedAchievements || []).length;
  const totalCodex = baseTotal + FORM_TIERS.length + COMPANION_POOL.length + GIFT_TIERS.length + ACHIEVEMENTS.length;
  const unlockedCodex = baseTotal + formsUnlocked + compUnlocked + giftsUnlocked + achUnlocked;

  const effActivity = getEffectiveActivity();
  const showSleep = effActivity === 'sleeping' && (ui.petActivity === 'sleeping' || !activeForm);
  const showPlay = effActivity === 'playing';

  return {
    sat, cln, level, isClean, growthLevel, growthProgress, boost, ptsPerTask,
    canTrialCodex, isTrial,
    activeForm, realActiveForm, displayCompanion,
    effActivity, showSleep, showPlay,
    totalFormDays, totalGiftDays,
    todaySet, activeHabits, totalDays, activeStreak, totalWeeklySteps,
    threshold, availableDraws, normalAvailable, bonusAvailable, normalDrawsUsed, bonusDrawsUsed, remainingCompanions,
    codex: {
      total: totalCodex,
      unlocked: unlockedCodex,
      displayUnlocked: isTrial ? totalCodex : unlockedCodex,
      base: baseTotal,
      forms: isTrial ? FORM_TIERS.length : formsUnlocked,
      companions: isTrial ? COMPANION_POOL.length : compUnlocked,
      gifts: isTrial ? GIFT_TIERS.length : giftsUnlocked,
      achievements: isTrial ? ACHIEVEMENTS.length : achUnlocked,
      realForms: formsUnlocked
    }
  };
}

function renderHamsterArt({ level = 'normal', isClean = true, formKey = null, activity = 'normal', size = 166, preview = false }) {
  let key, idleClass = '', extraFx = '';
  if (activity === 'sleeping') {
    key = 'base_sleeping';
    idleClass = preview ? '' : (ui.interactAnim ? ('act-' + ui.interactAnim) : 'pet-idle-sleep');
    if (!preview) extraFx = `<div class="pet-zzz-layer"><span class="pet-zzz z1">z</span><span class="pet-zzz z2">Z</span><span class="pet-zzz z3">Z</span></div>`;
  } else if (activity === 'playing') {
    key = 'base_playing';
    idleClass = preview ? '' : (ui.interactAnim ? ('act-' + ui.interactAnim) : 'pet-idle-play');
    if (!preview) extraFx = `<div class="pet-sparkle-layer"><span class="pet-spark s1">✨</span><span class="pet-spark s2">🎈</span><span class="pet-spark s3">⭐</span><span class="pet-spark s4">🌟</span></div>`;
  } else {
    key = formKey ? ('form_' + formKey) : ('base_' + level + '_' + (isClean ? 'clean' : 'dirty'));
    const isStarved = !formKey && level === 'starved', isRadiant = !!formKey || level === 'radiant';
    idleClass = preview ? '' : (ui.interactAnim ? ('act-' + ui.interactAnim) : (isStarved ? 'pet-idle-starved' : isRadiant ? 'pet-idle-radiant' : 'pet-idle-breathe'));
    if (!preview && isRadiant) extraFx += `<div class="pet-sparkle-layer"><span class="pet-spark s1">✨</span><span class="pet-spark s2">⭐</span><span class="pet-spark s3">✨</span><span class="pet-spark s4">🌟</span></div>`;
    if (!preview && isStarved) extraFx += `<span class="pet-tear">💧</span>`;
  }
  return `<div class="pet-art-wrap" style="width:${size}px;height:${size}px;"><img class="pet-art-img ${idleClass} ${preview ? 'preview' : ''}" src="${petImgUrl(key)}" width="${size}" height="${size}" alt="小仓鼠球球" draggable="false">${extraFx}</div>`;
}

// ===== 核心交互操作（云端同步优先 + 本地无缝降级） =====
async function handleToggleCheckin(habitId) {
  let r;
  if (cloudMode) {
    const { status, data } = await apiFetch('/checkins/toggle', { method: 'POST', body: { habitId } });
    if (status === 401 && data.needPasscode) { ui.passcodeModal = { error: '请输入家庭口令' }; render(); return; }
    if (!data.ok) { showToast(data.error || '打卡同步失败'); return; }
    state = data.state; cloudVersion = data.version; r = data.result;
    saveLocalFallback();
  } else {
    r = applyToggleCheckin(state, habitId, state.currentDate);
    if (!r.ok) { showToast(r.error); return; }
    saveLocalFallback();
  }

  if (r.action === 'undo') {
    SoundEngine.undo();
    showToast(`${r.habit.emoji} ${r.habit.name} 已撤回`);
  } else {
    if (r.gift) ui.giftModal = r.gift;
    if (r.newlyAchievements?.length) {
      SoundEngine.fanfare();
      showToast(`🏅 解锁成就：${r.newlyAchievements.map(a => a.emoji + ' ' + a.name).join('、')}！`);
    } else if (r.newForm) {
      SoundEngine.fanfare();
      showToast(`🎉 累计双满达标！解锁新职业：${r.newForm.emoji} ${r.newForm.name}！`);
    } else if (r.habit.category === 'bath' && state.clean.value >= 100) {
      SoundEngine.bubble();
      triggerCelebration('bath', '搓泡泡… 冲水水… 洗得干干净净！', '整洁度 100% 达成！饱食度也满就能累计解锁新职业啦～');
    } else {
      SoundEngine.checkin();
      showToast(`${r.habit.emoji} ${r.habit.name} 完成！${r.habit.category === 'bath' ? '整洁' : '饱食'} +${r.addVal}% · 成长 +${fmtNum(r.gained)}`);
      showSpeech(r.habit.category === 'bath' ? '香喷喷的，好舒服呀～🫧' : '咔嚓咔嚓～真好吃！🌰');
    }
  }
  render();
}

async function handleWeeklyStep(taskId, delta) {
  let r;
  if (cloudMode) {
    const { data } = await apiFetch('/weekly/step', { method: 'POST', body: { taskId, delta } });
    if (!data.ok) { showToast(data.error || '同步失败'); return; }
    state = data.state; cloudVersion = data.version; r = data.result; saveLocalFallback();
  } else {
    r = applyWeeklyStep(state, taskId, delta, state.currentDate);
    if (!r.ok) { showToast(r.error); return; }
    saveLocalFallback();
  }
  if (delta > 0) {
    if (r.newlyAchievements?.length) { SoundEngine.fanfare(); showToast(`🏅 解锁周打卡成就：${r.newlyAchievements.map(a => a.emoji + ' ' + a.name).join('、')}！`); }
    else { SoundEngine.checkin(); showToast(r.count >= r.task.targetCount ? `${r.task.emoji} ${r.task.name} 本周达成！🎉` : `${r.task.emoji} +1，继续加油！`); }
  } else { SoundEngine.undo(); showToast(`${r.task.emoji} 已撤回 1 次`); }
  render();
}

async function handleHatchGacha() {
  if (!ui.gachaModal || ui.gachaModal.phase !== 'egg') return;
  let r;
  if (cloudMode) {
    const { data } = await apiFetch('/gacha/draw', { method: 'POST', body: { isBonus: ui.gachaModal.isBonus } });
    if (!data.ok) { showToast(data.error || '开盲盒失败'); return; }
    state = data.state; cloudVersion = data.version; r = data.result; saveLocalFallback();
  } else {
    r = applyGachaDraw(state, { isBonus: ui.gachaModal.isBonus }, state.currentDate);
    if (!r.ok) { showToast(r.error); return; }
    saveLocalFallback();
  }
  SoundEngine.fanfare();
  ui.gachaModal.phase = 'revealed';
  ui.gachaModal.card = r.card;
  render();
}

async function triggerInteraction(kind) {
  const d = getPetDerived();
  if (d.showSleep && (kind === 'random' || kind === 'pet' || kind === 'cuddle')) {
    ui.interactAnim = 'pet';
    SoundEngine.sleep();
    state.album.pokeCount = (state.album.pokeCount || 0) + 1;
    const sleepQuotes = ['呼噜呼噜… 梦里好多大瓜子呀 💤', 'zzZ… 轻轻摸摸，再睡五分钟嘛～ 🌙', '晚安小主人，明天继续一起打卡呀 ⭐'];
    showSpeech(sleepQuotes[state.album.pokeCount % sleepQuotes.length]);
    ui.fxItems = ['💤','🌙','✨','⭐','💙'].map((ic, idx) => ({
      icon: ic, left: 22 + idx * 14 + Math.floor(Math.random() * 8), top: 44 + Math.floor(Math.random() * 18),
      dx: Math.round((Math.random() - 0.5) * 44), dy: -(50 + Math.floor(Math.random() * 40)), rot: Math.round((Math.random() - 0.5) * 35)
    }));
    render();
    clearTimeout(ui.interactTimer);
    ui.interactTimer = setTimeout(() => { ui.interactAnim = null; ui.fxItems = []; render(); }, 1050);
    return;
  }
  if (d.showSleep && ['flip', 'eat', 'dance', 'bubble'].includes(kind)) {
    ui.petActivity = 'normal';
  }
  const kinds = ['pet', 'flip', 'eat', 'dance', 'bubble', 'cuddle'];
  const k = kind === 'random' ? kinds[Math.floor(Math.random() * kinds.length)] : kind;
  ui.interactAnim = k;
  const fxMap = {
    pet:    { sound: 'poke',   icons: ['💖','💕','✨','💗','💛'], quotes: ['嘿嘿～摸摸头最舒服啦！💖', '呼噜呼噜～再摸一下嘛～'] },
    flip:   { sound: 'flip',   icons: ['✨','⭐','💫','🌟','🎉'], quotes: ['看我360°大前滚翻！厉害吧！🤸', '嗖——完美落地！满分10分！'] },
    eat:    { sound: 'eat',    icons: ['🌰','🍓','🥜','😋','✨'], snack: '🌰', quotes: ['咔嚓咔嚓～香香脆脆真好吃！🌰', '腮帮子塞得鼓鼓的啦！😋'] },
    dance:  { sound: 'dance',  icons: ['🎵','🎶','✨','🌟','💃'], quotes: ['左扭扭右扭扭，一起跳打卡舞！🎵', '啦啦啦～跟着节奏动起来！🎶'] },
    bubble: { sound: 'bubble', icons: ['🫧','🫧','✨','💧','🫧'], quotes: ['哇！好多亮晶晶的彩虹泡泡！🫧', '戳一个泡泡，好运就来啦～'] },
    cuddle: { sound: 'poke',   icons: ['🥰','❤️','🌸','✨','💞'], quotes: ['贴贴蹭蹭～你是最棒的小主人！🥰', '有你每天陪我，我超级幸福！'] }
  };
  const cfg = fxMap[k] || fxMap.pet;
  SoundEngine[cfg.sound]();
  state.album.pokeCount = (state.album.pokeCount || 0) + 1;
  showSpeech(cfg.quotes[state.album.pokeCount % cfg.quotes.length]);
  ui.fxItems = cfg.icons.map((ic, idx) => ({
    icon: ic, left: 22 + idx * 14 + Math.floor(Math.random() * 8), top: 46 + Math.floor(Math.random() * 18),
    dx: Math.round((Math.random() - 0.5) * 60), dy: -(55 + Math.floor(Math.random() * 45)), rot: Math.round((Math.random() - 0.5) * 50)
  }));
  if (cfg.snack) ui.fxItems.push({ snack: cfg.snack });
  render();
  clearTimeout(ui.interactTimer);
  ui.interactTimer = setTimeout(() => { ui.interactAnim = null; ui.fxItems = []; render(); }, 1050);

  if (cloudMode) {
    apiFetch('/pet/action', { method: 'POST', body: { type: 'poke' } }).then(({ data }) => {
      if (data?.ok) { state = data.state; cloudVersion = data.version; saveLocalFallback(); }
    }).catch(() => {});
  } else {
    evaluateAchievements(state); saveLocalFallback();
  }
}

function triggerCelebration(type, title, sub) { ui.celebOverlay = { type, title, sub }; render(); clearTimeout(window.__celebT); window.__celebT = setTimeout(() => { ui.celebOverlay = null; render(); }, 2400); }

// ===== 视图渲染 =====
function renderHeader(d) {
  const syncBadge = cloudMode
    ? `<span class="sync-pill">🟢 云同步 · ${esc(prefs.actor)}</span>`
    : `<span class="sync-pill local">📦 本地模式</span>`;
  const titles = {
    home: ['🐹 打卡喂球球', `${fmtCNDate(state.currentDate)} ${syncBadge}`],
    weekly: ['🎯 周打卡', `${fmtWeekRange(getMonday(state.currentDate))} ${syncBadge}`],
    calendar: ['📅 打卡日历', `全家打卡热力图 ${syncBadge}`],
    parent: ['🏡 全家管理', `双人云端同步 · 空间 ${esc(prefs.familyId)}`]
  };
  const [t, sub] = ui.deskMode ? ['⌚ 2.16"微雪方屏', `480×480 AMOLED 触控预览 ${syncBadge}`] : titles[ui.tab];
  return `
    <header class="top-header">
      <div><h1 class="header-title">${t}</h1><p class="header-sub">${sub}</p></div>
      <div class="header-actions">
        <button class="pill-btn ${ui.deskMode ? 'desk-active' : ''}" onclick="toggleDeskMode()">${ui.deskMode ? '📱 手机版' : '⌚ 2.16"屏'}</button>
        <button class="pill-btn primary" onclick="openCodex()">${d.isTrial ? `✨ 体验 ${d.codex.total}/${d.codex.total}` : `📖 图鉴 ${d.codex.unlocked}/${d.codex.total}`}${d.availableDraws > 0 ? `<span class="badge-dot">${d.availableDraws}</span>` : ''}</button>
        <button class="pill-btn" onclick="toggleSound()">${prefs.soundOn ? '🔊' : '🔇'}</button>
      </div>
    </header>`;
}

function renderPetHero(d, compact = false) {
  const scale = (0.86 + Math.max(1, Math.min(100, d.growthLevel)) / 100 * 0.30).toFixed(3);
  const compObj = d.displayCompanion;
  const lvlInfo = BASE_LEVELS[d.level];
  const stageActivity = d.showSleep ? 'sleeping' : d.showPlay ? 'playing' : 'normal';
  const stageBgClass = d.showSleep ? 'sleep-bg' : d.showPlay ? 'play-bg' : (d.level === 'radiant' || d.activeForm ? 'radiant-bg' : '');
  const chipText = d.showSleep
    ? '😴 呼呼大睡中'
    : d.showPlay
      ? '🎡 开心玩耍中'
      : d.activeForm
        ? `${d.activeForm.emoji} ${d.activeForm.name}`
        : `${lvlInfo.emoji} ${lvlInfo.name}`;
  const hintLine = d.showSleep
    ? '晚安～球球盖着小被子甜甜睡着啦（晚9点自动入睡，也可随时点击切换）💤'
    : d.showPlay
      ? '球球正在滚彩色沙滩球、玩小转轮，活力满满超开心！🎡'
      : d.activeForm
        ? `✨ 「${d.activeForm.name}」：${d.activeForm.quote}`
        : (d.isClean ? lvlInfo.hint : '身上有点脏脏，打 2 项清洁卡就变 70% 香喷喷啦 🛁');
  const fxHtml = ui.fxItems.length ? `<div class="fx-layer">${ui.fxItems.map(it => it.snack ? `<span class="fx-snack">${it.snack}</span>` : `<span class="fx-particle" style="left:${it.left}%;top:${it.top}%;--dx:${it.dx}px;--dy:${it.dy}px;--rot:${it.rot}deg;">${it.icon}</span>`).join('')}</div>` : '';
  const activeMood = d.showSleep ? 'sleeping' : d.showPlay ? 'playing' : 'normal';
  return `
    <section class="pet-hero-card">
      ${compact ? `<div class="desk-clock"><div class="desk-time" id="desk-clock-time">${new Date().toTimeString().slice(0,5)}</div><div class="desk-date">${fmtCNDate(state.currentDate)}</div></div>` : ''}
      <div class="pet-stage-wrap ${stageBgClass}" onclick="triggerInteraction('random')">
        ${ui.speechText ? `<div class="pet-speech">${esc(ui.speechText)}</div>` : ''}${fxHtml}
        <div class="stage-badges-row">
          <span class="status-chip ${d.isClean ? 'clean' : 'dirty'}">${d.isClean ? '✨ 整洁' : '🛁 待清洁'}</span>
          <div style="display:flex;gap:5px;">
            ${d.boost > 0 ? `<span class="status-chip boost">⚡成长+${d.boost}% (+${fmtNum(d.ptsPerTask)}/项)</span>` : ''}
            <span class="status-chip lv">LV.${d.growthLevel}</span>
          </div>
        </div>
        <div class="pet-characters-row">
          <div class="pet-svg-box" style="transform:scale(${scale})">${renderHamsterArt({ level: d.level, isClean: d.isClean, formKey: d.activeForm?.key || null, activity: stageActivity, size: compact ? 158 : 170 })}</div>
          ${compObj ? `<div class="companion-mini" onclick="event.stopPropagation();triggerInteraction('cuddle')"><img src="${petImgUrl(compObj.id)}" alt="${esc(compObj.name)}"><span class="companion-mini-name">${esc(compObj.name)}</span></div>` : ''}
        </div>
      </div>
      <div class="mood-pills-row">
        <button class="mood-pill ${activeMood === 'normal' ? 'active' : ''}" onclick="setPetActivity('normal')">🌞 平时</button>
        <button class="mood-pill sleep ${activeMood === 'sleeping' ? 'active' : ''}" onclick="setPetActivity('sleeping')">😴 睡觉</button>
        <button class="mood-pill play ${activeMood === 'playing' ? 'active' : ''}" onclick="setPetActivity('playing')">🎡 玩耍</button>
      </div>
      <div class="interact-bar">
        <button class="act-btn" onclick="triggerInteraction('pet')"><span>👋</span><span>摸摸</span></button>
        <button class="act-btn" onclick="triggerInteraction('flip')"><span>🤸</span><span>滚翻</span></button>
        <button class="act-btn" onclick="triggerInteraction('eat')"><span>🌰</span><span>喂零食</span></button>
        <button class="act-btn" onclick="triggerInteraction('dance')"><span>🎵</span><span>跳舞</span></button>
        <button class="act-btn" onclick="triggerInteraction('bubble')"><span>🫧</span><span>吹泡泡</span></button>
        <button class="act-btn" onclick="triggerInteraction('cuddle')"><span>🤗</span><span>贴贴</span></button>
      </div>
      <div class="pet-name-bar"><span class="pet-name-title">球球</span><span class="form-chip ${d.activeForm && stageActivity === 'normal' ? 'costume' : ''}">${chipText}</span></div>
      <p class="pet-hint-line">${esc(hintLine)}</p>
      <div class="meters-stack">
        <div class="meter-row"><span class="meter-label">饱食度</span><div class="meter-track"><div class="meter-fill satiety" style="width:${d.sat}%"></div></div><span class="meter-val">${d.sat}%</span></div>
        <div class="meter-row"><span class="meter-label">整洁度</span><div class="meter-track"><div class="meter-fill clean" style="width:${d.cln}%"></div><div class="meter-threshold"></div></div><span class="meter-val">${d.cln}%</span></div>
        <div class="meter-row"><span class="meter-label">成长度</span><div class="meter-track"><div class="meter-fill growth" style="width:${d.growthProgress}%"></div></div><span class="meter-val">${fmtNum(d.growthProgress)}/100</span></div>
      </div>
      <div class="banner-list">
        ${d.isTrial ? `<div class="streak-banner trial"><span>✨ 全图鉴试穿体验中（不影响真实数据）</span><button class="mini-btn primary" onclick="exitCodexTrial(event)">↩️ 回到正常状态</button></div>` : ''}
        ${d.activeForm && stageActivity === 'normal' ? `<div class="streak-banner form"><span>🎉 ${d.isTrial && ui.trialFormKey ? '试穿预览中' : '变身展示中'}：${d.activeForm.emoji} ${d.activeForm.name}</span>${(d.isTrial && ui.trialFormKey) || state.album.equippedForm ? `<button class="mini-btn" onclick="unequipForm(event)">卸下换装</button>` : ''}</div>` : ''}
        <div class="streak-banner gift"><span>🏆 累计双100%达标 <strong>${d.totalFormDays}</strong> 天（永不清零）</span><span>已解 ${d.codex.realForms}/36 职业</span></div>
      </div>
      <div class="stats-strip">
        <div class="stat-cell"><span class="stat-num">${d.activeStreak}</span><span class="stat-lbl">连续打卡(天)</span></div>
        <div class="stat-cell"><span class="stat-num">${d.totalDays}</span><span class="stat-lbl">累计打卡(天)</span></div>
        <div class="stat-cell" onclick="openCodex()"><span class="stat-num">${d.codex.displayUnlocked}<small style="font-size:12px;color:var(--muted)">/${d.codex.total}</small></span><span class="stat-lbl">${d.isTrial ? '试穿体验中 ›' : '全3D图鉴 ›'}</span></div>
      </div>
    </section>`;
}

function renderGachaCard(d) {
  const cur = Math.min(d.todaySet.size, d.threshold), pct = Math.round((cur / d.threshold) * 100);
  const allCollected = d.remainingCompanions.length === 0;
  let sub = `今日再完成 ${Math.max(0, d.threshold - d.todaySet.size)} 项打卡，必开 1 只全新 3D 盲盒伙伴（共48款不重复！）`, btnText = `🥚 ${cur}/${d.threshold}`;
  if (allCollected) { sub = '🎉 48 只 3D 盲盒伙伴已全部集齐！'; btnText = '已集齐 🏆'; }
  else if (d.availableDraws > 0) {
    sub = d.bonusAvailable && !d.normalAvailable ? '✨ 双100%额外奖励【3D黄金稀有盲盒】已就绪！' : `🎉 今日达标！可开启 ${d.availableDraws} 个 3D 盲盒，必出全新 3D 伙伴！`;
    btnText = d.bonusAvailable && !d.normalAvailable ? '✨ 开黄金3D盲盒' : '🎁 开今日3D盲盒';
  } else if (d.normalDrawsUsed >= 1) { sub = '✅ 今日 3D 盲盒已开启！双100%满格可再领 1 个黄金盲盒哦～'; btnText = '今日已领 ✓'; }
  return `<section class="gacha-card ${d.availableDraws > 0 ? 'ready' : ''}"><div class="gacha-left"><h3 class="gacha-title">🎁 每日必得 3D 盲盒扭蛋</h3><p class="gacha-sub">${sub}</p><div class="gacha-mini-track"><div class="gacha-mini-fill" style="width:${d.availableDraws > 0 || d.normalDrawsUsed >= 1 ? 100 : pct}%"></div></div></div><button class="gacha-btn" ${d.availableDraws > 0 ? '' : 'disabled'} onclick="openGachaModal()">${btnText}</button></section>`;
}

function renderHomePage(d) {
  const feedList = state.habits.filter(h => h.active && h.category === 'feed'), bathList = state.habits.filter(h => h.active && h.category === 'bath');
  const feedDone = feedList.filter(h => d.todaySet.has(h.id)).length, bathDone = bathList.filter(h => d.todaySet.has(h.id)).length;
  const allDone = d.activeHabits.length > 0 && d.todaySet.size >= d.activeHabits.length;
  const renderList = (list, isBath) => list.map(h => {
    const done = d.todaySet.has(h.id);
    return `<li><button class="habit-btn ${isBath ? 'bath' : ''} ${done ? 'done' : ''}" onclick="toggleCheckin('${h.id}')"><span class="habit-emoji">${esc(h.emoji)}</span><span class="habit-info"><span class="habit-name">${esc(h.name)}</span><span class="habit-add-tag">${isBath ? `整洁度 +${h.perTaskAdd}%` : `饱食度 +${h.perTaskAdd}%`} · 成长 +${fmtNum(d.ptsPerTask)}</span></span>${done ? `<span class="undo-pill">再点撤回</span>` : ''}<span class="check-circle">${done ? '✓' : ''}</span></button></li>`;
  }).join('');
  return `
    <div class="page-body">
      ${renderPetHero(d, false)}${renderGachaCard(d)}
      <section class="panel"><div class="panel-head"><h2 class="panel-title">🍽️ 喂食打卡</h2><span class="panel-meta">${feedDone}/${feedList.length}</span></div><p class="note-text">每项基础成长 +5（前日双75%享+25%即+6.25；前日双100%享+50%即+7.5；断签归正常）。</p><ul class="habit-list">${renderList(feedList, false)}</ul><button class="big-cta-btn ${allDone ? 'ready' : ''}" onclick="celebrateBigMeal()">${allDone ? '🎉 全部完成，点我给球球吃大餐！' : '🍬 每完成一项打卡，球球就有好吃的'}</button></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">🛁 洗澡/清洁打卡</h2><span class="panel-meta">${bathDone}/${bathList.length} · 整洁度 ${d.cln}%</span></div><p class="note-text">清洁与家务项影响整洁度（默认每项 +10%），整洁度 ≥70% 球球香喷喷干干净净！</p><ul class="habit-list">${renderList(bathList, true)}</ul></section>
    </div>`;
}

function renderDeskMode(d) {
  const stageActivity = d.showSleep ? 'sleeping' : d.showPlay ? 'playing' : 'normal';
  const glowCls = d.showSleep ? 'glow-sleep' : d.showPlay ? 'glow-play' : 'glow-warm';
  const lvlInfo = BASE_LEVELS[d.level];
  const statusLine = d.showSleep
    ? '😴 呼呼大睡中 · 晚9点自动入睡'
    : d.showPlay
      ? '🎡 开心玩耍中 · 滚球跑转轮'
      : d.activeForm
        ? `✨ ${d.activeForm.emoji} ${d.activeForm.name}`
        : `${lvlInfo.emoji} ${lvlInfo.name} · ${d.isClean ? '✨整洁' : '🛁待清洁'}`;
  const fxHtml = ui.fxItems.length ? `<div class="fx-layer">${ui.fxItems.map(it => it.snack ? `<span class="fx-snack">${it.snack}</span>` : `<span class="fx-particle" style="left:${it.left}%;top:${it.top}%;--dx:${it.dx}px;--dy:${it.dy}px;--rot:${it.rot}deg;">${it.icon}</span>`).join('')}</div>` : '';
  const activeMood = d.showSleep ? 'sleeping' : d.showPlay ? 'playing' : 'normal';
  const nowStr = new Date().toTimeString().slice(0, 5);

  let bodyHtml = '';
  if (ui.deskTab === 'pet') {
    const compObj = d.displayCompanion;
    bodyHtml = `
      <div class="amoled-pet-center" onclick="triggerInteraction('random')">
        ${ui.speechText ? `<div class="pet-speech" style="top:0;background:rgba(255,247,237,0.95);color:#3D2B1F;">${esc(ui.speechText)}</div>` : ''}${fxHtml}
        <div class="amoled-pet-row">
          ${renderHamsterArt({ level: d.level, isClean: d.isClean, formKey: d.activeForm?.key || null, activity: stageActivity, size: 196 })}
          ${compObj ? `<div class="amoled-comp" onclick="event.stopPropagation();triggerInteraction('cuddle')"><img src="${petImgUrl(compObj.id)}" alt="${esc(compObj.name)}"><span>${esc(compObj.name)}</span></div>` : ''}
        </div>
        <div class="amoled-status-line">${esc(statusLine)}</div>
      </div>
      <div class="amoled-bars">
        <div class="amoled-bar-box"><div class="amoled-bar-head"><span>🍽️ 饱食</span><span>${d.sat}%</span></div><div class="amoled-bar-track"><div class="meter-fill satiety" style="width:${d.sat}%"></div></div></div>
        <div class="amoled-bar-box"><div class="amoled-bar-head"><span>🛁 整洁</span><span>${d.cln}%</span></div><div class="amoled-bar-track"><div class="meter-fill clean" style="width:${d.cln}%"></div></div></div>
      </div>`;
  } else if (ui.deskTab === 'checkin') {
    const list = state.habits.filter(h => h.active && h.category === ui.deskCat);
    const pageSize = 6;
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const page = Math.max(0, Math.min(ui.deskPage || 0, totalPages - 1));
    ui.deskPage = page;
    const slice = list.slice(page * pageSize, (page + 1) * pageSize);
    bodyHtml = `
      <div class="amoled-sub-top">
        <div class="amoled-seg">
          <button class="amoled-seg-btn ${ui.deskCat === 'feed' ? 'active' : ''}" onclick="ui.deskCat='feed';ui.deskPage=0;render();">🍽️ 喂食</button>
          <button class="amoled-seg-btn bath ${ui.deskCat === 'bath' ? 'active' : ''}" onclick="ui.deskCat='bath';ui.deskPage=0;render();">🛁 清洁</button>
        </div>
        <span class="amoled-chip">今日 ${d.todaySet.size}/${d.activeHabits.length}</span>
      </div>
      <div class="amoled-touch-grid">
        ${slice.map(h => {
          const done = d.todaySet.has(h.id);
          return `<button class="amoled-tile ${ui.deskCat === 'bath' ? 'bath' : ''} ${done ? 'done' : ''}" onclick="toggleCheckin('${h.id}')"><span style="font-size:24px;flex-shrink:0;">${esc(h.emoji)}</span><span style="flex:1;min-width:0;"><span style="display:block;font-size:12px;font-weight:800;line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(h.name)}</span><span style="display:block;font-size:10px;opacity:0.78;margin-top:2px;">+${h.perTaskAdd}% ${done ? '✓' : ''}</span></span></button>`;
        }).join('')}
      </div>
      <div class="amoled-pager">
        <button class="amoled-page-btn" ${page <= 0 ? 'disabled' : ''} onclick="ui.deskPage=Math.max(0,ui.deskPage-1);render();">◀ 上一页</button>
        <span style="font-size:11px;color:#A1A1AA;font-weight:800;">第 ${page + 1} / ${totalPages} 页（2×3 触控大格）</span>
        <button class="amoled-page-btn" ${page >= totalPages - 1 ? 'disabled' : ''} onclick="ui.deskPage=Math.min(${totalPages - 1},ui.deskPage+1);render();">下一页 ▶</button>
      </div>`;
  } else {
    bodyHtml = `
      <div style="flex:1;display:flex;flex-direction:column;justify-content:center;padding:6px 0;">
        <div class="amoled-mood-grid">
          <button class="amoled-seg-btn ${activeMood === 'normal' ? 'active' : ''}" style="padding:9px 4px;text-align:center;" onclick="setPetActivity('normal');ui.deskTab='pet';render();">🌞 平时</button>
          <button class="amoled-seg-btn bath ${activeMood === 'sleeping' ? 'active' : ''}" style="padding:9px 4px;text-align:center;" onclick="setPetActivity('sleeping');ui.deskTab='pet';render();">😴 睡觉</button>
          <button class="amoled-seg-btn ${activeMood === 'playing' ? 'active' : ''}" style="padding:9px 4px;text-align:center;" onclick="setPetActivity('playing');ui.deskTab='pet';render();">🎡 玩耍</button>
        </div>
        <div class="amoled-act-grid">
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('pet')"><span>👋</span><span>摸摸</span></button>
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('flip')"><span>🤸</span><span>滚翻</span></button>
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('eat')"><span>🌰</span><span>喂零食</span></button>
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('dance')"><span>🎵</span><span>跳舞</span></button>
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('bubble')"><span>🫧</span><span>吹泡泡</span></button>
          <button class="amoled-act-tile" onclick="ui.deskTab='pet';triggerInteraction('cuddle')"><span>🤗</span><span>贴贴</span></button>
        </div>
        <button class="amoled-page-btn" style="margin-top:8px;width:100%;padding:8px;background:rgba(139,92,246,0.22);border-color:#A78BFA;color:#EDE9FE;" onclick="ui.deskTab='pet';triggerInteraction('flip');showToast('📳 QMI8658 六轴传感器：检测到摇一摇，球球大翻滚！')">📳 模拟摇一摇（微雪 QMI8658 六轴互动）</button>
      </div>`;
  }

  return `
    <div class="amoled-stage-page">
      <div class="amoled-bezel">
        <div class="amoled-screen ${glowCls}">
          <div class="amoled-hud">
            <div><div class="amoled-time" id="desk-clock-time">${nowStr}</div><div class="amoled-date">${fmtCNDate(state.currentDate)}</div></div>
            <div class="amoled-chips">
              ${d.boost > 0 ? `<span class="amoled-chip boost">⚡+${d.boost}%</span>` : ''}
              <span class="amoled-chip lv">LV.${d.growthLevel}</span>
              <span class="amoled-chip">🔋 98%</span>
            </div>
          </div>
          ${bodyHtml}
          <div class="amoled-dock">
            <button class="amoled-dock-btn ${ui.deskTab === 'pet' ? 'active' : ''}" onclick="ui.deskTab='pet';render();"><span>🐹</span><span>球球</span></button>
            <button class="amoled-dock-btn ${ui.deskTab === 'checkin' ? 'active' : ''}" onclick="ui.deskTab='checkin';render();"><span>✅</span><span>打卡 ${d.todaySet.size}/${d.activeHabits.length}</span></button>
            <button class="amoled-dock-btn ${ui.deskTab === 'mood' ? 'active' : ''}" onclick="ui.deskTab='mood';render();"><span>🎮</span><span>互动</span></button>
            <button class="amoled-dock-btn" onclick="openGachaModal()"><span>🎁</span><span>盲盒</span>${d.availableDraws > 0 ? `<span class="badge-dot">${d.availableDraws}</span>` : ''}</button>
          </div>
        </div>
      </div>
      ${d.isTrial ? `<div class="amoled-spec-card" style="background:linear-gradient(90deg,#EDE9FE,#FCE7F3);border-color:#C4B5FD;display:flex;align-items:center;justify-content:space-between;gap:8px;"><span style="color:#6D28D9;font-weight:800;">✨ 全图鉴试穿体验中</span><button class="mini-btn primary" onclick="exitCodexTrial(event)">↩️ 回到正常状态</button></div>` : ''}
      <div class="amoled-spec-card">
        <strong>⌚ 微雪 2.16 英寸 AMOLED 桌面硬件专属适配（1:1 实寸比例预览）</strong><br>
        推荐型号：<strong>ESP32-S3-Touch-AMOLED-2.16</strong>（8MB PSRAM + 16MB Flash，<strong>480×480</strong> 正方形电容触控 AMOLED · CO5300 + CST9220 + QMI8658 六轴 + 双麦语音 + 1000mAh 电池）。纯黑省电防烧屏，2×3 大格防误触，云端 API <code>/api/esp32/summary</code> 已按该屏幕精准适配。
      </div>
    </div>`;
}

function renderWeeklyPage(d) {
  const mon = getMonday(state.currentDate), sun = addDays(mon, 6), wp = state.weeklyProgress[mon] || {};
  const tasks = state.weeklyTasks.filter(t => t.active);
  const totalTarget = tasks.reduce((a, t) => a + t.targetCount, 0), totalDone = tasks.reduce((a, t) => a + Math.min(wp[t.id] || 0, t.targetCount), 0);
  const pct = totalTarget > 0 ? Math.round((totalDone / totalTarget) * 100) : 0;
  const dailyCounts = {};
  for (const c of state.checkins) if (c.date >= mon && c.date <= sun) dailyCounts[c.habitId] = (dailyCounts[c.habitId] || 0) + 1;
  const activeHabits = state.habits.filter(h => h.active), fullDaily = activeHabits.filter(h => (dailyCounts[h.id] || 0) >= 3).length;
  return `
    <div class="page-body">
      <section class="panel"><div class="panel-head"><h2 class="panel-title">🎯 本周概览</h2><span class="panel-meta">${pct}%</span></div><p class="note-text">周任务与本周日打卡累计次数均可解锁专属「周打卡」成就图鉴！</p><div class="meter-track" style="height:14px;margin-bottom:8px;"><div class="meter-fill growth" style="width:${pct}%"></div></div><p style="margin:0;font-size:12px;font-weight:800;">周任务 ${totalDone}/${totalTarget} 次（历史累计 ${d.totalWeeklySteps} 次）· 日打卡满格 ${fullDaily}/${activeHabits.length} 项</p></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">✅ 周任务进度</h2><span class="panel-meta">累计解锁成就图鉴</span></div><div style="display:flex;flex-direction:column;gap:8px;">${tasks.map(t => { const cur = Math.min(wp[t.id] || 0, t.targetCount), done = cur >= t.targetCount; return `<div class="task-row ${done ? 'done' : ''}"><span style="font-size:24px;">${esc(t.emoji)}</span><div class="task-body"><p class="task-name">${esc(t.name)}</p><div class="task-track"><div class="task-fill" style="width:${Math.round(cur/t.targetCount*100)}%"></div></div><p class="task-meta">${cur}/${t.targetCount} 次 ${done ? '· 已达成 🎉' : ''}</p></div><div class="step-actions"><button class="step-btn" ${cur <= 0 ? 'disabled' : ''} onclick="stepWeeklyTask('${t.id}', -1)">-1</button><button class="step-btn plus" ${done ? 'disabled' : ''} onclick="stepWeeklyTask('${t.id}', 1)">${done ? '✓' : '+1'}</button></div></div>`; }).join('')}</div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">📊 日打卡本周次数</h2><span class="panel-meta">每项 3 次为满</span></div><div style="display:flex;flex-direction:column;gap:8px;">${activeHabits.map(h => { const cnt = dailyCounts[h.id] || 0, capped = Math.min(cnt, 3), done = cnt >= 3; return `<div class="task-row ${done ? 'done' : ''}"><span style="font-size:20px;">${esc(h.emoji)}</span><div class="task-body"><p class="task-name">${esc(h.name)} ${h.category === 'bath' ? '🛁' : ''}</p><div class="task-track"><div class="task-fill" style="width:${Math.round(capped/3*100)}%"></div></div><p class="task-meta">${cnt}/3 次 ${done ? '· 已满格 🎉' : ''}</p></div></div>`; }).join('')}</div></section>
    </div>`;
}

function heatStyle(cnt, max) { if (cnt <= 0 || max <= 0) return 'background:#FAF4EC;color:#BCA896;'; const r = Math.min(1, cnt / max); return `background:rgba(242,125,53,${(0.2 + 0.8 * r).toFixed(2)});color:${r > 0.52 ? '#FFFFFF' : '#7C4A1D'};`; }
function renderCalendarPage() {
  const byDate = {}; for (const c of state.checkins) byDate[c.date] = (byDate[c.date] || 0) + 1;
  let bodyHtml = '';
  if (ui.calView === 'day') {
    const base = new Date(state.currentDate + 'T00:00:00'), viewD = new Date(base.getFullYear(), base.getMonth() + ui.calMonthOffset, 1);
    const y = viewD.getFullYear(), m = viewD.getMonth(), daysInMonth = new Date(y, m + 1, 0).getDate(), startPad = (new Date(y, m, 1).getDay() + 6) % 7;
    let maxMonth = 1; for (let i = 1; i <= daysInMonth; i++) maxMonth = Math.max(maxMonth, byDate[`${y}-${pad2(m+1)}-${pad2(i)}`] || 0);
    const cells = []; for (let i = 0; i < startPad; i++) cells.push(`<div></div>`);
    for (let i = 1; i <= daysInMonth; i++) { const k = `${y}-${pad2(m+1)}-${pad2(i)}`, cnt = byDate[k] || 0; cells.push(`<button class="cal-cell ${k === state.currentDate ? 'today' : ''}" style="${heatStyle(cnt, maxMonth)}" onclick="openCalDetail('day','${k}')"><span class="d-num">${i}</span>${cnt > 0 ? `<span class="d-cnt">${cnt}</span>` : ''}</button>`); }
    bodyHtml = `<section class="panel"><div class="cal-nav"><button class="mini-btn" onclick="ui.calMonthOffset--;render()">‹ 上月</button><strong>${y}年${m+1}月</strong><div style="display:flex;gap:5px;"><button class="mini-btn" onclick="ui.calMonthOffset=0;render()">今天</button><button class="mini-btn" onclick="ui.calMonthOffset++;render()">下月 ›</button></div></div><div class="cal-grid">${['一','二','三','四','五','六','日'].map(w=>`<div class="cal-weekday">${w}</div>`).join('')}${cells.join('')}</div></section>`;
  } else if (ui.calView === 'week') {
    const byWeek = { [getMonday(state.currentDate)]: 0 };
    for (const [dt, cnt] of Object.entries(byDate)) { const mk = getMonday(dt); byWeek[mk] = (byWeek[mk] || 0) + cnt; }
    const weeks = Object.entries(byWeek).sort((a,b) => b[0].localeCompare(a[0])), maxW = Math.max(1, ...weeks.map(x => x[1]));
    bodyHtml = `<section class="panel"><div class="cal-list">${weeks.map(([wk, cnt]) => `<button class="cal-list-row" style="${heatStyle(cnt, maxW)}" onclick="openCalDetail('week','${wk}')"><span>${fmtWeekRange(wk)}</span><span>${cnt > 0 ? cnt + ' 次' : '暂无'}</span></button>`).join('')}</div></section>`;
  } else {
    const byMon = { [state.currentDate.slice(0,7)]: 0 };
    for (const [dt, cnt] of Object.entries(byDate)) { const mk = dt.slice(0,7); byMon[mk] = (byMon[mk] || 0) + cnt; }
    const months = Object.entries(byMon).sort((a,b) => b[0].localeCompare(a[0])), maxM = Math.max(1, ...months.map(x => x[1]));
    bodyHtml = `<section class="panel"><div class="cal-list">${months.map(([mk, cnt]) => `<button class="cal-list-row" style="${heatStyle(cnt, maxM)}" onclick="openCalDetail('month','${mk}')"><span>${mk.slice(0,4)}年${Number(mk.slice(5,7))}月</span><span>${cnt > 0 ? cnt + ' 次' : '暂无'}</span></button>`).join('')}</div></section>`;
  }
  return `<div class="page-body"><div class="seg-tabs">${[['day','日视图'],['week','周视图'],['month','月视图']].map(([k,l])=>`<button class="seg-tab ${ui.calView===k?'active':''}" onclick="ui.calView='${k}';render()">${l}</button>`).join('')}</div>${bodyHtml}</div>`;
}

function renderParentPage() {
  const last7 = []; for (let i = 6; i >= 0; i--) { const dt = addDays(state.currentDate, -i); last7.push({ dt, cnt: state.checkins.filter(c => c.date === dt).length }); }
  const max7 = Math.max(1, ...last7.map(x => x.cnt)), bathItems = state.habits.filter(h => h.category === 'bath'), feedItems = state.habits.filter(h => h.category === 'feed');
  const renderHM = (items, isBath) => items.map(h => `
    <div class="manage-row ${h.active ? '' : 'inactive'}">
      <span style="font-size:20px;">${esc(h.emoji)}</span>
      <div class="manage-name">${esc(h.name)}<span class="manage-sub">每次 +${h.perTaskAdd}% ${isBath ? '整洁度' : '饱食度'} · ${h.active ? '启用中' : '已停用'}</span></div>
      <button class="mini-btn" onclick="moveHabitCat('${h.id}')" title="切换到另一分类">${isBath ? '→喂食' : '→清洁'}</button>
      <button class="mini-btn" onclick="toggleHabitActive('${h.id}')">${h.active ? '停用' : '启用'}</button>
      <button class="mini-btn" onclick="openEditModal('habit','${isBath?'bath':'feed'}','${h.id}')">编辑</button>
    </div>`).join('');

  return `
    <div class="page-body">
      <section class="sync-panel">
        <div class="panel-head" style="margin-bottom:4px;">
          <h2 class="panel-title" style="color:#065F46;">☁️ 双人实时同步 & 身份设置</h2>
          <button class="mini-btn ok" onclick="manualSync()">🔄 立即同步</button>
        </div>
        <p class="note-text" style="color:#047857;margin-bottom:10px;">
          ${cloudMode ? `🟢 已连接 Cloudflare D1 云端（版本 v${cloudVersion} · 最近：${esc(cloudLastSyncInfo)}），夫妻双端每 5 秒自动同步！` : '📦 当前为本地模式：在下方填好你的独立后端 Worker 网址（如 https://qiuqiu-api.xxx.workers.dev）并保存，即可开启夫妻云端同步！'}
        </p>
        <div class="field-row">
          <label class="field-label" style="margin:0;">当前手机身份</label>
          <div style="display:flex;gap:5px;">
            ${['爸爸','妈妈','宝贝'].map(role => `<button class="mini-btn ${prefs.actor===role?'primary':''}" onclick="setActor('${role}')">${role}</button>`).join('')}
          </div>
        </div>
        <div style="margin-bottom:10px;">
          <label class="field-label">云端后端 Worker 网址（填一次永久记住）</label>
          <input id="inp-api-base" class="field-input" style="padding:7px 10px;font-size:12px;" placeholder="https://qiuqiu-api.你的子域.workers.dev" value="${esc(getApiBase())}">
        </div>
        <div class="field-row">
          <label class="field-label" style="margin:0;">家庭同步空间 ID</label>
          <input id="inp-family-id" class="field-input" style="width:140px;padding:6px 10px;" value="${esc(prefs.familyId)}">
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-primary" style="flex:1;padding:8px 12px;font-size:13px;" onclick="switchFamilySpace()">💾 保存并连接云端</button>
          ${cloudMode ? `<button class="btn-secondary" style="flex:1;padding:8px 12px;font-size:13px;" onclick="setFamilyPasscodePrompt()">🔐 ${cloudHasPasscode ? '修改家庭口令' : '设置家庭口令'}</button>` : ''}
        </div>
        ${cloudMode ? `<button class="btn-secondary" style="width:100%;margin-top:8px;padding:8px 12px;font-size:13px;" onclick="copyPartnerSyncLink()">📋 复制给${prefs.actor === '妈妈' ? '爸爸' : '妈妈'}的一键同步链接</button>` : ''}
      </section>

      <section class="panel"><div class="panel-head"><h2 class="panel-title">📊 近 7 天打卡概览</h2><span class="panel-meta">${state.currentDate}</span></div><div class="week-bars">${last7.map(x=>`<div class="bar-col"><span class="bar-num">${x.cnt}</span><div class="bar-pill" style="height:${Math.max(8,Math.round(x.cnt/max7*78))}px"></div><span class="bar-lbl">${x.dt.slice(5)}</span></div>`).join('')}</div></section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">📉 衰减 & 盲盒规则</h2></div>
        <div class="field-row"><label class="field-label" style="margin:0;">饱食度每日衰减 %（默认 50）</label><input id="inp-sat-decay" class="field-input num-sm" type="number" min="0" max="100" value="${state.settings.satietyDecay}"></div>
        <div class="field-row"><label class="field-label" style="margin:0;">整洁度每日衰减 %（默认 50）</label><input id="inp-cln-decay" class="field-input num-sm" type="number" min="0" max="100" value="${state.settings.cleanDecay}"></div>
        <div class="field-row"><label class="field-label" style="margin:0;">每日3D盲盒打卡数门槛（默认 3）</label><input id="inp-gacha-th" class="field-input num-sm" type="number" min="1" max="15" value="${state.settings.gachaThreshold}"></div>
        <button class="btn-primary" style="width:100%;" onclick="saveSettings()">保存规则设置</button>
      </section>

      <section class="panel"><div class="panel-head"><h2 class="panel-title">🛁 洗澡/清洁项 (${bathItems.length})</h2><button class="mini-btn primary" onclick="openEditModal('habit','bath',null)">+ 新增</button></div><div style="display:flex;flex-direction:column;gap:7px;">${renderHM(bathItems, true)}</div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">🍽️ 喂食项 (${feedItems.length})</h2><button class="mini-btn primary" onclick="openEditModal('habit','feed',null)">+ 新增</button></div><div style="display:flex;flex-direction:column;gap:7px;">${renderHM(feedItems, false)}</div></section>
      <section class="panel"><div class="panel-head"><h2 class="panel-title">🎯 周任务清单 (${state.weeklyTasks.length})</h2><button class="mini-btn primary" onclick="openEditModal('task','week',null)">+ 新增</button></div><div style="display:flex;flex-direction:column;gap:7px;">${state.weeklyTasks.map(t=>`<div class="manage-row ${t.active?'':'inactive'}"><span style="font-size:20px;">${esc(t.emoji)}</span><div class="manage-name">${esc(t.name)}<span class="manage-sub">每周目标 ${t.targetCount} 次</span></div><button class="mini-btn" onclick="toggleTaskActive('${t.id}')">${t.active?'停用':'启用'}</button><button class="mini-btn" onclick="openEditModal('task','week','${t.id}')">编辑</button></div>`).join('')}</div></section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">⌚ 微雪 2.16" AMOLED 桌面硬件接入</h2></div>
        <p class="note-text">已针对 <strong>微雪 ESP32-S3-Touch-AMOLED-2.16（480×480 方屏）</strong> 预留轻量接口（含当前精灵图 key、夜间自动休眠标志、2×3 触控打卡列表）。点击下方生成专属 Token 即可直连 Cloudflare 云端同步！</p>
        <button class="btn-secondary" style="width:100%;" onclick="generateDeviceToken()">🔑 生成微雪 2.16" 绑定 Token</button>
        ${ui.generatedToken ? `<div class="code-box">Screen: waveshare_2.16_amoled_480x480<br>Device Token: ${esc(ui.generatedToken)}<br>Summary API: GET /api/esp32/summary<br>Checkin API: POST /api/esp32/checkin</div>` : ''}
      </section>

      <section class="panel">
        <div class="panel-head"><h2 class="panel-title">💾 数据备份与导入</h2></div>
        <div style="display:flex;gap:8px;">
          <button class="btn-secondary" style="flex:1;" onclick="exportBackupJSON()">⬇️ 导出 JSON 备份</button>
          <label class="btn-secondary" style="flex:1;text-align:center;cursor:pointer;">⬆️ 导入恢复<input type="file" accept=".json" style="display:none;" onchange="importBackupJSON(event)"></label>
        </div>
      </section>
    </div>`;
}

function renderCodexModal(d) {
  if (!ui.codexOpen) return '';
  let content = '';
  const trialBanner = d.isTrial
    ? `<div class="streak-banner trial" style="margin-bottom:10px;"><span>✨ 当前为<strong>全图鉴试穿体验</strong>，随便换装试玩，不会修改真实数据！</span><button class="mini-btn primary" onclick="exitCodexTrial(event)">↩️ 回到正常状态</button></div>`
    : '';
  if (ui.codexTab === 'companions') {
    const seriesList = ['森林小队', '海洋奇遇', '恐龙时代', '甜品精灵', '魔法宇宙', '运动健将', '童话萌宠', '国风瑞兽'];
    content = `<p class="note-text">🥚 每天完成 ${d.threshold} 项打卡可开 1 个 <strong>3D 盲盒扭蛋</strong>（共 48 款 3D 毛绒伙伴，保底不重复！）。点击已解锁伙伴可设为「首页 3D 小跟班」。</p>` + seriesList.map(ser => {
      const items = COMPANION_POOL.filter(c => c.series === ser);
      const owned = d.isTrial ? items.length : items.filter(c => state.album.unlockedCompanions.includes(c.id)).length;
      return `<div style="margin-bottom:14px;"><div style="display:flex;justify-content:space-between;margin-bottom:7px;"><strong style="font-size:13px;">✨ ${ser}</strong><span style="font-size:11px;color:var(--muted);font-weight:700;">${owned}/${items.length}</span></div><div class="codex-grid">${items.map(c => {
        const realOk = state.album.unlockedCompanions.includes(c.id);
        const ok = d.isTrial || realOk;
        const eq = d.isTrial ? (ui.trialCompanionId === c.id || (!ui.trialCompanionId && state.album.equippedCompanion === c.id)) : (state.album.equippedCompanion === c.id);
        return `<div class="codex-item rarity-${c.rarity} ${ok?'':'locked'} ${eq?'equipped':''}" onclick="clickCompanion('${c.id}')"><span class="rarity-tag ${c.rarity}">${c.rarity}</span><div class="codex-visual"><img src="${petImgUrl(c.id)}" alt="${esc(c.name)}"></div><div class="codex-name">${ok ? esc(c.name) : '🔒 神秘3D伙伴'}</div><div class="codex-cond">${ok ? (eq ? (d.isTrial && !realOk ? '✨ 试玩中' : '⭐ 陪伴中') : (d.isTrial && !realOk ? '点我试玩跟班' : '点我设为跟班')) : '每日3D盲盒解锁'}</div></div>`;
      }).join('')}</div></div>`;
    }).join('');
  } else if (ui.codexTab === 'forms') {
    content = `<p class="note-text">🦸 共 <strong>36 种全 3D 毛绒职业与英雄变身</strong>（累计第 1 天 ~ 第 120 天，含第 70 天航海舰长），<strong>累计达标永不清零</strong>！</p><div class="codex-grid">${FORM_TIERS.map(f => {
      const realOk = d.totalFormDays >= f.days;
      const ok = d.isTrial || realOk;
      const eq = d.isTrial ? (ui.trialFormKey === f.key || (!ui.trialFormKey && state.album.equippedForm === f.key)) : (state.album.equippedForm === f.key);
      return `<div class="codex-item ${ok?'':'locked'} ${eq?'equipped':''}" onclick="clickForm('${f.key}')">${f.orig ? `<span class="rarity-tag R">经典</span>` : `<span class="rarity-tag SR">新增</span>`}<div class="codex-visual">${renderHamsterArt({ formKey: f.key, size: 76, preview: true })}</div><div class="codex-name">${ok ? esc(f.name) : '🔒 未解锁'}</div><div class="codex-cond">${realOk ? `累计${f.days}天已解锁` : (d.isTrial ? `试穿体验 · 需累计${f.days}天` : `累计${f.days}天双100%`)}</div>${ok ? `<span class="equip-pill ${eq?'':'off'}">${eq ? (d.isTrial && !realOk ? '试穿中' : '穿戴中') : (d.isTrial && !realOk ? '点我试穿' : '点我换装')}</span>` : ''}</div>`;
    }).join('')}</div>`;
  } else if (ui.codexTab === 'gifts') {
    content = `<p class="note-text">🎁 累计达标天数（饱食≥75% + 整洁≥70%）永久解锁！共 <strong>24 种</strong>礼物，覆盖至第 120 天！</p><div class="codex-grid">${GIFT_TIERS.map(g => { const ok = d.isTrial || d.totalGiftDays >= g.days; return `<div class="codex-item ${ok?'':'locked'}">${g.orig ? `<span class="rarity-tag R">经典</span>` : `<span class="rarity-tag SSR">新增</span>`}<div class="codex-visual">${g.emoji}</div><div class="codex-name">${ok ? esc(g.name) : '🔒 未解锁'}</div><div class="codex-cond">累计 ${g.days} 天</div></div>`; }).join('')}</div>`;
  } else if (ui.codexTab === 'achievements') {
    content = `<p class="note-text">🏅 共 <strong>26 枚荣誉成就徽章</strong>（含 <strong>5 枚成长度等级成就</strong> + <strong>8 枚周打卡成就</strong> + 13 枚习惯与互动成就）！</p><div class="codex-grid">${ACHIEVEMENTS.map(a => { const ok = d.isTrial || (state.album.unlockedAchievements || []).includes(a.id); const tagCls = a.group === '成长' ? 'GR' : a.group === '周打卡' ? 'SR' : 'R'; return `<div class="codex-item ${ok?'rarity-SSR':'locked'}"><span class="rarity-tag ${tagCls}">${a.group}</span><div class="codex-visual">${a.emoji}</div><div class="codex-name">${esc(a.name)}</div><div class="codex-cond">${esc(a.desc)}</div></div>`; }).join('')}</div>`;
  } else {
    const moodCards = `
      <div class="codex-item" onclick="setPetActivity('sleeping');ui.codexOpen=false;render()"><span class="rarity-tag SR">新增</span><div class="codex-visual" style="width:94px;height:94px;">${renderHamsterArt({ activity: 'sleeping', size: 92, preview: true })}</div><div class="codex-name">😴 球球呼呼睡</div><div class="codex-cond">晚9点自动入睡 · 点我哄睡</div></div>
      <div class="codex-item" onclick="setPetActivity('playing');ui.codexOpen=false;render()"><span class="rarity-tag SR">新增</span><div class="codex-visual" style="width:94px;height:94px;">${renderHamsterArt({ activity: 'playing', size: 92, preview: true })}</div><div class="codex-name">🎡 球球去玩耍</div><div class="codex-cond">滚沙滩球转轮 · 点我玩耍</div></div>`;
    content = `<p class="note-text">🎨 完整保留灵光原版 8 种状态 + 新增 <strong>睡觉 / 玩耍</strong> 2 种日常形态（共 10 种，默认全解锁）！</p><div class="codex-grid" style="grid-template-columns:repeat(2,1fr);">${moodCards}${['starved','listless','normal','radiant'].map(lv => [true,false].map(cln => `<div class="codex-item"><div class="codex-visual" style="width:94px;height:94px;">${renderHamsterArt({ level: lv, isClean: cln, size: 92, preview: true })}</div><div class="codex-name">${BASE_LEVELS[lv].emoji} ${BASE_LEVELS[lv].name}·${cln?'整洁':'脏脏'}</div><div class="codex-cond">${cln?'整洁度 ≥70%':'整洁度 <70%'}</div></div>`).join('')).join('')}</div>`;
  }
  return `
    <div class="modal-mask" onclick="ui.codexOpen=false;render()">
      <div class="modal-card wide" onclick="event.stopPropagation()">
        <div class="modal-head"><div><h3 class="modal-title">${d.isTrial ? `✨ 全图鉴试穿体验 (${d.codex.total}/${d.codex.total})` : `📖 球球 3D 超级图鉴 (${d.codex.unlocked}/${d.codex.total})`}</h3><span style="font-size:11px;color:var(--muted);">3D伙伴 ${d.codex.companions}/48 · 3D职业 ${d.codex.forms}/36 · 礼物 ${d.codex.gifts}/24 · 成就 ${d.codex.achievements}/26 · 基础 ${d.codex.base}/10</span></div><button class="mini-btn" onclick="ui.codexOpen=false;render()">✕</button></div>
        <div class="modal-body">
          ${trialBanner}
          <div class="codex-tabs">
            <button class="codex-tab ${ui.codexTab==='companions'?'active':''}" onclick="ui.codexTab='companions';render()">🥚 3D伙伴 (${d.codex.companions}/48)</button>
            <button class="codex-tab ${ui.codexTab==='forms'?'active':''}" onclick="ui.codexTab='forms';render()">🦸 3D职业 (${d.codex.forms}/36)</button>
            <button class="codex-tab ${ui.codexTab==='gifts'?'active':''}" onclick="ui.codexTab='gifts';render()">🎁 礼物 (${d.codex.gifts}/24)</button>
            <button class="codex-tab ${ui.codexTab==='achievements'?'active':''}" onclick="ui.codexTab='achievements';render()">🏅 成就 (${d.codex.achievements}/26)</button>
            <button class="codex-tab ${ui.codexTab==='base'?'active':''}" onclick="ui.codexTab='base';render()">🎨 基础 (${d.codex.base}/10)</button>
          </div>${content}
        </div>
        <div class="modal-foot">
          ${d.isTrial
            ? `<button class="btn-primary" onclick="exitCodexTrial()">↩️ 回到正常状态</button>`
            : d.canTrialCodex
              ? `<button class="btn-primary" onclick="enterCodexTrial()">✨ 全图鉴试穿体验</button>`
              : `<button class="btn-secondary" style="opacity:0.75;" onclick="enterCodexTrial()">🔒 双100%解锁全图鉴体验</button>`}
          ${d.availableDraws > 0 ? `<button class="btn-primary" onclick="ui.codexOpen=false;openGachaModal()">🎁 开今日3D盲盒</button>` : ''}
          <button class="btn-secondary" onclick="ui.codexOpen=false;render()">关闭</button>
        </div>
      </div>
    </div>`;
}

function renderGachaModal() {
  if (!ui.gachaModal) return '';
  const m = ui.gachaModal;
  return `
    <div class="modal-mask" onclick="if(ui.gachaModal.phase==='revealed'){ui.gachaModal=null;render()}">
      <div class="modal-card" onclick="event.stopPropagation()">
        <div class="modal-head"><h3 class="modal-title">${m.isBonus ? '✨ 3D 黄金稀有盲盒' : '🎁 今日 3D 盲盒扭蛋'}</h3><button class="mini-btn" onclick="ui.gachaModal=null;render()">✕</button></div>
        <div class="modal-body" style="text-align:center;">
          ${m.phase === 'egg' ? `
            <div style="padding:10px 6px 14px;">
              <div class="capsule-scene" onclick="hatchGachaEgg()"><div class="capsule-3d ${m.isBonus ? 'bonus' : ''}"><div class="capsule-btn-ring"></div></div></div>
              <h3 style="margin:6px 0;font-size:18px;">3D 盲盒正在发光摇晃！</h3>
              <p class="note-text">保底开出 1 只全新 3D 毛绒小宠（48款绝不重复），快点扭蛋球打开吧！</p>
              <button class="btn-primary" style="font-size:16px;padding:12px 28px;" onclick="hatchGachaEgg()">👆 扭开 3D 盲盒！</button>
            </div>
          ` : `
            <div style="padding:6px 2px;">
              <div class="reveal-card">
                <span class="rarity-tag ${m.card.rarity}" style="position:static;font-size:12px;padding:3px 10px;">${m.card.rarity} · ${m.card.series}</span>
                <div style="margin:12px auto 6px;"><img src="${petImgUrl(m.card.id)}" width="156" height="156" style="object-fit:contain;filter:drop-shadow(0 10px 18px rgba(154,91,38,0.25));" alt="${esc(m.card.name)}"></div>
                <h2 style="margin:0 0 6px;font-size:22px;color:#92400E;">${esc(m.card.name)}</h2>
                <p style="margin:0;font-size:13px;color:#78350F;font-weight:700;">「${esc(m.card.quote)}」</p>
              </div>
              <p class="note-text" style="margin:10px 0 0;">🎉 已收入「3D 伙伴图鉴」（当前 ${state.album.unlockedCompanions.length}/48）！</p>
            </div>
          `}
        </div>
        <div class="modal-foot">
          ${m.phase === 'revealed' ? `<button class="btn-primary" onclick="equipCompanion('${m.card.id}');ui.gachaModal=null;render()">⭐ 设为首页3D小跟班</button><button class="btn-secondary" onclick="ui.gachaModal=null;render()">收下啦</button>` : `<button class="btn-secondary" onclick="ui.gachaModal=null;render()">稍后再开</button>`}
        </div>
      </div>
    </div>`;
}

function renderExtraModals() {
  let html = '';
  if (ui.passcodeModal) {
    html += `<div class="modal-mask"><div class="modal-card"><div class="modal-head"><h3 class="modal-title">🔐 请输入家庭同步口令</h3></div><div class="modal-body"><p class="note-text">空间「${esc(prefs.familyId)}」已开启家庭口令保护，请输入口令以同步数据：</p><input id="inp-passcode" class="field-input" type="password" placeholder="输入家庭口令" onkeydown="if(event.key==='Enter')submitPasscode()">${ui.passcodeModal.error ? `<p style="color:var(--danger);font-size:12px;font-weight:700;margin:8px 0 0;">${esc(ui.passcodeModal.error)}</p>` : ''}</div><div class="modal-foot"><button class="btn-primary" onclick="submitPasscode()">确认进入</button></div></div></div>`;
  }
  if (ui.giftModal) {
    const g = ui.giftModal;
    html += `<div class="modal-mask" onclick="ui.giftModal=null;render()"><div class="modal-card" onclick="event.stopPropagation()"><div class="modal-head"><h3 class="modal-title">🎁 球球的小礼物</h3></div><div class="modal-body" style="text-align:center;padding:22px 16px;"><div style="font-size:76px;line-height:1.1;">${g.tier.emoji}</div><h2 style="margin:8px 0 6px;">${esc(g.tier.name)}</h2><p class="note-text" style="margin:0;">今天达成「荣光焕发 + 整洁」，这是<strong>累计第 ${g.totalDays} 天</strong>的礼物！已收入图鉴啦～</p></div><div class="modal-foot"><button class="btn-primary" onclick="ui.giftModal=null;render()">开心收下！</button></div></div></div>`;
  }
  if (ui.calDetail) {
    const cd = ui.calDetail;
    html += `<div class="modal-mask" onclick="ui.calDetail=null;render()"><div class="modal-card" onclick="event.stopPropagation()"><div class="modal-head"><h3 class="modal-title">📅 ${esc(cd.title)}</h3><button class="mini-btn" onclick="ui.calDetail=null;render()">✕</button></div><div class="modal-body">${cd.items.length===0?`<p class="note-text">这一时段还没有打卡记录哦。</p>`:`<div style="display:flex;flex-direction:column;gap:7px;">${cd.items.map(it=>`<div class="manage-row"><span style="font-size:20px;">${esc(it.emoji)}</span><div class="manage-name">${esc(it.name)}</div><strong style="color:var(--primary-dark);">×${it.count}</strong></div>`).join('')}</div>`}</div><div class="modal-foot"><button class="btn-primary" onclick="ui.calDetail=null;render()">知道了</button></div></div></div>`;
  }
  if (ui.gateModal) {
    const g = ui.gateModal;
    html += `<div class="modal-mask" onclick="ui.gateModal=null;render()"><div class="modal-card" onclick="event.stopPropagation()"><div class="modal-head"><h3 class="modal-title">👑 家长验证</h3></div><div class="modal-body" style="text-align:center;"><p class="note-text">进入「全家」管理前，请先答对乘法题：</p><div style="font-size:32px;font-weight:900;color:var(--primary-dark);margin:6px 0 12px;">${g.a} × ${g.b} = ?</div><input id="gate-inp" class="field-input" style="text-align:center;font-size:20px;max-width:160px;margin:0 auto;" type="number" inputmode="numeric" placeholder="输入答案" onkeydown="if(event.key==='Enter')submitGate()">${g.error?`<p style="color:var(--danger);font-size:12px;font-weight:700;margin:8px 0 0;">答案不对哦，再算一次～</p>`:''}</div><div class="modal-foot"><button class="btn-secondary" onclick="ui.gateModal=null;render()">取消</button><button class="btn-secondary" onclick="openParentGate()">换一题</button><button class="btn-primary" onclick="submitGate()">进入</button></div></div></div>`;
  }
  if (ui.editModal) {
    const em = ui.editModal, isHabit = em.kind === 'habit', isBath = em.cat === 'bath', it = em.item;
    html += `<div class="modal-mask" onclick="ui.editModal=null;render()"><div class="modal-card" onclick="event.stopPropagation()"><div class="modal-head"><h3 class="modal-title">${it?'编辑':'新增'}${isHabit?(isBath?'洗澡/清洁项':'喂食项'):'周任务'}</h3></div><div class="modal-body"><label class="field-label">名称</label><input id="ed-name" class="field-input" style="margin-bottom:10px;" value="${esc(it?it.name:'')}"><label class="field-label">图标（Emoji）</label><input id="ed-emoji" class="field-input" style="margin-bottom:10px;" value="${esc(it?it.emoji:(isHabit?(isBath?'🫧':'⭐'):'🎯'))}"><label class="field-label">${isHabit?(isBath?'增加整洁度 %':'增加饱食度 %'):'每周目标次数'}</label><input id="ed-num" class="field-input" type="number" min="1" max="100" value="${it?(isHabit?it.perTaskAdd:it.targetCount):(isHabit?(isBath?10:5):3)}"></div><div class="modal-foot"><button class="btn-secondary" onclick="ui.editModal=null;render()">取消</button><button class="btn-primary" onclick="saveEditModal()">保存</button></div></div></div>`;
  }
  if (ui.celebOverlay) {
    const c = ui.celebOverlay;
    html += `<div class="celeb-overlay" onclick="ui.celebOverlay=null;render()"><div class="celeb-float">${c.type==='bath'?'🫧 ✨ 🛁 ✨ 🫧':'🌰 🥜 🌻 🍎 🥕'}</div>${renderHamsterArt({ level:'radiant', isClean:true, size:175 })}<h2 class="celeb-title">${esc(c.title)}</h2><p class="celeb-sub">${esc(c.sub)}</p></div>`;
  }
  return html;
}

function renderTabBar() {
  if (ui.deskMode) return '';
  return `<nav class="tab-bar">${[['home','🐹','宠物乐园'],['weekly','🎯','周打卡'],['calendar','📅','日历'],['parent','🏡','全家']].map(([k,em,lbl])=>`<button class="tab-btn ${ui.tab===k?'active':''}" onclick="switchTab('${k}')"><span class="tab-emoji">${em}</span><span class="tab-lbl">${lbl}</span></button>`).join('')}</nav>`;
}

function render() {
  const root = document.getElementById('app');
  root.className = 'app-shell' + (ui.deskMode ? ' desk-mode' : '');
  const d = getPetDerived();
  let mainHtml = ui.deskMode ? renderDeskMode(d) : ui.tab==='home' ? renderHomePage(d) : ui.tab==='weekly' ? renderWeeklyPage(d) : ui.tab==='calendar' ? renderCalendarPage() : renderParentPage();
  root.innerHTML = renderHeader(d) + mainHtml + renderTabBar() + renderCodexModal(d) + renderGachaModal() + renderExtraModals();
  if (ui.gateModal) setTimeout(() => { const el = document.getElementById('gate-inp'); if (el) el.focus(); }, 50);
}

// ===== 全局事件绑定（ES Module 模式下必须显式挂到 window，供所有内联 onclick 调用） =====
window.ui = ui;
window.render = render;
window.showToast = showToast;
window.toggleCheckin = handleToggleCheckin;
window.stepWeeklyTask = handleWeeklyStep;
window.triggerInteraction = triggerInteraction;
window.hatchGachaEgg = handleHatchGacha;
window.toggleDeskMode = () => { ui.deskMode = !ui.deskMode; SoundEngine.poke(); window.scrollTo(0, 0); render(); };
window.toggleSound = () => { prefs.soundOn = !prefs.soundOn; savePrefs(); if (prefs.soundOn) SoundEngine.poke(); showToast(prefs.soundOn ? '🔊 互动音效已开启' : '🔇 已静音'); render(); };
window.openCodex = () => { ui.codexOpen = true; render(); };
window.openGachaModal = () => {
  const d = getPetDerived();
  if (d.availableDraws <= 0) { showToast(`今日还差 ${Math.max(0, d.threshold - d.todaySet.size)} 项打卡即可开3D盲盒哦～`); return; }
  ui.gachaModal = { phase: 'egg', card: null, isBonus: !d.normalAvailable && d.bonusAvailable };
  SoundEngine.gachaShake(); render();
};
window.switchTab = k => { if (k === 'parent' && !ui.parentUnlocked) { openParentGate(); return; } ui.tab = k; window.scrollTo(0, 0); render(); };
window.openParentGate = () => { ui.gateModal = { a: 2 + Math.floor(Math.random() * 8), b: 2 + Math.floor(Math.random() * 8), error: false }; render(); };
window.submitGate = () => {
  const val = Number(document.getElementById('gate-inp')?.value);
  if (ui.gateModal && val === ui.gateModal.a * ui.gateModal.b) { ui.parentUnlocked = true; ui.gateModal = null; ui.tab = 'parent'; SoundEngine.checkin(); render(); }
  else if (ui.gateModal) { ui.gateModal.error = true; SoundEngine.undo(); render(); }
};
window.submitPasscode = async () => {
  const code = (document.getElementById('inp-passcode')?.value || '').trim();
  prefs.passcode = code; savePrefs(); ui.passcodeModal = null;
  await syncFromCloud(false);
};
window.manualSync = async () => { const ok = await syncFromCloud(false); showToast(ok ? '✅ 已从云端同步最新数据！' : '当前为本地模式'); };
window.setActor = role => { prefs.actor = role; savePrefs(); showToast(`已切换当前手机身份为「${role}」`); render(); };
window.switchFamilySpace = async () => {
  const id = (document.getElementById('inp-family-id')?.value || 'home').trim() || 'home';
  const rawApi = (document.getElementById('inp-api-base')?.value || '').trim().replace(/\/+$/, '');
  prefs.familyId = id;
  prefs.apiBase = rawApi;
  savePrefs();
  cloudVersion = 0;
  const ok = await syncFromCloud(false);
  showToast(ok ? `🟢 已连接云端！家庭空间「${id}」同步成功` : '⚠️ 连接失败，请检查后端 Worker 网址和 D1 绑定(DB)');
};
window.copyPartnerSyncLink = async () => {
  const partner = prefs.actor === '妈妈' ? '爸爸' : '妈妈';
  const u = new URL(window.location.href);
  u.search = '';
  const api = getApiBase();
  if (api) u.searchParams.set('api', api);
  u.searchParams.set('family', prefs.familyId || 'home');
  u.searchParams.set('actor', partner);
  const link = u.toString();
  try {
    await navigator.clipboard.writeText(link);
    showToast(`📋 已复制给「${partner}」的一键同步链接，发微信点开即自动连通！`);
  } catch {
    prompt(`复制下方链接发给「${partner}」，打开即自动连通云端：`, link);
  }
};
window.setFamilyPasscodePrompt = async () => {
  const next = prompt('请输入新的家庭口令（留空则取消口令保护）：');
  if (next === null) return;
  const { data } = await apiFetch('/manage/passcode', { method: 'POST', body: { newPasscode: next } });
  if (data.ok) { prefs.passcode = next.trim(); savePrefs(); cloudHasPasscode = data.hasPasscode; showToast(data.hasPasscode ? '🔐 家庭口令已生效' : '已取消口令保护'); render(); }
  else showToast(data.error || '设置失败');
};
window.generateDeviceToken = async () => {
  if (!cloudMode) { showToast('部署到 Cloudflare 后即可生成 ESP32 设备 Token'); return; }
  const { data } = await apiFetch('/manage/device-token', { method: 'POST', body: { deviceName: '书桌ESP32球球屏' } });
  if (data.ok) { ui.generatedToken = data.token; showToast('🔑 ESP32 绑定 Token 已生成！'); render(); }
  else showToast(data.error || '生成失败');
};
window.celebrateBigMeal = () => {
  const d = getPetDerived();
  if (d.todaySet.size < d.activeHabits.length) { showToast(`今天还差 ${d.activeHabits.length - d.todaySet.size} 项打卡就能吃豪华大餐哦～`); return; }
  SoundEngine.fanfare(); triggerCelebration('feed', '咔嚓咔嚓～球球吃豪华大餐超开心！', '今日全部好习惯达成，你太棒了！');
};
window.setPetActivity = mode => {
  ui.petActivity = mode;
  if (mode === 'sleeping') {
    SoundEngine.sleep();
    showSpeech('晚安呀，呼噜呼噜做个瓜子美梦… 💤');
  } else if (mode === 'playing') {
    SoundEngine.dance();
    showSpeech('耶！滚彩色球球、跑小转轮，玩耍时间到！🎡');
  } else {
    SoundEngine.poke();
    showSpeech('我醒啦！元气满满准备打卡！☀️');
  }
  render();
};
window.enterCodexTrial = () => {
  const d = getPetDerived();
  if (!d.canTrialCodex) {
    SoundEngine.undo();
    showToast('🔒 需要今日饱食度和整洁度都打满 100%，才能开启全图鉴试穿体验哦！');
    return;
  }
  ui.codexTrialMode = true;
  SoundEngine.fanfare();
  showToast('✨ 已开启全图鉴试穿体验！随便换装试玩，点「回到正常状态」即可恢复～');
  render();
};
window.exitCodexTrial = e => {
  if (e && e.stopPropagation) e.stopPropagation();
  ui.codexTrialMode = false;
  ui.trialFormKey = null;
  ui.trialCompanionId = null;
  SoundEngine.poke();
  showToast('↩️ 已回到正常状态，真实打卡与图鉴进度完好无损！');
  render();
};
window.clickCompanion = id => {
  const d = getPetDerived();
  const c = COMPANION_POOL.find(x => x.id === id);
  if (!c) return;
  if (d.isTrial) {
    ui.trialCompanionId = ui.trialCompanionId === id ? null : id;
    SoundEngine.poke();
    showToast(ui.trialCompanionId ? `✨ 试玩小跟班：「${c.name}」（退出体验即可恢复正常）` : '已取消试玩小跟班');
    render();
    return;
  }
  if (!state.album.unlockedCompanions.includes(id)) { showToast('🔒 每天完成打卡扭 3D 盲盒，就能把它带回家啦！'); return; }
  equipCompanion(id);
};
window.equipCompanion = async id => {
  const next = state.album.equippedCompanion === id ? null : id;
  if (cloudMode) {
    const { data } = await apiFetch('/pet/action', { method: 'POST', body: { type: 'equipCompanion', companionId: next } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { state.album.equippedCompanion = next; }
  saveLocalFallback(); SoundEngine.poke();
  const c = COMPANION_POOL.find(x => x.id === id);
  showToast(next ? `⭐ ${c.name} 已成为首页 3D 小跟班！` : '已让小跟班先回去休息啦'); render();
};
window.clickForm = async key => {
  const d = getPetDerived(), f = FORM_TIERS.find(x => x.key === key); if (!f) return;
  if (d.isTrial) {
    ui.trialFormKey = ui.trialFormKey === key ? null : key;
    if (ui.trialFormKey && (ui.petActivity === 'sleeping' || ui.petActivity === 'playing')) ui.petActivity = 'normal';
    SoundEngine.poke();
    showToast(ui.trialFormKey ? `✨ 试穿预览：「${f.name}」（点「回到正常状态」随时恢复）` : '已取消试穿预览');
    render();
    return;
  }
  if (d.totalFormDays < f.days) { showToast(`🔒 累计 ${f.days} 天饱食 & 整洁双 100% 即可永久解锁「${f.name}」！`); return; }
  const next = state.album.equippedForm === key ? null : key;
  if (next && (ui.petActivity === 'sleeping' || ui.petActivity === 'playing')) ui.petActivity = 'normal';
  if (cloudMode) {
    const { data } = await apiFetch('/pet/action', { method: 'POST', body: { type: 'equipForm', formKey: next } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { state.album.equippedForm = next; }
  saveLocalFallback(); SoundEngine.poke();
  showToast(next ? `✨ 球球已换装为「${f.name}」！` : '已恢复球球平时形态'); render();
};
window.unequipForm = async e => {
  e.stopPropagation();
  const d = getPetDerived();
  if (d.isTrial && ui.trialFormKey) {
    ui.trialFormKey = null;
    SoundEngine.poke();
    render();
    return;
  }
  if (cloudMode) {
    const { data } = await apiFetch('/pet/action', { method: 'POST', body: { type: 'equipForm', formKey: null } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { state.album.equippedForm = null; }
  saveLocalFallback(); render();
};
window.openCalDetail = (type, key) => {
  const map = {}; let title = '';
  if (type === 'day') { title = fmtCNDate(key); state.checkins.filter(c => c.date === key).forEach(c => map[c.habitId] = (map[c.habitId] || 0) + 1); }
  else if (type === 'week') { const end = addDays(key, 6); title = fmtWeekRange(key); state.checkins.filter(c => c.date >= key && c.date <= end).forEach(c => map[c.habitId] = (map[c.habitId] || 0) + 1); }
  else { title = `${key.slice(0,4)}年${Number(key.slice(5,7))}月`; state.checkins.filter(c => c.date.startsWith(key)).forEach(c => map[c.habitId] = (map[c.habitId] || 0) + 1); }
  const items = Object.entries(map).sort((a,b) => b[1] - a[1]).map(([hid, count]) => { const h = state.habits.find(x => x.id === hid); return { emoji: h ? h.emoji : '⭐', name: h ? h.name : '历史项目', count }; });
  ui.calDetail = { type, title, items }; render();
};
window.saveSettings = async () => {
  const body = {
    satietyDecay: Number(document.getElementById('inp-sat-decay')?.value || 50),
    cleanDecay: Number(document.getElementById('inp-cln-decay')?.value || 50),
    gachaThreshold: Number(document.getElementById('inp-gacha-th')?.value || 3)
  };
  if (cloudMode) {
    const { data } = await apiFetch('/manage/settings', { method: 'POST', body });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { Object.assign(state.settings, body); }
  saveLocalFallback(); SoundEngine.checkin(); showToast('✅ 规则设置已同步保存！'); render();
};
window.toggleHabitActive = async id => {
  if (cloudMode) {
    const { data } = await apiFetch('/manage/habit', { method: 'POST', body: { op: 'toggle', id } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { const h = state.habits.find(x => x.id === id); if (h) h.active = !h.active; }
  saveLocalFallback(); render();
};
window.moveHabitCat = async id => {
  if (cloudMode) {
    const { data } = await apiFetch('/manage/habit', { method: 'POST', body: { op: 'moveCategory', id } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { const h = state.habits.find(x => x.id === id); if (h) h.category = h.category === 'bath' ? 'feed' : 'bath'; }
  saveLocalFallback(); showToast('✅ 已移动分类'); render();
};
window.toggleTaskActive = async id => {
  if (cloudMode) {
    const { data } = await apiFetch('/manage/task', { method: 'POST', body: { op: 'toggle', id } });
    if (data.ok) { state = data.state; cloudVersion = data.version; }
  } else { const t = state.weeklyTasks.find(x => x.id === id); if (t) t.active = !t.active; }
  saveLocalFallback(); render();
};
window.openEditModal = (kind, cat, id) => { ui.editModal = { kind, cat, item: id ? (kind==='habit'?state.habits:state.weeklyTasks).find(x=>x.id===id) : null }; render(); };
window.saveEditModal = async () => {
  const em = ui.editModal; if (!em) return;
  const name = (document.getElementById('ed-name')?.value || '').trim();
  const emoji = (document.getElementById('ed-emoji')?.value || '').trim() || '⭐';
  const num = Math.max(1, Math.min(100, Math.round(Number(document.getElementById('ed-num')?.value) || 5)));
  if (!name) { showToast('请填写名称'); return; }
  if (em.kind === 'habit') {
    const payload = { op: 'save', id: em.item?.id || null, name, emoji, perTaskAdd: num, category: em.cat };
    if (cloudMode) { const { data } = await apiFetch('/manage/habit', { method: 'POST', body: payload }); if (data.ok) { state = data.state; cloudVersion = data.version; } }
    else if (em.item) { em.item.name = name; em.item.emoji = emoji; em.item.perTaskAdd = num; }
    else state.habits.push({ id: `${em.cat}_${Date.now()}`, name, emoji, perTaskAdd: num, active: true, category: em.cat });
  } else {
    const payload = { op: 'save', id: em.item?.id || null, name, emoji, targetCount: num };
    if (cloudMode) { const { data } = await apiFetch('/manage/task', { method: 'POST', body: payload }); if (data.ok) { state = data.state; cloudVersion = data.version; } }
    else if (em.item) { em.item.name = name; em.item.emoji = emoji; em.item.targetCount = num; }
    else state.weeklyTasks.push({ id: `wk_${Date.now()}`, name, emoji, targetCount: num, active: true });
  }
  ui.editModal = null; saveLocalFallback(); SoundEngine.checkin(); showToast('✅ 保存并同步成功'); render();
};
window.exportBackupJSON = () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `打卡喂球球_备份_${state.currentDate}.json`; a.click(); showToast('💾 备份已导出');
};
window.importBackupJSON = async e => {
  const file = e.target.files?.[0]; if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.habits)) { showToast('备份文件格式不对'); return; }
    if (cloudMode) {
      const { data } = await apiFetch('/manage/import', { method: 'POST', body: { state: parsed } });
      if (data.ok) { state = data.state; cloudVersion = data.version; }
    } else { state = parsed; }
    saveLocalFallback(); showToast('✅ 备份已恢复并同步全家！'); render();
  } catch { showToast('导入失败，请检查 JSON 文件'); }
};

// 初始化：拉取云端最新数据 + 开启 5 秒双人实时同步心跳
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pollCloudVersion(); });
setInterval(pollCloudVersion, 5000);
setInterval(() => { const el = document.getElementById('desk-clock-time'); if (el) el.textContent = new Date().toTimeString().slice(0, 5); }, 10000);

render();
syncFromCloud(false);
