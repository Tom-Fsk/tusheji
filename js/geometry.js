/* geometry.js — 纯几何工具函数，坐标单位 cm，x 向右 / y 向下 */
(function (global) {
  'use strict';

  var G = {};

  G.clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };

  G.dist = function (a, b) { return Math.hypot(b.x - a.x, b.y - a.y); };

  G.snap = function (v, grid) { return grid > 0 ? Math.round(v / grid) * grid : v; };

  G.snapPoint = function (p, grid) { return { x: G.snap(p.x, grid), y: G.snap(p.y, grid) }; };

  // 正交约束：让线段尽量水平或垂直（保留，供旧数据/兼容使用）
  G.ortho = function (a, b) {
    var dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
    return dx >= dy ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
  };

  // 角度吸附：保持起点与长度不变，把方向吸附到 stepDeg 的整数倍
  // 0° 向右，顺时针为正（画布 y 向下）。stepDeg<=0 时原样返回。
  G.snapAngle = function (a, b, stepDeg) {
    if (!(stepDeg > 0)) return { x: b.x, y: b.y, angle: 0 };
    var dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.hypot(dx, dy);
    if (len < 1e-9) return { x: b.x, y: b.y, angle: 0 };
    var step = stepDeg * Math.PI / 180;
    var ang = Math.round(Math.atan2(dy, dx) / step) * step;
    var deg = Math.round(ang * 180 / Math.PI);
    // 归一到 0..(360-step)，避免出现 -0 / 360
    deg = ((deg % 360) + 360) % 360;
    var rad = deg * Math.PI / 180;
    return { x: a.x + Math.cos(rad) * len, y: a.y + Math.sin(rad) * len, angle: deg };
  };

  // 点 p 在线段 ab 上的投影参数 t 与投影点
  G.project = function (p, a, b) {
    var vx = b.x - a.x, vy = b.y - a.y;
    var len2 = vx * vx + vy * vy;
    if (len2 < 1e-9) return { t: 0, x: a.x, y: a.y, dist: G.dist(p, a) };
    var t = G.clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0, 1);
    var q = { x: a.x + t * vx, y: a.y + t * vy };
    return { t: t, x: q.x, y: q.y, dist: G.dist(p, q) };
  };

  // 点到线段距离
  G.pointSegDist = function (p, a, b) { return G.project(p, a, b).dist; };

  // 线段相交检测（含端点）
  G.segIntersect = function (a, b, c, d) {
    function cross(o, p, q) { return (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x); }
    var d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
    if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    var eps = 1e-6;
    if (Math.abs(d1) < eps && G.onSeg(c, a, b)) return true;
    if (Math.abs(d2) < eps && G.onSeg(d, a, b)) return true;
    if (Math.abs(d3) < eps && G.onSeg(a, c, d)) return true;
    if (Math.abs(d4) < eps && G.onSeg(b, c, d)) return true;
    return false;
  };

  G.onSeg = function (p, a, b) {
    return Math.abs(G.pointSegDist(p, a, b)) < 1e-6 &&
      p.x >= Math.min(a.x, b.x) - 1e-6 && p.x <= Math.max(a.x, b.x) + 1e-6 &&
      p.y >= Math.min(a.y, b.y) - 1e-6 && p.y <= Math.max(a.y, b.y) + 1e-6;
  };

  // 多边形面积（绝对值，cm²）
  G.polygonArea = function (pts) {
    if (!pts || pts.length < 3) return 0;
    var s = 0;
    for (var i = 0, n = pts.length; i < n; i++) {
      var j = (i + 1) % n;
      s += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    }
    return Math.abs(s) / 2;
  };

  G.polygonCentroid = function (pts) {
    if (!pts || !pts.length) return { x: 0, y: 0 };
    var cx = 0, cy = 0, a = 0;
    for (var i = 0, n = pts.length; i < n; i++) {
      var j = (i + 1) % n;
      var f = pts[i].x * pts[j].y - pts[j].x * pts[i].y;
      a += f; cx += (pts[i].x + pts[j].x) * f; cy += (pts[i].y + pts[j].y) * f;
    }
    if (Math.abs(a) < 1e-9) {
      var sx = 0, sy = 0;
      pts.forEach(function (p) { sx += p.x; sy += p.y; });
      return { x: sx / pts.length, y: sy / pts.length };
    }
    a *= 0.5;
    return { x: cx / (6 * a), y: cy / (6 * a) };
  };

  G.pointInPolygon = function (p, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  };

  // 多边形自交检测：任意两条不相邻边相交（含端点触碰）即视为自交
  G.polygonSelfIntersects = function (pts) {
    var n = pts ? pts.length : 0;
    if (n < 4) return false;
    for (var i = 0; i < n; i++) {
      for (var j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;   // 首尾相邻边
        if (G.segIntersect(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
      }
    }
    return false;
  };

  // 沿墙取点：t 为 0..1
  G.alongWall = function (w, t) {
    return { x: w.x1 + (w.x2 - w.x1) * t, y: w.y1 + (w.y2 - w.y1) * t };
  };

  G.wallAngle = function (w) { return Math.atan2(w.y2 - w.y1, w.x2 - w.x1); };

  G.normalizeRect = function (a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  };

  G.uid = function (prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  };

  G.fmt = function (cm) {
    if (Math.abs(cm) >= 100) return (cm / 100).toFixed(2).replace(/\.?0+$/, '') + 'm';
    return Math.round(cm) + 'cm';
  };

  global.Geo = G;
})(window);
