/**
 * 打卡喂球球 · 独立云同步后端 Worker（零命令行，直接粘贴到 Cloudflare 网页编辑器！）
 * 使用方法：
 *  1. Cloudflare 控制台 → Workers & Pages → Create → Start with Hello World! → 起名 qiuqiu-api → Deploy
 *  2. 点 Edit code → 全选清空 → 粘贴本文件全部内容 → 点右上角 Deploy
 *  3. 点 Settings → Bindings → Add → 选 D1 database → 变量名填 DB → 选 qiuqiu-db → Save
 *  4. 浏览器打开 https://qiuqiu-api.你的子域.workers.dev/ 看到 dbBound: true 即大功告成！
 */

/**
 * 打卡喂球球 · 核心领域引擎（前后端同构共享模块）
 * 100% 单源真理：Cloudflare Workers 后端、前端本地演示、单元测试共享同一套规则。
 */

const DEFAULT_FEED_HABITS = [
  { id: 'feed_1',  name: '开合跳 50个', emoji: '🤸', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_2',  name: '交叉跳 50个', emoji: '🦘', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_3',  name: '转身跳 50个', emoji: '🔄', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_4',  name: '小飞机 2分钟', emoji: '✈️', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_5',  name: '平板支撑 30秒', emoji: '🧘', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_6',  name: '旋转椅 左20 右20', emoji: '💺', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_7',  name: '前滚翻 30个（最多两组，每组15个）', emoji: '🌀', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_8',  name: '扔沙包 10分钟', emoji: '🥏', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_9',  name: '全身按摩 10分钟', emoji: '💆', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_10', name: '跳绳 100个', emoji: '🪢', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_11', name: '阅读20分钟', emoji: '📖', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_12', name: '趴地推球300个', emoji: '🏐', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_13', name: '仰卧起坐30个（每组10个）', emoji: '💪', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_14', name: '运动30分钟', emoji: '🏃', perTaskAdd: 5, active: false, category: 'feed' }, // 按要求默认停用
  { id: 'feed_15', name: '小牛耕田3-5分钟', emoji: '🐮', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_17', name: '大象鼻子转', emoji: '🐘', perTaskAdd: 5, active: true, category: 'feed' },
  { id: 'feed_18', name: '侧滚翻5分钟', emoji: '🌀', perTaskAdd: 5, active: true, category: 'feed' }
];

const DEFAULT_BATH_HABITS = [
  { id: 'bath_tidy',   name: '整理玩具', emoji: '🧸', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_brush',  name: '晚8点主动刷牙', emoji: '🪥', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_hang',   name: '进门衣物挂好', emoji: '🧥', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_read',   name: '识字阅读', emoji: '📖', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_listen', name: '听音练习', emoji: '🎧', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_sleep',  name: '早睡早起', emoji: '🌙', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_bag',    name: '自己整理书包', emoji: '🎒', perTaskAdd: 10, active: true, category: 'bath' },
  { id: 'bath_chores', name: '帮忙做家务', emoji: '🧹', perTaskAdd: 10, active: true, category: 'bath' } // 按要求移入清洁项
];

const DEFAULT_WEEKLY_TASKS = [
  { id: 'wk_1', name: '整理自己的小书桌', emoji: '🗂️', targetCount: 3, active: true },
  { id: 'wk_2', name: '户外阳光运动/骑行', emoji: '🚲', targetCount: 3, active: true },
  { id: 'wk_3', name: '绘本朗读分享给家人', emoji: '📚', targetCount: 3, active: true }
];

const BASE_LEVELS = {
  starved:  { name: '球球饿瘪了', hint: '球球饿得瘪瘪的，趴着一动不动，快去打卡喂它吧！', emoji: '😭' },
  listless: { name: '球球没吃饱', hint: '球球蔫蔫的，情绪有点低落，再喂点好吃的吧～', emoji: '🥺' },
  normal:   { name: '球球还不错', hint: '球球精神还不错，继续加油把它喂得饱饱的！', emoji: '🙂' },
  radiant:  { name: '球球很满足', hint: '球球吃得饱饱的，荣光焕发，超满足！', emoji: '🌟' }
};

const FORM_TIERS = [
  { days: 1,   key: 'teacher',       name: '仓鼠老师',       emoji: '🎓', orig: true,  quote: '同学们好！今天的好习惯都打卡了吗？' },
  { days: 2,   key: 'engineer',      name: '仓鼠工程师',     emoji: '🔧', orig: true,  quote: '叮叮当当，正在建造超棒的成长城堡！' },
  { days: 3,   key: 'scientist',     name: '仓鼠科学家',     emoji: '🔬', orig: true,  quote: '实验证明：每天坚持打卡会变超级聪明！' },
  { days: 4,   key: 'chef',          name: '仓鼠大厨',       emoji: '👨‍🍳', orig: false, quote: '香喷喷的瓜子大餐出锅啦，你真棒！' },
  { days: 5,   key: 'doctor',        name: '仓鼠医生',       emoji: '🩺', orig: true,  quote: '听听心跳～早睡刷牙的宝宝身体最健康！' },
  { days: 6,   key: 'firefighter',   name: '仓鼠消防员',     emoji: '🚒', orig: false, quote: '勇敢小卫士出动，懒惰小怪兽快跑开！' },
  { days: 7,   key: 'police',        name: '仓鼠警察',       emoji: '👮', orig: true,  quote: '累计7天满格！授予你「自律小标兵」勋章！' },
  { days: 8,   key: 'rockstar',      name: '仓鼠摇滚明星',   emoji: '🎸', orig: false, quote: '耶！为你弹一首超级热血的加油歌！' },
  { days: 9,   key: 'wizard',        name: '仓鼠魔法师',     emoji: '🧙‍♂️', orig: false, quote: '哔哩哔哩变！把你的坚持变成闪亮魔法！' },
  { days: 10,  key: 'pilot',         name: '仓鼠飞行员',     emoji: '🧑‍✈️', orig: true,  quote: '系好安全带，我们一起冲上云霄！' },
  { days: 11,  key: 'painter',       name: '仓鼠小画家',     emoji: '🎨', orig: false, quote: '用五颜六色的画笔，画下你精彩的成长！' },
  { days: 12,  key: 'pirate',        name: '仓鼠海盗船长',   emoji: '🏴‍☠️', orig: false, quote: '扬帆起航！去寻找自律岛上的宝藏！' },
  { days: 13,  key: 'musician',      name: '仓鼠音乐指挥家', emoji: '🎵', orig: false, quote: '一二三走！奏响属于你的胜利交响乐！' },
  { days: 14,  key: 'ninja',         name: '仓鼠小忍者',     emoji: '🥷', orig: false, quote: '刷刷刷！累计14天，身手敏捷如风！' },
  { days: 15,  key: 'astronaut',     name: '仓鼠宇航员',     emoji: '🧑‍🚀', orig: true,  quote: '呼唤地球！我们在月球上插下了打卡旗！' },
  { days: 16,  key: 'detective',     name: '仓鼠大侦探',     emoji: '🕵️', orig: false, quote: '真相只有一个：你是最棒的打卡小冠军！' },
  { days: 18,  key: 'tamer',         name: '仓鼠驯兽师',     emoji: '🦁', orig: false, quote: '欢迎来到球球马戏团，大家一起欢呼吧！' },
  { days: 20,  key: 'architect',     name: '仓鼠建筑师',     emoji: '🏗️', orig: false, quote: '蓝图画好啦，每天一砖一瓦建高楼！' },
  { days: 21,  key: 'soccer',        name: '仓鼠足球冠军',   emoji: '⚽', orig: false, quote: '21天习惯养成！一脚射门——世界波！' },
  { days: 23,  key: 'dentist',       name: '仓鼠小牙医',     emoji: '🦷', orig: false, quote: '张嘴啊——每颗小白牙都亮晶晶的！' },
  { days: 25,  key: 'knight',        name: '仓鼠骑士',       emoji: '🏰', orig: false, quote: '守护好习惯王国，勇气与荣誉同在！' },
  { days: 28,  key: 'astronomer',    name: '仓鼠天文学家',   emoji: '🔭', orig: false, quote: '透过望远镜，看到了一颗叫你的亮星！' },
  { days: 30,  key: 'ultraman',      name: '仓鼠奥特曼',     emoji: '🦸', orig: true,  quote: '相信光！累计30天，发射超级成长光线！' },
  { days: 32,  key: 'photographer',  name: '仓鼠摄影师',     emoji: '📸', orig: false, quote: '咔嚓！把今天努力闪闪发光的你拍下来！' },
  { days: 35,  key: 'trex',          name: '仓鼠霸王龙',     emoji: '🦖', orig: false, quote: '嗷呜～！穿着恐龙睡衣的球球超霸气！' },
  { days: 40,  key: 'diver',         name: '仓鼠深海潜水王', emoji: '🧜', orig: false, quote: '咕噜咕噜，一起探索神秘珊瑚海底吧！' },
  { days: 45,  key: 'farmer',        name: '仓鼠园艺农场主', emoji: '🌾', orig: false, quote: '细心浇水，好习惯的向日葵开大花啦！' },
  { days: 50,  key: 'mecha',         name: '仓鼠机甲战士',   emoji: '🤖', orig: true,  quote: '核心充能 100%！50天钢铁意志已觉醒！' },
  { days: 55,  key: 'kungfu',        name: '仓鼠功夫大师',   emoji: '🥋', orig: false, quote: '嘿哈！运动打卡练就一身绝世武功！' },
  { days: 60,  key: 'king',          name: '仓鼠国王',       emoji: '👑', orig: false, quote: '加冕时刻！你就是最厉害的好习惯国王！' },
  { days: 65,  key: 'conductor',     name: '仓鼠列车长',     emoji: '🚂', orig: false, quote: '呜——成长特快列车发车，全速前进！' },
  { days: 70,  key: 'captain',       name: '仓鼠航海舰长',   emoji: '⛵', orig: false, quote: '累计70天乘风破浪！远航梦想星海！' },
  { days: 80,  key: 'unicorn',       name: '仓鼠彩虹独角兽', emoji: '🦄', orig: false, quote: '踏着七彩祥云，把好运都送给你！' },
  { days: 90,  key: 'star_guardian', name: '仓鼠星际守护神', emoji: '🌌', orig: false, quote: '星辰大海都在为你闪耀，离百日一步之遥！' },
  { days: 100, key: 'dragon',        name: '仓鼠喷火翼龙',   emoji: '🐉', orig: true,  quote: '百日传奇达成！召唤远古神龙与你共舞！' },
  { days: 120, key: 'archaeologist', name: '仓鼠考古学家',   emoji: '🏛️', orig: false, quote: '超越百日！挖出了传说级的自律恐龙化石！' }
];

const COMPANION_POOL = [
  { id: 'c_fox',       name: '橘子小狐狸',   series: '森林小队', rarity: 'R',   quote: '尾巴蓬蓬松，最爱和你一起阅读！' },
  { id: 'c_bunny',     name: '棉花糖小兔',   series: '森林小队', rarity: 'N',   quote: '蹦蹦跳跳，开合跳我也能做50个！' },
  { id: 'c_bear',      name: '蜂蜜小熊',     series: '森林小队', rarity: 'N',   quote: '抱抱你～按时睡觉会长高高哦！' },
  { id: 'c_raccoon',   name: '干脆面浣熊',   series: '森林小队', rarity: 'R',   quote: '洗手洗脸洗玩具，我是清洁小达人！' },
  { id: 'c_squirrel',  name: '栗子小松鼠',   series: '森林小队', rarity: 'N',   quote: '帮球球藏了好多脆脆的小坚果！' },
  { id: 'c_hedgehog',  name: '刺球小刺猬',   series: '森林小队', rarity: 'SR',  quote: '滚成一个圆球球，前滚翻冠军就是我！' },
  { id: 'c_penguin',   name: '摇摆小企鹅',   series: '海洋奇遇', rarity: 'N',   quote: '摇摇晃晃，走起路来超有节奏感！' },
  { id: 'c_whale',     name: '喷水小蓝鲸',   series: '海洋奇遇', rarity: 'SR',  quote: '噗——喷出一道彩虹水柱给你洗澡！' },
  { id: 'c_seal',      name: '拍手小海豹',   series: '海洋奇遇', rarity: 'R',   quote: '啪啪啪！为你今天的打卡热烈鼓掌！' },
  { id: 'c_octopus',   name: '章鱼小丸子',   series: '海洋奇遇', rarity: 'R',   quote: '八只触手一起收拾玩具，一秒搞定！' },
  { id: 'c_turtle',    name: '慢慢小海龟',   series: '海洋奇遇', rarity: 'N',   quote: '每天进步一点点，坚持就能赢！' },
  { id: 'c_dolphin',   name: '彩虹小海豚',   series: '海洋奇遇', rarity: 'SSR', quote: '跃出浪花，带你听见大海的旋律！' },
  { id: 'c_sauropod',  name: '长颈雷龙宝宝', series: '恐龙时代', rarity: 'R',   quote: '脖子伸得高高，帮你把衣服挂整齐！' },
  { id: 'c_trex',      name: '迷你霸王龙',   series: '恐龙时代', rarity: 'SR',  quote: '小短手也能做平板支撑，超厉害！' },
  { id: 'c_egg',       name: '破壳小翼龙',   series: '恐龙时代', rarity: 'N',   quote: '咔嚓破壳！第一眼就看见爱打卡的你！' },
  { id: 'c_croc',      name: '刷牙小鳄鱼',   series: '恐龙时代', rarity: 'R',   quote: '晚8点张大嘴，把每颗牙齿刷得亮晶晶！' },
  { id: 'c_qinglong',  name: '祥云小青龙',   series: '恐龙时代', rarity: 'SSR', quote: '腾云驾雾来给你送上成长双倍祝福！' },
  { id: 'c_fire',      name: '火山喷火龙',   series: '恐龙时代', rarity: 'SSR', quote: '燃起来吧！运动能量爆棚的一天！' },
  { id: 'c_cat',       name: '草莓布丁猫',   series: '甜品精灵', rarity: 'R',   quote: '喵呜～软绵绵的，最喜欢早睡的乖宝宝！' },
  { id: 'c_dog',       name: '糯米团子狗',   series: '甜品精灵', rarity: 'N',   quote: '汪汪！扔沙包的游戏算我一个！' },
  { id: 'c_duck',      name: '牛角包小鸭',   series: '甜品精灵', rarity: 'N',   quote: '嘎嘎嘎，听音练习我听得最认真啦！' },
  { id: 'c_sheep',     name: '纸杯蛋糕羊',   series: '甜品精灵', rarity: 'R',   quote: '数一数软绵绵的小羊，马上香甜入梦！' },
  { id: 'c_frog',      name: '西瓜小青蛙',   series: '甜品精灵', rarity: 'N',   quote: '呱呱！跳绳100个简直小菜一碟！' },
  { id: 'c_capy',      name: '焦糖卡皮巴拉', series: '甜品精灵', rarity: 'SR',  quote: '淡定泡温泉，情绪最稳定的小跟班！' },
  { id: 'c_unicorn',   name: '星光独角兽',   series: '魔法宇宙', rarity: 'SSR', quote: '闪耀彩虹魔法，祝你每天开开心心！' },
  { id: 'c_alien',     name: '像素外星仔',   series: '魔法宇宙', rarity: 'SR',  quote: '哔哔啵啵～地球小朋友的打卡能量太强啦！' },
  { id: 'c_shiba',     name: '飞碟小柴犬',   series: '魔法宇宙', rarity: 'SR',  quote: '坐着飞碟来接你去书本的宇宙探险！' },
  { id: 'c_jelly',     name: '流星小水母',   series: '魔法宇宙', rarity: 'R',   quote: '漂浮在银河里，散发温柔的蓝光！' },
  { id: 'c_owl',       name: '月亮猫头鹰',   series: '魔法宇宙', rarity: 'R',   quote: '咕咕～识字小博士，知识又增加了！' },
  { id: 'c_phoenix',   name: '彗星小凤凰',   series: '魔法宇宙', rarity: 'SSR', quote: '浴火翱翔！你是永不放弃的小英雄！' },
  { id: 'c_panda',     name: '功夫大熊猫',   series: '运动健将', rarity: 'SR',  quote: '嘿哈！跟我一起做仰卧起坐练出腹肌！' },
  { id: 'c_roo',       name: '拳击小袋鼠',   series: '运动健将', rarity: 'R',   quote: '交叉跳、转身跳，弹跳力满分！' },
  { id: 'c_monkey',    name: '杂技小猴子',   series: '运动健将', rarity: 'N',   quote: '侧滚翻、大象转，平衡感超棒！' },
  { id: 'c_cheetah',   name: '闪电小猎豹',   series: '运动健将', rarity: 'SR',  quote: '嗖一下冲过终点，冲冲冲！' },
  { id: 'c_koala',     name: '滑板小考拉',   series: '运动健将', rarity: 'R',   quote: '别看我爱抱树，做完运动超酷的！' },
  { id: 'c_tiger',     name: '跳绳小老虎',   series: '运动健将', rarity: 'SR',  quote: '虎虎生威！今天也要元气满满哦！' },
  { id: 'c_reindeer',  name: '围巾小驯鹿',   series: '童话萌宠', rarity: 'R',   quote: '叮叮当～拉着礼物雪橇来看你打卡啦！' },
  { id: 'c_swan',      name: '皇冠白天鹅',   series: '童话萌宠', rarity: 'SR',  quote: '优雅又自律，今天也要干干净净哦！' },
  { id: 'c_glider',    name: '飞行蜜袋鼯',   series: '童话萌宠', rarity: 'R',   quote: '张开小翅膀，陪你做2分钟小飞机！' },
  { id: 'c_peacock',   name: '彩虹小孔雀',   series: '童话萌宠', rarity: 'SR',  quote: '打卡全完成时，我就为你开屏庆祝！' },
  { id: 'c_alpaca',    name: '云朵小羊驼',   series: '童话萌宠', rarity: 'N',   quote: '软乎乎像棉花云，摸摸我超解压！' },
  { id: 'c_giraffe',   name: '长颈鹿宝宝',   series: '童话萌宠', rarity: 'N',   quote: '早睡早起多运动，长得和我一样高！' },
  { id: 'c_liondance', name: '醒狮小萌虎',   series: '国风瑞兽', rarity: 'SSR', quote: '咚咚锵！舞起小狮子为你加油喝彩！' },
  { id: 'c_redpanda',  name: '竹叶小熊猫',   series: '国风瑞兽', rarity: 'R',   quote: '头顶一片小竹叶，陪你开心每一天！' },
  { id: 'c_ninefox',   name: '九尾小雪狐',   series: '国风瑞兽', rarity: 'SSR', quote: '九条发光小尾巴，守护你的好习惯！' },
  { id: 'c_xuanwu',    name: '玄武小灵龟',   series: '国风瑞兽', rarity: 'SR',  quote: '金甲护体，稳扎稳打日积月累！' },
  { id: 'c_jaderabbit',name: '月宫小玉兔',   series: '国风瑞兽', rarity: 'SR',  quote: '在月亮上为你捣出甜甜的成长仙丹！' },
  { id: 'c_koidragon', name: '锦鲤小龙娃',   series: '国风瑞兽', rarity: 'SSR', quote: '好运锦鲤来报到，天天进步超顺利！' }
];

const GIFT_TIERS = [
  { days: 1,   name: '爱心',       emoji: '❤️', orig: true },
  { days: 2,   name: '瓜子',       emoji: '🌰', orig: true },
  { days: 3,   name: '坚果',       emoji: '🥜', orig: true },
  { days: 4,   name: '纸杯蛋糕',   emoji: '🧁', orig: false },
  { days: 5,   name: '棒棒糖',     emoji: '🍭', orig: true },
  { days: 6,   name: '彩虹气球',   emoji: '🎈', orig: false },
  { days: 7,   name: '草莓',       emoji: '🍓', orig: true },
  { days: 8,   name: '草莓圣代',   emoji: '🍦', orig: false },
  { days: 9,   name: '纸鸢风筝',   emoji: '🪁', orig: false },
  { days: 10,  name: '金蛋',       emoji: '🥚', orig: true },
  { days: 12,  name: '天文望远镜', emoji: '🔭', orig: false },
  { days: 14,  name: '迷你吉他',   emoji: '🎸', orig: false },
  { days: 15,  name: '钻石',       emoji: '💎', orig: true },
  { days: 20,  name: '黄金奖杯',   emoji: '🏆', orig: false },
  { days: 25,  name: '魔法城堡',   emoji: '🏰', orig: false },
  { days: 30,  name: '汽车',       emoji: '🚗', orig: true },
  { days: 40,  name: '宇宙飞碟',   emoji: '🛸', orig: false },
  { days: 50,  name: '飞机',       emoji: '✈️', orig: true },
  { days: 60,  name: '旋转木马',   emoji: '🎠', orig: false },
  { days: 70,  name: '黄金帆船',   emoji: '⛵', orig: false },
  { days: 80,  name: '彩虹水晶球', emoji: '🔮', orig: false },
  { days: 90,  name: '迷你土星灯', emoji: '🪐', orig: false },
  { days: 100, name: '火箭',       emoji: '🚀', orig: true },
  { days: 120, name: '传奇皇冠',   emoji: '👑', orig: false }
];

// 26 枚成就徽章（包含 5 枚「成长等级」+ 8 枚「周打卡/周任务」+ 13 枚「习惯与互动」）
const ACHIEVEMENTS = [
  // 日常习惯 & 互动
  { id: 'ach_first',     name: '初次相遇',       emoji: '🌱', group: '习惯', desc: '完成人生第一次打卡' },
  { id: 'ach_sport5',    name: '活力运动王',     emoji: '🏃', group: '习惯', desc: '单日完成 5 项喂食运动打卡' },
  { id: 'ach_fullfeed',  name: '大胃王盛宴',     emoji: '🍽️', group: '习惯', desc: '单日饱食度达到 100%' },
  { id: 'ach_fullbath',  name: '泡泡浴大师',     emoji: '🫧', group: '习惯', desc: '单日整洁度达到 100%' },
  { id: 'ach_double',    name: '双满奇迹',       emoji: '✨', group: '习惯', desc: '首次达成饱食 100% + 整洁 100%' },
  { id: 'ach_tidy3',     name: '自律小管家',     emoji: '🎒', group: '习惯', desc: '同日完成整理玩具+挂衣物+整理书包' },
  { id: 'ach_chores3',   name: '家务小帮手',     emoji: '🧹', group: '习惯', desc: '帮忙做家务累计打卡达到 3 次' },
  { id: 'ach_brush3',    name: '闪亮小白牙',     emoji: '🦷', group: '习惯', desc: '晚8点主动刷牙累计 3 次' },
  { id: 'ach_read5',     name: '小小书虫',       emoji: '📚', group: '习惯', desc: '阅读或识字类打卡累计 5 次' },
  { id: 'ach_poke10',    name: '最佳玩伴',       emoji: '💖', group: '互动', desc: '和球球互动玩耍达到 10 次' },
  { id: 'ach_streak7',   name: '七日达标',       emoji: '🔥', group: '累计', desc: '累计 7 天达成荣光焕发+整洁' },
  { id: 'ach_total50',   name: '半百小达人',     emoji: '💯', group: '累计', desc: '历史累计打卡达到 50 项次' },
  { id: 'ach_total200',  name: '双百传说',       emoji: '🌈', group: '累计', desc: '历史累计打卡达到 200 项次' },
  // 成长等级专属成就（新增！）
  { id: 'ach_lv5',       name: '成长新芽',       emoji: '🌿', group: '成长', desc: '球球成长度达到 LV.5（累计 400 成长值）' },
  { id: 'ach_lv10',      name: '茁壮成长',       emoji: '🪴', group: '成长', desc: '球球成长度达到 LV.10（累计 900 成长值）' },
  { id: 'ach_lv25',      name: '参天大树',       emoji: '🌳', group: '成长', desc: '球球成长度达到 LV.25（累计 2400 成长值）' },
  { id: 'ach_lv50',      name: '超级巨星',       emoji: '🌠', group: '成长', desc: '球球成长度达到 LV.50（累计 4900 成长值）' },
  { id: 'ach_lv100',     name: '满级传奇',       emoji: '💎', group: '成长', desc: '球球成长度达到 LV.100 满级！' },
  // 周打卡 & 周任务专属成就
  { id: 'ach_wk_total3',   name: '周任务起步',     emoji: '🎯', group: '周打卡', desc: '周任务累计打卡达到 3 次' },
  { id: 'ach_wk_total10',  name: '周任务小能手',   emoji: '🏅', group: '周打卡', desc: '周任务累计打卡达到 10 次' },
  { id: 'ach_wk_total30',  name: '周任务大传奇',   emoji: '👑', group: '周打卡', desc: '周任务累计打卡达到 30 次' },
  { id: 'ach_wk_one_done', name: '首个满格周任务', emoji: '✅', group: '周打卡', desc: '任意 1 项周任务达成目标次数' },
  { id: 'ach_wk_sweep1',   name: '单周大满贯',     emoji: '🏆', group: '周打卡', desc: '单周内所有周任务全部达成' },
  { id: 'ach_wk_weeks2',   name: '双周坚持王',     emoji: '📅', group: '周打卡', desc: '累计 2 周有周任务达成满格' },
  { id: 'ach_wk_weeks4',   name: '四周习惯养成',   emoji: '🗓️', group: '周打卡', desc: '累计 4 周有周任务达成满格' },
  { id: 'ach_wk_daily5',   name: '本周习惯全勤星', emoji: '⭐', group: '周打卡', desc: '本周有 ≥5 项日打卡达到 3 次满格' }
];

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function fmtDate(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function getBeijingDateStr(nowMs = Date.now()) {
  // 统一采用北京时间 UTC+8，避免 Cloudflare 边缘节点 UTC 跨天偏差
  const d = new Date(nowMs + 8 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function addDays(dateStr, delta) {
  const [y, m, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day + delta));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function getMonday(dateStr) {
  const [y, m, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1, day));
  const w = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() + (w === 0 ? -6 : 1 - w));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}
function round2(n) { return Math.round(n * 100) / 100; }

/**
 * 构建默认初始状态：
 * - 孩子前两天 (y2, y1) 所有活跃的 24 项打卡均已完成
 * - 停用「运动30分钟」，「帮忙做家务」归入清洁项
 * - 周任务默认完成 2/3 次，日打卡本周前两天自然累计 2/3 次
 * - 今日默认饱食度 = 50%、整洁度 = 50%
 * - 前天 24*5=120 + 昨天(+50%加速) 24*7.5=180 = 300 成长值（LV.4, 0/100）
 */
function createInitialState(todayStr = getBeijingDateStr()) {
  const y1 = addDays(todayStr, -1);
  const y2 = addDays(todayStr, -2);
  const allHabits = [...DEFAULT_FEED_HABITS, ...DEFAULT_BATH_HABITS].map(x => ({ ...x }));
  const activeHabits = allHabits.filter(h => h.active);
  const checkins = [];
  for (const dt of [y2, y1]) {
    for (const h of activeHabits) checkins.push({ date: dt, habitId: h.id });
  }
  const thisMon = getMonday(todayStr);

  return {
    currentDate: todayStr,
    habits: allHabits,
    weeklyTasks: DEFAULT_WEEKLY_TASKS.map(x => ({ ...x })),
    checkins,
    weeklyProgress: { [thisMon]: { wk_1: 2, wk_2: 2, wk_3: 2 } },
    satiety: {
      value: 50, date: todayStr,
      history: { [y2]: { max: 100, end: 100 }, [y1]: { max: 100, end: 100 }, [todayStr]: { max: 50, end: 50 } }
    },
    clean: {
      value: 50, date: todayStr,
      history: { [y2]: { max: 100, end: 100 }, [y1]: { max: 100, end: 100 }, [todayStr]: { max: 50, end: 50 } }
    },
    growth: {
      total: 300, date: todayStr, dayPoints: 0,
      history: { [y2]: 120, [y1]: 180, [todayStr]: 0 }
    },
    album: {
      totalGiftDays: 2,
      totalFormDays: 2,
      giftGivenDate: null,
      unlockedCompanions: ['c_bunny', 'c_fox'],
      equippedCompanion: 'c_bunny',
      equippedForm: null,
      gachaDrawsByDate: {},
      bonusDrawsByDate: {},
      unlockedAchievements: ['ach_first', 'ach_sport5', 'ach_fullfeed', 'ach_fullbath', 'ach_double', 'ach_tidy3', 'ach_wk_total3'],
      pokeCount: 0
    },
    settings: { satietyDecay: 50, cleanDecay: 50, gachaThreshold: 3, soundOn: true }
  };
}

function settleAll(state, targetDate) {
  if (!targetDate) return state;
  if (targetDate > state.currentDate) state.currentDate = targetDate;
  const settleMeter = (meter, decay) => {
    if (meter.date >= targetDate) return;
    let cur = meter.date, val = meter.value;
    const h = meter.history[cur];
    meter.history[cur] = h ? { max: Math.max(h.max, val), end: val } : { max: val, end: val };
    while (addDays(cur, 1) < targetDate) {
      cur = addDays(cur, 1);
      val = Math.max(0, val - decay);
      meter.history[cur] = { max: val, end: val };
    }
    val = Math.max(0, val - decay);
    meter.value = val;
    meter.date = targetDate;
    meter.history[targetDate] = { max: val, end: val };
  };
  settleMeter(state.satiety, state.settings.satietyDecay);
  settleMeter(state.clean, state.settings.cleanDecay);

  if (state.growth.date < targetDate) {
    let cur = state.growth.date;
    if (state.growth.history[cur] == null) state.growth.history[cur] = state.growth.dayPoints;
    while (addDays(cur, 1) < targetDate) {
      cur = addDays(cur, 1);
      state.growth.history[cur] = 0;
    }
    state.growth.date = targetDate;
    state.growth.dayPoints = 0;
    state.growth.history[targetDate] = 0;
  }
  return state;
}

/**
 * 次日成长速度加成规则：
 * - 前一天饱食度 & 整洁度均达到 100% -> +50% (每项 +7.5)
 * - 前一天饱食度 & 整洁度均达到 >=75% -> +25% (每项 +6.25)
 * - 否则（断了或未达双75%） -> 回归正常速度 +0% (每项 +5)
 */
function getYesterdayBoost(state, today = state.currentDate) {
  const y = addDays(today, -1);
  const hs = state.satiety.history[y];
  const hc = state.clean.history[y];
  if (!hs || !hc) return 0;
  if (hs.max >= 100 && hc.max >= 100) return 50;
  if (hs.max >= 75 && hc.max >= 75) return 25;
  return 0;
}

function getPointsPerCheckin(state, today = state.currentDate) {
  const boost = getYesterdayBoost(state, today);
  return round2(5 * (1 + boost / 100));
}

function countCumulativeDays(state, predSat, predClean) {
  const dates = new Set([...Object.keys(state.satiety.history || {}), ...Object.keys(state.clean.history || {})]);
  let count = 0;
  for (const dt of dates) {
    const hs = state.satiety.history[dt];
    const hc = state.clean.history[dt];
    if (hs && hc && predSat(hs) && predClean(hc)) count++;
  }
  return count;
}

function getGrowthLevel(total) {
  return Math.min(100, Math.floor(Math.max(0, total) / 100) + 1);
}

function evaluateAchievements(state) {
  const unlocked = new Set(state.album.unlockedAchievements || []);
  const newly = [];
  const add = id => {
    if (!unlocked.has(id)) {
      unlocked.add(id);
      const a = ACHIEVEMENTS.find(x => x.id === id);
      if (a) newly.push(a);
    }
  };

  const today = state.currentDate;
  const todayIds = new Set(state.checkins.filter(c => c.date === today).map(c => c.habitId));
  const feedToday = [...todayIds].filter(id => state.habits.find(h => h.id === id && h.category === 'feed')).length;
  const totalGiftDays = Math.max(state.album.totalGiftDays || 0, countCumulativeDays(state, x => x.max >= 75, x => x.max >= 70));
  const lv = getGrowthLevel(state.growth.total);

  // 习惯 & 互动
  if (state.checkins.length >= 1) add('ach_first');
  if (feedToday >= 5) add('ach_sport5');
  if (state.satiety.value >= 100) add('ach_fullfeed');
  if (state.clean.value >= 100) add('ach_fullbath');
  if (state.satiety.value >= 100 && state.clean.value >= 100) add('ach_double');
  if (todayIds.has('bath_tidy') && todayIds.has('bath_hang') && todayIds.has('bath_bag')) add('ach_tidy3');
  if (state.checkins.filter(c => c.habitId === 'bath_chores').length >= 3) add('ach_chores3');
  if (state.checkins.filter(c => c.habitId === 'bath_brush').length >= 3) add('ach_brush3');
  if (state.checkins.filter(c => c.habitId === 'feed_11' || c.habitId === 'bath_read').length >= 5) add('ach_read5');
  if ((state.album.pokeCount || 0) >= 10) add('ach_poke10');
  if (totalGiftDays >= 7) add('ach_streak7');
  if (state.checkins.length >= 50) add('ach_total50');
  if (state.checkins.length >= 200) add('ach_total200');

  // 成长等级里程碑
  if (lv >= 5) add('ach_lv5');
  if (lv >= 10) add('ach_lv10');
  if (lv >= 25) add('ach_lv25');
  if (lv >= 50) add('ach_lv50');
  if (lv >= 100) add('ach_lv100');

  // 周打卡 & 周任务累计
  let totalWeeklySteps = 0, completedWeeksCount = 0;
  for (const [, obj] of Object.entries(state.weeklyProgress || {})) {
    let wkHasDone = false;
    for (const [tid, cnt] of Object.entries(obj || {})) {
      totalWeeklySteps += (cnt || 0);
      const tObj = state.weeklyTasks.find(t => t.id === tid);
      if (tObj && (cnt || 0) >= tObj.targetCount) wkHasDone = true;
    }
    if (wkHasDone) completedWeeksCount++;
  }
  if (totalWeeklySteps >= 3) add('ach_wk_total3');
  if (totalWeeklySteps >= 10) add('ach_wk_total10');
  if (totalWeeklySteps >= 30) add('ach_wk_total30');

  const mon = getMonday(today);
  const wp = state.weeklyProgress[mon] || {};
  const activeWk = state.weeklyTasks.filter(t => t.active);
  if (activeWk.some(t => (wp[t.id] || 0) >= t.targetCount)) add('ach_wk_one_done');
  if (activeWk.length > 0 && activeWk.every(t => (wp[t.id] || 0) >= t.targetCount)) add('ach_wk_sweep1');
  if (completedWeeksCount >= 2) add('ach_wk_weeks2');
  if (completedWeeksCount >= 4) add('ach_wk_weeks4');

  const sun = addDays(mon, 6), wkDaily = {};
  for (const c of state.checkins) if (c.date >= mon && c.date <= sun) wkDaily[c.habitId] = (wkDaily[c.habitId] || 0) + 1;
  if (Object.values(wkDaily).filter(cnt => cnt >= 3).length >= 5) add('ach_wk_daily5');

  state.album.unlockedAchievements = [...unlocked];
  return newly;
}

function applyToggleCheckin(state, habitId, today = state.currentDate) {
  settleAll(state, today);
  const habit = state.habits.find(h => h.id === habitId);
  if (!habit) return { ok: false, error: '未找到该打卡项' };

  const idx = state.checkins.findIndex(c => c.date === today && c.habitId === habitId);
  const isBath = habit.category === 'bath';
  const addVal = Math.max(1, Math.min(100, Math.round(habit.perTaskAdd || (isBath ? 10 : 5))));
  const pts = getPointsPerCheckin(state, today);

  if (idx >= 0) {
    state.checkins.splice(idx, 1);
    const meter = isBath ? state.clean : state.satiety;
    meter.value = Math.max(0, meter.value - addVal);
    const h = meter.history[today] || { max: meter.value, end: meter.value };
    meter.history[today] = { max: h.max, end: meter.value };
    const subG = Math.min(pts, state.growth.dayPoints);
    state.growth.dayPoints = round2(Math.max(0, state.growth.dayPoints - subG));
    state.growth.total = round2(Math.max(0, state.growth.total - subG));
    state.growth.history[today] = state.growth.dayPoints;
    return { ok: true, action: 'undo', habit, addVal, gained: -subG, newlyAchievements: [], gift: null, newForm: null };
  }

  state.checkins.push({ date: today, habitId });
  const meter = isBath ? state.clean : state.satiety;
  meter.value = Math.min(100, meter.value + addVal);
  const h = meter.history[today] || { max: 0, end: 0 };
  meter.history[today] = { max: Math.max(h.max, meter.value), end: meter.value };

  state.growth.dayPoints = round2(state.growth.dayPoints + pts);
  state.growth.total = round2(state.growth.total + pts);
  state.growth.history[today] = state.growth.dayPoints;

  const todaySatMax = state.satiety.history[today]?.max ?? state.satiety.value;
  const todayClnMax = state.clean.history[today]?.max ?? state.clean.value;
  let gift = null, newForm = null;

  if (todaySatMax >= 75 && todayClnMax >= 70 && state.album.giftGivenDate !== today) {
    const cumGift = countCumulativeDays(state, x => x.max >= 75, x => x.max >= 70);
    state.album.totalGiftDays = Math.max(state.album.totalGiftDays || 0, cumGift);
    let giftTier = null;
    for (const g of GIFT_TIERS) if (state.album.totalGiftDays >= g.days) giftTier = g;
    if (giftTier) {
      state.album.giftGivenDate = today;
      gift = { tier: giftTier, totalDays: state.album.totalGiftDays };
    }
  }
  if (todaySatMax >= 100 && todayClnMax >= 100) {
    const prevDays = state.album.totalFormDays || 0;
    const cumForm = countCumulativeDays(state, x => x.max >= 100, x => x.max >= 100);
    if (cumForm > prevDays) {
      state.album.totalFormDays = cumForm;
      newForm = FORM_TIERS.find(f => f.days === cumForm) || null;
    }
  }
  const newlyAchievements = evaluateAchievements(state);
  return { ok: true, action: 'checkin', habit, addVal, gained: pts, boost: getYesterdayBoost(state, today), newlyAchievements, gift, newForm };
}

function applyWeeklyStep(state, taskId, delta, today = state.currentDate) {
  settleAll(state, today);
  const mon = getMonday(today);
  if (!state.weeklyProgress[mon]) state.weeklyProgress[mon] = {};
  const task = state.weeklyTasks.find(t => t.id === taskId);
  if (!task) return { ok: false, error: '未找到该周任务' };
  const cur = state.weeklyProgress[mon][taskId] || 0;
  const next = Math.max(0, Math.min(task.targetCount, cur + delta));
  state.weeklyProgress[mon][taskId] = next;
  const newlyAchievements = delta > 0 ? evaluateAchievements(state) : [];
  return { ok: true, task, count: next, newlyAchievements };
}

function applyGachaDraw(state, { forceDemo = false, isBonus = false } = {}, today = state.currentDate) {
  settleAll(state, today);
  const remaining = COMPANION_POOL.filter(c => !state.album.unlockedCompanions.includes(c.id));
  if (remaining.length === 0) return { ok: false, error: '全部 48 只 3D 伙伴已集齐' };

  const todayCount = state.checkins.filter(c => c.date === today).length;
  const threshold = state.settings.gachaThreshold || 3;
  const normalUsed = state.album.gachaDrawsByDate[today] || 0;
  const bonusUsed = state.album.bonusDrawsByDate[today] || 0;
  const satMax = state.satiety.history[today]?.max ?? state.satiety.value;
  const clnMax = state.clean.history[today]?.max ?? state.clean.value;

  if (!forceDemo) {
    if (isBonus) {
      if (!(satMax >= 100 && clnMax >= 100 && bonusUsed < 1)) return { ok: false, error: '今日黄金盲盒暂未解锁或已领取' };
    } else {
      if (!(todayCount >= threshold && normalUsed < 1)) return { ok: false, error: '今日普通盲盒暂未解锁或已领取' };
    }
  }

  const weights = { N: 36, R: 32, SR: 22, SSR: isBonus ? 32 : 12 };
  const totalW = remaining.reduce((acc, c) => acc + (weights[c.rarity] || 15), 0);
  let r = Math.random() * totalW, picked = remaining[0];
  for (const c of remaining) { r -= (weights[c.rarity] || 15); if (r <= 0) { picked = c; break; } }

  state.album.unlockedCompanions.push(picked.id);
  if (!forceDemo) {
    if (isBonus) state.album.bonusDrawsByDate[today] = bonusUsed + 1;
    else state.album.gachaDrawsByDate[today] = normalUsed + 1;
  }
  return { ok: true, card: picked, isBonus };
}


/**
 * 打卡喂球球 · Cloudflare Pages Functions 统一同步后端（D1 SQLite）
 * 支持：
 *  - 夫妻双人/全家多端实时同步（乐观锁 CAS 重试，并发零丢数据）
 *  - 轻量版本号轮询 /api/version（几乎零流量）
 *  - 可选家庭访问口令（保护家庭隐私）
 *  - 预留 ESP32-S3 / ESP32-P4 极简低内存 JSON 接口（/api/esp32/*）
 */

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

async function onRequest(context) {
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


export default {
  async fetch(request, env, ctx) {
    if (request.method.toUpperCase() === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '') {
      const dbBound = Boolean(env && env.DB);
      return json({
        ok: dbBound,
        service: '打卡喂球球 · Cloudflare 云同步后端',
        dbBound,
        tip: dbBound
          ? '后端已就绪！复制本页网址填到前端网页「全家 → 云端后端 Worker 网址」即可开启夫妻双人实时同步！'
          : '尚未绑定数据库：请进入本 Worker 的 Settings → Bindings → Add → D1 database，变量名填大写 DB，选择 qiuqiu-db 并保存！'
      });
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const routeParts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
      return onRequest({ request, env, params: { route: routeParts }, ctx });
    }
    return json({ ok: false, error: '接口路径应以 /api/ 开头' }, 404);
  }
};
