/* app.js — 主控：UI 绑定、属性面板、文件操作 */
(function (global) {
  'use strict';

  var model = new Model();
  var editor = null, viewer = null;
  var $ = function (id) { return document.getElementById(id); };
  var toastStack = null;

  // 提示条：所有提示进同一个底部容器，竖向排列，新提示在最下，最多同时 3 条
  var toastStack = null;
  function toast(msg) {
    if (!toastStack) {
      toastStack = document.createElement('div');
      toastStack.className = 'toast-stack';
      (document.body || document.documentElement).appendChild(toastStack);
    }
    var el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    toastStack.appendChild(el);
    while (toastStack.children.length > 3) toastStack.firstChild.remove();
    setTimeout(function () { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; }, 2000);
    setTimeout(function () { el.remove(); }, 2300);
  }

  // DATA-04：删墙会连带删除门窗，先明确告知用户
  function confirmRemove(type, id) {
    var n = model.dependentsOf(type, id);
    if (n > 0 && !confirm('这面墙上有 ' + n + ' 个门窗，删除墙体将一并移除它们。确定删除？')) return false;
    return true;
  }

  // 键盘微调：拖拽事务合并为一次历史，避免方向键连按污染撤销栈
  var nudgeTimer = null, nudgeActive = false;
  function nudge(sel, dx, dy) {
    var it = model.find(sel.type, sel.id);
    if (!it) return;
    var patch = null;
    if (sel.type === 'wall') {
      patch = { x1: it.x1 + dx, y1: it.y1 + dy, x2: it.x2 + dx, y2: it.y2 + dy };
    } else if (sel.type === 'furniture') {
      patch = { x: it.x + dx, y: it.y + dy };
    } else if (sel.type === 'room') {
      patch = { polygon: it.polygon.map(function (p) { return { x: p.x + dx, y: p.y + dy }; }) };
    } else if (sel.type === 'opening') {
      var wall = model.find('wall', it.wallId);
      if (!wall) return;
      var L = Geo.dist({ x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 });
      if (L < 1) return;
      var along = (dx * (wall.x2 - wall.x1) + dy * (wall.y2 - wall.y1)) / L;
      patch = { t: Geo.clamp(it.t + along / L, 0.02, 0.98) };
    }
    if (!patch) return;
    if (!nudgeActive) { model.beginDrag(); nudgeActive = true; }
    model.updateLive(sel.type, sel.id, patch);
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(function () { model.endDrag(); nudgeActive = false; }, 450);
  }

  function refreshButtons() {
    document.querySelectorAll('[data-action="undo"]')[0].disabled = !model.canUndo();
    document.querySelectorAll('[data-action="redo"]')[0].disabled = !model.canRedo();
  }

  function refreshCounts() {
    var s = model.state;
    var fc = s.floorCount || 1;
    var lv = editor.level;
    var on = function (o) { return (o.level || 0) === lv; };
    var w = s.walls.filter(on).length, o = s.openings.filter(on).length,
        r = s.rooms.filter(on).length, f = s.furniture.filter(on).length;
    var ws = model.wallStats(lv);
    $('statusCount').textContent = (fc > 1 ? (lv + 1) + 'F 本层 · ' : '') + '墙体 ' + w +
      '（外墙 ' + (ws.outer / 100).toFixed(1) + 'm） · 门窗 ' + o +
      ' · 房间 ' + r + ' · 家具 ' + f;
    // 图签上带一句本层墙厚，跟图里「厚20」的小标对得上；一层里墙厚不一致时列出来
    var tag = document.querySelector('#pane2d .pane-tag');
    if (tag) {
      var ths = {}, any = false;
      s.walls.filter(on).forEach(function (it) { ths[Math.round(it.thickness || 20)] = 1; any = true; });
      var list = Object.keys(ths).sort(function (a, b) { return a - b; });
      tag.textContent = 'A-01 / 平面' + (any ? ' · 墙厚 ' + list.join('/') + 'cm' : '');
    }
  }

  function renderInspector() {
    var body = $('inspectorBody');
    var sel = model.selection;
    var it = sel ? model.find(sel.type, sel.id) : null;
    var html = '';

    if (!it) {
      var s = model.state.settings;
      // 户型统计：默认显示当前楼层，多楼层时另给全楼汇总；院子等室外地面不计入室内面积
      var st = model.state, fc = st.floorCount || 1, lv = editor.level;
      var areaSum = 0, wallLen = 0, hasOutdoor = false, allArea = 0;
      var lvRooms = [], lvWalls = [], lvFurn = [], lvOpen = [];
      st.rooms.forEach(function (r) {
        if (r.floor === 'grass') { if ((r.level || 0) === lv) hasOutdoor = true; return; }
        allArea += model.roomArea(r);
        if ((r.level || 0) !== lv) return;
        lvRooms.push(r); areaSum += model.roomArea(r);
      });
      st.walls.forEach(function (w) {
        var len = Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 });
        if ((w.level || 0) === lv) { lvWalls.push(w); wallLen += len; }
      });
      st.openings.forEach(function (o) { if ((o.level || 0) === lv) lvOpen.push(o); });
      st.furniture.forEach(function (f) { if ((f.level || 0) === lv) lvFurn.push(f); });

      var ws = model.wallStats(lv);          // 本层墙体：总长 / 外墙 / 内墙
      var wsAll = fc > 1 ? model.wallStats(null) : null;
      html = '<div class="section-title">' + (fc > 1 ? (lv + 1) + 'F 统计' : '户型统计') + '</div>' +
        '<div class="stat-grid">' +
        '<div class="stat-cell"><b>' + areaSum.toFixed(1) + '</b><span>' + (hasOutdoor ? '室内面积 m²' : '面积合计 m²') + '</span></div>' +
        '<div class="stat-cell"><b>' + (ws.total / 100).toFixed(1) + '</b><span>墙体总长 m</span></div>' +
        '<div class="stat-cell"><b>' + lvRooms.length + ' / ' + lvOpen.length + '</b><span>房间 / 门窗</span></div>' +
        '<div class="stat-cell"><b>' + lvFurn.length + '</b><span>家具件数</span></div>' +
        '</div>' +
        '<div class="stat-note">外墙 <b>' + (ws.outer / 100).toFixed(1) + '</b> m（' + ws.outerCount + ' 段）' +
        ' · 内墙 ' + (ws.inner / 100).toFixed(1) + ' m</div>' +
        (fc > 1
          ? '<div class="floor-summary">全楼 ' + fc + ' 层 · 室内总计 <b>' + allArea.toFixed(1) + ' m²</b> · 平均每层 ' +
            (allArea / fc).toFixed(1) + ' m² · 外墙合计 ' + (wsAll.outer / 100).toFixed(1) + ' m</div>'
          : '') +
        '<div class="section-title" style="margin-top:12px">户型设置</div>' +
        field('网格尺寸', 'grid', s.grid, 'cm', 'number') +
        field('墙体厚度', 'wallThickness', s.wallThickness, 'cm', 'number') +
        field('墙体高度', 'wallHeight', s.wallHeight, 'cm', 'number') +
        '<div class="guide-card"><h4>开始绘制</h4><ol>' +
        '<li>选「墙体」连续点击画墙，默认正交横平竖直（顶栏「正交」或 <kbd>O</kbd> 切换）；按住 <kbd>Shift</kbd> 按角度吸附画斜墙（顶栏 ∠ 切换 0/15/30/45/90°）</li>' +
        '<li>「房间」点角点，回到首点或双击闭合</li>' +
        '<li>「门 / 窗」直接点在墙上</li>' +
        '<li>选中构件可拖动；选中墙可拖两端点，或在右侧「常用墙厚」一键改厚</li>' +
        '</ol></div>' +
        '<div class="hint-text" style="margin-top:10px"><kbd>Delete</kbd> 删除 · <kbd>Esc</kbd> 取消 · <kbd>Ctrl+Z</kbd> 撤销</div>';
    } else if (sel.type === 'wall') {
      var L = Geo.dist({ x: it.x1, y: it.y1 }, { x: it.x2, y: it.y2 });
      html = '<div class="section-title">墙体 <span style="color:var(--faint)">' + Math.round(L) + ' cm</span></div>' +
        num2('起点 X', 'x1', it.x1, '起 Y', 'y1', it.y1) +
        num2('终点 X', 'x2', it.x2, '终 Y', 'y2', it.y2) +
        field('墙厚', 'thickness', it.thickness || 20, 'cm', 'number') +
        thickPresets(it.thickness) +
        actionBtns('wall', it.id);
    } else if (sel.type === 'opening') {
      var isDoor = it.type === 'door';
      html = '<div class="section-title">' + (isDoor ? '门' : '窗') + '</div>' +
        '<div class="row"><label>类型</label><select data-prop="type">' +
        opt('door', '门', it.type) + opt('window', '窗', it.type) + '</select></div>' +
        (isDoor
          ? '<div class="row"><label>开门方向</label><button class="dir-btn" data-flip-door title="翻转开门方向（快捷键 F）" aria-label="翻转开门方向，快捷键 F">' + doorDirSVG(it.dir) + '<span>点按翻转 · F</span></button></div>'
          : '') +
        field('洞口宽', 'width', it.width, 'cm', 'number') +
        field('洞口高', 'height', it.height, 'cm', 'number') +
        field('窗台高', 'sill', it.sill, 'cm', 'number') +
        '<div class="row"><label>墙上位置</label><input type="range" min="0.02" max="0.98" step="0.01" data-prop="t" value="' + it.t + '"><span class="unit">' + Math.round(it.t * 100) + '%</span></div>' +
        actionBtns('opening', it.id);
    } else if (sel.type === 'room') {
      html = '<div class="section-title">房间 <span style="color:var(--faint)">' + model.roomArea(it).toFixed(2) + ' m²</span></div>' +
        '<div class="row"><label>名称</label><input type="text" data-prop="name" value="' + esc(it.name) + '"></div>' +
        '<div class="row"><label>图纸色</label></div><div class="swatches">' +
        Model.ROOM_COLORS.map(function (c) { return '<div class="swatch ' + (c === it.color ? 'on' : '') + '" data-color="' + c + '" style="background:' + c + '"></div>'; }).join('') +
        '</div>' +
        '<div class="row"><label>地面材质</label><select data-prop="floor">' +
        opt('', '跟随全屋', it.floor || '') + opt('wood', '木地板', it.floor || '') + opt('tile', '瓷砖', it.floor || '') + opt('cement', '微水泥', it.floor || '') + opt('grass', '草地/院子', it.floor || '') + '</select></div>' +
        actionBtns('room', it.id);
    } else if (sel.type === 'furniture') {
      html = '<div class="section-title">' + (Model.FURNITURE_DEFAULTS[it.type] || {}).label + '</div>' +
        field('宽度', 'w', it.w, 'cm', 'number') +
        field('进深', 'd', it.d, 'cm', 'number') +
        field('高度', 'h', it.h, 'cm', 'number') +
        field('旋转', 'rot', it.rot, '°', 'number') +
        '<div class="row"><label>中心 X</label><input type="number" data-prop="x" value="' + Math.round(it.x) + '" step="10">' + stepper('x') + '<span class="unit">Y</span><input type="number" data-prop="y" value="' + Math.round(it.y) + '" step="10">' + stepper('y') + '</div>' +
        actionBtns('furniture', it.id);
    }
    body.innerHTML = html;
    bindInspector(it, sel);
    renderList();
  }

  // 数值步进：按属性给出合理步长，± 按钮点击/长按连续调整
  var STEP = { grid: 5, wallHeight: 10, wallThickness: 5, thickness: 5, width: 10, height: 10, sill: 5,
    w: 10, d: 10, h: 10, rot: 15, x: 10, y: 10, x1: 10, y1: 10, x2: 10, y2: 10 };
  function stepper(prop) {
    return '<span class="stepper"><button type="button" class="step-btn" data-step="-1" data-prop="' + prop + '" aria-label="减小">−</button>' +
      '<button type="button" class="step-btn" data-step="1" data-prop="' + prop + '" aria-label="增大">+</button></span>';
  }
  function field(label, prop, val, unit, type) {
    var isNum = (type || 'number') === 'number';
    var stp = STEP[prop] || 1;
    return '<div class="row"><label>' + label + '</label><input type="' + (type || 'number') + '" data-prop="' + prop + '" value="' + val + '"' + (isNum ? ' step="' + stp + '"' : '') + '>' +
      (isNum ? stepper(prop) : '') + '<span class="unit">' + (unit || '') + '</span></div>';
  }
  function num2(l1, p1, v1, l2, p2, v2) {
    return '<div class="row"><label>' + l1 + '</label><input type="number" data-prop="' + p1 + '" value="' + Math.round(v1) + '" step="' + (STEP[p1] || 1) + '">' + stepper(p1) +
      '<label style="width:34px">' + l2 + '</label><input type="number" data-prop="' + p2 + '" value="' + Math.round(v2) + '" step="' + (STEP[p2] || 1) + '">' + stepper(p2) + '</div>';
  }
  function opt(v, label, cur) { return '<option value="' + v + '" ' + (cur === v ? 'selected' : '') + '>' + label + '</option>'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // 门的四种开向简笔图标：与 2D 绘制共用角度公式，bit0 合页端、bit1 开启侧
  function doorDirSVG(dir) {
    dir = dir || 0;
    var L = 9, R = 39, Y = 25, len = 15;
    var a = { x: L, y: Y }, b = { x: R, y: Y };
    var angD = 0;
    var atB = (dir & 1) === 1, sign = (dir & 2) ? -1 : 1;
    var H = atB ? b : a;
    var closeAng = atB ? angD + Math.PI : angD;
    var openAng = closeAng + sign * Math.PI / 2;
    var closed = { x: H.x + Math.cos(closeAng) * len, y: H.y + Math.sin(closeAng) * len };
    var open = { x: H.x + Math.cos(openAng) * len, y: H.y + Math.sin(openAng) * len };
    var sweep = sign < 0 ? 0 : 1;
    var f = function (n) { return Math.round(n * 100) / 100; };
    return '<svg viewBox="0 0 48 42" width="40" height="34" aria-hidden="true">' +
      '<path d="M ' + L + ' ' + Y + ' H ' + R + '" fill="none" stroke="currentColor" stroke-width="2" opacity="0.22"/>' +
      '<path d="M ' + f(H.x) + ' ' + f(H.y) + ' L ' + f(open.x) + ' ' + f(open.y) + '" fill="none" stroke="currentColor" stroke-width="2.4"/>' +
      '<path d="M ' + f(closed.x) + ' ' + f(closed.y) + ' A ' + len + ' ' + len + ' 0 0 ' + sweep + ' ' + f(open.x) + ' ' + f(open.y) + '" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.5"/>' +
      '<circle cx="' + f(H.x) + '" cy="' + f(H.y) + '" r="2.6" fill="currentColor"/>' +
      '</svg>';
  }
  function flipDoorDir() {
    var sel = model.selection;
    if (!sel || sel.type !== 'opening') return;
    var it = model.find('opening', sel.id);
    if (!it || it.type !== 'door') return;
    model.update('opening', sel.id, { dir: ((it.dir || 0) + 1) % 4 });
    syncAll();
    toast('开门方向已翻转（' + (((it.dir || 0) + 1) % 4 + 1) + '/4）');
  }
  // 常用墙厚快调：点一下即改当前墙厚（含 6/12/18/24/37cm 常见砌体厚度）
  var WALL_THICK_PRESETS = [6, 12, 18, 24, 37];
  function thickPresets(cur) {
    var c = Math.round(cur || 20);
    return '<div class="row thick-row"><label>常用墙厚</label><div class="thick-chips">' +
      WALL_THICK_PRESETS.map(function (v) {
        return '<button type="button" class="thick-chip' + (c === v ? ' on' : '') + '" data-thick="' + v +
          '" aria-label="墙厚设为 ' + v + ' 厘米" aria-pressed="' + (c === v) + '">' + v + '</button>';
      }).join('') + '</div><span class="unit">cm</span></div>';
  }
  function actionBtns(type, id) {
    return '<div class="action-row"><button class="btn" data-del="' + type + '">删除构件</button></div>';
  }

  function bindInspector(it, sel) {
    var body = $('inspectorBody');
    // 步进按钮：点击调整 + 长按连续调整（首次延迟后按 60ms 连发）
    body.querySelectorAll('.step-btn').forEach(function (btn) {
      var prop = btn.getAttribute('data-prop'), dir = parseInt(btn.getAttribute('data-step'), 10);
      var timer = null, interval = null, input = null;
      function apply() {
        if (!input) return;
        var cur = parseFloat(input.value); if (!isFinite(cur)) cur = 0;
        var step = STEP[prop] || 1;
        input.value = Math.round((cur + dir * step) * 100) / 100;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        input = body.querySelector('input[data-prop="' + prop + '"]');
        apply();
        timer = setTimeout(function () { interval = setInterval(apply, 60); }, 320);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
        btn.addEventListener(ev, function () { clearTimeout(timer); clearInterval(interval); });
      });
    });
    body.querySelectorAll('input[data-prop],select[data-prop]').forEach(function (input) {
      input.addEventListener('change', function () {
        var prop = input.getAttribute('data-prop');
        var isNum = input.type === 'number' || input.type === 'range';
        var val = isNum ? parseFloat(input.value) : input.value;
        if (isNum && !isFinite(val)) { input.value = sel ? (it ? it[prop] : '') : model.state.settings[prop]; return; }
        if (sel) model.update(sel.type, sel.id, patch(prop, val));
        else model.setSetting(prop, val);
        syncAll();
        // 回显被 clamp 后的值（如墙高 180~500）
        if (isNum) {
          var cur = sel ? model.find(sel.type, sel.id) : null;
          var shown = cur ? cur[prop] : model.state.settings[prop];
          if (typeof shown === 'number' && shown !== val) input.value = shown;
        }
      });
    });
    body.querySelectorAll('[data-color]').forEach(function (sw) {
      sw.addEventListener('click', function () {
        model.update('room', sel.id, { color: sw.getAttribute('data-color') });
        renderInspector(); sync3d();
      });
    });
    var flipBtn = body.querySelector('[data-flip-door]');
    if (flipBtn) flipBtn.addEventListener('click', flipDoorDir);
    body.querySelectorAll('[data-thick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var v = parseInt(btn.getAttribute('data-thick'), 10);
        if (!isFinite(v) || !sel) return;
        model.update(sel.type, sel.id, { thickness: v });
        syncAll();
        toast('墙厚已设为 ' + v + ' cm');
      });
    });
    var del = body.querySelector('[data-del]');
    if (del) del.addEventListener('click', function () { if (confirmRemove(sel.type, sel.id)) { model.remove(sel.type, sel.id); syncAll(); } });
    function patch(prop, val) {
      var o = {}; o[prop] = val; return o;
    }
  }

  function renderList() {
    var s = model.state, html = '', sel = model.selection;
    var fc = s.floorCount || 1;
    // 多层时列表项加楼层前缀，点击会自动切到对应楼层查看
    function group(label, type, arr, nameFn, color) {
      if (!arr.length) return;
      html += '<div class="section-title" style="padding:6px 8px 2px">' + label + ' <span style="color:var(--faint)">' + arr.length + '</span></div>';
      arr.forEach(function (it) {
        var on = sel && sel.type === type && sel.id === it.id;
        var lvTag = fc > 1 ? '<span class="lv-tag">' + ((it.level || 0) + 1) + 'F</span>' : '';
        html += '<div class="list-item ' + (on ? 'sel' : '') + '" data-type="' + type + '" data-id="' + it.id + '">' +
          '<span class="dot" style="background:' + color + '"></span>' + lvTag + '<span class="nm">' + esc(nameFn(it)) + '</span></div>';
      });
    }
    group('房间', 'room', s.rooms, function (r) { return r.name + ' · ' + model.roomArea(r).toFixed(1) + 'm²'; }, '#60a5fa');
    group('墙体', 'wall', s.walls, function (w) { return '墙 ' + Math.round(Geo.dist({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 })) + 'cm'; }, '#475569');
    group('门窗', 'opening', s.openings, function (o) { return (o.type === 'door' ? '门 ' : '窗 ') + o.width + 'cm'; }, '#f59e0b');
    group('家具', 'furniture', s.furniture, function (f) { return (Model.FURNITURE_DEFAULTS[f.type] || {}).label || f.type; }, '#10b981');
    if (!html) html = '<div class="empty-text">还没有构件<br>选择左侧工具开始绘制，或点「示例」从方案库里挑一套起步</div>';
    $('layerList').innerHTML = html;
    $('layerList').querySelectorAll('.list-item').forEach(function (el) {
      el.addEventListener('click', function () {
        var type = el.getAttribute('data-type'), id = el.getAttribute('data-id');
        var target = model.find(type, id);
        // 点到别的楼层构件：先切层再选中，避免选中却看不见
        if (target && fc > 1 && (target.level || 0) !== editor.level) {
          editor.setLevel(target.level || 0);
          renderLevelSeg();
        }
        model.select(type, id);
      });
    });
  }

  function sync2d() { editor && editor.render(); }
  // 只标记 dirty：重建统一由 3D 渲染循环消费，一帧内多次调用合并为一次
  function sync3d() { if (viewer) viewer.markDirty(); }
  function syncAll() { model.setState = null; refreshButtons(); refreshCounts(); renderInspector(); syncOrthoBtn(); sync2d(); sync3d(); renderLevelSeg(); renderFinishSeg(); }

  function setTool(t) {
    document.querySelectorAll('.tool').forEach(function (b) {
      var on = b.getAttribute('data-tool') === t;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $('statusTool').textContent = '工具：' + (document.querySelector('.tool[data-tool="' + t + '"] span') || {}).textContent;
    editor.setTool(t);
    if (t === 'delete') toast('删除工具：点击画布中的构件即可移除');
  }

  // 只更新文字节点，保留按钮内的 SVG 图标
  function setBtnLabel(btn, text) {
    var span = btn.querySelector('span');
    if (span) span.textContent = text;
    else btn.textContent = text;
  }

  function syncAngleBtn() {
    var v = model.state.settings.angleSnap || 0;
    var btn = $('angleBtn');
    setBtnLabel(btn, v === 0 ? '∠ 自由' : '∠ ' + v + '°');
    btn.classList.toggle('on', v > 0);
    btn.setAttribute('aria-label', '切换画墙角度吸附，当前 ' + (v === 0 ? '自由绘制' : v + ' 度'));
  }

  function syncOrthoBtn() {
    var btn = $('orthoBtn');
    if (!btn) return;
    var on = !!model.state.settings.ortho;
    setBtnLabel(btn, on ? '正交' : '自由');
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', on ? '正交绘制已开启，点击关闭' : '正交绘制已关闭，点击开启');
    btn.title = on ? '正交绘制（O）：墙自动横平竖直；按住 Shift 画斜墙' : '自由绘制（O）：点击开启正交，墙自动横平竖直';
  }
  function toggleOrtho() {
    var v = !model.state.settings.ortho;
    model.setSetting('ortho', v);
    syncOrthoBtn();
    toast(v ? '正交绘制已开启：墙自动横平竖直（Shift 临时画斜墙）' : '正交绘制已关闭：自由绘制');
  }

  function setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('tusheji.theme', theme); } catch (e) {}
    var btn = document.querySelector('[data-action="theme"]');
    if (btn) btn.setAttribute('aria-label', theme === 'dark' ? '切换浅色主题' : '切换深色主题');
  }
  function toggleInspector() {
    var el = document.querySelector('.inspector');
    var open = el.classList.toggle('open');
    var btn = document.querySelector('[data-action="toggleInspector"]');
    if (btn) btn.setAttribute('aria-label', open ? '关闭属性面板' : '打开属性面板');
  }

  function setView(v) {
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-view') === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('pane2d').classList.toggle('hidden', v === '3d');
    $('pane3d').classList.toggle('hidden', v === '2d');
    viewer.active = v !== '2d';
    if (v !== '2d') {
      viewer.resize();
      viewer.fit();            // 3D 面板刚从隐藏变可见时尺寸为 0，这里重新按真实尺寸适配
      viewer.renderIfDirty();
    }
    if (v !== '3d') editor.resize();
  }

  /* ---------- 示例库：缩略图 + 分类筛选 + 一键载入 ---------- */
  function sampleThumbSVG(state) {
    // 缩略图只画首层平面，多层方案的二层不叠加上来
    var walls = (state.walls || []).filter(function (w) { return (w.level || 0) === 0; });
    if (!walls.length) return '<svg viewBox="0 0 100 60"></svg>';
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    walls.forEach(function (w) {
      minX = Math.min(minX, w.x1, w.x2); maxX = Math.max(maxX, w.x1, w.x2);
      minY = Math.min(minY, w.y1, w.y2); maxY = Math.max(maxY, w.y1, w.y2);
    });
    var span = Math.max(maxX - minX, maxY - minY) || 1;
    var pad = span * 0.07;
    var vb = [minX - pad, minY - pad, (maxX - minX) + pad * 2, (maxY - minY) + pad * 2].join(' ');
    var s = '<svg class="sample-thumb-svg" viewBox="' + vb + '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">';
    (state.rooms || []).forEach(function (r) {
      if ((r.level || 0) !== 0) return;
      s += '<polygon points="' + r.polygon.map(function (p) { return p.x + ',' + p.y; }).join(' ') + '" fill="' + (r.color || '#f2ede0') + '"/>';
    });
    var wallW = Math.max(12, span * 0.022);
    walls.forEach(function (w) {
      s += '<line x1="' + w.x1 + '" y1="' + w.y1 + '" x2="' + w.x2 + '" y2="' + w.y2 +
        '" stroke="#3c3730" stroke-width="' + wallW + '" stroke-linecap="square"/>';
    });
    (state.openings || []).forEach(function (o) {
      if ((o.level || 0) !== 0) return;
      var w = walls.filter(function (x) { return x.id === o.wallId; })[0];
      if (!w) return;
      var x = w.x1 + (w.x2 - w.x1) * o.t, y = w.y1 + (w.y2 - w.y1) * o.t;
      var r = Math.max(8, span * 0.016);
      s += o.type === 'door'
        ? '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="#bd472f"/>'
        : '<circle cx="' + x + '" cy="' + y + '" r="' + (r * 0.7) + '" fill="#4a8fb0"/>';
    });
    return s + '</svg>';
  }

  var lastFocusBeforeModal = null;
  function showSampleGallery() {
    var root = $('modalRoot');
    lastFocusBeforeModal = document.activeElement;
    var samples = Model.SAMPLES || [];

    /* 两级分类：一级 group（住宅类型），二级 category（子类）。
       全部组展示所有子类；选中某个 group 后子类只列出该组下的分类。 */
    var groups = ['全部'];
    samples.forEach(function (s) { if (groups.indexOf(s.group) < 0) groups.push(s.group); });
    function catsOf(group) {
      var out = ['全部'];
      samples.forEach(function (s) {
        if (group !== '全部' && s.group !== group) return;
        if (out.indexOf(s.category) < 0) out.push(s.category);
      });
      return out;
    }
    var curGroup = '全部', curCat = '全部';

    var cards = (function () {
      var GROUP_DESC = { '城镇住宅': '公寓·住宅楼户型', '农村自建房': '宅基地自建户型' };
      function cardHtml(s) {
        var st = Model.buildSample(s.id);
        // 带院子的方案：室内面积与院子面积分开展示，避免与正房尺度的描述冲突
        var outdoor = 0;
        st.rooms.forEach(function (r) { if (r.floor === 'grass') outdoor += Geo.polygonArea(r.polygon) / 10000; });
        var areaTxt = s.area + 'm²' + (outdoor ? ' 室内 + ' + Math.round(outdoor) + 'm² 院子' : '');
        var fc = st.floorCount || 1;
        var badgeCls = s.group === '农村自建房' ? 'rural' : 'civic';
        return '<button class="sample-card" data-sample-id="' + s.id + '" data-group="' + esc(s.group) + '" data-cat="' + esc(s.category) + '" role="button">' +
          '<span class="sample-thumb">' + sampleThumbSVG(st) + (fc > 1 ? '<span class="thumb-floors">' + fc + ' 层</span>' : '') + '</span>' +
          '<span class="sample-info">' +
            '<span class="sample-badge ' + badgeCls + '">' + esc(s.group) + ' · ' + esc(s.category) + '</span>' +
            '<span class="sample-name">' + esc(s.name) + '</span>' +
            '<span class="sample-meta">' + areaTxt + ' · ' + fc + ' 层 · ' + st.rooms.length + ' 房间 · ' + st.walls.length + ' 墙</span>' +
            '<span class="sample-desc">' + esc(s.desc) + '</span>' +
            '<span class="sample-tags">' + esc(s.tags) + '</span>' +
          '</span></button>';
      }
      // 按大类分块输出，块首插入分类标题行；「全部」视图下顶部就有明确分区
      return groups.slice(1).map(function (g) {
        var items = samples.filter(function (s) { return s.group === g; });
        return '<div class="sample-grouphead" data-group-head="' + esc(g) + '">' + esc(g) +
          '<span class="gh-cnt">' + items.length + ' 套</span>' +
          '<span class="gh-desc">' + esc(GROUP_DESC[g] || '') + '</span></div>' +
          items.map(cardHtml).join('');
      }).join('');
    })();

    root.innerHTML = '<div class="modal-mask" data-modal-mask><div class="modal sample-modal" role="dialog" aria-modal="true" aria-labelledby="sampleTitle">' +
      '<div class="modal-head" id="sampleTitle">示例户型库 <span class="sample-head-sub">' + samples.length + ' 套精选方案 · 点一下即可载入</span></div>' +
      '<div class="sample-groups" role="tablist" aria-label="住宅类型">' +
        groups.map(function (g) {
          var n = g === '全部' ? samples.length : samples.filter(function (s) { return s.group === g; }).length;
          return '<button class="sample-group' + (g === '全部' ? ' active' : '') + '" data-group="' + esc(g) + '" role="tab" aria-selected="' + (g === '全部') + '">' +
            esc(g) + '<span class="cnt">' + n + '</span></button>';
        }).join('') +
      '</div>' +
      '<div class="sample-filters sample-subrow" id="sampleCats" role="tablist" aria-label="户型分类"></div>' +
      '<div class="sample-grid" id="sampleGrid">' + cards + '</div>' +
      '<div class="modal-foot"><span class="sample-foot-hint">载入将替换当前图纸，可用 Ctrl+Z 撤销</span><button class="btn" id="sampleCancel">关闭</button></div>' +
      '</div></div>';

    var grid = $('sampleGrid'), catBox = $('sampleCats');

    function renderCats() {
      var cats = catsOf(curGroup);
      var cg = {};   // 子类 → 所属大类（各子类名不重复，可一对一定位）
      samples.forEach(function (s) { if (!cg[s.category]) cg[s.category] = s.group; });
      var isRural = curGroup === '农村自建房';
      function chip(c, cls) {
        return '<button class="sample-filter ' + (cls || '') + (c === curCat ? ' active' : '') + '" data-cat="' + esc(c) + '" role="tab" aria-selected="' + (c === curCat) + '">' + esc(c) + '</button>';
      }
      var html;
      if (curGroup === '全部') {
        // 全部视图：城市子类与农村子类分开排列，中间加分隔线，农村子类用绿色底
        var civic = cats.filter(function (c) { return c !== '全部' && cg[c] === '城镇住宅'; });
        var rural = cats.filter(function (c) { return c !== '全部' && cg[c] === '农村自建房'; });
        html = chip('全部') + civic.map(function (c) { return chip(c, 'civic'); }).join('') +
          (rural.length ? '<span class="cat-sep" aria-hidden="true"></span>' : '') +
          rural.map(function (c) { return chip(c, 'rural'); }).join('');
      } else {
        html = cats.map(function (c) { return chip(c, isRural ? 'rural' : 'civic'); }).join('');
      }
      catBox.innerHTML = html;
      Array.prototype.forEach.call(catBox.querySelectorAll('.sample-filter'), function (btn) {
        btn.addEventListener('click', function () { curCat = btn.getAttribute('data-cat'); renderCats(); applyFilter(); });
      });
    }
    function applyFilter() {
      // 分区标题只在「全部」视图且未选具体子类时出现，避免与筛选结果重复
      var showHead = curGroup === '全部' && curCat === '全部';
      Array.prototype.forEach.call(grid.querySelectorAll('.sample-grouphead'), function (h) {
        h.hidden = !showHead;
      });
      grid.querySelectorAll('.sample-card').forEach(function (card) {
        var ok = (curGroup === '全部' || card.getAttribute('data-group') === curGroup) &&
                 (curCat === '全部' || card.getAttribute('data-cat') === curCat);
        card.hidden = !ok;
      });
      var first = grid.querySelector('.sample-card:not([hidden])');
      if (first) first.focus();
    }
    Array.prototype.forEach.call(root.querySelectorAll('.sample-group'), function (btn) {
      btn.addEventListener('click', function () {
        curGroup = btn.getAttribute('data-group');
        curCat = '全部';   // 切大类时子类重置为「全部」，避免遗留上组的分类
        root.querySelectorAll('.sample-group').forEach(function (b) {
          var on = b === btn; b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderCats(); applyFilter();
      });
    });
    renderCats();

    grid.querySelectorAll('.sample-card').forEach(function (card) {
      card.addEventListener('click', function () {
        var id = card.getAttribute('data-sample-id');
        var meta = samples.filter(function (x) { return x.id === id; })[0];
        if (model.state.walls.length && !confirm('载入「' + meta.name + '」将替换当前图纸（可用 Ctrl+Z 撤销）。确定继续？')) return;
        closeGallery();
        model.loadSample(id);
        editor.setLevel(0);   // 换方案后回到首层，避免停在已不存在的楼层
        $('projectName').value = model.state.name;   // 同步顶部项目名
        var wh1 = $('wallHeight'); if (wh1) wh1.value = model.state.settings.wallHeight;
        editor.fit(); viewer.fit(); refreshDecorIfOpen(); syncAll();
        toast('已载入：' + meta.name);
      });
    });
    function closeGallery() {
      root.innerHTML = '';
      document.removeEventListener('keydown', onKey);
      if (lastFocusBeforeModal && lastFocusBeforeModal.focus) lastFocusBeforeModal.focus();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); closeGallery(); }
      if (e.key === 'Tab') {
        var f = root.querySelectorAll('button:not([hidden])');
        if (!f.length) return;
        var first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
    $('sampleCancel').addEventListener('click', closeGallery);
    root.querySelector('[data-modal-mask]').addEventListener('click', function (e) { if (e.target === this) closeGallery(); });
    document.addEventListener('keydown', onKey);
    var firstCard = grid.querySelector('.sample-card'); if (firstCard) firstCard.focus();
  }

  /* ============================================================
     装修面板：风格一键套用 + 材质/配色/灯光/软装微调
     ============================================================ */
  var FLOOR_LABELS = { wood: '木地板', tile: '瓷砖', cement: '微水泥', carpet: '地毯' };
  function renderDecor() {
    var body = $('decorBody');
    if (!body) return;
    var d = model.state.decor;
    var styles = Model.DECOR_STYLES;
    var html = '<div class="decor-section"><div class="decor-label">风格套系 <span>一键搭配全套配色</span></div><div class="style-grid">';
    Object.keys(styles).forEach(function (id) {
      var s = styles[id];
      html += '<button class="style-card' + (d.style === id ? ' on' : '') + '" data-style="' + id + '" aria-pressed="' + (d.style === id) + '">' +
        '<span class="style-swatch"><i style="background:' + s.wall + '"></i><i style="background:' + s.floor + '"></i><i style="background:' + s.sofa + '"></i></span>' +
        '<span class="style-name">' + s.name + '</span><span class="style-en">' + s.en + '</span></button>';
    });
    html += '</div><p class="style-desc">' + (styles[d.style] || {}).desc + '</p></div>';

    html += '<div class="decor-section"><div class="decor-label">地面材质 <span>全屋默认，可在单个房间覆盖</span></div><div class="chip-row">';
    ['wood', 'tile', 'cement'].forEach(function (t) {
      var on = (d.floorType || (styles[d.style] || {}).floorType) === t;
      html += '<button class="chip' + (on ? ' on' : '') + '" data-floor="' + t + '" aria-pressed="' + on + '">' + FLOOR_LABELS[t] + '</button>';
    });
    html += '</div></div>';

    html += '<div class="decor-section"><div class="decor-label">细腻调节</div>' +
      '<div class="decor-ctrl"><label>灯光冷暖</label><input type="range" id="dcWarm" min="0" max="1" step="0.02" value="' + d.lightWarmth + '"><span class="dc-val" id="dcWarmV">' + Math.round(d.lightWarmth * 100) + '%</span></div>' +
      '<div class="decor-ctrl"><label>明亮度</label><input type="range" id="dcBright" min="0.6" max="1.6" step="0.02" value="' + d.brightness + '"><span class="dc-val" id="dcBrightV">' + Math.round(d.brightness * 100) + '%</span></div>' +
      '</div>';

    html += '<div class="decor-section"><div class="decor-label">显示内容</div>' +
      toggleRow('dcCutaway', '剖视外墙（看室内）', d.cutaway) +
      toggleRow('dcCeiling', '显示天花', d.showCeiling) +
      toggleRow('dcFurniture', '显示家具', d.showFurniture) +
      toggleRow('dcDecor', '软装陈设', d.showDecor) +
      '</div>';

    html += '<div class="decor-tip">提示：切到「3D 效果」或「对照」视图，可实时看到装修变化。<br>选中单个房间，在右侧属性里可单独指定该房间地面材质。</div>';
    body.innerHTML = html;
    bindDecor();
  }

  function toggleRow(id, label, on) {
    return '<label class="dc-toggle"><span>' + label + '</span><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><i></i></label>';
  }

  function bindDecor() {
    var body = $('decorBody');
    body.querySelectorAll('[data-style]').forEach(function (b) {
      b.addEventListener('click', function () {
        model.applyStyle(b.getAttribute('data-style'));
        renderDecor(); syncAll();
        toast('已应用「' + Model.DECOR_STYLES[b.getAttribute('data-style')].name + '」');
      });
    });
    body.querySelectorAll('[data-floor]').forEach(function (b) {
      b.addEventListener('click', function () {
        model.setDecor('floorType', b.getAttribute('data-floor'));
        renderDecor(); syncAll();
      });
    });
    var warm = $('dcWarm'), bright = $('dcBright');
    var wt = null, bt = null;
    if (warm) warm.addEventListener('input', function () {
      $('dcWarmV').textContent = Math.round(warm.value * 100) + '%';
      clearTimeout(wt); wt = setTimeout(function () { model.setDecor('lightWarmth', parseFloat(warm.value)); }, 90);
    });
    if (bright) bright.addEventListener('input', function () {
      $('dcBrightV').textContent = Math.round(bright.value * 100) + '%';
      clearTimeout(bt); bt = setTimeout(function () { model.setDecor('brightness', parseFloat(bright.value)); }, 90);
    });
    [['dcCutaway', 'cutaway'], ['dcCeiling', 'showCeiling'], ['dcFurniture', 'showFurniture'], ['dcDecor', 'showDecor']].forEach(function (p) {
      var el = $(p[0]);
      if (el) el.addEventListener('change', function () { model.setDecor(p[1], el.checked); syncAll(); });
    });
  }

  function openDecor() {
    var el = $('decorDrawer');
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
    renderDecor();
    var btn = document.querySelector('[data-action="decor"]');
    if (btn) btn.classList.add('on');
  }
  function refreshDecorIfOpen() {
    if ($('decorDrawer') && $('decorDrawer').classList.contains('open')) renderDecor();
  }
  function closeDecor() {
    var el = $('decorDrawer');
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
    var btn = document.querySelector('[data-action="decor"]');
    if (btn) btn.classList.remove('on');
  }

  function showHelp() {
    var root = $('modalRoot');
    lastFocusBeforeModal = document.activeElement;
    root.innerHTML = '<div class="modal-mask" data-modal-mask><div class="modal" role="dialog" aria-modal="true" aria-labelledby="helpTitle">' +
      '<div class="modal-head" id="helpTitle">如何使用拓舍计</div>' +
      '<div class="modal-body">' +
      '<h4>1. 画平面</h4>左侧选「墙体」连续点击画墙。默认开启「正交绘制」（顶栏「正交」按钮或按 <kbd>O</kbd> 切换）：墙自动锁横平竖直，拖端点也保持正交。按住 <kbd>Shift</kbd> 临时改用角度吸附（点 <kbd>∠</kbd> 在自由 / 15° / 30° / 45° / 90° 间切换），可画斜墙；关掉正交则完全自由。「房间」点角点画地面区域；「门 / 窗」直接点在墙上。' +
      '<h4>2. 调整</h4>「选择」工具下点击构件，右侧改尺寸；拖动移动；选中墙可拖两端点改变长度，右侧「常用墙厚」点 6/12/18/24/37cm 一键改厚。选中「门」后，点右侧「开门方向」图标或按 <kbd>F</kbd>，可在 4 种开向（合页左右 × 内外开）间循环切换。' +
      '<h4>3. 看 3D</h4>切到「3D 效果」或「对照」，拖动旋转、滚轮缩放、右键平移；点「俯视」切换视角。墙体上的门窗会自动开洞。' +
      '<h4>4. 装修搭配</h4>点顶栏「装修」打开搭配面板：一键套用 7 种风格（配色 / 地面 / 灯光 / 软装一起变），再细调冷暖、亮度与显示内容；选中单个房间可在属性里单独指定地面材质。' +
      '<h4>4. 示例库</h4>点顶栏「示例」打开图库，先选大类再选子类：<strong>城镇住宅</strong>（开间 / 一室一厅 / 两室一厅 / 三室两厅 / LOFT / 大平层）与<strong>农村自建房</strong>（一层三间 / 一层四室 / 两层首层 / 带院小宅）。都是按真实图集比例还原的平面，可看缩略图一键载入（可 Ctrl+Z 撤销）。' +
      '<h4>5. 楼层与装修效果</h4>顶部 <strong>1F / 2F</strong> 切换楼层，2D 只显示当前层，下一层墙体用虚线作参考；点<strong>「＋楼层」</strong>可加二层、三层（最多 3 层），加层会自动沿用下一层的墙位与门窗（自建房上下层开间进深一般一致），减层会连同该层构件一起删掉。3D 里整栋按层叠起来渲染，点 <strong>「整栋 / 单层」</strong> 可只看某一层，避免楼板挡住下层。<strong>毛坯 / 简装 / 精装</strong>三档效果：毛坯是素墙素地无家具，简装只到墙地，精装带家具软装和灯光。' +
      '<h4>6. 保存与出图</h4>自动保存在本机浏览器；「导出」存成 JSON 文件，「导入」可恢复；「导图」把当前视图导出为 PNG 图片——2D 导出当前楼层的高清平面图（多层时标题栏标「第 N 层」），3D 导出 1920×1200 整栋效果图（手机端在「更多」菜单里）。' +
      '<h4>快捷键</h4><kbd>V</kbd> 选择 · <kbd>W</kbd> 墙 · <kbd>R</kbd> 房间 · <kbd>D</kbd> 门 · <kbd>N</kbd> 窗 · <kbd>1/2/3/4</kbd> 沙发/床/桌椅/楼梯 · <kbd>H</kbd> 平移 · <kbd>空格</kbd> 临时平移 · <kbd>O</kbd> 正交绘制 · <kbd>F</kbd> 翻转门的开向 · <kbd>方向键</kbd> 微调 · <kbd>Delete</kbd> 删除 · <kbd>Esc</kbd> 取消 · <kbd>Ctrl+Z</kbd> 撤销' +
      '</div><div class="modal-foot"><button class="btn primary" id="helpOk">知道了</button></div></div></div>';
    function closeHelp() {
      root.innerHTML = '';
      document.removeEventListener('keydown', onHelpKey);
      if (lastFocusBeforeModal && lastFocusBeforeModal.focus) lastFocusBeforeModal.focus();
    }
    function onHelpKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); closeHelp(); }
      if (e.key === 'Tab') {
        // 焦点约束在弹窗内（当前仅一个按钮，循环停在它上面）
        e.preventDefault(); $('helpOk').focus();
      }
    }
    $('helpOk').addEventListener('click', closeHelp);
    root.querySelector('[data-modal-mask]').addEventListener('click', function (e) { if (e.target === this) closeHelp(); });
    document.addEventListener('keydown', onHelpKey);
    $('helpOk').focus();
  }

  // PNG 导出（PROD-01）：dataURL 直接触发下载
  function downloadDataURL(url, filename) {
    var link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
  }
  function exportPNG2D() {
    var url = editor.exportPNG();
    if (!url) { toast('画布为空：先绘制构件或载入示例户型'); return; }
    downloadDataURL(url, (model.state.name || '户型') + '-平面图.png');
    toast('已导出平面图 PNG');
  }
  function exportPNG3D() {
    try {
      var url = viewer.snapshot(1920, 1200);
      downloadDataURL(url, (model.state.name || '户型') + '-3D效果图.png');
      toast('已导出 3D 效果图 PNG');
    } catch (err) { toast('3D 导出失败：' + err.message); }
  }

  function bindUI() {
    document.getElementById('toolbar').addEventListener('click', function (e) {
      var b = e.target.closest('.tool'); if (b) setTool(b.getAttribute('data-tool'));
    });
    // 移动端绘制草稿：显式完成 / 取消（替代双击与右键）
    $('finishRoomBtn').addEventListener('click', function () { editor.finishRoom(); });
    $('cancelDraftBtn').addEventListener('click', function () { editor.cancelDraft(); });
    // 窄屏「更多」菜单
    var moreBtn = $('moreBtn'), moreMenu = $('moreMenu');
    moreBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = moreMenu.classList.toggle('open');
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    moreMenu.addEventListener('click', function (e) {
      if (e.target.closest('.more-item')) { moreMenu.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false'); }
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.more-menu-wrap')) { moreMenu.classList.remove('open'); moreBtn.setAttribute('aria-expanded', 'false'); }
    });
    document.querySelectorAll('[data-action]').forEach(function (b) {
      b.addEventListener('click', function () {
        var a = b.getAttribute('data-action');
        if (a === 'new') { if (confirm('新建将清空当前户型，确定继续？')) { model.reset(); editor.setLevel(0); editor.fit(); viewer.fit(); refreshDecorIfOpen(); syncAll(); } }
        else if (a === 'sample') { showSampleGallery(); }
        else if (a === 'import') $('fileInput').click();
        else if (a === 'export') {
          var blob = new Blob([model.exportJSON()], { type: 'application/json' });
          var link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = (model.state.name || '户型') + '.json';
          link.click(); setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
          toast('已导出 JSON 文件');
        }
        else if (a === 'exportPng2d') exportPNG2D();
        else if (a === 'exportPng3d') exportPNG3D();
        else if (a === 'exportPng') { $('pane3d').classList.contains('hidden') ? exportPNG2D() : exportPNG3D(); }
        else if (a === 'undo') { if (model.undo()) { refreshDecorIfOpen(); syncAll(); toast('已撤销'); } }
        else if (a === 'redo') { if (model.redo()) { refreshDecorIfOpen(); syncAll(); toast('已重做'); } }
        else if (a === 'theme') setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
        else if (a === 'toggleInspector') toggleInspector();
        else if (a === 'decor') { var open = $('decorDrawer').classList.contains('open'); open ? closeDecor() : openDecor(); }
        else if (a === 'help') showHelp();
      });
    });
    $('decorClose').addEventListener('click', closeDecor);
    $('decorDone').addEventListener('click', closeDecor);
    $('viewTabs').addEventListener('click', function (e) {
      var b = e.target.closest('.tab'); if (b) setView(b.getAttribute('data-view'));
    });
    $('fitBtn').addEventListener('click', function () { editor.fit(); viewer.fit(); });
    // 3D 双击复位视角：滚轮推太近钻进屋里时，双击就能回到整体视图
    var host3d = $('threeHost');
    if (host3d) host3d.addEventListener('dblclick', function () {
      viewer.fit();
      toast('视角已复位到整体');
    });
    $('gridBtn').addEventListener('click', function () {
      var v = !model.state.settings.showGrid;
      model.setSetting('showGrid', v);
      this.classList.toggle('on', v);
      this.setAttribute('aria-pressed', v ? 'true' : 'false');
    });
    $('orthoBtn').addEventListener('click', toggleOrtho);
    // 角度吸附档位循环：0(自由) → 15 → 30 → 45 → 90 → 0
    $('angleBtn').addEventListener('click', function () {
      var steps = [0, 15, 30, 45, 90];
      var cur = model.state.settings.angleSnap || 0;
      var idx = steps.indexOf(cur);
      var next = steps[(idx + 1) % steps.length];
      model.setSetting('angleSnap', next);
      syncAngleBtn();
      toast(next === 0 ? '角度吸附已关闭（自由绘制）' : '角度吸附：每 ' + next + '° 一档');
    });
    $('topBtn').addEventListener('click', function () {
      viewer.setTopView(!viewer.topView);
      this.classList.toggle('on', viewer.topView);
      this.setAttribute('aria-pressed', viewer.topView ? 'true' : 'false');
    });
    var whTop = $('wallHeight');
    if (whTop) whTop.addEventListener('change', function () {
      var v = parseFloat(this.value);
      if (!isFinite(v)) v = 280;
      model.setSetting('wallHeight', v);
      this.value = model.state.settings.wallHeight;   // 回显 clamp 后的值
      sync3d();
    });
    $('clearBtn').addEventListener('click', function () {
      if (confirm('确定清空所有构件？')) { model.clear(); syncAll(); }
    });
    $('projectName').addEventListener('change', function () { model.setName(this.value || '未命名户型'); });
    $('fileInput').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try { model.importJSON(reader.result); $('projectName').value = model.state.name; var whI = $('wallHeight'); if (whI) whI.value = model.state.settings.wallHeight; editor.fit(); viewer.fit(); syncAll(); toast('导入成功'); }
        catch (err) { toast('导入失败：' + err.message); }
      };
      reader.readAsText(f); e.target.value = '';
    });
    document.addEventListener('keydown', function (e) {
      if (/input|textarea|select/i.test(e.target.tagName)) return;
      if (e.code === 'Space') { editor.spaceDown = true; e.preventDefault(); }
      var k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (model.canUndo()) { model.undo(); syncAll(); } return; }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); if (model.canRedo()) { model.redo(); syncAll(); } return; }
      if (k === 'delete' || k === 'backspace') {
        if (model.selection && confirmRemove(model.selection.type, model.selection.id)) {
          e.preventDefault(); model.remove(model.selection.type, model.selection.id); syncAll();
        }
        return;
      }
      if (k === 'escape') { editor.cancelDraft(); model.select(null); return; }
      // F 翻转选中门的开门方向（合页端 + 开启侧，循环 4 向）
      if (k === 'f' && model.selection && model.selection.type === 'opening') { e.preventDefault(); flipDoorDir(); return; }
      // O 切换正交绘制（横平竖直 / 自由）
      if (k === 'o') { e.preventDefault(); toggleOrtho(); return; }
      // 方向键微调：选中构件后按格移动，Shift 为大步（5 倍）。合并为一次撤销记录
      var arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
      if (arrows[k] && model.selection) {
        e.preventDefault();
        var base = model.state.settings.grid || 10;
        var step = (e.shiftKey ? base * 5 : base) * arrows[k][0];
        var stepY = (e.shiftKey ? base * 5 : base) * arrows[k][1];
        nudge(model.selection, step, stepY);
        return;
      }
      // BUG-05：带修饰键的组合（Ctrl+2 / Alt+D 等）不得触发工具切换
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var map = { v: 'select', w: 'wall', r: 'room', d: 'door', n: 'window', h: 'pan', x: 'delete', '1': 'sofa', '2': 'bed', '3': 'table', '4': 'stair' };
      if (map[k]) setTool(map[k]);
    });
    document.addEventListener('keyup', function (e) { if (e.code === 'Space') editor.spaceDown = false; });
  }

  /* ---------- 楼层切换 + 装修完成度 ---------- */
  function renderLevelSeg() {
    var seg = $('levelSeg');
    if (!seg) return;
    var fc = model.state.floorCount || 1;
    var cur = Math.min(editor.level, fc - 1);
    if (editor.level > fc - 1) { editor.level = fc - 1; editor.render(); }
    seg.innerHTML = '';
    for (var i = 0; i < fc; i++) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn level-seg-btn' + (i === cur ? ' active' : '');
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', i === cur ? 'true' : 'false');
      b.setAttribute('data-level', i);
      b.textContent = (i + 1) + 'F';
      b.addEventListener('click', function () {
        editor.setLevel(parseInt(this.getAttribute('data-level'), 10));
        renderLevelSeg();
        syncAll();
        toast('正在编辑 ' + (editor.level + 1) + 'F');
      });
      seg.appendChild(b);
    }
    var add = $('addLevelBtn');
    if (add) add.hidden = fc >= 3;
    var sub = $('subLevelBtn');
    if (sub) sub.hidden = fc <= 1;
  }

  function renderFinishSeg() {
    var seg = $('finishSeg');
    if (!seg) return;
    var mode = model.state.decor.finish || 'full';
    seg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-finish') === mode);
    });
  }

  function bindLevelAndFinish() {
    var add = $('addLevelBtn');
    if (add) add.addEventListener('click', function () {
      var before = model.state.floorCount || 1;
      var next = model.setFloorCount(before + 1);
      if (next <= before) { toast('最多支持 3 层'); return; }
      // 自建房上下层开间进深基本一致：把下层墙位与门窗复制上来，省去重画外轮廓
      model.copyLevelWalls(before - 1, next - 1);
      editor.setLevel(next - 1);
      renderLevelSeg(); renderInspector(); sync2d(); sync3d();
      toast('已增加 ' + next + ' 层：沿用 ' + before + 'F 墙位与门窗，直接划分房间即可');
    });
    var sub = $('subLevelBtn');
    if (sub) sub.addEventListener('click', function () {
      var fc = model.state.floorCount || 1;
      if (fc <= 1) { toast('已经只有 1 层了'); return; }
      var top = fc - 1;
      var n = model.state.walls.filter(function (w) { return (w.level || 0) === top; }).length +
              model.state.rooms.filter(function (r) { return (r.level || 0) === top; }).length +
              model.state.furniture.filter(function (f) { return (f.level || 0) === top; }).length;
      if (n > 0 && !confirm('删除第 ' + fc + ' 层会一并清除该层 ' + n + ' 个墙体 / 房间 / 家具（可 Ctrl+Z 撤销）。确定删除？')) return;
      var now = model.setFloorCount(fc - 1);
      editor.setLevel(Math.min(editor.level, now - 1));
      renderLevelSeg(); renderInspector(); sync2d(); sync3d();
      toast('已删除第 ' + fc + ' 层，现在是 ' + now + ' 层');
    });
    var seg = $('finishSeg');
    if (seg) seg.querySelectorAll('.seg-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var mode = b.getAttribute('data-finish');
        model.setDecor('finish', mode);
        // 点「精装」时顺带打开家具与软装开关，避免之前手动关掉后看不到效果
        if (mode === 'full') { model.setDecor('showFurniture', true); model.setDecor('showDecor', true); }
        renderFinishSeg();
        refreshDecorIfOpen();
        syncAll();
        toast('装修效果：' + b.textContent);
      });
    });
    // 3D 整栋 / 单层：单层只渲染当前编辑楼层，避免上层楼板挡住下面
    var stack = $('stackBtn');
    if (stack) stack.addEventListener('click', function () {
      viewer.showAllLevels = !viewer.showAllLevels;
      viewer.focusLevel = editor.level;
      stack.classList.toggle('on', viewer.showAllLevels);
      stack.setAttribute('aria-pressed', viewer.showAllLevels ? 'true' : 'false');
      var label = stack.querySelector('span');
      if (label) label.textContent = viewer.showAllLevels ? '整栋' : '单层';
      viewer.markDirty(); viewer.fit();
      toast(viewer.showAllLevels ? '3D：显示整栋' : '3D：只看 ' + (editor.level + 1) + 'F');
    });
  }

  function init() {
    editor = new Editor2D($('canvas2d'), model, {
      onStatus: function (s) {
        $('statusCoord').textContent = '坐标：' + s.coord;
        $('statusScale').textContent = '缩放：' + s.scale;
        $('statusAngle').textContent = s.angle == null ? '角度：—' : '角度：' + s.angle + '°';
      },
      onToast: toast,
      onLevelChange: function (lv) {
        // 任何来源（按钮 / 脚本 / 列表跳转）切层后，同步楼层按钮、统计与 3D 单层视角
        if (viewer) {
          viewer.focusLevel = lv;
          if (viewer.showAllLevels === false) { viewer.markDirty(); viewer.fit(); }
        }
        renderLevelSeg(); refreshCounts(); renderInspector();
      },
      onDraftChange: function (d) {
        $('finishRoomBtn').hidden = !d.canFinishRoom;
        $('cancelDraftBtn').hidden = !d.draft;
      },
      onBeforeRemove: confirmRemove
    });
    viewer = new Viewer3D($('threeHost'), model);
    var lastInspectorTs = 0;
    model.subscribe(function (what) {
      if (what === 'saved') { $('saveState').textContent = '已保存'; $('saveState').classList.remove('dirty'); }
      else if (what === 'saveError') { $('saveState').textContent = '保存失败'; $('saveState').classList.add('dirty'); }
      else if (what !== 'live') { $('saveState').textContent = '未保存'; $('saveState').classList.add('dirty'); }
      refreshButtons(); refreshCounts(); sync2d();
      if (String(what || '').indexOf('decor:finish') === 0) renderFinishSeg();
      // PERF-03：拖拽 live 事件高频触发，属性面板 DOM 重建节流到 120ms
      if (what === 'live') {
        var now = Date.now();
        if (now - lastInspectorTs > 120) { lastInspectorTs = now; renderInspector(); }
      } else renderInspector();
      if (what !== 'select' && what !== 'live') sync3d();
      if (what === 'select') viewer.applyHighlight();
    });
    // 调试/自动化钩子（只读引用，不参与业务逻辑）
    global.__model = model; global.__viewer = viewer; global.__editor = editor;
    global.__syncAll = syncAll;   // 供自动化脚本模拟「模型变更后刷新 UI」
    $('projectName').value = model.state.name;
    var wh0 = $('wallHeight'); if (wh0) wh0.value = model.state.settings.wallHeight;
    $('gridBtn').classList.toggle('on', model.state.settings.showGrid);
    syncAngleBtn();
    syncOrthoBtn();
    if (model.loadIssue) toast(model.loadIssue.message);   // DATA-02：损坏数据已备份，明确告知
    var theme = 'light';
    try { theme = localStorage.getItem('tusheji.theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch (e) {}
    setTheme(theme);
    bindUI();
    bindLevelAndFinish();
    renderLevelSeg();
    renderFinishSeg();
    editor.fit(); viewer.fit(); viewer.rebuild();
    syncAll();
    setTimeout(function () { $('hint2d').classList.add('fade'); }, 5200);
    // 首屏布局有时要等字体/滚动条稳定，DOMContentLoaded 时还量不到画布尺寸，
    // 这里在 load 后再补一次适配（此时用户还没操作，重置视角不会打扰）
    if (document.readyState !== 'complete') {
      window.addEventListener('load', function () {
        setTimeout(function () { editor.fit(); viewer.fit(); }, 150);
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
