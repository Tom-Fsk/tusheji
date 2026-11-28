/* model.js — 户型数据模型、历史栈、持久化 */
(function (global) {
  'use strict';

  var STORE_KEY = 'tusheji.floorplan.v1';
  var COLLECTIONS = { wall: 'walls', opening: 'openings', room: 'rooms', furniture: 'furniture' };
  var MAX_HISTORY = 60;

  var FURNITURE_DEFAULTS = {
    sofa:  { label: '沙发', w: 220, d: 90,  h: 78,  color: '#7c8ba1' },
    bed:   { label: '床',   w: 200, d: 180, h: 52,  color: '#b9a58c' },
    table: { label: '桌椅', w: 140, d: 80,  h: 74,  color: '#a37b56' },
    stair: { label: '楼梯', w: 160, d: 340, h: 280, color: '#9a958c' }
  };

  var ROOM_COLORS = ['#f2ede0', '#e8efe4', '#f7e9d8', '#efe7f2', '#e6eef0', '#f5e8e6', '#dfe8d5', '#e7e3da'];

  /* ============================================================
     装修风格库：每种风格给出可直接用于渲染的材质与配色参数
     wall/floor/trim/sofa/bed 为 HEX；floorType 决定 3D 程序化纹理
     warmth 影响灯光色温（0 冷白 → 1 暖黄）；exposure 影响整体明暗
     ============================================================ */
  var DECOR_STYLES = {
    japandi: {
      name: '日式侘寂', en: 'JAPANDI', desc: '米白微水泥、浅橡木、低饱和自然色，安静耐看',
      wall: '#ece5d8', floor: '#c9a97e', floorType: 'wood', trim: '#b9a98e',
      sofa: '#b9b3a2', bed: '#e3ddd0', wood: '#b08d64', metal: '#8c8579',
      sky: '#e6dfd0', warmth: 0.62, exposure: 1.06, rug: '#d9cdb6'
    },
    modern: {
      name: '现代简约', en: 'MODERN', desc: '大白墙、浅灰木地板、黑白灰点缀，利落清爽',
      wall: '#f0f0ee', floor: '#cfc9c0', floorType: 'wood', trim: '#b9b6b0',
      sofa: '#9aa0a6', bed: '#e8e8e6', wood: '#6f6a63', metal: '#4c4a47',
      sky: '#e0e2e2', warmth: 0.42, exposure: 1.10, rug: '#d7d4cd'
    },
    nordic: {
      name: '北欧清浅', en: 'NORDIC', desc: '冷白墙、白橡木、亚麻与灰蓝，通透明亮',
      wall: '#f4f2ec', floor: '#dcc39c', floorType: 'wood', trim: '#d8cfc0',
      sofa: '#a9b6bf', bed: '#eef0ee', wood: '#c8ae86', metal: '#8f9aa0',
      sky: '#e6e9e8', warmth: 0.35, exposure: 1.14, rug: '#e2ddd0'
    },
    cream: {
      name: '奶油温柔', en: 'CREAM', desc: '奶油色墙面、浅木、米杏软装，柔和治愈',
      wall: '#efe7d9', floor: '#d9bd97', floorType: 'wood', trim: '#d6c7ae',
      sofa: '#e0cdb6', bed: '#f0e6d6', wood: '#c4a37c', metal: '#9c8d78',
      sky: '#eee5d7', warmth: 0.70, exposure: 1.08, rug: '#e6d7c3'
    },
    chinese: {
      name: '新中式', en: 'NEW CHINESE', desc: '暖灰墙、胡桃木、墨绿与米白，沉稳有分量',
      wall: '#e8e2d5', floor: '#8a6a4d', floorType: 'wood', trim: '#6f543c',
      sofa: '#6b756d', bed: '#e6dfd1', wood: '#6b4f38', metal: '#8a7a5c',
      sky: '#ded8c9', warmth: 0.58, exposure: 1.02, rug: '#cfc4ad'
    },
    industrial: {
      name: '工业质感', en: 'INDUSTRIAL', desc: '水泥灰、深色金属、砖木混搭，硬朗有层次',
      wall: '#cfcac2', floor: '#9a968f', floorType: 'cement', trim: '#5c5854',
      sofa: '#6e6a63', bed: '#d8d4cc', wood: '#7d6047', metal: '#4a4a48',
      sky: '#dad7d0', warmth: 0.30, exposure: 1.00, rug: '#a8a298'
    },
    marble: {
      name: '轻奢大理石', en: 'LUXURY', desc: '浅灰石材、暖金属、深色调点缀，精致克制',
      wall: '#ecebe8', floor: '#d5d1c9', floorType: 'tile', trim: '#9c927f',
      sofa: '#7c7a75', bed: '#eceae5', wood: '#5a4b3c', metal: '#b39a63',
      sky: '#e2e0dc', warmth: 0.48, exposure: 1.12, rug: '#ccc7bd'
    }
  };

  // 装修配置缺省值：style 指向风格库，其余为可对单个项目覆盖的微调
  // finish 是整体完成度：rough 毛坯 / simple 简装 / full 精装（默认，家具软装全开）
  function decorDefaults() {
    return { style: 'japandi', finish: 'full', floorType: '', floorColor: '', wallColor: '',
      showCeiling: false, showFurniture: true, showDecor: true, cutaway: true,
      lightWarmth: 0.62, brightness: 1.06 };
  }
  function effectiveDecor(decor) {
    var st = DECOR_STYLES[decor.style] || DECOR_STYLES.japandi;
    var finish = decor.finish || 'full';
    var base = {
      wall: decor.wallColor || st.wall,
      floor: decor.floorColor || st.floor,
      floorType: decor.floorType || st.floorType,
      trim: st.trim, sofa: st.sofa, bed: st.bed, wood: st.wood, metal: st.metal,
      sky: st.sky, rug: st.rug,
      warmth: typeof decor.lightWarmth === 'number' ? decor.lightWarmth : st.warmth,
      exposure: typeof decor.brightness === 'number' ? decor.brightness : st.exposure,
      showCeiling: !!decor.showCeiling, showFurniture: decor.showFurniture !== false,
      showDecor: decor.showDecor !== false, cutaway: decor.cutaway !== false,
      style: st, finish: finish
    };
    if (finish === 'rough') {
      // 毛坯：素水泥墙地、无家具无软装，用于对比施工前的空间尺度
      base.wall = '#dedad3'; base.floor = '#b6b2aa'; base.floorType = 'cement';
      base.trim = '#a5a199'; base.sofa = '#b3afa8'; base.bed = '#b3afa8';
      base.wood = '#ada79e'; base.rug = '#c6c2ba';
      base.showFurniture = false; base.showDecor = false; base.showCeiling = false;
    } else if (finish === 'simple') {
      // 简装：墙地到位的成品空间，尚未布置家具软装
      base.showFurniture = false; base.showDecor = false;
    }
    return base;
  }

  /* 数值边界：所有入口（属性面板 / viewbar / 导入）统一在此收敛 */
  var LIMITS = {
    grid: [5, 100], wallHeight: [180, 500], wallThickness: [6, 60], thickness: [6, 60],
    width: [10, 600], height: [10, 600], sill: [0, 400], t: [0.02, 0.98], dir: [0, 3],
    w: [10, 2000], d: [10, 2000], h: [10, 600], rot: [-360, 360],
    lightWarmth: [0, 1], brightness: [0.6, 1.6],
    floorCount: [1, 3], floor: [0, 2],
    x: [-1e6, 1e6], y: [-1e6, 1e6], x1: [-1e6, 1e6], y1: [-1e6, 1e6],
    x2: [-1e6, 1e6], y2: [-1e6, 1e6]
  };
  function clampNum(prop, v) {
    var lim = LIMITS[prop];
    return lim ? Math.min(lim[1], Math.max(lim[0], v)) : v;
  }
  function finite(v) { return typeof v === 'number' && isFinite(v); }
  // 楼层归一化：缺失按首层，越界收敛到 0..floorCount-1
  function normFloor(v, fc) {
    var f = finite(v) ? Math.round(v) : 0;
    return f < 0 ? 0 : (f > fc - 1 ? fc - 1 : f);
  }

  /* 依据已有实体的数字后缀重新播种 seq，避免导入后 ID 撞车 */
  function reseedSeq(s) {
    var max = 0;
    Object.keys(COLLECTIONS).forEach(function (type) {
      (s[COLLECTIONS[type]] || []).forEach(function (it) {
        var m = /_([0-9a-z]+)$/i.exec(String(it.id || ''));
        if (!m) return;
        var n = parseInt(m[1], 36);
        if (isFinite(n) && n > max) max = n;
      });
    });
    s.seq = max + 1;
  }

  /* 导入/加载前严格校验；失败抛错且不触碰当前 state */
  function validateState(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('数据根节点必须是对象');
    var keys = ['walls', 'openings', 'rooms', 'furniture'];
    keys.forEach(function (k) { if (data[k] === undefined) data[k] = []; });
    keys.forEach(function (k) { if (!Array.isArray(data[k])) throw new Error(k + ' 必须是数组'); });

    // 楼层：默认单层；实体上的 floor 越界一律收敛到 0..floorCount-1
    data.floorCount = finite(data.floorCount) ? Math.round(clampNum('floorCount', data.floorCount)) : 1;
    var fc = data.floorCount;

    var wallIds = {}, wallFloor = {};
    data.walls.forEach(function (w, i) {
      if (!w || typeof w !== 'object') throw new Error('墙体 #' + (i + 1) + ' 数据无效');
      ['x1', 'y1', 'x2', 'y2'].forEach(function (p) {
        if (!finite(w[p])) throw new Error('墙体 #' + (i + 1) + ' 的 ' + p + ' 不是有效数字');
      });
      if (!w.id) w.id = nextId(data, 'w');
      w.level = normFloor(w.level, fc);
      wallIds[w.id] = true;
      wallFloor[w.id] = w.level;
    });
    data.rooms.forEach(function (r, i) {
      if (!r || typeof r !== 'object') throw new Error('房间 #' + (i + 1) + ' 数据无效');
      if (!Array.isArray(r.polygon) || r.polygon.length < 3) throw new Error('房间 #' + (i + 1) + ' 的多边形至少需要 3 个顶点');
      r.polygon.forEach(function (p, j) {
        if (!p || !finite(p.x) || !finite(p.y)) throw new Error('房间 #' + (i + 1) + ' 的第 ' + (j + 1) + ' 个顶点无效');
      });
      if (!r.id) r.id = nextId(data, 'r');
      r.level = normFloor(r.level, fc);
      if (typeof r.name !== 'string') r.name = '房间 ' + (i + 1);
    });
    data.openings.forEach(function (o, i) {
      if (!o || typeof o !== 'object') throw new Error('门窗 #' + (i + 1) + ' 数据无效');
      if (typeof o.wallId !== 'string' || !wallIds[o.wallId]) throw new Error('门窗 #' + (i + 1) + ' 引用了不存在的墙体');
      ['t', 'width', 'height', 'sill'].forEach(function (p) {
        if (!finite(o[p])) throw new Error('门窗 #' + (i + 1) + ' 的 ' + p + ' 不是有效数字');
      });
      if (o.type !== 'door' && o.type !== 'window') throw new Error('门窗 #' + (i + 1) + ' 类型无效');
      // 旧数据无开门方向：门补默认 0，窗补 -1（不参与方向绘制）
      if (!finite(o.dir)) o.dir = o.type === 'door' ? 0 : -1;
      else o.dir = Math.round(clampNum('dir', o.dir));
      if (!o.id) o.id = nextId(data, 'o');
      // 门窗必须与所在墙体同层，避免楼上窗挂在楼下墙上
      o.level = wallFloor[o.wallId];
    });
    data.furniture.forEach(function (f, i) {
      if (!f || typeof f !== 'object') throw new Error('家具 #' + (i + 1) + ' 数据无效');
      ['x', 'y', 'w', 'd', 'h', 'rot'].forEach(function (p) {
        if (!finite(f[p])) throw new Error('家具 #' + (i + 1) + ' 的 ' + p + ' 不是有效数字');
      });
      if (!FURNITURE_DEFAULTS[f.type]) throw new Error('家具 #' + (i + 1) + ' 类型无效');
      if (!f.id) f.id = nextId(data, 'f');
      f.level = normFloor(f.level, fc);
    });
    // 装修配置：旧项目补默认并做类型收敛，避免非法值影响渲染
    var dd = decorDefaults();
    if (!data.decor || typeof data.decor !== 'object') data.decor = dd;
    Object.keys(dd).forEach(function (k) {
      var v = data.decor[k];
      if (typeof dd[k] === 'boolean') { if (typeof v !== 'boolean') data.decor[k] = dd[k]; }
      else if (typeof dd[k] === 'number') { if (!finite(v)) data.decor[k] = dd[k]; else data.decor[k] = clampNum(k, v); }
      else if (typeof v !== 'string') data.decor[k] = '';
    });
    if (!DECOR_STYLES[data.decor.style]) data.decor.style = dd.style;
    if (['rough', 'simple', 'full'].indexOf(data.decor.finish) < 0) data.decor.finish = dd.finish;
    // 房间可选地面覆盖
    data.rooms.forEach(function (r) { if (typeof r.floor !== 'string') r.floor = ''; });
    if (typeof data.name !== 'string') data.name = '未命名户型';
    var def = emptyState().settings;
    if (!data.settings || typeof data.settings !== 'object') data.settings = def;
    // 布尔项（showGrid/ortho）单独按类型校验：finite(false) 为 false 会把合法的 false 误复位
    Object.keys(def).forEach(function (k) {
      if (typeof def[k] === 'boolean') { if (typeof data.settings[k] !== 'boolean') data.settings[k] = def[k]; }
      else if (!finite(data.settings[k])) data.settings[k] = def[k];
    });
    // 旧数据无 angleSnap：补默认 45；非法值归一到最接近的合法档位
    if ([0, 15, 30, 45, 90].indexOf(data.settings.angleSnap) < 0) data.settings.angleSnap = def.angleSnap;
    reseedSeq(data);
    return data;
  }

  function emptyState() {
    return {
      name: '未命名户型',
      settings: { grid: 10, wallHeight: 280, wallThickness: 20, showGrid: true, angleSnap: 45, ortho: true },
      decor: decorDefaults(),
      floorCount: 1,
      walls: [], openings: [], rooms: [], furniture: [],
      seq: 1
    };
  }

  function nextId(s, prefix) { return prefix + '_' + (s.seq++).toString(36); }

  /* ============================================================
     示例库：配置化构建器 + 6 套典型户型
     每套示例由紧凑配置生成完整 state，统一走 validateState 校验
     ============================================================ */
  function buildSample(cfg) {
    var s = emptyState();
    s.name = cfg.name;
    if (cfg.grid) s.settings.grid = cfg.grid;
    if (cfg.wallThickness) s.settings.wallThickness = cfg.wallThickness;
    var thick = cfg.wallThickness || 20;
    // 单层写法（walls/rooms/...）视为第 1 层；多层用 cfg.levels: [第1层, 第2层...]
    // 注意：实体楼层字段叫 level，房间自身的 floor 表示地面材质，两者互不干扰
    var levels = cfg.levels || [{ walls: cfg.walls, doors: cfg.doors, windows: cfg.windows, rooms: cfg.rooms, furniture: cfg.furniture }];
    s.floorCount = Math.max(1, Math.min(LIMITS.floorCount[1], levels.length));
    var roomColor = 0;
    levels.forEach(function (lv, fi) {
      var floorWalls = [];
      (lv.walls || []).forEach(function (w) {
        var wall = { id: nextId(s, 'w'), x1: w[0], y1: w[1], x2: w[2], y2: w[3], thickness: thick, level: fi };
        s.walls.push(wall);
        floorWalls.push(wall);
      });
      function open(wi, t, type, width, dir) {
        var wall = floorWalls[wi];
        if (!wall) return;
        s.openings.push({
          id: nextId(s, 'o'), wallId: wall.id, t: t, type: type, width: width,
          height: type === 'door' ? 210 : 120, sill: type === 'door' ? 0 : 90,
          dir: type === 'door' ? (dir || 0) : -1, level: fi
        });
      }
      // 门配置第 5 项为开门方向 dir（0-3），缺省 0；按房间朝向预设，示例更真实
      (lv.doors || []).forEach(function (d) { open(d[0], d[1], 'door', d[3], d[4]); });
      (lv.windows || []).forEach(function (w) { open(w[0], w[1], 'window', w[3]); });
      (lv.rooms || []).forEach(function (r) {
        var poly = r[1].map(function (p) { return { x: p[0], y: p[1] }; });
        s.rooms.push({ id: nextId(s, 'r'), name: r[0], polygon: poly, level: fi,
          color: r[2] || ROOM_COLORS[roomColor++ % ROOM_COLORS.length], floor: r[3] || '' });
      });
      (lv.furniture || []).forEach(function (f) {
        var d = FURNITURE_DEFAULTS[f[0]];
        s.furniture.push({ id: nextId(s, 'f'), type: f[0], x: f[1], y: f[2], w: f[3] || d.w, d: f[4] || d.d, h: d.h, rot: f[5] || 0, level: fi });
      });
    });
    return s;
  }

  var SAMPLE_CONFIGS = {
    studio: {
      name: '单身公寓 · 开间', category: '小户型', area: 34, tags: '独居 / 投资',
      desc: '开放式卧居 + 独立厨卫，动线紧凑，适合独居或出租。',
      config: {
        walls: [[0,0,600,0],[600,0,600,560],[600,560,0,560],[0,560,0,0],[0,380,600,380],[320,380,320,560]],
        doors: [[2,0.20,'door',90,0],[5,0.50,'door',70,2]],
        windows: [[0,0.30,'window',150],[3,0.50,'window',180],[1,0.35,'window',100]],
        rooms: [
          ['卧居区', [[0,0],[600,0],[600,380],[0,380]]],
          ['厨房',   [[0,380],[320,380],[320,560],[0,560]]],
          ['卫生间', [[320,380],[600,380],[600,560],[320,560]]]
        ],
        furniture: [['bed',170,150],['sofa',430,290],['table',160,470],['table',450,470]]
      }
    },
    onebed: {
      name: '一室一厅', category: '小户型', area: 54, tags: '情侣 / 小家庭',
      desc: '卧室、客厅、厨房、卫生间四区独立，小面积也能功能齐全。',
      config: {
        walls: [[0,0,800,0],[800,0,800,680],[800,680,0,680],[0,680,0,0],
                [0,300,460,300],[460,0,460,680],[460,360,800,360]],
        doors: [[2,0.14,'door',90,0],[4,0.28,'door',80,2],[6,0.32,'door',70,1]],
        windows: [[0,0.25,'window',160],[0,0.75,'window',140],[3,0.40,'window',180],[1,0.60,'window',120]],
        rooms: [
          ['卧室',   [[0,0],[460,0],[460,300],[0,300]]],
          ['客厅',   [[0,300],[460,300],[460,680],[0,680]]],
          ['厨房',   [[460,0],[800,0],[800,360],[460,360]]],
          ['卫生间', [[460,360],[800,360],[800,680],[460,680]]]
        ],
        furniture: [['bed',230,145],['sofa',230,560],['table',230,430],['table',620,180]]
      }
    },
    twobed: {
      name: '两室一厅', category: '刚需', area: 69, tags: '三口之家 / 经典',
      desc: '经典两居室，主卧次卧分离，餐厨相邻，动静分区清晰。',
      config: {
        walls: [[0,0,960,0],[960,0,960,720],[960,720,0,720],[0,720,0,0],
                [560,0,560,720],[0,340,560,340],[560,380,960,380],[760,380,760,720]],
        doors: [[2,0.31,'door',90,0],[5,0.30,'door',80,2],[6,0.18,'door',80,1],[7,0.25,'door',70,3],[4,0.72,'door',80,0]],
        windows: [[0,0.22,'window',180],[0,0.78,'window',160],[3,0.62,'window',180],[1,0.28,'window',150]],
        rooms: [
          ['主卧',   [[0,0],[560,0],[560,340],[0,340]]],
          ['次卧',   [[560,0],[960,0],[960,380],[560,380]]],
          ['客厅',   [[0,340],[560,340],[560,720],[0,720]]],
          ['厨房',   [[560,380],[760,380],[760,720],[560,720]]],
          ['卫生间', [[760,380],[960,380],[960,720],[760,720]]]
        ],
        furniture: [['bed',260,150],['bed',760,170],['sofa',280,640],['table',300,470],['table',640,300]]
      }
    },
    threebed: {
      name: '三室两厅', category: '改善', area: 93, tags: '二孩家庭 / 改善',
      desc: '三间卧室 + 大客厅 + 独立餐厨，满足多成员家庭的分区需求。',
      config: {
        walls: [[0,0,1200,0],[1200,0,1200,800],[1200,800,0,800],[0,800,0,0],
                [0,420,1200,420],[400,0,400,420],[800,0,800,420],[900,420,900,800]],
        doors: [[2,0.24,'door',90,0],[4,0.28,'door',80,2],[4,0.70,'door',80,1],[5,0.55,'door',80,3],[7,0.30,'door',70,0]],
        windows: [[0,0.18,'window',180],[0,0.50,'window',160],[0,0.82,'window',160],
                  [3,0.45,'window',220],[1,0.30,'window',150],[1,0.70,'window',120]],
        rooms: [
          ['主卧',   [[0,0],[400,0],[400,420],[0,420]]],
          ['次卧',   [[400,0],[800,0],[800,420],[400,420]]],
          ['书房',   [[800,0],[1200,0],[1200,420],[800,420]]],
          ['客厅',   [[0,420],[900,420],[900,800],[0,800]]],
          ['厨房',   [[900,420],[1200,420],[1200,620],[900,620]]],
          ['卫生间', [[900,620],[1200,620],[1200,800],[900,800]]]
        ],
        furniture: [['bed',200,190],['bed',600,190],['bed',1000,190],['sofa',450,690],['table',450,520],['table',1050,520]]
      }
    },
    loft: {
      name: 'LOFT 开放空间', category: '个性', area: 57, tags: '单身 / 工作室',
      desc: '大开间 + 玻璃隔断卫生间，挑高空间适合居家办公与创作。',
      config: {
        walls: [[0,0,820,0],[820,0,820,700],[820,700,0,700],[0,700,0,0],
                [0,480,400,480],[400,480,400,700],[600,480,600,700],[600,480,820,480]],
        doors: [[2,0.30,'door',90,0],[7,0.45,'door',70,2]],
        windows: [[0,0.35,'window',240],[0,0.75,'window',180],[1,0.30,'window',160],[3,0.35,'window',200]],
        rooms: [
          ['主空间', [[0,0],[820,0],[820,480],[0,480]]],
          ['厨房',   [[0,480],[400,480],[400,700],[0,700]]],
          ['卫生间', [[600,480],[820,480],[820,700],[600,700]]]
        ],
        furniture: [['bed',220,160],['sofa',620,280],['table',200,590],['table',690,590]]
      }
    },
    penthouse: {
      name: '大平层 · 四室', category: '大宅', area: 135, tags: '改善 / 多代同堂',
      desc: '四间卧室 + 超大客餐厅 + 独立厨卫，宽敞通透的大宅格局。',
      config: {
        walls: [[0,0,1500,0],[1500,0,1500,900],[1500,900,0,900],[0,900,0,0],
                [500,0,500,450],[1000,0,1000,450],[0,450,1500,450],
                [600,450,600,900],[1200,450,1200,900],[1200,675,1500,675]],
        doors: [[2,0.26,'door',100,0],[6,0.22,'door',80,2],[6,0.50,'door',80,1],[6,0.73,'door',80,3],
                [7,0.35,'door',80,0],[8,0.30,'door',70,2]],
        windows: [[0,0.15,'window',200],[0,0.50,'window',180],[0,0.85,'window',180],
                  [3,0.35,'window',260],[3,0.72,'window',200],[1,0.35,'window',180],[1,0.72,'window',150]],
        rooms: [
          ['主卧',   [[0,0],[500,0],[500,450],[0,450]]],
          ['次卧',   [[500,0],[1000,0],[1000,450],[500,450]]],
          ['书房',   [[1000,0],[1500,0],[1500,450],[1000,450]]],
          ['客厅',   [[0,450],[600,450],[600,900],[0,900]]],
          ['餐厅',   [[600,450],[1200,450],[1200,900],[600,900]]],
          ['厨房',   [[1200,450],[1500,450],[1500,675],[1200,675]]],
          ['卫生间', [[1200,675],[1500,675],[1500,900],[1200,900]]]
        ],
        furniture: [['bed',250,210],['bed',750,210],['bed',1250,210],['sofa',300,700],
                    ['table',300,540],['table',900,680],['table',1350,550]]
      }
    },
    /* ---------- 农村自建房系列（开间 9~13.2m、进深 9.5~12.6m，
       参考各地农房通用图集与常见自建房平面：堂屋居中、老人房靠前、厨房贴后墙、
       一层平房带楼梯位、房前留院 ---------- */
    rurban100: {
      name: '农房 · 一层三间', group: '农村自建房', category: '一层平房', area: 108, tags: '11.6×9.45m / 三室两厅',
      desc: '面宽 11.6m 进深 9.45m 的经典一层平房：客餐厅南北贯通，三间卧室分列两侧，厨房与卫生间靠后墙，造价低、施工简单。',
      config: {
        walls: [[0,0,1160,0],[1160,0,1160,945],[1160,945,0,945],[0,945,0,0],
                [400,0,400,945],[760,0,760,945],
                [0,470,400,470],[760,330,1160,330],[760,560,1160,560]],
        doors: [[2,0.50,'door',100,0],[4,0.32,'door',90,0],[4,0.74,'door',90,2],
                [5,0.21,'door',80,1],[5,0.48,'door',70,3],[5,0.79,'door',80,1]],
        windows: [[0,0.17,'window',150],[0,0.84,'window',120],
                  [2,0.17,'window',150],[2,0.84,'window',150],
                  [1,0.45,'window',80],[3,0.75,'window',120]],
        rooms: [
          ['卧室',   [[0,0],[400,0],[400,470],[0,470]]],
          ['卧室',   [[0,470],[400,470],[400,945],[0,945]]],
          ['餐厅',   [[400,0],[760,0],[760,470],[400,470]]],
          ['客厅',   [[400,470],[760,470],[760,945],[400,945]]],
          ['厨房',   [[760,0],[1160,0],[1160,330],[760,330]]],
          ['卫生间', [[760,330],[1160,330],[1160,560],[760,560]]],
          ['卧室',   [[760,560],[1160,560],[1160,945],[760,945]]]
        ],
        furniture: [['bed',200,190],['bed',200,710],['bed',960,760],
                    ['sofa',580,800],['table',580,230],['table',960,170]]
      }
    },
    rurban161: {
      name: '农房 · 一层四室', group: '农村自建房', category: '一层平房', area: 161, tags: '12.8×12.6m / 四室两厅两卫',
      desc: '12.8×12.6m 的方正户型：四间卧室 + 双卫 + 储物间，中间大客餐厅南北通透，适合人口多、需要待客空间的家庭。',
      config: {
        walls: [[0,0,1280,0],[1280,0,1280,1260],[1280,1260,0,1260],[0,1260,0,0],
                [420,0,420,1260],[830,0,830,1260],
                [0,300,420,300],[0,520,420,520],[0,860,420,860],
                [830,380,1280,380],[830,760,1280,760],[830,1000,1280,1000]],
        doors: [[2,0.51,'door',100,0],[4,0.12,'door',80,0],[4,0.33,'door',70,2],
                [4,0.55,'door',80,0],[4,0.84,'door',80,2],
                [5,0.15,'door',80,1],[5,0.45,'door',80,1],[5,0.70,'door',70,3],[5,0.90,'door',70,1]],
        windows: [[0,0.12,'window',120],[0,0.49,'window',150],[0,0.82,'window',150],
                  [2,0.20,'window',60],[2,0.52,'window',200],[2,0.85,'window',150],
                  [1,0.15,'window',150],[1,0.45,'window',120],
                  [3,0.12,'window',120],[3,0.55,'window',150],[3,0.88,'window',120]],
        rooms: [
          ['厨房',   [[0,0],[420,0],[420,300],[0,300]]],
          ['卫生间', [[0,300],[420,300],[420,520],[0,520]]],
          ['卧室',   [[0,520],[420,520],[420,860],[0,860]]],
          ['卧室',   [[0,860],[420,860],[420,1260],[0,1260]]],
          ['餐厅',   [[420,0],[830,0],[830,560],[420,560]]],
          ['客厅',   [[420,560],[830,560],[830,1260],[420,1260]]],
          ['卧室',   [[830,0],[1280,0],[1280,380],[830,380]]],
          ['卧室',   [[830,380],[1280,380],[1280,760],[830,760]]],
          ['卫生间', [[830,760],[1280,760],[1280,1000],[830,1000]]],
          ['储物间', [[830,1000],[1280,1000],[1280,1260],[830,1260]]]
        ],
        furniture: [['bed',200,690],['bed',200,1060],['bed',1050,190],['bed',1050,570],
                    ['sofa',625,1100],['table',625,300],['table',200,150],['table',1055,1120]]
      }
    },
    rurban2f: {
      name: '农房 · 两层楼房', group: '农村自建房', category: '两层楼房', area: 278, tags: '13.2×10.5m / 两层 · 堂屋 · 楼梯',
      desc: '13.2×10.5m 砖混两层：一楼正中堂屋摆神龛、左侧厨餐客厅、右侧两卧夹一卫；二楼起居厅带三卧一卫一书房。切到 2F 可单层编辑，3D 看整栋。',
      config: {
        levels: [
          {   // 1F
            walls: [[0,0,1320,0],[1320,0,1320,1050],[1320,1050,0,1050],[0,1050,0,0],
                    [520,0,520,1050],[880,0,880,1050],[520,560,880,560],
                    [0,330,520,330],[0,600,520,600],
                    [880,420,1320,420],[880,660,1320,660]],
            doors: [[2,0.47,'door',120,0],
                    [4,0.16,'door',80,0],[4,0.45,'door',80,2],[4,0.78,'door',90,0],
                    [6,0.50,'door',90,1],
                    [5,0.20,'door',80,1],[5,0.51,'door',70,3],[5,0.82,'door',80,1]],
            windows: [[0,0.12,'window',120],[0,0.53,'window',120],[0,0.83,'window',150],
                      [2,0.12,'window',150],[2,0.88,'window',200],
                      [1,0.20,'window',150],[1,0.82,'window',150],
                      [3,0.15,'window',100],[3,0.70,'window',150]],
            rooms: [
              ['厨房',   [[0,0],[520,0],[520,330],[0,330]]],
              ['餐厅',   [[0,330],[520,330],[520,600],[0,600]]],
              ['客厅',   [[0,600],[520,600],[520,1050],[0,1050]]],
              ['楼梯间', [[520,0],[880,0],[880,560],[520,560]]],
              ['堂屋',   [[520,560],[880,560],[880,1050],[520,1050]]],
              ['卧室',   [[880,0],[1320,0],[1320,420],[880,420]]],
              ['卫生间', [[880,420],[1320,420],[1320,660],[880,660]]],
              ['卧室',   [[880,660],[1320,660],[1320,1050],[880,1050]]]
            ],
            furniture: [['bed',1100,190],['bed',1100,850],['stair',700,190],
                        ['sofa',250,830],['table',250,460],['table',260,160]]
          },
          {   // 2F
            walls: [[0,0,1320,0],[1320,0,1320,1050],[1320,1050,0,1050],[0,1050,0,0],
                    [520,0,520,1050],[880,0,880,1050],
                    [0,330,520,330],[0,600,520,600],
                    [520,560,880,560],
                    [880,420,1320,420],[880,660,1320,660]],
            doors: [[8,0.50,'door',90,1],
                    [4,0.18,'door',80,0],[4,0.44,'door',80,2],[4,0.78,'door',80,0],
                    [5,0.20,'door',80,1],[5,0.51,'door',70,3],[5,0.82,'door',80,1]],
            windows: [[0,0.20,'window',150],[0,0.83,'window',150],
                      [2,0.15,'window',150],[2,0.80,'window',150],
                      [1,0.15,'window',120],[1,0.50,'window',80],[1,0.85,'window',150],
                      [3,0.15,'window',150],[3,0.50,'window',120],[3,0.85,'window',120]],
            rooms: [
              ['主卧',   [[0,0],[520,0],[520,330],[0,330]]],
              ['起居厅', [[0,330],[520,330],[520,600],[0,600]]],
              ['次卧',   [[0,600],[520,600],[520,1050],[0,1050]]],
              ['楼梯间', [[520,0],[880,0],[880,560],[520,560]]],
              ['书房',   [[520,560],[880,560],[880,1050],[520,1050]]],
              ['主卧',   [[880,0],[1320,0],[1320,420],[880,420]]],
              ['卫生间', [[880,420],[1320,420],[1320,660],[880,660]]],
              ['次卧',   [[880,660],[1320,660],[1320,1050],[880,1050]]]
            ],
            furniture: [['bed',260,165],['bed',260,820],['bed',1100,210],['bed',1100,860],
                        ['sofa',260,465],['table',700,800]]
          }
        ]
      }
    },
    rurban2s: {
      name: '农房 · 窄面宽两层', group: '农村自建房', category: '两层楼房', area: 198, tags: '9×11m / 两层 · 堂屋居中',
      desc: '面宽只有 9m 的窄宅基地做法：一楼堂屋居中带大门、老人房靠前、厨房卫生间靠后墙；二楼三卧一卫加起居厅，楼梯间上下对齐。',
      config: {
        levels: [
          {   // 1F
            walls: [[0,0,900,0],[900,0,900,1100],[900,1100,0,1100],[0,1100,0,0],
                    [400,0,400,1100],[640,0,640,300],
                    [400,300,900,300],[400,700,900,700],
                    [0,280,400,280],[0,500,400,500],[0,800,400,800]],
            doors: [[2,0.278,'door',110,0],
                    [4,0.127,'door',80,0],[4,0.355,'door',70,2],[4,0.59,'door',80,0],[4,0.864,'door',70,2],
                    [6,0.24,'door',80,1],[6,0.74,'door',70,3],
                    [7,0.55,'door',90,0]],
            windows: [[0,0.12,'window',100],[0,0.85,'window',80],
                      [2,0.50,'window',150],[2,0.75,'window',100],
                      [1,0.20,'window',80],[1,0.50,'window',150],[1,0.85,'window',150],
                      [3,0.10,'window',100],[3,0.50,'window',150],[3,0.85,'window',100]],
            rooms: [
              ['厨房',   [[0,0],[400,0],[400,280],[0,280]]],
              ['卫生间', [[0,280],[400,280],[400,500],[0,500]]],
              ['老人房', [[0,500],[400,500],[400,800],[0,800]]],
              ['洗衣房', [[0,800],[400,800],[400,1100],[0,1100]]],
              ['楼梯间', [[400,0],[640,0],[640,300],[400,300]]],
              ['储藏间', [[640,0],[900,0],[900,300],[640,300]]],
              ['客厅',   [[400,300],[900,300],[900,700],[400,700]]],
              ['堂屋',   [[400,700],[900,700],[900,1100],[400,1100]]]
            ],
            furniture: [['table',200,140],['bed',200,650],['sofa',650,500],['table',650,950],['stair',520,150]]
          },
          {   // 2F
            walls: [[0,0,900,0],[900,0,900,1100],[900,1100,0,1100],[0,1100,0,0],
                    [400,0,400,1100],[640,0,640,300],
                    [400,300,900,300],[400,700,900,700],
                    [0,380,400,380],[0,620,400,620]],
            doors: [[6,0.24,'door',80,1],[6,0.74,'door',70,3],
                    [4,0.173,'door',80,0],[4,0.455,'door',70,2],[4,0.782,'door',80,0],
                    [7,0.50,'door',80,0]],
            windows: [[0,0.12,'window',120],[0,0.85,'window',80],
                      [2,0.15,'window',150],[2,0.75,'window',150],
                      [1,0.20,'window',150],[1,0.60,'window',150],[1,0.88,'window',120],
                      [3,0.10,'window',120],[3,0.62,'window',80]],
            rooms: [
              ['主卧',   [[0,0],[400,0],[400,380],[0,380]]],
              ['卫生间', [[0,380],[400,380],[400,620],[0,620]]],
              ['次卧',   [[0,620],[400,620],[400,1100],[0,1100]]],
              ['楼梯间', [[400,0],[640,0],[640,300],[400,300]]],
              ['储物间', [[640,0],[900,0],[900,300],[640,300]]],
              ['起居厅', [[400,300],[900,300],[900,700],[400,700]]],
              ['儿童房', [[400,700],[900,700],[900,1100],[400,1100]]]
            ],
            furniture: [['bed',200,190],['bed',200,860],['sofa',650,500],['bed',650,900]]
          }
        ]
      }
    },
    rurban3bay: {
      name: '农房 · 三开间带后院', group: '农村自建房', category: '带院子', area: 112, tags: '14×8m 正房 / 后院 · 堂屋',
      desc: '面宽 14m 的三开间正房：居中堂屋进深 8m 作待客与摆供，左间厨房带卧室，右间两卧一卫，屋后 3m 后院可种菜晒谷。',
      config: {
        walls: [[0,0,1400,0],[1400,0,1400,800],[1400,800,0,800],[0,800,0,0],
                [460,0,460,800],[940,0,940,800],
                [0,300,460,300],[940,380,1400,380],[940,560,1400,560]],
        doors: [[2,0.50,'door',120,0],
                [4,0.19,'door',80,0],[4,0.69,'door',80,2],
                [5,0.24,'door',80,1],[5,0.59,'door',70,3],[5,0.85,'door',70,1]],
        windows: [[0,0.16,'window',120],[0,0.50,'window',150],[0,0.86,'window',150],
                  [2,0.84,'window',150],
                  [1,0.10,'window',150],
                  [3,0.12,'window',150],[3,0.70,'window',100]],
        rooms: [
          ['厨房',   [[0,0],[460,0],[460,300],[0,300]]],
          ['卧室',   [[0,300],[460,300],[460,800],[0,800]]],
          ['堂屋',   [[460,0],[940,0],[940,800],[460,800]]],
          ['卧室',   [[940,0],[1400,0],[1400,380],[940,380]]],
          ['卫生间', [[940,380],[1400,380],[1400,560],[940,560]]],
          ['储藏间', [[940,560],[1400,560],[1400,800],[940,800]]],
          ['后院',   [[0,800],[1400,800],[1400,1100],[0,1100]], '#dfe8d5', 'grass']
        ],
        furniture: [['table',230,150],['bed',230,600],['bed',1150,190],
                    ['sofa',700,650],['table',700,420],['table',700,950]]
      }
    },
    rurbanyard: {
      name: '农房 · 带院小宅', group: '农村自建房', category: '带院子', area: 63, tags: '9×11m / 前院 · 堂屋',
      desc: '面宽 9m 的窄宅基地做法：正房 9×7m 五开间，正中堂屋带大门，屋前留 4m 深前院可种菜晾晒，院地按草地材质渲染。',
      config: {
        walls: [[0,0,900,0],[900,0,900,700],[900,700,0,700],[0,700,0,0],
                [380,0,380,700],[640,0,640,300],
                [0,230,380,230],[0,420,380,420],[380,300,900,300]],
        doors: [[2,0.29,'door',110,0],
                [4,0.16,'door',80,0],[4,0.46,'door',70,2],[4,0.80,'door',80,0],
                [8,0.25,'door',80,1],[8,0.75,'door',70,3]],
        windows: [[0,0.21,'window',100],[0,0.86,'window',80],
                  [1,0.20,'window',80],[1,0.60,'window',150],
                  [3,0.20,'window',120],[3,0.75,'window',100],
                  [2,0.70,'window',120]],
        rooms: [
          ['厨房',   [[0,0],[380,0],[380,230],[0,230]]],
          ['卫生间', [[0,230],[380,230],[380,420],[0,420]]],
          ['老人房', [[0,420],[380,420],[380,700],[0,700]]],
          ['楼梯间', [[380,0],[640,0],[640,300],[380,300]]],
          ['储藏间', [[640,0],[900,0],[900,300],[640,300]]],
          ['堂屋',   [[380,300],[900,300],[900,700],[380,700]]],
          ['前院',   [[0,700],[900,700],[900,1100],[0,1100]], '#dfe8d5', 'grass']
        ],
        furniture: [['bed',190,570],['stair',510,150],['sofa',640,590],['table',190,110],['table',450,900]]
      }
    }
  };

  var SAMPLE_META = Object.keys(SAMPLE_CONFIGS).map(function (id) {
    var c = SAMPLE_CONFIGS[id];
    return { id: id, name: c.name, group: c.group || '城镇住宅', category: c.category, area: c.area, tags: c.tags, desc: c.desc };
  });

  function buildSampleById(id) {
    var c = SAMPLE_CONFIGS[id];
    if (!c) throw new Error('示例不存在：' + id);
    var cfg = {};
    Object.keys(c.config).forEach(function (k) { cfg[k] = c.config[k]; });
    cfg.name = c.name;
    return buildSample(cfg);
  }

  function sampleState() { return buildSampleById('twobed'); }  // 默认示例（损坏数据回退用）

  function Model() {
    this.state = emptyState();
    this.selection = null;           // { type, id }
    this.listeners = [];
    this.history = [];
    this.hIndex = -1;
    this._saveTimer = null;
    this._load();
  }

  Model.prototype.subscribe = function (fn) { this.listeners.push(fn); return this; };
  Model.prototype.emit = function (what) {
    var self = this;
    this.listeners.forEach(function (fn) { fn(what || 'change', self); });
  };

  Model.prototype._snapshot = function () { return JSON.stringify(this.state); };
  Model.prototype._pushHistory = function (snapshot) {
    this.history = this.history.slice(0, this.hIndex + 1);
    this.history.push(snapshot || this._snapshot());
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.hIndex = this.history.length - 1;
  };

  Model.prototype.mutate = function (fn, what) {
    fn(this.state);
    // 历史栈保存的是「修改后的当前状态」，hIndex 始终指向它
    this._pushHistory();
    if (this.selection && !this.find(this.selection.type, this.selection.id)) this.selection = null;
    this.emit(what || 'change');
    this.scheduleSave();
  };

  Model.prototype.canUndo = function () { return this.hIndex > 0; };
  Model.prototype.canRedo = function () { return this.hIndex < this.history.length - 1; };
  Model.prototype.undo = function () {
    if (!this.canUndo()) return false;
    this.state = JSON.parse(this.history[--this.hIndex]);
    this.selection = null; this.emit('undo'); this.scheduleSave(); return true;
  };
  Model.prototype.redo = function () {
    if (!this.canRedo()) return false;
    this.state = JSON.parse(this.history[++this.hIndex]);
    this.selection = null; this.emit('redo'); this.scheduleSave(); return true;
  };

  Model.prototype.find = function (type, id) {
    var arr = this.state[COLLECTIONS[type]] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  };
  Model.prototype.each = function (type, fn) {
    var arr = this.state[COLLECTIONS[type]] || [];
    arr.forEach(fn);
  };
  Model.prototype.select = function (type, id) {
    this.selection = type && id ? { type: type, id: id } : null;
    this.emit('select');
  };

  Model.prototype.add = function (type, item) {
    item.id = nextId(this.state, type[0]);
    // 楼层归属：门窗跟随所在墙体，其余实体缺省落在一层
    if (type === 'opening') {
      var wall = this.find('wall', item.wallId);
      item.level = wall ? (wall.level || 0) : 0;
    } else if (typeof item.level !== 'number') {
      item.level = 0;
    }
    this.mutate(function (s) { s[COLLECTIONS[type]].push(item); }, 'add:' + type);
    this.select(type, item.id);
    return item;
  };
  /* 复制某层墙体与门窗到新楼层：自建房上下层开间进深一致，起手不用重画 */
  Model.prototype.copyLevelWalls = function (fromLevel, toLevel) {
    var self = this;
    this.mutate(function (s) {
      var map = {};
      s.walls.filter(function (w) { return (w.level || 0) === fromLevel; }).forEach(function (w) {
        var nw = { id: nextId(s, 'w'), x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2,
          thickness: w.thickness, level: toLevel };
        s.walls.push(nw); map[w.id] = nw.id;
      });
      s.openings.filter(function (o) { return map[o.wallId]; }).forEach(function (o) {
        s.openings.push({ id: nextId(s, 'o'), wallId: map[o.wallId], t: o.t, type: o.type,
          width: o.width, height: o.height, sill: o.sill, dir: o.dir, level: toLevel });
      });
    }, 'copyLevel:' + fromLevel + '>' + toLevel);
    void self;
  };

  /* 楼层数调整：增加时各层独立；减少时把超出范围的楼层构件一并移除 */  Model.prototype.setFloorCount = function (n) {
    var next = Math.round(Math.min(LIMITS.floorCount[1], Math.max(LIMITS.floorCount[0], n)));
    var self = this;
    this.mutate(function (s) {
      if (next < (s.floorCount || 1)) {
        var keep = function (it) { return (it.level || 0) < next; };
        s.walls = s.walls.filter(keep);
        s.rooms = s.rooms.filter(keep);
        s.furniture = s.furniture.filter(keep);
        var alive = {};
        s.walls.forEach(function (w) { alive[w.id] = true; });
        s.openings = s.openings.filter(function (o) { return alive[o.wallId]; });
        self.selection = null;
      }
      s.floorCount = next;
    }, 'floors:' + next);
    return next;
  };
  Model.prototype.update = function (type, id, patch) {
    this.mutate(function () {
      var it = this.find(type, id);
      if (!it) return;
      var next = {};
      Object.keys(patch).forEach(function (k) {
        var v = patch[k];
        if (typeof v === 'number') v = clampNum(k, v);
        next[k] = v;
      });
      // 门窗类型切换时联动窗台高与洞口高（门 0/210，窗 90/120）
      if (type === 'opening' && next.type && next.type !== it.type) {
        if (next.type === 'window') { next.sill = 90; next.height = 120; }
        else { next.sill = 0; next.height = 210; }
      }
      Object.keys(next).forEach(function (k) { it[k] = next[k]; });
    }.bind(this), 'update:' + type);
  };
  // 拖拽事务：拖动过程不写历史，结束时只记一次
  Model.prototype.beginDrag = function () { this._dragBefore = this._snapshot(); };
  Model.prototype.updateLive = function (type, id, patch) {
    var it = this.find(type, id);
    if (!it) return;
    Object.keys(patch).forEach(function (k) { it[k] = patch[k]; });
    this.emit('live');
  };
  Model.prototype.endDrag = function () {
    if (!this._dragBefore) return;
    var before = this._dragBefore; this._dragBefore = null;
    var after = this._snapshot();
    if (before === after) return;
    this.history = this.history.slice(0, this.hIndex + 1);
    this.history.push(after);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.hIndex = this.history.length - 1;
    this.emit('history'); this.scheduleSave();
  };
  Model.prototype.dependentsOf = function (type, id) {
    if (type !== 'wall') return 0;
    return this.state.openings.filter(function (o) { return o.wallId === id; }).length;
  };
  Model.prototype.remove = function (type, id) {
    var n = this.dependentsOf(type, id);
    this.mutate(function (s) {
      var key = COLLECTIONS[type];
      s[key] = s[key].filter(function (it) { return it.id !== id; });
      if (type === 'wall') s.openings = s.openings.filter(function (o) { return o.wallId !== id; });
    }, 'remove:' + type);
    if (this.selection && this.selection.id === id) this.selection = null;
    return n;
  };
  Model.prototype.clear = function () {
    this.selection = null;
    this.mutate(function (s) { s.walls = []; s.openings = []; s.rooms = []; s.furniture = []; s.floorCount = 1; }, 'clear');
  };
  Model.prototype.setSample = function () { return this.loadSample('twobed'); };
  Model.prototype.loadSample = function (id) {
    var s = buildSampleById(id);
    var checked = validateState(JSON.parse(JSON.stringify(s)));   // 载入前同样过校验
    this.selection = null;
    this.mutate(function (st) { Object.keys(checked).forEach(function (k) { st[k] = checked[k]; }); }, 'sample');
    return checked;
  };
  Model.prototype.reset = function () {
    var s = emptyState();
    this.selection = null;
    this.mutate(function (st) { Object.keys(s).forEach(function (k) { st[k] = s[k]; }); }, 'reset');
  };
  Model.prototype.setName = function (name) {
    this.state.name = name; this.emit('meta'); this.scheduleSave();
  };
  Model.prototype.setSetting = function (key, value) {
    var v = typeof value === 'number' ? clampNum(key, value) : value;
    this.mutate(function (s) { s.settings[key] = v; }, 'settings:' + key);
  };
  Model.prototype.setDecor = function (key, value) {
    var dd = decorDefaults();
    var v = value;
    if (typeof dd[key] === 'boolean') v = !!value;
    else if (typeof dd[key] === 'number') v = finite(value) ? clampNum(key, value) : dd[key];
    else v = typeof value === 'string' ? value : '';
    if (key === 'style' && !DECOR_STYLES[v]) v = dd.style;
    if (key === 'finish' && ['rough', 'simple', 'full'].indexOf(v) < 0) v = dd.finish;
    this.mutate(function (s) { s.decor[key] = v; }, 'decor:' + key);
  };
  Model.prototype.applyStyle = function (id) {
    var st = DECOR_STYLES[id];
    if (!st) return false;
    this.mutate(function (s) {
      // 切风格时清掉旧的单项覆盖，让整套配色一致生效
      s.decor.style = id;
      s.decor.floorType = ''; s.decor.floorColor = ''; s.decor.wallColor = '';
      s.decor.lightWarmth = st.warmth; s.decor.brightness = st.exposure;
    }, 'decor:style');
    return true;
  };
  Model.prototype.getDecor = function () { return effectiveDecor(this.state.decor); };

  Model.prototype.exportJSON = function () {
    return JSON.stringify({ format: 'tusheji-floorplan', version: 1, data: this.state }, null, 2);
  };
  Model.prototype.importJSON = function (text) {
    var obj = JSON.parse(text);
    var data = obj && obj.data ? obj.data : obj;
    // 在临时对象上校验并归一化，只有完全通过才替换当前 state
    var base = validateState(JSON.parse(JSON.stringify(data || null)));
    this.selection = null;
    this.mutate(function (s) { Object.keys(base).forEach(function (k) { s[k] = base[k]; }); }, 'import');
  };

  Model.prototype.scheduleSave = function () {
    var self = this;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(function () { self.save(); }, 250);
  };
  Model.prototype.save = function () {
    try { localStorage.setItem(STORE_KEY, this._snapshot()); this.emit('saved'); }
    catch (e) { this.emit('saveError', e); }
  };
  Model.prototype._load = function () {
    this.loadIssue = null;
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) throw new Error('empty');
      var s = JSON.parse(raw);
      this.state = validateState(s);
    } catch (e) {
      // 备份损坏原文，避免示例覆盖后不可恢复
      var corruptKey = STORE_KEY + '.corrupt.' + Date.now();
      try { localStorage.setItem(corruptKey, localStorage.getItem(STORE_KEY) || ''); } catch (ignore) {}
      this.state = sampleState();
      this.loadIssue = {
        message: '本地保存的数据无法读取，已载入示例。原始数据已备份（' + corruptKey + '），可导出检查。',
        key: corruptKey
      };
    }
    this.history = [this._snapshot()];
    this.hIndex = 0;
  };

  Model.FURNITURE_DEFAULTS = FURNITURE_DEFAULTS;
  Model.ROOM_COLORS = ROOM_COLORS;
  Model.DECOR_STYLES = DECOR_STYLES;
  Model.decorDefaults = decorDefaults;
  Model.SAMPLES = SAMPLE_META;
  Model.buildSample = buildSampleById;   // 供缩略图预览生成数据
  Model.prototype.roomArea = function (room) { return Geo.polygonArea(room.polygon) / 10000; }; // m²
  Model.prototype.wallLength = function (w) { return Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }); };

  /* 外墙判定：在墙中点两侧各取一个采样点，两侧都落在房间内才算内墙。
     院子（grass）是室外地面，所以正房朝院子那面墙仍算外墙，与实际施工口径一致。 */
  Model.prototype.isExteriorWall = function (w, state) {
    var s = state || this.state;
    var mx = (w.x1 + w.x2) / 2, my = (w.y1 + w.y2) / 2;
    var dx = w.x2 - w.x1, dy = w.y2 - w.y1, len = Math.hypot(dx, dy) || 1;
    var nx = -dy / len, ny = dx / len;
    var off = ((w.thickness || 20) / 2) + 6;
    var rooms = s.rooms.filter(function (r) {
      return (r.level || 0) === (w.level || 0) && r.floor !== 'grass';
    });
    if (!rooms.length) return false;
    var inside = function (sign) {
      var p = { x: mx + nx * off * sign, y: my + ny * off * sign };
      for (var i = 0; i < rooms.length; i++) {
        if (Geo.pointInPolygon(p, rooms[i].polygon)) return true;
      }
      return false;
    };
    return !(inside(1) && inside(-1));
  };

  /* 墙体统计：总长 / 外墙长 / 内墙长。lv 传 null 表示全楼，否则只算该层 */
  Model.prototype.wallStats = function (lv) {
    var self = this, s = this.state;
    var out = { count: 0, total: 0, outer: 0, inner: 0, outerCount: 0 };
    s.walls.forEach(function (w) {
      if (lv != null && (w.level || 0) !== lv) return;
      var len = Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 });
      out.count++; out.total += len;
      if (self.isExteriorWall(w, s)) { out.outer += len; out.outerCount++; } else out.inner += len;
    });
    return out;
  };  // 长度单位 cm

  global.Model = Model;
})(window);
