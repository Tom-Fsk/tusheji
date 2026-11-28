/* viewer3d.js — Three.js 装修级 3D 预览
   墙体按门窗真实开洞；程序化木纹/瓷砖/水泥地面；风格配色；家具细节；软装；灯光氛围 */
(function (global) {
  'use strict';

  /* ---------- 颜色与程序化纹理工具（纯函数结果记忆化，rebuild 高频调用） ---------- */
  var colorCache = {};
  function shade(hex, amt) {
    var k = 's' + hex + '|' + amt;
    if (colorCache[k]) return colorCache[k];
    var c = new THREE.Color(hex); c.offsetHSL(0, 0, amt);
    return (colorCache[k] = '#' + c.getHexString());
  }
  function blend(a, b, t) {
    var k = 'b' + a + '|' + b + '|' + t;
    if (colorCache[k]) return colorCache[k];
    var ca = new THREE.Color(a), cb = new THREE.Color(b);
    return (colorCache[k] = '#' + ca.lerp(cb, t).getHexString());
  }
  function warmColor(w) { return blend('#eaf2ff', '#ffd6a0', w); }

  var texCache = {};
  function floorTexture(type, color, period) {
    var key = type + '|' + color + '|' + period;
    if (texCache[key]) return texCache[key];
    var size = 256, c = document.createElement('canvas');
    c.width = c.height = size;
    var g = c.getContext('2d');
    g.fillStyle = color; g.fillRect(0, 0, size, size);
    if (type === 'tile') {
      var n = 4, cell = size / n;
      for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
        g.fillStyle = shade(color, ((i + j) % 2 ? -0.018 : 0.012));
        g.fillRect(i * cell + 1.5, j * cell + 1.5, cell - 3, cell - 3);
      }
      g.strokeStyle = 'rgba(0,0,0,.13)'; g.lineWidth = 2;
      for (var k = 0; k <= n; k++) {
        g.beginPath(); g.moveTo(k * cell, 0); g.lineTo(k * cell, size); g.stroke();
        g.beginPath(); g.moveTo(0, k * cell); g.lineTo(size, k * cell); g.stroke();
      }
    } else if (type === 'cement') {
      for (var m = 0; m < 2600; m++) {
        g.fillStyle = 'rgba(0,0,0,' + (Math.random() * 0.05).toFixed(3) + ')';
        var s = Math.random() * 3 + 1;
        g.fillRect(Math.random() * size, Math.random() * size, s, s);
      }
    } else if (type === 'grass') {  // 草地：底色 + 深浅草茎短线
      for (var gr = 0; gr < 1600; gr++) {
        var gx = Math.random() * size, gy = Math.random() * size;
        g.strokeStyle = Math.random() > 0.5 ? 'rgba(88,120,64,.55)' : 'rgba(126,158,96,.5)';
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(gx, gy); g.lineTo(gx + (Math.random() - 0.5) * 5, gy - 2 - Math.random() * 4); g.stroke();
      }
    } else { // wood：板缝 + 木纹曲线，错缝拼贴
      var planks = 5, ph = size / planks;
      for (var p = 0; p < planks; p++) {
        g.fillStyle = shade(color, p % 2 ? -0.028 : 0.02);
        g.fillRect(0, p * ph, size, ph);
        g.strokeStyle = 'rgba(60,40,20,.20)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(0, p * ph); g.lineTo(size, p * ph); g.stroke();
        for (var q = 1; q < 5; q++) {
          var yy = p * ph + q * ph / 5;
          g.strokeStyle = 'rgba(70,45,25,' + (0.03 + Math.random() * 0.05).toFixed(3) + ')';
          g.beginPath(); g.moveTo(0, yy);
          g.bezierCurveTo(size * 0.3, yy - 2, size * 0.7, yy + 3, size, yy);
          g.stroke();
        }
        var joint = (p * 97 + 40) % size;
        g.strokeStyle = 'rgba(60,40,20,.24)';
        g.beginPath(); g.moveTo(joint, p * ph); g.lineTo(joint, (p + 1) * ph); g.stroke();
      }
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1 / period, 1 / period);
    tex.anisotropy = 4;
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    texCache[key] = tex;
    return tex;
  }

  function Viewer3D(host, model) {
    this.host = host;
    this.model = model;
    this.topView = false;
    this.showAllLevels = true;   // 整栋（true）或只显示 focusLevel 指定的单层（false）
    this.focusLevel = 0;
    this.center = new THREE.Vector3(0, 0, 0);
    this.radius = 600;
    this.dynamic = null;
    this.active = false;
    this._dirty = true;
    this._needsRender = true;   // 按需渲染：仅在 dirty / 相机交互 / resize 时置位
    this._init();
    var self = this;
    if (window.ResizeObserver) new ResizeObserver(function () { self.resize(); }).observe(host);
    else window.addEventListener('resize', function () { self.resize(); });
    // 相机交互与从后台恢复时唤醒渲染；阻尼期间由 controls 的 change 事件持续驱动
    this.controls.addEventListener('change', function () { self._needsRender = true; });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) self._needsRender = true; });
  }

  Viewer3D.prototype._init = function () {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe6dfd0);
    this.scene.fog = new THREE.Fog(0xe6dfd0, 1800, 5600);

    this.camera = new THREE.PerspectiveCamera(45, 1, 1, 12000);
    this.camera.position.set(900, 800, 1100);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputEncoding = THREE.sRGBEncoding;
    if (THREE.ACESFilmicToneMapping) this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.host.appendChild(this.renderer.domElement);

    this.controls = new THREE.OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.02;
    this.controls.minDistance = 80;
    this.controls.maxDistance = 6000;
    this.controls.screenSpacePanning = true;

    this.ambient = new THREE.AmbientLight(0xffffff, 0.52);
    this.scene.add(this.ambient);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xb8c4d4, 0.42);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 1.15);
    this.sun.position.set(800, 1300, 600);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    var d = 1600;
    this.sun.shadow.camera.left = -d; this.sun.shadow.camera.right = d;
    this.sun.shadow.camera.top = d; this.sun.shadow.camera.bottom = -d;
    this.sun.shadow.camera.near = 10; this.sun.shadow.camera.far = 4000;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 1.5;
    this.scene.add(this.sun);
    this.fill = new THREE.DirectionalLight(0xdfebff, 0.32);
    this.fill.position.set(-700, 500, -400);
    this.scene.add(this.fill);

    this.resize();
    this._loop();
  };

  // 依据装修配置更新灯光氛围与背景
  Viewer3D.prototype.applyMood = function (dec) {
    var sky = dec.sky || '#e6dfd0';
    this.scene.background.set(sky);
    if (this.scene.fog) this.scene.fog.color.set(sky);
    this.renderer.toneMappingExposure = dec.exposure || 1.06;
    this.sun.color.set(warmColor(dec.warmth));
    this.sun.intensity = 1.05 + (1 - dec.warmth) * 0.2;
    this.ambient.intensity = 0.42 + dec.exposure * 0.09;
    this.hemi.color.set(warmColor(Math.min(1, dec.warmth + 0.1)));
    this.hemi.groundColor.set(shade(dec.wall || '#ece5d8', -0.12));
    this.fill.color.set(blend('#dbe8ff', '#ffe6c4', dec.warmth));
  };

  Viewer3D.prototype.resize = function () {
    var w = Math.max(10, this.host.clientWidth), h = Math.max(10, this.host.clientHeight);
    if (w === this._lastW && h === this._lastH) return;
    this._lastW = w; this._lastH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._needsRender = true;
  };
  // 按需渲染：rAF 仍在跑但静止时不调用 GPU；仅 dirty / 相机阻尼 / 交互时 render
  Viewer3D.prototype._loop = function () {
    var self = this;
    (function tick() {
      requestAnimationFrame(tick);
      if (!self.active || document.hidden) return;
      var moved = self.controls.update();   // 阻尼期间返回 true
      if (self._dirty) self.renderIfDirty();
      if (moved || self._needsRender) {
        self.renderer.render(self.scene, self.camera);
        self._needsRender = false;
      }
    })();
  };

  // 场景包围盒：单次遍历求极值，避免多次 map/apply 产生临时数组
  Viewer3D.prototype._bounds = function () {
    var minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity, n = 0;
    function add(x, y) {
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      n++;
    }
    var s = this.model.state;
    s.walls.forEach(function (w) { add(w.x1, w.y1); add(w.x2, w.y2); });
    s.furniture.forEach(function (f) { add(f.x - f.w / 2, f.y - f.d / 2); add(f.x + f.w / 2, f.y + f.d / 2); });
    s.rooms.forEach(function (r) { r.polygon.forEach(function (p) { add(p.x, p.y); }); });
    if (!n) { minx = 0; maxx = 600; miny = 0; maxy = 500; }
    return { minx: minx, maxx: maxx, miny: miny, maxy: maxy };
  };
  // 当前要渲染的楼层集合：整栋模式全部楼层，单层模式只留 focusLevel
  Viewer3D.prototype.visibleLevels = function () {
    var fc = this.model.state.floorCount || 1;
    if (this.showAllLevels !== false) {
      var out = [];
      for (var i = 0; i < fc; i++) out.push(i);
      return out;
    }
    return [Math.max(0, Math.min(fc - 1, this.focusLevel || 0))];
  };

  Viewer3D.prototype.fit = function () {
    var b = this._bounds();
    var H = this.model.state.settings.wallHeight || 280;
    var lvls = this.visibleLevels();
    var span = Math.max(200, Math.max(b.maxx - b.minx, b.maxy - b.miny));
    var levelsH = H * (lvls.length ? (lvls[lvls.length - 1] + 1) : 1);
    // 多层：相机按可视楼层高度退远，保证上下层都在画面内
    this.center = new THREE.Vector3((b.minx + b.maxx) / 2, levelsH * 0.45, (b.miny + b.maxy) / 2);
    this.radius = span * 0.72 * (1 + (lvls.length - 1) * 0.16);
    this.controls.target.copy(this.center);
    /* 缩放范围跟着场景尺度走：走廊越窄，能凑得越近，但始终不许贴到墙里。
       之前固定 minDistance=80 会让滚轮推到底后相机钻进室内，画面只剩一片墙色。 */
    this.controls.minDistance = Math.max(150, Math.min(600, this.radius * 0.5));
    this.controls.maxDistance = Math.max(6000, this.radius * 8);
    this.setTopView(this.topView);
  };
  Viewer3D.prototype.setTopView = function (on) {
    this.topView = !!on;
    var r = this.radius;
    if (this.topView) this.camera.position.set(this.center.x, this.center.y + r * 2.2, this.center.z + 0.01);
    else this.camera.position.set(this.center.x + r * 1.15, this.center.y + r * 1.35, this.center.z + r * 1.3);
    this.controls.target.copy(this.center);
    this.controls.update();
    this._needsRender = true;
    // 俯视时隐藏天花，避免遮挡室内
    if (this.dynamic) this.dynamic.traverse(function (o) { if (o.userData && o.userData.ceiling) o.visible = !on; });
  };

  /* ---------- build ---------- */
  Viewer3D.prototype.markDirty = function () { this._dirty = true; this._needsRender = true; };

  /* PNG 导出（PROD-01）：临时按导出分辨率渲染一帧并同步取像素，
     不依赖 preserveDrawingBuffer；完成后恢复视口尺寸。 */
  Viewer3D.prototype.snapshot = function (w, h) {
    if (this._dirty) this.rebuild();
    w = w || 1920; h = h || 1200;
    var pr = this.renderer.getPixelRatio();
    var aspect = this.camera.aspect;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    var url = this.renderer.domElement.toDataURL('image/png');
    this.renderer.setPixelRatio(pr);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this._lastW = this._lastH = null;   // 强制 resize 重新按宿主尺寸设置
    this.resize();
    this._needsRender = true;
    return url;
  };
  Viewer3D.prototype.renderIfDirty = function () {
    if (!this._dirty) return;
    this.rebuild();
  };
  Viewer3D.prototype.rebuild = function () {
    var self = this;
    this._dirty = false;
    this._needsRender = true;
    if (this.dynamic) {
      this.dynamic.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach(function (m) { m.dispose(); });
          else o.material.dispose();
        }
      });
      this.scene.remove(this.dynamic);
    }
    var g = new THREE.Group();
    this.dynamic = g;
    this.scene.add(g);
    var H = this.model.state.settings.wallHeight || 280;
    var dec = this.model.getDecor();
    this.applyMood(dec);

    this.buildGround(g, dec);
    // 按楼层分组构建：每组整体沿 Y 抬升，一层叠一层，自动形成整栋效果
    var lvls = this.visibleLevels();
    for (var li = 0; li < lvls.length; li++) {
      var lv = lvls[li];
      var lg = new THREE.Group();
      lg.position.y = lv * H;
      lg.userData = { level: lv };
      g.add(lg);
      this.buildLevel(lg, lv, dec, H);
    }
    this.applyHighlight();
  };

  Viewer3D.prototype.buildLevel = function (lg, floorIdx, dec, H) {
    var self = this, s = this.model.state;
    function onLevel(o) { return (o.level || 0) === floorIdx; }
    s.rooms.filter(onLevel).forEach(function (r) { self.buildRoom(lg, r, dec, H); });
    s.walls.filter(onLevel).forEach(function (w) { self.buildWall(lg, w, dec, H); });
    if (dec.showFurniture) s.furniture.filter(onLevel).forEach(function (f) { self.buildFurniture(lg, f, dec); });
    if (dec.showDecor) {
      this.buildCeilingLights(lg, dec, H, floorIdx);
      this.buildPlants(lg, dec, H, floorIdx);
    }
  };

  Viewer3D.prototype.buildGround = function (g, dec) {
    if (!this.model.state.walls.length) return;
    var b = this._bounds();
    var minx = b.minx - 120, maxx = b.maxx + 120;
    var miny = b.miny - 120, maxy = b.maxy + 120;
    var geo = new THREE.PlaneGeometry(maxx - minx, maxy - miny);
    var mat = new THREE.MeshStandardMaterial({ color: shade(dec.sky, -0.03), roughness: 0.98 });
    var m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set((minx + maxx) / 2, -3, (miny + maxy) / 2);
    m.receiveShadow = true;
    g.add(m);
    var grid = new THREE.GridHelper(Math.max(maxx - minx, maxy - miny),
      Math.max(4, Math.round(Math.max(maxx - minx, maxy - miny) / 100)), 0xccc3ad, 0xded6c4);
    grid.position.set((minx + maxx) / 2, -2, (miny + maxy) / 2);
    g.add(grid);
  };

  Viewer3D.prototype.buildRoom = function (g, room, dec, H) {
    if (!room.polygon || room.polygon.length < 3) return;
    // 平面 y 向下而 3D 绕 X -90° 会翻转 y，取负保证地面与墙体对齐
    var shape = new THREE.Shape();
    room.polygon.forEach(function (p, i) { i ? shape.lineTo(p.x, -p.y) : shape.moveTo(p.x, -p.y); });
    shape.closePath();
    var geo = new THREE.ShapeGeometry(shape);
    var ftype = room.floor || dec.floorType;
    var period = ftype === 'tile' ? 150 : (ftype === 'cement' ? 180 : (ftype === 'grass' ? 220 : 140));
    // 院子等室外地坪用草绿底色，不跟随室内地板的暖色
    var tex = floorTexture(ftype, ftype === 'grass' ? '#9fb87c' : dec.floor, period);
    var mat = new THREE.MeshStandardMaterial({ map: tex, roughness: ftype === 'tile' ? 0.55 : 0.88, side: THREE.DoubleSide });
    var m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.4;
    m.receiveShadow = true;
    m.userData = { type: 'room', id: room.id };
    g.add(m);

    // 二层及以上：给本层地面加一块楼板厚度，让楼层之间有实体分隔
    if ((room.level || 0) > 0) {
      var slabGeo = new THREE.ExtrudeGeometry(shape, { depth: 34, bevelEnabled: false });
      var slabMat = new THREE.MeshStandardMaterial({ color: shade(dec.floor, -0.06), roughness: 0.95 });
      var slab = new THREE.Mesh(slabGeo, slabMat);
      slab.rotation.x = -Math.PI / 2;
      slab.position.y = 0.4;            // 沿 -Y 挤出，正好补在楼板下方
      slab.castShadow = true; slab.receiveShadow = true;
      slab.userData = { type: 'room', id: room.id };
      g.add(slab);
    }

    // 天花（默认关闭；俯视自动隐藏）
    if (dec.showCeiling) {
      var matC = new THREE.MeshStandardMaterial({ color: shade(dec.wall, 0.04), roughness: 0.96, side: THREE.DoubleSide });
      var cm = new THREE.Mesh(new THREE.ShapeGeometry(shape), matC);
      cm.rotation.x = -Math.PI / 2;
      cm.position.y = H - 1;
      cm.userData = { type: 'room', id: room.id, ceiling: true };
      cm.visible = !this.topView;
      g.add(cm);
    }
  };

  // 外墙判定：墙两侧取样点均不在任何房间内 → 外墙（剖视时降为矮墙）
  Viewer3D.prototype.isExterior = function (w) {
    var a = { x: w.x1, y: w.y1 }, b = { x: w.x2, y: w.y2 };
    var L = Geo.dist(a, b);
    if (L < 1) return false;
    var dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
    var nx = -dz, nz = dx, off = (w.thickness || 20) / 2 + 14;
    var rooms = this.model.state.rooms.filter(function (r) { return (r.level || 0) === (w.level || 0); });
    function inside(p) {
      for (var i = 0; i < rooms.length; i++) {
        if (rooms[i].polygon && rooms[i].polygon.length >= 3 && Geo.pointInPolygon(p, rooms[i].polygon)) return true;
      }
      return false;
    }
    var probe = 0.5;
    var p1 = { x: a.x + dx * L * probe + nx * off, y: a.y + dz * L * probe + nz * off };
    var p2 = { x: a.x + dx * L * probe - nx * off, y: a.y + dz * L * probe - nz * off };
    // 房间多边形贴着墙中心线：内墙两侧都在房间内，外墙至少有一侧在建筑外
    return !inside(p1) || !inside(p2);
  };

  Viewer3D.prototype.buildWall = function (g, w, dec, H) {
    var a = { x: w.x1, y: w.y1 }, b = { x: w.x2, y: w.y2 };
    var L = Geo.dist(a, b);
    if (L < 1) return;
    var dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
    var thick = w.thickness || 20;
    var rotY = -Math.atan2(dz, dx);
    // 剖视（鸟瞰）：外墙降为基座矮墙、内墙降为半高隔断，让室内装修完整可见
    if (dec.cutaway) H = this.isExterior(w) ? Math.max(32, H * 0.16) : Math.max(70, H * 0.34);

    var holes = this.model.state.openings.filter(function (o) { return o.wallId === w.id; })
      .map(function (o) {
        var half = Math.min(o.width / 2, L * 0.48);
        return { s: Math.max(0, o.t * L - half), e: Math.min(L, o.t * L + half), o: o };
      }).sort(function (p, q) { return p.s - q.s; });

    function block(s, e, y0, y1, color, isGlass) {
      if (e - s < 0.5 || y1 - y0 < 0.5) return;
      var mid = (s + e) / 2;
      var geo = new THREE.BoxGeometry(e - s, y1 - y0, thick);
      var mat = isGlass
        ? new THREE.MeshStandardMaterial({ color: color, transparent: true, opacity: 0.38, roughness: 0.12, metalness: 0.12 })
        : new THREE.MeshStandardMaterial({ color: color, roughness: 0.94 });
      var m = new THREE.Mesh(geo, mat);
      m.position.set(a.x + dx * mid, (y0 + y1) / 2, a.y + dz * mid);
      m.rotation.y = rotY;
      m.castShadow = !isGlass; m.receiveShadow = true;
      m.userData = { type: 'wall', id: w.id };
      g.add(m);
      if (!isGlass) {
        var edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color: shade(dec.wall, -0.22), transparent: true, opacity: 0.4 }));
        edges.position.copy(m.position); edges.rotation.y = rotY;
        edges.userData = { type: 'wall', id: w.id };
        g.add(edges);
      }
      if (!isGlass && y1 >= H - 0.5 && e - s > 2) {
        var cap = new THREE.Mesh(new THREE.BoxGeometry(e - s, 3, thick + 2),
          new THREE.MeshStandardMaterial({ color: shade(dec.trim, 0.06), roughness: 0.8 }));
        cap.position.set(a.x + dx * mid, H + 1.5, a.y + dz * mid);
        cap.rotation.y = rotY; cap.castShadow = true;
        cap.userData = { type: 'wall', id: w.id };
        g.add(cap);
      }
    }

    // 踢脚线：墙两侧细条（内墙地面交界，提升真实感）
    if (dec.showDecor) {
      var nx = -dz, nz = dx;
      [-1, 1].forEach(function (side) {
        var off = side * (thick / 2 + 1.2);
        var bb = new THREE.Mesh(new THREE.BoxGeometry(L, 9, 2.4),
          new THREE.MeshStandardMaterial({ color: dec.trim, roughness: 0.85 }));
        bb.position.set(a.x + dx * L / 2 + nx * off, 4.5, a.y + dz * L / 2 + nz * off);
        bb.rotation.y = rotY;
        bb.userData = { type: 'wall', id: w.id };
        g.add(bb);
      });
    }

    var cursor = 0;
    var self = this;
    holes.forEach(function (hole) {
      if (hole.s > cursor) block(cursor, hole.s, 0, H, dec.wall);
      var o = hole.o;
      var bottom = Math.min(H, o.sill || 0);
      var top = Math.min(H, bottom + (o.height || 120));
      if (bottom > 1) block(hole.s, hole.e, 0, bottom, shade(dec.wall, -0.04));
      if (H - top > 1) block(hole.s, hole.e, top, H, shade(dec.wall, -0.02));
      if (o.type === 'window') {
        block(hole.s + 1, hole.e - 1, bottom + 2, top - 2, 0x9fd6e8, true);
        self.buildWindowFrame(g, a, b, hole, bottom, top, dec, rotY);
      } else {
        block(hole.s + 1, hole.e - 1, top - 8, top, dec.trim);
        self.buildDoorLeaf(g, a, b, hole, o, top, dec, rotY);
      }
      cursor = Math.max(cursor, hole.e);
    });
    if (cursor < L) block(cursor, L, 0, H, dec.wall);
  };

  Viewer3D.prototype.buildWindowFrame = function (g, a, b, hole, bottom, top, dec, rotY) {
    var L = Geo.dist(a, b);
    var dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
    var nx = -dz, nz = dx;
    var mid = (hole.s + hole.e) / 2;
    var w = hole.e - hole.s;
    var frameMat = new THREE.MeshStandardMaterial({ color: dec.trim, roughness: 0.7 });
    [hole.s, hole.e].forEach(function (t) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(3, top - bottom, 6), frameMat);
      m.position.set(a.x + dx * t, (bottom + top) / 2, a.y + dz * t);
      m.rotation.y = rotY; g.add(m);
    });
    [bottom, top].forEach(function (y) {
      var m = new THREE.Mesh(new THREE.BoxGeometry(w, 3, 6), frameMat);
      m.position.set(a.x + dx * mid, y, a.y + dz * mid);
      m.rotation.y = rotY; g.add(m);
    });
    // 玻璃中挺
    var mull = new THREE.Mesh(new THREE.BoxGeometry(2.5, top - bottom, 5), frameMat);
    mull.position.set(a.x + dx * mid, (bottom + top) / 2, a.y + dz * mid);
    mull.rotation.y = rotY; g.add(mull);
    // 窗帘：窗两侧半透布帘
    if (dec.showDecor) {
      var clothMat = new THREE.MeshStandardMaterial({ color: dec.rug, roughness: 0.95, side: THREE.DoubleSide, transparent: true, opacity: 0.82 });
      [-1, 1].forEach(function (s) {
        var cw = Math.max(18, w * 0.22);
        var ct = a.x + dx * (mid + s * (w / 2 - cw / 2)) + nx * 8;
        var cz = a.y + dz * (mid + s * (w / 2 - cw / 2)) + nz * 8;
        var cm = new THREE.Mesh(new THREE.PlaneGeometry(cw, top - bottom - 4), clothMat);
        cm.position.set(ct, (bottom + top) / 2, cz);
        cm.rotation.y = rotY;
        g.add(cm);
      });
    }
  };

  Viewer3D.prototype.buildDoorLeaf = function (g, a, b, hole, o, top, dec, rotY) {
    var L = Geo.dist(a, b);
    var dx = (b.x - a.x) / L, dz = (b.y - a.y) / L;
    var atB = ((o.dir || 0) & 1) === 1;
    var sign = ((o.dir || 0) & 2) ? -1 : 1;
    var hingeS = atB ? hole.e : hole.s;
    var hx = a.x + dx * hingeS, hz = a.y + dz * hingeS;
    var leafW = Math.max(20, Math.min(hole.e - hole.s - 2, (o.width || 80) - 2));
    var leafH = Math.max(60, top - 8);
    var dirX = atB ? -1 : 1;
    var pivot = new THREE.Group();
    pivot.position.set(hx, 0, hz);
    pivot.rotation.y = rotY + (-sign * dirX * (68 * Math.PI / 180));
    var leaf = new THREE.Mesh(new THREE.BoxGeometry(leafW, leafH, 4),
      new THREE.MeshStandardMaterial({ color: dec.wood, roughness: 0.72 }));
    leaf.position.set(dirX * leafW / 2, leafH / 2, 0);
    leaf.castShadow = true;
    leaf.userData = { type: 'opening', id: o.id };
    pivot.add(leaf);
    // 门把手
    var knob = new THREE.Mesh(new THREE.SphereGeometry(2.6, 10, 8),
      new THREE.MeshStandardMaterial({ color: dec.metal, roughness: 0.35, metalness: 0.7 }));
    knob.position.set(dirX * (leafW - 7), leafH * 0.48, 3.5);
    knob.userData = { type: 'opening', id: o.id };
    pivot.add(knob);
    g.add(pivot);
  };

  /* ---------- 家具：有细节的软体与柜体 ---------- */
  function addBox(g, w, h, d, color, x, y, z, roughness, ud) {
    var m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: color, roughness: roughness == null ? 0.85 : roughness }));
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    if (ud) m.userData = ud;
    g.add(m);
    return m;
  }
  function addCyl(g, rt, rb, h, color, x, y, z, seg) {
    var m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 14),
      new THREE.MeshStandardMaterial({ color: color, roughness: 0.85 }));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
    g.add(m); return m;
  }

  Viewer3D.prototype.buildFurniture = function (g, f, dec) {
    var grp = new THREE.Group();
    grp.position.set(f.x, 0, f.y);
    grp.rotation.y = -f.rot * Math.PI / 180;
    var ud = { type: 'furniture', id: f.id };
    var w = f.w, d = f.d, h = f.h;

    if (f.type === 'bed') {
      addBox(grp, w, 20, d, dec.wood, 0, 16, 0, 0.8, ud);              // 床架
      addBox(grp, w - 10, 14, d - 10, dec.bed, 0, 33, 0, 0.95, ud);     // 床垫
      addBox(grp, w - 10, 7, d * 0.42, shade(dec.bed, -0.06), 0, 43, d * 0.24, 0.96, ud); // 被子
      [-1, 1].forEach(function (s) {
        addBox(grp, w * 0.34, 8, d * 0.17, '#faf8f1', s * w * 0.22, 44, -d * 0.32, 0.95, ud); // 枕
      });
      addBox(grp, w, 52, 6, shade(dec.wood, -0.06), 0, 46, -d / 2 - 2, 0.8, ud); // 床头板
    } else if (f.type === 'sofa') {
      addBox(grp, w, 24, d, shade(dec.sofa, -0.05), 0, 20, 0, 0.9, ud);       // 底座
      var seats = w > 180 ? 3 : 2, sw = (w - 16) / seats;
      for (var i = 0; i < seats; i++) {
        addBox(grp, sw - 4, 13, d - 22, dec.sofa, -w / 2 + 8 + sw * (i + 0.5), 38, 4, 0.95, ud); // 坐垫
      }
      addBox(grp, w, 34, 14, shade(dec.sofa, -0.04), 0, 46, -d / 2 + 7, 0.92, ud); // 靠背
      [-1, 1].forEach(function (s) {
        addBox(grp, 14, 30, d, shade(dec.sofa, -0.06), s * (w / 2 - 7), 36, 0, 0.9, ud); // 扶手
      });
      if (dec.showDecor) {
        addBox(grp, 26, 26, 8, shade(dec.rug, -0.08), -w * 0.22, 52, -d / 2 + 16, 0.95, ud); // 抱枕
        addBox(grp, 26, 26, 8, shade(dec.sofa, 0.08), w * 0.22, 52, -d / 2 + 16, 0.95, ud);
      }
    } else if (f.type === 'stair') {
      // 楼梯：逐级台阶盒体（沿进深方向抬升），加一侧扶手
      var steps = Math.max(6, Math.round(d / 26));
      var rise = (f.h || 280) / steps;
      var tread = d / steps;
      for (var s = 0; s < steps; s++) {
        addBox(grp, w, rise, tread, shade(dec.trim, s % 2 ? -0.05 : 0.02),
          0, rise * (s + 0.5) + 1, -d / 2 + tread * (s + 0.5), 0.9, ud);
      }
      // 扶手：立柱 + 扶手杆
      addBox(grp, 4, f.h / 2, 4, dec.metal, w / 2 - 3, f.h / 4, -d / 2 + 4, 0.5, ud);
      var rail = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, d, 8),
        new THREE.MeshStandardMaterial({ color: dec.metal, roughness: 0.4, metalness: 0.5 }));
      rail.rotation.x = -Math.PI / 2;
      rail.position.set(w / 2 - 3, f.h / 2 + 6, 0);
      rail.rotation.z = Math.atan2(f.h / 2, d);
      rail.userData = ud;
      grp.add(rail);
    } else { // table：桌面 + 桌腿 + 两把椅子
      addBox(grp, w, 6, d, dec.wood, 0, h - 3, 0, 0.62, ud);
      [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
        addBox(grp, 6, h - 6, 6, shade(dec.wood, -0.1), c[0] * (w / 2 - 7), (h - 6) / 2, c[1] * (d / 2 - 7), 0.8, ud);
      });
      if (dec.showDecor) {
        [-1, 1].forEach(function (s) {
          var cz = s * (d / 2 + 26);
          addBox(grp, 40, 4, 40, shade(dec.wood, 0.05), 0, 44, cz, 0.8, ud);
          addBox(grp, 40, 34, 4, shade(dec.wood, 0.05), 0, 62, cz + s * 18, 0.8, ud);
          [[-1, -1], [-1, 1], [1, -1], [1, 1]].forEach(function (c) {
            addBox(grp, 4, 42, 4, dec.metal, c[0] * 17, 21, cz + c[1] * 17, 0.6, ud);
          });
        });
      }
    }
    g.add(grp);
  };

  /* ---------- 软装：地毯 / 吊灯 / 绿植 ---------- */
  Viewer3D.prototype.buildCeilingLights = function (g, dec, H, floorIdx) {
    var self = this;
    this.model.state.rooms.forEach(function (r) {
      if (!r.polygon || r.polygon.length < 3) return;
      if ((r.level || 0) !== (floorIdx || 0)) return;
      if (r.floor === 'grass') return;   // 院子是室外，不放地毯与吊灯
      var c = Geo.polygonCentroid(r.polygon);
      var area = Math.abs(Geo.polygonArea(r.polygon));
      // 地毯：面积够大的起居/卧室空间
      if (area > 60000) {
        var rr = Math.min(180, Math.sqrt(area) * 0.35);
        var rug = new THREE.Mesh(new THREE.CircleGeometry(rr, 28),
          new THREE.MeshStandardMaterial({ color: dec.rug, roughness: 0.98 }));
        rug.rotation.x = -Math.PI / 2;
        rug.position.set(c.x, 0.9, c.y);
        rug.receiveShadow = true;
        g.add(rug);
        var ring = new THREE.Mesh(new THREE.RingGeometry(rr - 5, rr, 28),
          new THREE.MeshStandardMaterial({ color: shade(dec.rug, -0.08), roughness: 0.95, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2; ring.position.set(c.x, 1.0, c.y);
        g.add(ring);
      }
      // 吊灯：杆 + 灯罩 + 暖光球
      var lampMat = new THREE.MeshStandardMaterial({ color: dec.metal, roughness: 0.4, metalness: 0.55 });
      var rod = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 42, 8), lampMat);
      rod.position.set(c.x, H - 24, c.y); g.add(rod);
      var shadeMesh = new THREE.Mesh(new THREE.ConeGeometry(22, 18, 16, 1, true),
        new THREE.MeshStandardMaterial({ color: shade(dec.wall, 0.06), roughness: 0.8, side: THREE.DoubleSide }));
      shadeMesh.position.set(c.x, H - 50, c.y); g.add(shadeMesh);
      var bulb = new THREE.Mesh(new THREE.SphereGeometry(7, 12, 10),
        new THREE.MeshStandardMaterial({ color: warmColor(dec.warmth), emissive: warmColor(dec.warmth), emissiveIntensity: 0.9 }));
      bulb.position.set(c.x, H - 56, c.y); g.add(bulb);
    });
    void self;
  };

  Viewer3D.prototype.buildPlants = function (g, dec, H, floorIdx) {
    var self = this;
    this.model.state.rooms.forEach(function (r, idx) {
      if (!r.polygon || r.polygon.length < 3) return;
      if ((r.level || 0) !== (floorIdx || 0)) return;
      if (r.floor === 'grass') return;
      var area = Math.abs(Geo.polygonArea(r.polygon));
      if (area < 50000 || idx % 2 !== 0) return;   // 只在部分大空间放绿植，避免拥挤
      var c = Geo.polygonCentroid(r.polygon);
      var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      r.polygon.forEach(function (p) { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y); });
      var px = maxx - 45, pz = miny + 45;
      var pot = addCyl(g, 15, 12, 26, shade(dec.trim, -0.06), px, 13, pz, 14);
      pot.castShadow = true;
      var green = ['#6f8f5a', '#7fa063', '#5c7d4a'][idx % 3];
      [[0, 34, 0, 20], [-12, 46, 6, 13], [12, 50, -5, 12]].forEach(function (b) {
        var leaf = new THREE.Mesh(new THREE.SphereGeometry(b[3], 10, 8),
          new THREE.MeshStandardMaterial({ color: green, roughness: 0.92 }));
        leaf.position.set(px + b[0], b[1], pz + b[2]);
        leaf.scale.y = 0.7; leaf.castShadow = true; g.add(leaf);
      });
    });
    void self;
  };

  Viewer3D.prototype.applyHighlight = function () {
    var sel = this.model.selection;
    if (!this.dynamic) return;
    this.dynamic.traverse(function (o) {
      if (!o.isMesh || !o.material || !o.userData || !o.userData.type) return;
      var on = sel && o.userData.type === sel.type && o.userData.id === sel.id;
      if (o.material.emissive) {
        o.material.emissive.setHex(on ? 0xbd472f : 0x000000);
        o.material.emissiveIntensity = on ? 0.34 : 0;
      }
    });
  };

  global.Viewer3D = Viewer3D;
})(window);
