/* ============================================================
   手机端运行时补丁（宽度 ≤ 760px 时生效，桌面端行为完全不变）
   1) 图纸自适应：外圈尺寸链的留白按屏宽收窄，别把户型压成一小块
   2) 状态栏计数：窄屏改用短标签，完整写法会顶到右边被截断
   3) 手势提示：触屏设备提示单指拖动、双指缩放，不写滚轮和右键
   ============================================================ */
(function () {
  var NARROW = 760;
  function isPhone() { return window.innerWidth < NARROW; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ---------- 1. 更紧的 fit：桌面留 96px 给尺寸链，手机按屏宽比例收窄 ---------- */
  function fitPhone() {
    var ed = window.__editor;
    if (!ed || !ed.model || !ed.canvas) return;
    var s = ed.model.state, pts = [];
    s.walls.forEach(function (w) { pts.push({ x: w.x1, y: w.y1 }, { x: w.x2, y: w.y2 }); });
    s.furniture.forEach(function (f) {
      pts.push({ x: f.x - f.w / 2, y: f.y - f.d / 2 }, { x: f.x + f.w / 2, y: f.y + f.d / 2 });
    });
    s.rooms.forEach(function (r) { r.polygon.forEach(function (p) { pts.push(p); }); });
    var host = ed.canvas.parentElement;
    var W = host.clientWidth, H = host.clientHeight;
    if (W < 80 || H < 80) return;
    if (!pts.length) { ed.scale = 0.45; ed.ox = W / 2; ed.oy = H / 2; ed.render(); return; }
    var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    pts.forEach(function (p) {
      if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x;
      if (p.y < miny) miny = p.y; if (p.y > maxy) maxy = p.y;
    });
    var pad = clamp(Math.round(W * 0.11), 26, 60);
    var sc = Math.min((W - pad * 2) / Math.max(1, maxx - minx), (H - pad * 2) / Math.max(1, maxy - miny));
    ed.scale = clamp(sc, 0.04, 4);
    ed.ox = W / 2 - (minx + maxx) / 2 * ed.scale;
    ed.oy = H / 2 - (miny + maxy) / 2 * ed.scale;
    ed._fitPending = false;
    ed.render();
  }

  /* 包一层 fit：窄屏下先按桌面逻辑适配，再按手机留白重算；旋转屏幕后也走同一逻辑 */
  var tries = 0;
  function attachFit() {
    var ed = window.__editor;
    if (!ed || !ed.canvas) { if (tries++ < 50) setTimeout(attachFit, 100); return; }
    if (ed.__phoneFit) return;
    ed.__phoneFit = true;
    var orig = ed.fit;
    ed.fit = function () {
      orig.apply(this, arguments);
      if (isPhone()) fitPhone();
    };
    if (isPhone()) fitPhone();
  }

  /* ---------- 2. 状态栏短标签 ---------- */
  function compactCount() {
    var el = document.getElementById('statusCount');
    if (!el || !isPhone()) return;
    var t = el.textContent, c = t
      .replace('墙体 ', '墙 ')
      .replace('（外墙 ', '（外 ')
      .replace('房间 ', '房 ');
    if (c !== t) el.textContent = c;   /* 改写一次后文本已相等，不会反复触发 */
  }

  /* ---------- 3. 触屏手势提示 ---------- */
  function hints() {
    var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (!coarse || !isPhone()) return;
    var h2 = document.getElementById('hint2d'), h3 = document.getElementById('hint3d');
    if (h2) h2.textContent = '选工具后点按绘制 · 单指拖动移图 · 双指缩放';
    if (h3) h3.textContent = '单指旋转 · 双指缩放 · 双击复位';
  }

  function boot() {
    attachFit();
    compactCount();
    hints();
    var count = document.getElementById('statusCount');
    if (count && window.MutationObserver) new MutationObserver(compactCount).observe(count, { childList: true, characterData: true, subtree: true });
    window.addEventListener('resize', function () { compactCount(); }, { passive: true });
    window.addEventListener('orientationchange', function () {
      setTimeout(function () { if (window.__editor) window.__editor.fit(); }, 260);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.addEventListener('load', function () { setTimeout(boot, 160); });
})();
