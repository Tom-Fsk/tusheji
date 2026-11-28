/* editor2d.js — 2D 平面图编辑器 */
(function (global) {
  'use strict';

  /* 制图室主题：暖纸 / 墨线 / 朱砂。2D 画布恒定浅色（图纸惯例，不随 UI 主题变化） */
  var THEME = {
    paper:'#faf8f1', room:'#f2ede0', roomLine:'#ddd5c0',
    ink:'#2b2924', inkSoft:'#5e584b', pencil:'#9e9682', pencilLight:'#c6bda5',
    accent:'#bd472f', accentFill:'rgba(189,71,47,.20)',
    grid:'#eae4d4', gridMajor:'#d4cbb4',
    wall:'#b5654a', wallEdge:'#7d3f28'   // 砖红墙体 + 深砖描边，参考施工图样式
  };

  function Editor2D(canvas, model, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.model = model;
    this.opts = opts || {};
    this.tool = 'select';
    this.level = 0;                    // 当前编辑楼层（0 基），只显示/命中本层构件
    this.scale = 0.45;
    this.ox = 60;
    this.oy = 60;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.gridSnap = true;
    this.spaceDown = false;
    this.wallStart = null;
    this.roomPoints = [];
    this.drag = null;
    this.panning = null;
    this.hover = null;
    this.mouseWorld = null;
    this.mouseScreen = null;
    this._pointers = new Map();       // 触摸多点追踪
    this._pinch = null;
    this._editLabels = [];            // 画布上可点击编辑的数值热区（每次 render 重建）
    this._editing = null;             // 当前就地编辑状态
    this._bind();
    this.resize();
    var self = this;
    if (window.ResizeObserver) new ResizeObserver(function () { self.resize(); }).observe(canvas.parentElement);
    else window.addEventListener('resize', function () { self.resize(); });
  }

  /* ---------- coordinate transform ---------- */
  Editor2D.prototype.toScreen = function (p) { return { x: p.x * this.scale + this.ox, y: p.y * this.scale + this.oy }; };
  Editor2D.prototype.toWorld = function (p) { return { x: (p.x - this.ox) / this.scale, y: (p.y - this.oy) / this.scale }; };
  Editor2D.prototype.evtPos = function (e) {
    var r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  Editor2D.prototype.snapP = function (p) {
    var g = this.model.state.settings.grid || 10;
    var q = this.toWorld(p);
    if (this.gridSnap && !this.spaceDown) q = Geo.snapPoint(q, g);
    return q;
  };

  /* ---------- canvas ---------- */
  Editor2D.prototype.resize = function () {
    var p = this.canvas.parentElement;
    var w = Math.max(10, p.clientWidth), h = Math.max(10, p.clientHeight);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.render();
    // 画布一开始可能还没布局出尺寸，这时候算不出缩放比，等拿到真实尺寸再补一次适配
    if (this._fitPending && w >= 80 && h >= 80) this.fit();
  };
  /* ---------- 楼层 ---------- */
  // 只认本层构件：绘制、命中、新建统一走这里，避免楼上楼下串层
  Editor2D.prototype.onLevel = function (o) { return (o.level || 0) === this.level; };
  Editor2D.prototype.setLevel = function (lv) {
    var fc = this.model.state.floorCount || 1;
    this.level = Geo.clamp(Math.round(lv), 0, fc - 1);
    this.cancelDraft();
    this.model.setSelection && this.model.setSelection(null);
    this.render();
    if (this.opts.onLevelChange) this.opts.onLevelChange(this.level);
  };

  Editor2D.prototype.fit = function () {
    var pts = [];
    var s = this.model.state;
    s.walls.forEach(function (w) { pts.push({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }); });
    s.furniture.forEach(function (f) { pts.push({ x: f.x - f.w / 2, y: f.y - f.d / 2 }, { x: f.x + f.w / 2, y: f.y + f.d / 2 }); });
    s.rooms.forEach(function (r) { r.polygon.forEach(function (p) { pts.push(p); }); });
    var host = this.canvas.parentElement;
    var W = host.clientWidth, H = host.clientHeight;
    // 尺寸还没就绪（例如 2D 面板隐藏、页面刚打开）：先别算，否则会把缩放压到 4%
    if (W < 80 || H < 80) { this._fitPending = true; return; }
    this._fitPending = false;
    if (!pts.length) { this.scale = 0.45; this.ox = W / 2; this.oy = H / 2; this.render(); return; }
    var minx = Math.min.apply(null, pts.map(function (p) { return p.x; }));
    var maxx = Math.max.apply(null, pts.map(function (p) { return p.x; }));
    var miny = Math.min.apply(null, pts.map(function (p) { return p.y; }));
    var maxy = Math.max.apply(null, pts.map(function (p) { return p.y; }));
    var pad = 96;   // 外圈还要画两道尺寸链，留白比原来更宽（手机端的更紧留白见 js/mobile.js）
    var sc = Math.min((W - pad * 2) / Math.max(1, maxx - minx), (H - pad * 2) / Math.max(1, maxy - miny));
    this.scale = Geo.clamp(sc, 0.04, 4);
    this.ox = W / 2 - (minx + maxx) / 2 * this.scale;
    this.oy = H / 2 - (miny + maxy) / 2 * this.scale;
    this.render();
  };

  /* ---------- events ---------- */
  Editor2D.prototype._bind = function () {
    var self = this, c = this.canvas;
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); self.cancelDraft(); });
    c.addEventListener('pointerdown', function (e) {
      self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (self._pointers.size === 2) { self._beginPinch(); return; }
      if (self._pointers.size > 2) return;
      self.onDown(e);
    });
    c.addEventListener('pointermove', function (e) {
      if (self._pointers.has(e.pointerId)) self._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (self._pinch) { self._movePinch(); return; }
      self.onMove(e);
    });
    window.addEventListener('pointerup', function (e) { self._endPointer(e); });
    window.addEventListener('pointercancel', function (e) { self._endPointer(e); });
    c.addEventListener('dblclick', function (e) { self.onDblClick(e); });
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = self.evtPos(e), before = self.toWorld(p);
      var factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      self.scale = Geo.clamp(self.scale * factor, 0.04, 6);
      var after = self.toWorld(p);
      self.ox += (after.x - before.x) * self.scale;
      self.oy += (after.y - before.y) * self.scale;
      self.render();
    }, { passive: false });
  };

  Editor2D.prototype._notifyDraft = function () {
    if (this.opts.onDraftChange) this.opts.onDraftChange({
      canFinishRoom: this.roomPoints.length >= 3,
      draft: !!(this.roomPoints.length || this.wallStart)
    });
  };
  Editor2D.prototype.setTool = function (t) {
    this.tool = t;
    this.cancelDraft();
    this.canvas.style.cursor = t === 'pan' ? 'grab' : t === 'select' ? 'default' : 'crosshair';
    this._notifyDraft();
    this.render();
  };
  Editor2D.prototype.cancelDraft = function () {
    if (this.wallStart || this.roomPoints.length) {
      this.wallStart = null; this.roomPoints = []; this.render();
    }
    this._notifyDraft();
  };

  /* 墙终点：正交模式（settings.ortho）下强制锁到 0/90/180/270°，画墙横平竖直；
     按住 Shift 临时改用 settings.angleSnap 吸附，可画斜墙；两者都关时完全自由。
     返回 angle 供草稿标注与状态栏使用。 */
  Editor2D.prototype._wallEnd = function (p) {
    var a = this.wallStart;
    if (!a) return { x: p.x, y: p.y, angle: null };
    var st = this.model.state.settings;
    var step = this._shiftHeld ? (st.angleSnap || 0) : (st.ortho ? 90 : 0);
    if (step > 0) return Geo.snapAngle(a, p, step);
    var dx = p.x - a.x, dy = p.y - a.y;
    var deg = Math.round(Math.atan2(dy, dx) * 180 / Math.PI);
    return { x: p.x, y: p.y, angle: ((deg % 360) + 360) % 360 };
  };

  Editor2D.prototype.onDown = function (e) {
    var sp = this.evtPos(e);
    this._shiftHeld = e.shiftKey;
    var p = this.snapP(sp);
    this.mouseWorld = p; this.mouseScreen = sp;
    if (e.button === 1 || this.tool === 'pan' || this.spaceDown) {
      this.panning = { sx: sp.x, sy: sp.y, ox: this.ox, oy: this.oy };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    if (this.tool === 'select') {
      // 数值标签点击优先：就地编辑墙长 / 房间名 / 家具尺寸
      var lab = this.hitLabel(sp);
      if (lab) { this.openInlineEdit(lab); return; }
      var hit = this.hitTest(sp, p);
      if (hit) {
        this.model.select(hit.type, hit.id);
        this.model.beginDrag();
        this.drag = { type: hit.type, id: hit.id, part: hit.part, start: p, orig: JSON.parse(JSON.stringify(hit.item)) };
      } else {
        this.model.select(null);
        this.panning = { sx: sp.x, sy: sp.y, ox: this.ox, oy: this.oy };
      }
      return;
    }
    if (this.tool === 'delete') {
      var h = this.hitTest(sp, p);
      if (h) {
        if (this.opts.onBeforeRemove && this.opts.onBeforeRemove(h.type, h.id) === false) return;
        this.model.remove(h.type, h.id);
      }
      return;
    }
    if (this.tool === 'wall') {
      if (!this.wallStart) this.wallStart = p;
      else {
        var b = this._wallEnd(p);
        if (Geo.dist(this.wallStart, b) >= 5) {
          var a = this.wallStart;
          this.model.add('wall', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, thickness: this.model.state.settings.wallThickness, level: this.level });
          this.wallStart = { x: b.x, y: b.y };
        }
      }
      this.render();
      return;
    }
    if (this.tool === 'room') {
      if (this.roomPoints.length >= 3 && Geo.dist(p, this.roomPoints[0]) * this.scale < 12) { this.finishRoom(); return; }
      this.roomPoints.push(p);
      this._notifyDraft();
      this.render();
      return;
    }
    if (this.tool === 'door' || this.tool === 'window') {
      var w = this.nearestWall(p, 26 / this.scale);
      if (!w) { this.opts.onToast && this.opts.onToast('请点击墙体放置' + (this.tool === 'door' ? '门' : '窗')); return; }
      var L = Geo.dist(w.a, w.b);
      var def = this.tool === 'door' ? { width: 80, height: 210, sill: 0 } : { width: 120, height: 120, sill: 90 };
      // 边界：墙过短时拒绝放置，避免除零产生 Infinity 污染导出数据
      if (L < 40) { this.opts.onToast && this.opts.onToast('墙体过短，请先加长墙体再放置门窗'); return; }
      var width = Math.min(def.width, Math.max(20, L - 40));
      var half = width / 2 / L;
      var tt = Geo.clamp(w.proj.t, Math.min(0.49, half + 0.02), Math.max(0.51, 1 - half - 0.02));
      var dir = this.tool === 'door' ? 0 : -1;
      this.model.add('opening', { wallId: w.item.id, t: tt, type: this.tool, width: width, height: def.height, sill: def.sill, dir: dir });
      return;
    }
    if (this.tool === 'sofa' || this.tool === 'bed' || this.tool === 'table' || this.tool === 'stair') {
      var d = Model.FURNITURE_DEFAULTS[this.tool];
      this.model.add('furniture', { type: this.tool, x: p.x, y: p.y, w: d.w, d: d.d, h: d.h, rot: 0, level: this.level });
      return;
    }
  };

  Editor2D.prototype.onMove = function (e) {
    var sp = this.evtPos(e);
    this._shiftHeld = e.shiftKey;
    var p = this.snapP(sp);
    this.mouseWorld = p; this.mouseScreen = sp;
    var angle = null;
    if (this.tool === 'wall' && this.wallStart) {
      var end = this._wallEnd(p);
      angle = end.angle;
    } else if (this.hover) {
      var hpart = this.hover.split(':');
      var hw = this.model.find(hpart[0], hpart[1]);
      if (hw && hpart[0] === 'wall') {
        var ad = Math.atan2(hw.y2 - hw.y1, hw.x2 - hw.x1) * 180 / Math.PI;
        angle = ((Math.round(ad) % 360) + 360) % 360;
      }
    }
    this.opts.onStatus && this.opts.onStatus({
      coord: Math.round(p.x) + ', ' + Math.round(p.y),
      scale: Math.round(this.scale * 100) + '%',
      angle: angle
    });
    if (this.panning) {
      this.ox = this.panning.ox + (sp.x - this.panning.sx);
      this.oy = this.panning.oy + (sp.y - this.panning.sy);
      this.render(); return;
    }
    if (this.drag) {
      var dx = p.x - this.drag.start.x, dy = p.y - this.drag.start.y;
      var o = this.drag.orig, patch = null;
      if (this.drag.type === 'wall') {
        if (this.drag.part === 'a') patch = { x1: o.x1 + dx, y1: o.y1 + dy };
        else if (this.drag.part === 'b') patch = { x2: o.x2 + dx, y2: o.y2 + dy };
        else patch = { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy };
        // 正交模式拖端点：只保留水平或垂直分量，墙始终横平竖直；Shift 临时解除
        if (this.model.state.settings.ortho && !this._shiftHeld && (this.drag.part === 'a' || this.drag.part === 'b')) {
          var fixed = this.drag.part === 'a' ? { x: o.x2, y: o.y2 } : { x: o.x1, y: o.y1 };
          var free = this.drag.part === 'a' ? { x: patch.x1, y: patch.y1 } : { x: patch.x2, y: patch.y2 };
          var orthoPt = Geo.ortho(fixed, free);
          if (this.drag.part === 'a') { patch.x1 = orthoPt.x; patch.y1 = orthoPt.y; }
          else { patch.x2 = orthoPt.x; patch.y2 = orthoPt.y; }
        }
      } else if (this.drag.type === 'furniture') {
        patch = { x: o.x + dx, y: o.y + dy };
      } else if (this.drag.type === 'room') {
        patch = { polygon: o.polygon.map(function (q) { return { x: q.x + dx, y: q.y + dy }; }) };
      } else if (this.drag.type === 'opening') {
        var wall = this.model.find('wall', o.wallId);
        if (wall) {
          var pr = Geo.project(p, { x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 });
          var L = Geo.dist({ x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 });
          if (L >= 1) {
            var half = Math.min(o.width / 2, L * 0.48) / L;
            patch = { t: Geo.clamp(pr.t, Math.min(0.49, half + 0.02), Math.max(0.51, 1 - half - 0.02)) };
          }
        }
      }
      if (patch) this.model.updateLive(this.drag.type, this.drag.id, patch);
      return;
    }
    // 数值标签 hover：光标提示可编辑
    var lab = this.tool === 'select' ? this.hitLabel(sp) : null;
    this.canvas.style.cursor = lab ? 'text' : (this.tool === 'pan' ? 'grab' : this.tool === 'select' ? 'default' : 'crosshair');
    var hit = this.hitTest(sp, p);
    var key = hit ? hit.type + ':' + hit.id + ':' + (hit.part || '') : '';
    if (key !== this.hover || lab) { this.hover = key; if (!lab) this.render(); }
  };

  Editor2D.prototype.onUp = function () {
    if (this.drag) { this.model.endDrag(); this.drag = null; }
    if (this.panning) { this.panning = null; this.canvas.style.cursor = this.tool === 'pan' ? 'grab' : ''; }
  };

  /* ---------- 触摸：双指缩放 / 双指平移 ---------- */
  Editor2D.prototype._endPointer = function (e) {
    this._pointers.delete(e.pointerId);
    if (this._pointers.size < 2 && this._pinch) {
      this._pinch = null;
      this.panning = null;
      this._notifyDraft && this._notifyDraft();
    }
    if (!this._pinch) this.onUp(e);
  };
  Editor2D.prototype._pinchState = function () {
    var pts = [];
    this._pointers.forEach(function (p) { pts.push(p); });
    if (pts.length < 2) return null;
    var mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    return { dist: Math.max(1, Geo.dist(pts[0], pts[1])), mid: mid };
  };
  Editor2D.prototype._beginPinch = function () {
    var st = this._pinchState();
    if (!st) return;
    if (this.drag) { this.model.endDrag(); this.drag = null; }
    this.panning = null;
    var sp = this.evtPos({ clientX: st.mid.x, clientY: st.mid.y });
    this._pinch = { dist: st.dist, scale: this.scale, world: this.toWorld(sp), ox: this.ox, oy: this.oy };
    this._notifyDraft && this._notifyDraft();
  };
  Editor2D.prototype._movePinch = function () {
    var st = this._pinchState();
    if (!st || !this._pinch) return;
    var factor = st.dist / this._pinch.dist;
    this.scale = Geo.clamp(this._pinch.scale * factor, 0.04, 6);
    var sp = this.evtPos({ clientX: st.mid.x, clientY: st.mid.y });
    // 以两指中点为锚点：缩放后保持锚点世界坐标不变
    this.ox = sp.x - this._pinch.world.x * this.scale;
    this.oy = sp.y - this._pinch.world.y * this.scale;
    this.render();
  };

  Editor2D.prototype.onDblClick = function (e) {
    if (this.tool === 'room' && this.roomPoints.length >= 3) this.finishRoom();
  };
  Editor2D.prototype.finishRoom = function () {
    var pts = this.roomPoints.slice();
    if (pts.length < 3) { this.roomPoints = []; this._notifyDraft(); return; }
    // PROD-07：自交多边形面积计算不可信，闭合前拦截并保留草稿供调整
    if (Geo.polygonSelfIntersects(pts)) {
      this.opts.onToast && this.opts.onToast('房间边界存在交叉，请调整顶点后再闭合（Esc 取消重画）');
      return;
    }
    this.roomPoints = [];
    this._notifyDraft();
    var colors = Model.ROOM_COLORS;
    var sameLevel = this.model.state.rooms.filter(function (r) { return (r.level || 0) === this.level; }).length;
    this.model.add('room', { name: '房间 ' + (sameLevel + 1), polygon: pts, color: colors[sameLevel % colors.length], level: this.level });
  };

  /* ---------- PNG 导出：高分辨率图纸 + 标题栏（PROD-01） ----------
     临时把渲染上下文切到离屏画布，复用全部绘制逻辑；
     导出时隐藏选中高亮 / 草稿 / 网格，完成后还原并重绘屏幕。 */
  Editor2D.prototype.exportPNG = function () {
    var s = this.model.state, self = this;
    var lv = this.level;
    var pts = [];
    s.walls.forEach(function (w) { if ((w.level || 0) === lv) pts.push({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }); });
    s.rooms.forEach(function (r) { if ((r.level || 0) === lv) r.polygon.forEach(function (p) { pts.push(p); }); });
    s.furniture.forEach(function (f) { if ((f.level || 0) === lv) pts.push({ x: f.x - f.w, y: f.y - f.d }, { x: f.x + f.w, y: f.y + f.d }); });
    if (!pts.length) return null;
    var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    pts.forEach(function (p) {
      if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x;
      if (p.y < miny) miny = p.y; if (p.y > maxy) maxy = p.y;
    });
    var pad = 120, foot = 64;   // 外圈两道尺寸链 + 指北针，导出留白要够
    var sc = Geo.clamp(1800 / Math.max(maxx - minx, maxy - miny, 1), 0.15, 3);
    var W = Math.round((maxx - minx) * sc + pad * 2);
    var H = Math.round((maxy - miny) * sc + pad * 2 + foot);
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d');
    var save = {
      canvas: this.canvas, ctx: this.ctx, scale: this.scale, ox: this.ox, oy: this.oy, dpr: this.dpr,
      sel: this.model.selection, wallStart: this.wallStart, roomPoints: this.roomPoints,
      grid: s.settings.showGrid
    };
    this.canvas = cv; this.ctx = ctx; this.dpr = 1; this.scale = sc;
    this.ox = pad - minx * sc; this.oy = pad - miny * sc;
    this.model.selection = null; this.wallStart = null; this.roomPoints = [];
    s.settings.showGrid = false;
    this.render();
    // 标题栏：项目名 / 统计 / 落款
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = THEME.paper; ctx.fillRect(0, H - foot, W, foot);
    ctx.strokeStyle = THEME.gridMajor; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, H - foot + .5); ctx.lineTo(W, H - foot + .5); ctx.stroke();
    var area = 0, wallLen = 0;
    var levelRooms = s.rooms.filter(function (r) { return (r.level || 0) === lv; });
    var levelWalls = s.walls.filter(function (w) { return (w.level || 0) === lv; });
    levelRooms.forEach(function (r) { if (r.floor !== 'grass') area += self.model.roomArea(r); });
    levelWalls.forEach(function (w) { wallLen += Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }); });
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.fillStyle = THEME.ink; ctx.font = '600 20px -apple-system, "PingFang SC", sans-serif';
    var fc = s.floorCount || 1;
    ctx.fillText((s.name || '未命名户型') + (fc > 1 ? '  ·  ' + (lv + 1) + ' 层' : ''), 24, H - foot / 2 - 10);
    ctx.fillStyle = THEME.pencil; ctx.font = '12px -apple-system, "PingFang SC", sans-serif';
    var wsx = self.model.wallStats(lv);
    ctx.fillText('房间 ' + levelRooms.length + ' · 面积合计 ' + area.toFixed(1) + ' m² · 墙体 ' + levelWalls.length +
      ' 段（' + (wsx.total / 100).toFixed(1) + ' m，外墙 ' + (wsx.outer / 100).toFixed(1) + ' m）· 墙高 ' +
      s.settings.wallHeight + ' cm', 24, H - foot / 2 + 13);
    ctx.textAlign = 'right';
    ctx.fillText('拓舍计 · 户型平面图  ' + new Date().toLocaleDateString('zh-CN'), W - 24, H - foot / 2);
    var url = cv.toDataURL('image/png');
    // 还原现场
    this.canvas = save.canvas; this.ctx = save.ctx; this.scale = save.scale;
    this.ox = save.ox; this.oy = save.oy; this.dpr = save.dpr;
    this.model.selection = save.sel; this.wallStart = save.wallStart; this.roomPoints = save.roomPoints;
    s.settings.showGrid = save.grid;
    this.render();
    return url;
  };

  /* ---------- 画布就地数值编辑 ---------- */
  Editor2D.prototype.hitLabel = function (sp) {
    if (this._editing) return null;
    for (var i = this._editLabels.length - 1; i >= 0; i--) {
      var l = this._editLabels[i];
      if (sp.x >= l.x && sp.x <= l.x + l.w && sp.y >= l.y && sp.y <= l.y + l.h) return l;
    }
    return null;
  };
  Editor2D.prototype.openInlineEdit = function (lab) {
    var self = this;
    this.closeInlineEdit();
    var host = this.canvas.parentElement;
    var box = document.createElement('div');
    box.className = 'inline-edit';
    var input = document.createElement('input');
    input.type = lab.kind === 'number' ? 'number' : 'text';
    if (lab.kind === 'number') { input.step = lab.step || 1; if (lab.min != null) input.min = lab.min; }
    input.value = lab.value;
    input.setAttribute('aria-label', lab.hint || '修改数值');
    box.appendChild(input);
    var tip = document.createElement('span');
    tip.className = 'inline-edit-tip';
    tip.textContent = lab.hint || '';
    box.appendChild(tip);
    // 定位：标签中心对齐输入框中心，且不越出画布
    var bw = lab.kind === 'number' ? 96 : 150;
    var left = Math.max(4, Math.min(host.clientWidth - bw - 4, lab.cx - bw / 2));
    var top = Math.max(4, Math.min(host.clientHeight - 40, lab.cy - 18));
    box.style.left = left + 'px'; box.style.top = top + 'px';
    box.style.width = bw + 'px';
    host.appendChild(box);
    this._editing = { box: box, input: input, lab: lab };
    input.focus(); input.select();

    function commit(save) {
      if (!self._editing) return;
      var raw = input.value, labRef = self._editing.lab;
      self.closeInlineEdit();
      if (!save) return;
      var val = labRef.kind === 'number' ? parseFloat(raw) : raw.trim();
      if (labRef.kind === 'number' && (!isFinite(val) || val < labRef.min || val > labRef.max)) {
        self.opts.onToast && self.opts.onToast('请输入 ' + labRef.min + '–' + labRef.max + ' 之间的数值');
        return;
      }
      if (labRef.kind === 'text' && !val) return;
      self.applyLabelEdit(labRef, val);
    }
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    });
    input.addEventListener('blur', function () { commit(true); });
  };
  Editor2D.prototype.closeInlineEdit = function () {
    if (!this._editing) return;
    var box = this._editing.box;
    if (box && box.parentNode) box.parentNode.removeChild(box);
    this._editing = null;
  };
  Editor2D.prototype.applyLabelEdit = function (lab, val) {
    var m = this.model;
    if (lab.type === 'wall') {
      var w = m.find('wall', lab.id);
      if (!w) return;
      if (lab.prop === 'thickness') {   // 直接点画布上的「厚20」小标改墙厚
        m.update('wall', lab.id, { thickness: val });
        this.opts.onToast && this.opts.onToast('墙厚已改为 ' + Math.round(val) + ' cm');
        return;
      }
      var dx = w.x2 - w.x1, dy = w.y2 - w.y1;
      var L = Math.sqrt(dx * dx + dy * dy);
      if (L < 0.01) return;
      var k = val / L;
      m.update('wall', lab.id, { x2: w.x1 + dx * k, y2: w.y1 + dy * k });
      this.opts.onToast && this.opts.onToast('墙长已改为 ' + Math.round(val) + ' cm');
    } else if (lab.type === 'room') {
      m.update('room', lab.id, { name: val });
    } else if (lab.type === 'furniture') {
      var patch = {}; patch[lab.prop] = val;
      m.update('furniture', lab.id, patch);
      this.opts.onToast && this.opts.onToast('尺寸已更新');
    }
  };

  /* ---------- hit testing ---------- */
  Editor2D.prototype.nearestWall = function (p, maxDist) {
    var best = null, s = this.model.state, self = this;
    for (var i = 0; i < s.walls.length; i++) {
      var w = s.walls[i];
      if (!self.onLevel(w)) continue;
      var a = { x: w.x1, y: w.y1 }, b = { x: w.x2, y: w.y2 };
      var pr = Geo.project(p, a, b);
      if (pr.dist <= maxDist && (!best || pr.dist < best.proj.dist)) best = { item: w, a: a, b: b, proj: pr };
    }
    return best;
  };
  Editor2D.prototype.hitTest = function (sp, p) {
    var s = this.model.state, sel = this.model.selection, self = this;
    // 端点手柄优先
    if (sel && sel.type === 'wall') {
      var w0 = this.model.find('wall', sel.id);
      if (w0 && this.onLevel(w0)) {
        if (Geo.dist(sp, this.toScreen({ x: w0.x1, y: w0.y1 })) < 9) return { type: 'wall', id: w0.id, item: w0, part: 'a' };
        if (Geo.dist(sp, this.toScreen({ x: w0.x2, y: w0.y2 })) < 9) return { type: 'wall', id: w0.id, item: w0, part: 'b' };
      }
    }
    // 家具
    for (var i = s.furniture.length - 1; i >= 0; i--) {
      var f = s.furniture[i];
      if (!self.onLevel(f)) continue;
      var local = this.localFurniture(p, f);
      if (Math.abs(local.x) <= f.w / 2 && Math.abs(local.y) <= f.d / 2) return { type: 'furniture', id: f.id, item: f };
    }
    // 门窗
    for (var j = s.openings.length - 1; j >= 0; j--) {
      var o = s.openings[j];
      if (!self.onLevel(o)) continue;
      var wall = this.model.find('wall', o.wallId);
      if (!wall) continue;
      var op = this.openingPoints(o, wall);
      if (Geo.pointSegDist(p, op.a, op.b) <= 16 / this.scale) return { type: 'opening', id: o.id, item: o };
    }
    // 墙
    var wr = this.nearestWall(p, Math.max(10 / this.scale, 12));
    if (wr) return { type: 'wall', id: wr.item.id, item: wr.item };
    // 房间
    for (var k = s.rooms.length - 1; k >= 0; k--) {
      if (!self.onLevel(s.rooms[k])) continue;
      if (Geo.pointInPolygon(p, s.rooms[k].polygon)) return { type: 'room', id: s.rooms[k].id, item: s.rooms[k] };
    }
    return null;
  };
  Editor2D.prototype.localFurniture = function (p, f) {
    var a = -f.rot * Math.PI / 180, dx = p.x - f.x, dy = p.y - f.y;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
  };
  Editor2D.prototype.openingPoints = function (o, wall) {
    var L = Geo.dist({ x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 }) || 1;
    var half = Math.min(o.width / 2, L * 0.48);
    return {
      a: Geo.alongWall(wall, Geo.clamp(o.t - half / L, 0, 1)),
      b: Geo.alongWall(wall, Geo.clamp(o.t + half / L, 0, 1))
    };
  };
  Editor2D.prototype.roomAt = function (p) {
    var rs = this.model.state.rooms, self = this;
    for (var i = 0; i < rs.length; i++) {
      if (!self.onLevel(rs[i])) continue;
      if (Geo.pointInPolygon(p, rs[i].polygon)) return rs[i];
    }
    return null;
  };

  /* ---------- rendering ---------- */
  Editor2D.prototype.render = function () {
    var ctx = this.ctx, S = this.scale, self = this;
    this._editLabels = [];
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    var W = this.canvas.width / this.dpr, H = this.canvas.height / this.dpr;
    ctx.fillStyle = THEME.paper; ctx.fillRect(0, 0, W, H);
    if (this.model.state.settings.showGrid) this.drawGrid(ctx, W, H);
    var s = this.model.state;

    // 下层参考：用极淡的铅线勾出楼下墙位，方便上下层对齐（不参与命中）
    if (this.level > 0) {
      ctx.save();
      ctx.strokeStyle = THEME.pencilLight; ctx.globalAlpha = 0.45; ctx.lineWidth = 1;
      ctx.setLineDash([6, 5]);
      s.walls.forEach(function (w) {
        if ((w.level || 0) !== self.level - 1) return;
        var a = self.toScreen({ x: w.x1, y: w.y1 }), b = self.toScreen({ x: w.x2, y: w.y2 });
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      });
      ctx.restore();
    }

    // 房间填充（仅本层）
    var roomLabels = [];   // 房间名与面积最后绘制，避免被家具盖住
    s.rooms.forEach(function (r) {
      if (!r.polygon.length) return;
      if ((r.level || 0) !== self.level) return;
      ctx.beginPath();
      r.polygon.forEach(function (p, i) { var q = self.toScreen(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      ctx.closePath();
      ctx.fillStyle = r.color || '#eef2f8'; ctx.fill();
      ctx.strokeStyle = THEME.roomLine; ctx.lineWidth = 1; ctx.stroke();
      if (S > 0.12) {
        var c = self.toScreen(Geo.polygonCentroid(r.polygon));
        roomLabels.push({ room: r, c: c });
        // 房间名热区（点击改名）
        var nameW = Math.max(48, ctx.measureText(r.name).width + 16);
        self._editLabels.push({ type: 'room', id: r.id, kind: 'text', value: r.name, hint: '房间名称',
          cx: c.x, cy: c.y - 4, x: c.x - nameW / 2, y: c.y - 16, w: nameW, h: 17 });
      }
    });

    // 墙体（仅本层）：砖红墙身 + 深砖描边，外墙再厚一档，贴近参考施工图
    s.walls.forEach(function (w) {
      if ((w.level || 0) !== self.level) return;
      var ext = self.model.isExteriorWall(w, s);
      self.drawWall(ctx, w, THEME.wallEdge, false, (ext ? 4 : 0) + 2);  // 描边
      self.drawWall(ctx, w, THEME.wall, false, ext ? 4 : 0);           // 墙身
    });

    // 门窗：开洞 + 符号
    s.openings.forEach(function (o) {
      if ((o.level || 0) !== self.level) return;
      var wall = self.model.find('wall', o.wallId);
      if (!wall) return;
      var pts = self.openingPoints(o, wall);
      var a = self.toScreen(pts.a), b = self.toScreen(pts.b);
      var mid = { x: (pts.a.x + pts.b.x) / 2, y: (pts.a.y + pts.b.y) / 2 };
      var room = self.roomAt(mid);
      var gapColor = room ? (room.color || THEME.room) : THEME.paper;
      var thick = (wall.thickness || 20) * S + 2;
      ctx.save();
      ctx.strokeStyle = gapColor; ctx.lineWidth = thick; ctx.lineCap = 'butt';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.strokeStyle = THEME.pencil; ctx.lineWidth = 1;
      if (o.type === 'window') {
        var ang = Math.atan2(b.y - a.y, b.x - a.x), nx = -Math.sin(ang), ny = Math.cos(ang);
        var off = thick / 2 - 1;
        [-off, off].forEach(function (d) {
          ctx.beginPath(); ctx.moveTo(a.x + nx * d, a.y + ny * d); ctx.lineTo(b.x + nx * d, b.y + ny * d); ctx.stroke();
        });
      } else {
        // 门的四种开向：bit0 合页端（0=a / 1=b），bit1 开启侧（0=+90° / 1=-90°）
        var d = Geo.dist(pts.a, pts.b) * S;
        var angD = Math.atan2(b.y - a.y, b.x - a.x);
        var dir = o.dir || 0;
        var hingeAtB = (dir & 1) === 1;
        var sign = (dir & 2) ? -1 : 1;
        var H = hingeAtB ? b : a;
        var closeAng = hingeAtB ? angD + Math.PI : angD;
        var openAng = closeAng + sign * Math.PI / 2;
        // 门扇（实线）
        ctx.strokeStyle = THEME.inkSoft; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(H.x, H.y);
        ctx.lineTo(H.x + Math.cos(openAng) * d, H.y + Math.sin(openAng) * d); ctx.stroke();
        // 开启轨迹（细弧）
        ctx.strokeStyle = THEME.pencilLight; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(H.x, H.y, d, closeAng, openAng, sign < 0); ctx.stroke();
        // 合页轴心：小圆点，方向一眼可辨
        ctx.fillStyle = THEME.accent;
        ctx.beginPath(); ctx.arc(H.x, H.y, 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    });

    // 家具（仅本层）
    s.furniture.forEach(function (f) {
      if ((f.level || 0) !== self.level) return;
      self.drawFurniture(ctx, f);
    });

    // 房间名与面积：压在家具之上绘制，带纸色底衬，保证与家具标签重叠时仍清晰
    roomLabels.forEach(function (l) {
      var r = l.room, c = l.c, areaTxt = self.model.roomArea(r).toFixed(1) + ' m²';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.font = '500 13px -apple-system, "PingFang SC", sans-serif';
      var wName = ctx.measureText(r.name).width;
      ctx.font = '11px -apple-system, sans-serif';
      var wArea = ctx.measureText(areaTxt).width;
      var bw = Math.max(wName, wArea) + 14, bh = 32;
      ctx.fillStyle = 'rgba(250,248,241,.88)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(c.x - bw / 2, c.y - 21, bw, bh, 3);
      else ctx.rect(c.x - bw / 2, c.y - 21, bw, bh);
      ctx.fill();
      ctx.fillStyle = THEME.inkSoft; ctx.font = '500 13px -apple-system, "PingFang SC", sans-serif';
      ctx.fillText(r.name, c.x, c.y - 4);
      ctx.fillStyle = THEME.pencil; ctx.font = '11px -apple-system, sans-serif';
      ctx.fillText(areaTxt, c.x, c.y + 9);
    });

    // 选中高亮
    var sel = this.model.selection;
    if (sel) {
      var it = this.model.find(sel.type, sel.id);
      if (it) {
        ctx.save();
        ctx.strokeStyle = THEME.accent; ctx.lineWidth = 2; ctx.setLineDash([5, 3]);
        if (sel.type === 'wall') {
          this.drawWall(ctx, it, THEME.accentFill, true);
          ctx.setLineDash([]); ctx.fillStyle = THEME.paper; ctx.strokeStyle = THEME.accent;
          [{x:it.x1,y:it.y1},{x:it.x2,y:it.y2}].forEach(function (p) {
            var q = self.toScreen(p); ctx.beginPath(); ctx.arc(q.x, q.y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          });
        } else if (sel.type === 'room') {
          ctx.beginPath(); it.polygon.forEach(function (p, i) { var q = self.toScreen(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
          ctx.closePath(); ctx.stroke();
        } else if (sel.type === 'furniture') {
          var c = this.toScreen(it), r = this.furnitureRect(it);
          ctx.strokeRect(c.x - r.w / 2, c.y - r.h / 2, r.w, r.h);
        } else if (sel.type === 'opening') {
          var wl = this.model.find('wall', it.wallId);
          if (wl) { var op = this.openingPoints(it, wl), p1 = this.toScreen(op.a), p2 = this.toScreen(op.b); ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke(); }
        }
        ctx.restore();
      }
    }

    // 尺寸：每段墙都贴一个墙厚小标；长度只标在内墙上（外墙长度由外圈尺寸链给出，不重复标）
    if (S > 0.16) {
      var cents = roomLabels.map(function (l) { return l.c; });   // 房间名位置，用来给长度标注避让
      self._dimSpots = [];
      s.walls.forEach(function (w) {
        if ((w.level || 0) !== self.level) return;
        self.drawDimension(ctx, w, !self.model.isExteriorWall(w, s), cents);
      });
    }

    // 外圈尺寸链（开间/进深分段 + 总尺寸）+ 指北针，做出施工图那种标注效果
    self.drawOutlineDims(ctx);
    self.drawNorthArrow(ctx, W);

    // 草稿
    ctx.save();
    if (this.wallStart && this.mouseWorld) {
      var end = this._wallEnd(this.mouseWorld);
      var a = this.toScreen(this.wallStart);
      var b = this.toScreen(end);
      ctx.strokeStyle = THEME.accent; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = THEME.accent;
      ctx.beginPath(); ctx.arc(a.x, a.y, 4, 0, Math.PI * 2); ctx.fill();
      // 吸附开启时画角度参考弧 + 读数胶囊
      var st = this.model.state.settings;
      var step = this._shiftHeld ? (st.angleSnap || 0) : (st.ortho ? 90 : 0);
      if (step > 0 && end.angle != null) {
        var lenPx = Geo.dist(a, b);
        var label = end.angle + '°  ' + Math.round(Geo.dist(this.wallStart, end)) + 'cm';
        ctx.font = '600 11px -apple-system, sans-serif';
        var tw = ctx.measureText(label).width;
        var lx = (a.x + b.x) / 2, ly = (a.y + b.y) / 2 - 14;
        ctx.fillStyle = THEME.accent;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(lx - tw / 2 - 7, ly - 9, tw + 14, 18, 4);
        else ctx.rect(lx - tw / 2 - 7, ly - 9, tw + 14, 18);
        ctx.fill();
        ctx.fillStyle = THEME.paper; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, lx, ly);
        void lenPx;
      }
    }
    if (this.roomPoints.length) {
      ctx.strokeStyle = THEME.accent; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]); ctx.beginPath();
      this.roomPoints.forEach(function (p, i) { var q = self.toScreen(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); });
      if (this.mouseWorld) { var m = this.toScreen(this.mouseWorld); ctx.lineTo(m.x, m.y); }
      ctx.stroke(); ctx.setLineDash([]);
      this.roomPoints.forEach(function (p) { var q = self.toScreen(p); ctx.fillStyle = THEME.accent; ctx.beginPath(); ctx.arc(q.x, q.y, 3.5, 0, Math.PI * 2); ctx.fill(); });
    }
    ctx.restore();
  };

  Editor2D.prototype.drawGrid = function (ctx, W, H) {
    var g = this.model.state.settings.grid || 10, step = g * this.scale;
    if (step < 5) return;
    var major = step * 5;
    var x0 = ((this.ox % step) + step) % step;
    var y0 = ((this.oy % step) + step) % step;
    ctx.lineWidth = 1;
    for (var x = x0; x < W; x += step) {
      ctx.strokeStyle = Math.abs(Math.round((x - this.ox) / step) % 5) < 0.01 ? THEME.gridMajor : THEME.grid;
      ctx.beginPath(); ctx.moveTo(Math.round(x) + .5, 0); ctx.lineTo(Math.round(x) + .5, H); ctx.stroke();
    }
    for (var y = y0; y < H; y += step) {
      ctx.strokeStyle = Math.abs(Math.round((y - this.oy) / step) % 5) < 0.01 ? THEME.gridMajor : THEME.grid;
      ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); ctx.stroke();
    }
    void major;
  };

  Editor2D.prototype.drawWall = function (ctx, w, color, noCap, extra) {
    var a = this.toScreen({ x: w.x1, y: w.y1 }), b = this.toScreen({ x: w.x2, y: w.y2 });
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(2, (w.thickness || 20) * this.scale + (extra || 0));
    ctx.lineCap = noCap ? 'butt' : 'square';
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.restore();
  };

  /* 单段墙的标注，两种数字分工：
     ① 墙厚：小胶囊直接压在墙身上（沿墙旋转），一堵墙多厚一眼可见，点它就能改厚度；
     ② 墙长：一道带斜短线的尺寸线 + 粗体读数胶囊，放在墙厚胶囊的反方向一侧。
        外墙的长度已由外圈尺寸链给出，这里传 showLen=false，只标厚度，不重复标同一个数字。 */
  Editor2D.prototype.drawDimension = function (ctx, w, showLen, roomCents) {
    var self = this;
    var a = this.toScreen({ x: w.x1, y: w.y1 }), b = this.toScreen({ x: w.x2, y: w.y2 });
    var L = Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 });
    var t = Math.round(w.thickness || 20);
    var pxLen = L * this.scale;
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    var ang = Math.atan2(b.y - a.y, b.x - a.x), nx = -Math.sin(ang), ny = Math.cos(ang);
    var sel = this.model.selection;
    var isSel = !!(sel && sel.type === 'wall' && sel.id === w.id);
    var upright = ang; if (upright > Math.PI / 2 || upright < -Math.PI / 2) upright += Math.PI;

    // 纸色胶囊：数字压在砖红墙身或房间色块上都读得清
    var chip = function (txt, font, color, cx, cy, rot, border) {
      ctx.save();
      ctx.translate(cx, cy); ctx.rotate(rot);
      ctx.font = font;
      var tw = ctx.measureText(txt).width;
      var pw = tw + 9, ph = 14;
      ctx.fillStyle = 'rgba(250,248,241,.95)';
      ctx.strokeStyle = border || 'rgba(198,189,165,.8)';
      ctx.lineWidth = border ? 1.3 : .9;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-pw / 2, -ph / 2, pw, ph, 3); else ctx.rect(-pw / 2, -ph / 2, pw, ph);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(txt, 0, 0.5);
      ctx.restore();
      return { w: pw, h: ph };
    };

    // ① 墙厚小标（贴墙身，放在墙长的 30% 处，跟中点的墙长读数错开，免得两串数字挤在一起）
    if (pxLen >= 44 && this.scale >= 0.2) {
      var tx = a.x + (b.x - a.x) * 0.3, ty = a.y + (b.y - a.y) * 0.3;
      var tb = chip('厚' + t, '700 10px -apple-system, "PingFang SC", sans-serif',
        isSel ? THEME.accent : THEME.inkSoft, tx, ty, upright, isSel ? THEME.accent : null);
      this._editLabels.push({ type: 'wall', id: w.id, prop: 'thickness', kind: 'number', value: t,
        hint: '墙厚 cm', min: 5, max: 60, step: 2, cx: tx, cy: ty,
        x: tx - tb.w / 2, y: ty - tb.h / 2, w: tb.w, h: tb.h + 1 });
    }

    if (!showLen) return;

    // ② 尺寸线放在墙厚标的另一侧：两条候选位置里挑离最近房间名更远的那侧，避免数字压住房间名
    var d = Math.max(18, t * this.scale / 2 + 13);
    var pickSide = function () {
      var best = 1, bestScore = -1;
      [1, -1].forEach(function (sgn) {
        var sx = mx + nx * sgn * (d + 12), sy = my + ny * sgn * (d + 12);
        var clearance = 1e6;
        (roomCents || []).forEach(function (c) {
          var dd = Math.hypot(c.x - sx, c.y - sy);
          if (dd < clearance) clearance = dd;
        });
        if (clearance > bestScore) { bestScore = clearance; best = sgn; }
      });
      return best;
    };
    var sgn = pickSide();

    ctx.save();
    ctx.strokeStyle = isSel ? THEME.accent : THEME.pencilLight;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(a.x + nx * sgn * d, a.y + ny * sgn * d);
    ctx.lineTo(b.x + nx * sgn * d, b.y + ny * sgn * d);
    ctx.stroke();
    // 两端 45° 斜短线，跟外圈尺寸链同一套画法，一眼能认出这是尺寸
    [[a.x, a.y], [b.x, b.y]].forEach(function (p) {
      var px = p[0] + nx * sgn * d, py = p[1] + ny * sgn * d;
      ctx.beginPath(); ctx.moveTo(px - 3, py + 3); ctx.lineTo(px + 3, py - 3); ctx.stroke();
    });
    ctx.restore();

    var lx = mx + nx * sgn * (d + 8), ly = my + ny * sgn * (d + 8);
    // 两道墙挨得很近时读数会叠在一起，谁先画谁占位，后来的直接让位
    var spots = this._dimSpots || (this._dimSpots = []);
    for (var si = 0; si < spots.length; si++) {
      if (Math.hypot(spots[si].x - lx, spots[si].y - ly) < 34) return;
    }
    spots.push({ x: lx, y: ly });
    var lb = chip(Math.round(L) + '', '600 12px -apple-system, "PingFang SC", sans-serif',
      isSel ? THEME.accent : THEME.ink, lx, ly, upright, isSel ? THEME.accent : null);

    // 墙长热区：点读数即可改墙长
    this._editLabels.push({ type: 'wall', id: w.id, prop: 'length', kind: 'number', value: Math.round(L),
      hint: '墙长 cm', min: 5, max: 100000, step: 10, cx: lx, cy: ly,
      x: lx - lb.w / 2, y: ly - lb.h / 2, w: lb.w, h: lb.h + 2 });
  };

  /* 外圈尺寸链：贴着外墙画两道尺寸线——内道是开间/进深分段，外道是总尺寸，
     上下左右四面都画，跟施工图的口径一致。分段界线取本层所有墙的端点位置。 */
  Editor2D.prototype.drawOutlineDims = function (ctx) {
    if (this.scale < 0.12) return;                 // 缩得太小就不画，避免字糊成一片
    var s = this.model.state, lv = this.level, self = this;
    var walls = s.walls.filter(function (w) { return (w.level || 0) === lv; });
    if (walls.length < 3) return;

    var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    var xs = [], ys = [];
    walls.forEach(function (w) {
      minx = Math.min(minx, w.x1, w.x2); maxx = Math.max(maxx, w.x1, w.x2);
      miny = Math.min(miny, w.y1, w.y2); maxy = Math.max(maxy, w.y1, w.y2);
      xs.push(w.x1, w.x2); ys.push(w.y1, w.y2);
    });

    // 轴线：墙上端点当作开间/进深的分段界线，间距过近的合并掉
    function axis(arr, lo, hi) {
      var v = arr.slice().sort(function (a, b) { return a - b; }), out = [lo];
      v.forEach(function (x) {
        if (x > lo + 8 && x < hi - 8 && x - out[out.length - 1] > 30) out.push(x);
      });
      out.push(hi);
      return out;
    }
    var AX = axis(xs, minx, maxx), AY = axis(ys, miny, maxy);

    var a = this.toScreen({ x: minx, y: miny }), b = this.toScreen({ x: maxx, y: maxy });
    var Lp = Math.min(a.x, b.x), Rp = Math.max(a.x, b.x);
    var Tp = Math.min(a.y, b.y), Bp = Math.max(a.y, b.y);
    var G1 = 24, G2 = 50;   // 内道、外道离墙的距离（屏幕像素）

    var line = function (x1, y1, x2, y2, color, w) {
      ctx.strokeStyle = color; ctx.lineWidth = w || 1;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    var tick = function (x, y) {
      line(x - 3, y + 3, x + 3, y - 3, THEME.inkSoft, 1.2);
    };
    // 外道尺寸线如果正好落在房间（后院、院子这类伸到墙外的部分）里，就继续往外挪到空白处
    var roomPolys = s.rooms.filter(function (r) {
      return (r.level || 0) === lv && r.polygon && r.polygon.length > 2;
    });
    var clearOut = function (edge, dir, horizontal, lo, hi, base) {
      for (var off = base; off <= base + 260; off += 16) {
        var blocked = false;
        for (var k = 1; k <= 3 && !blocked; k++) {
          var t = k / 4;
          var sx = horizontal ? lo + (hi - lo) * t : edge + dir * off;
          var sy = horizontal ? edge + dir * off : lo + (hi - lo) * t;
          var q = self.toWorld({ x: sx, y: sy });
          for (var i = 0; i < roomPolys.length; i++) {
            if (Geo.pointInPolygon(q, roomPolys[i].polygon)) { blocked = true; break; }
          }
        }
        if (!blocked) return off;
      }
      return base + 260;
    };
    var text = function (txt, x, y, vertical, strong) {
      ctx.fillStyle = strong ? THEME.ink : THEME.inkSoft;
      // 分段数字也加重到半粗，跟总尺寸形成主次而不是糊成一片灰
      ctx.font = (strong ? '700 12px' : '600 11px') + ' -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (vertical) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.PI / 2);
        ctx.fillText(txt, 0, 0); ctx.restore();
      } else ctx.fillText(txt, x, y);
    };

    ctx.save();
    // 横向尺寸链（上、下）：内道分段 + 外道总长
    [[-1, Tp], [1, Bp]].forEach(function (side) {
      var dir = side[0], edge = side[1];
      var yIn = edge + (dir < 0 ? -G1 : G1);
      var yOut = edge + (dir < 0 ? -G2 : G2);
      var yTotal = edge + dir * clearOut(edge, dir, true, Lp, Rp, G2);
      for (var i = 0; i < AX.length - 1; i++) {
        var x1 = self.ox + AX[i] * self.scale, x2 = self.ox + AX[i + 1] * self.scale;
        line(x1, yIn, x2, yIn, THEME.inkSoft, 1);
        tick(x1, yIn); tick(x2, yIn);
        line(x1, edge + (dir < 0 ? -7 : 7), x1, yIn, THEME.pencilLight, 1);
        var segLen = Math.round(AX[i + 1] - AX[i]);
        if (x2 - x1 > 26) text(segLen + '', (x1 + x2) / 2, yIn + (dir < 0 ? -8 : 8), false, false);
      }
      line(x1, edge + (dir < 0 ? -7 : 7), x1, yIn, THEME.pencilLight, 1);
      // 外道：总尺寸
      line(Lp, yTotal, Rp, yTotal, THEME.inkSoft, 1.2);
      tick(Lp, yTotal); tick(Rp, yTotal);
      line(Lp, yIn, Lp, yTotal, THEME.pencilLight, 1); line(Rp, yIn, Rp, yTotal, THEME.pencilLight, 1);
      if (Rp - Lp > 40) text(Math.round(maxx - minx) + '', (Lp + Rp) / 2, yTotal + (dir < 0 ? -9 : 9), false, true);
    });

    // 纵向尺寸链（左、右）
    [[-1, Lp], [1, Rp]].forEach(function (side) {
      var dir = side[0], edge = side[1];
      var xIn = edge + (dir < 0 ? -G1 : G1), xOut = edge + (dir < 0 ? -G2 : G2);
      var xTotal = edge + dir * clearOut(edge, dir, false, Tp, Bp, G2);
      for (var i = 0; i < AY.length - 1; i++) {
        var y1 = self.oy + AY[i] * self.scale, y2 = self.oy + AY[i + 1] * self.scale;
        line(xIn, y1, xIn, y2, THEME.inkSoft, 1);
        tick(xIn, y1); tick(xIn, y2);
        line(edge + (dir < 0 ? -7 : 7), y1, xIn, y1, THEME.pencilLight, 1);
        var segLen = Math.round(AY[i + 1] - AY[i]);
        if (y2 - y1 > 26) text(segLen + '', xIn + (dir < 0 ? -9 : 9), (y1 + y2) / 2, true, false);
      }
      line(edge + (dir < 0 ? -7 : 7), self.oy + AY[AY.length - 1] * self.scale, xIn, self.oy + AY[AY.length - 1] * self.scale, THEME.pencilLight, 1);
      line(xTotal, Tp, xTotal, Bp, THEME.inkSoft, 1.2);
      tick(xTotal, Tp); tick(xTotal, Bp);
      line(xIn, Tp, xTotal, Tp, THEME.pencilLight, 1); line(xIn, Bp, xTotal, Bp, THEME.pencilLight, 1);
      if (Bp - Tp > 40) text(Math.round(maxy - miny) + '', xTotal + (dir < 0 ? -9 : 9), (Tp + Bp) / 2, true, true);
    });
    ctx.restore();
  };

  /* 指北针：画布右上角，图默认上北下南 */
  Editor2D.prototype.drawNorthArrow = function (ctx, W) {
    var cx = W - 40, cy = 44;
    ctx.save();
    ctx.strokeStyle = THEME.inkSoft; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, 14, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = THEME.ink; ctx.beginPath();
    ctx.moveTo(cx, cy - 12); ctx.lineTo(cx + 4.5, cy + 8); ctx.lineTo(cx, cy + 4); ctx.lineTo(cx - 4.5, cy + 8);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = THEME.inkSoft; ctx.font = '600 10px -apple-system, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('N', cx, cy + 24);
    ctx.restore();
  };

  Editor2D.prototype.furnitureRect = function (f) {
    var r = f.rot * Math.PI / 180;
    var w = Math.abs(f.w * Math.cos(r)) + Math.abs(f.d * Math.sin(r));
    var h = Math.abs(f.w * Math.sin(r)) + Math.abs(f.d * Math.cos(r));
    return { w: w * this.scale, h: h * this.scale };
  };

  Editor2D.prototype.drawFurniture = function (ctx, f) {
    var c = this.toScreen(f), S = this.scale;
    var w = f.w * S, d = f.d * S;
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(f.rot * Math.PI / 180);
    ctx.fillStyle = THEME.paper; ctx.strokeStyle = THEME.pencil; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.rect(-w / 2, -d / 2, w, d); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = THEME.pencilLight;
    if (f.type === 'bed') {
      ctx.strokeRect(-w / 2 + 3, -d / 2 + 3, w - 6, d - 6);
      ctx.beginPath(); ctx.moveTo(-w / 2, -d / 2 + d * 0.28); ctx.lineTo(w / 2, -d / 2 + d * 0.28); ctx.stroke();
      ctx.strokeRect(-w / 2 + 5, -d / 2 + 5, w * 0.32, d * 0.18);
    } else if (f.type === 'sofa') {
      ctx.strokeRect(-w / 2 + 3, -d / 2 + 3, w - 6, d - 6);
      ctx.beginPath(); ctx.moveTo(0, -d / 2 + 3); ctx.lineTo(0, d / 2 - 3); ctx.stroke();
    } else if (f.type === 'stair') {
      // 楼梯：外框 + 踏步线 + 上行方向箭头
      ctx.strokeRect(-w / 2, -d / 2, w, d);
      ctx.strokeStyle = THEME.pencil;
      var steps = Math.max(4, Math.round(d / 28));
      for (var si = 1; si < steps; si++) {
        var sy = -d / 2 + d * si / steps;
        ctx.beginPath(); ctx.moveTo(-w / 2, sy); ctx.lineTo(w / 2, sy); ctx.stroke();
      }
      ctx.strokeStyle = THEME.accent; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(0, d / 2 - 4); ctx.lineTo(0, -d / 2 + 6); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-6, -d / 2 + 14); ctx.lineTo(0, -d / 2 + 6); ctx.lineTo(6, -d / 2 + 14); ctx.stroke();
      ctx.strokeStyle = THEME.pencilLight;
    } else {
      ctx.strokeRect(-w / 2 + 4, -d / 2 + 4, w - 8, d - 8);
      ctx.beginPath(); ctx.moveTo(-w / 2 + 4, 0); ctx.lineTo(w / 2 - 4, 0); ctx.stroke();
    }
    if (S > 0.25) {
      ctx.rotate(-f.rot * Math.PI / 180);
      ctx.fillStyle = THEME.inkSoft; ctx.font = '10px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(Model.FURNITURE_DEFAULTS[f.type].label, 0, 3);
    }
    ctx.restore();
    // 家具尺寸标签（选中时显示，点击改宽/深）
    var selF = this.model.selection;
    if (selF && selF.type === 'furniture' && selF.id === f.id) {
      var rc = this.furnitureRect(f);
      var ly = c.y + rc.h / 2 + 13;
      var txt = Math.round(f.d) + '×' + Math.round(f.w) + ' cm';
      ctx.save();
      ctx.font = '10px -apple-system, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var tw = ctx.measureText(txt).width;
      ctx.fillStyle = THEME.accent;
      if (ctx.roundRect) ctx.roundRect(c.x - tw / 2 - 6, ly - 8, tw + 12, 16, 3);
      else ctx.rect(c.x - tw / 2 - 6, ly - 8, tw + 12, 16);
      ctx.fill();
      ctx.fillStyle = THEME.paper; ctx.fillText(txt, c.x, ly);
      ctx.restore();
      var hw = Math.max(30, tw / 2 + 6);
      // 两个热区：前半改进深，后半改宽度（提示文案说明）
      this._editLabels.push({ type: 'furniture', id: f.id, prop: 'd', kind: 'number', value: Math.round(f.d),
        hint: '进深 cm', min: 10, max: 2000, step: 10, cx: c.x - tw / 4, cy: ly, x: c.x - hw, y: ly - 9, w: hw, h: 18 });
      this._editLabels.push({ type: 'furniture', id: f.id, prop: 'w', kind: 'number', value: Math.round(f.w),
        hint: '宽度 cm', min: 10, max: 2000, step: 10, cx: c.x + tw / 4, cy: ly, x: c.x, y: ly - 9, w: hw, h: 18 });
    }
  };

  global.Editor2D = Editor2D;
})(window);
