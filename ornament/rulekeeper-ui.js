/* ============================================================================
   rulekeeper-ui.js — the tool around the rule engine.
   Left pane: the unit, drawn once. Right pane: the border derived from it.
   ========================================================================== */
(function () {
  'use strict';
  var RK = window.RK;
  var $ = function (id) { return document.getElementById(id); };
  var S = { rule: RK.defaultRule(), view: 'edit', brush: 1, undo: [], lib: [], lastGeo: null, unitView: null, drawing: false, cur: [], mode: 'pen', sel: null, drag: null };

  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
  function deep(o) { return JSON.parse(JSON.stringify(o)); }
  function mm(v, d) { return (Math.round(v * 10) / 10).toFixed(d == null ? 1 : d); }

  /* ------------------------------------------------------------- canvases */
  function setup(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(40, canvas.clientWidth || 400), h = Math.max(40, canvas.clientHeight || 300);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }
  function fit(canvas, box, pad) {
    var c = setup(canvas);
    var bw = Math.max(1e-6, box.x1 - box.x0), bh = Math.max(1e-6, box.y1 - box.y0);
    var s = Math.min((c.w - 2 * pad) / bw, (c.h - 2 * pad) / bh);
    var ox = (c.w - bw * s) / 2, oy = (c.h - bh * s) / 2;
    return {
      ctx: c.ctx, w: c.w, h: c.h, s: s,
      X: function (x) { return ox + (x - box.x0) * s; },
      Y: function (y) { return c.h - oy - (y - box.y0) * s; }
    };
  }
  function niceStep(targetMM) {
    var p = Math.pow(10, Math.floor(Math.log10(Math.max(0.1, targetMM))));
    var n = targetMM / p;
    var m = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
    return m * p;
  }
  function polyPath(ctx, view, pts) {
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      var x = view.X(pts[i][0]), y = view.Y(pts[i][1]);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  function gridLines(view, box, step, strong) {
    var ctx = view.ctx;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = strong || css('--line');
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    for (var x = Math.ceil(box.x0 / step) * step; x <= box.x1 + 1e-6; x += step) {
      ctx.moveTo(Math.round(view.X(x)) + 0.5, view.Y(box.y0));
      ctx.lineTo(Math.round(view.X(x)) + 0.5, view.Y(box.y1));
    }
    for (var y = Math.ceil(box.y0 / step) * step; y <= box.y1 + 1e-6; y += step) {
      ctx.moveTo(view.X(box.x0), Math.round(view.Y(y)) + 0.5);
      ctx.lineTo(view.X(box.x1), Math.round(view.Y(y)) + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }
  /* one path, all motif rings, nonzero winding: the reversed inner ring of an
     annulus then punches its hole instead of being painted over. */
  function fillContours(ctx, view, geo, alpha) {
    ctx.beginPath();
    geo.contours.forEach(function (c) {
      if (c.layer !== 'MOTIF' && c.layer !== 'CORNER') return;
      for (var i = 0; i < c.pts.length; i++) {
        var x = view.X(c.pts[i][0]), y = view.Y(c.pts[i][1]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
    });
    ctx.fillStyle = css('--ink');
    ctx.globalAlpha = alpha == null ? 0.94 : alpha;
    ctx.fill('nonzero');
    ctx.globalAlpha = 1;
  }
  function sheetRect(view, w, h) {
    var ctx = view.ctx;
    ctx.fillStyle = css('--sheet');
    ctx.fillRect(view.X(0), view.Y(h), w * view.s, h * view.s);
    ctx.strokeStyle = css('--line2');
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(view.X(0)) + 0.5, Math.round(view.Y(h)) + 0.5, Math.round(w * view.s), Math.round(h * view.s));
  }

  /* ------------------------------------------------------- border render */
  function drawGeo(canvas, geo, opt) {
    opt = opt || {};
    var pad = opt.pad == null ? 22 : opt.pad;
    var view = fit(canvas, { x0: 0, y0: 0, x1: geo.stats.w, y1: geo.stats.h }, pad);
    var ctx = view.ctx;
    sheetRect(view, geo.stats.w, geo.stats.h);
    if (opt.grid !== false) gridLines(view, { x0: 0, y0: 0, x1: geo.stats.w, y1: geo.stats.h }, niceStep(26 / view.s));
    if (opt.cells) drawCells(view, geo);
    var ink = css('--ink'), ink2 = css('--ink2');
    fillContours(ctx, view, geo, 0.94);
    geo.contours.forEach(function (c) {
      if (c.layer === 'MOTIF' || c.layer === 'CORNER') return;
      polyPath(ctx, view, c.pts);
      ctx.strokeStyle = c.layer === 'OUTER' ? ink : ink2;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    });
    return view;
  }
  function drawCells(view, geo) {
    var ctx = view.ctx, acc = css('--accent'), b = geo.stats.band;
    ctx.save();
    ctx.strokeStyle = acc;
    ctx.globalAlpha = 0.30;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    geo.cells.forEach(function (c) {
      var x0, y0, w, h;
      var off = b + (c.gap || 0) + c.i * (c.uW + (c.gap || 0));
      if (c.side === 'top') { x0 = off; y0 = geo.stats.h - b; w = c.uW; h = b; }
      else if (c.side === 'bottom') { x0 = off; y0 = 0; w = c.uW; h = b; }
      else if (c.side === 'left') { x0 = 0; y0 = off; w = b; h = c.uW; }
      else { x0 = geo.stats.w - b; y0 = off; w = b; h = c.uW; }
      ctx.strokeRect(view.X(x0), view.Y(y0 + h), w * view.s, h * view.s);
    });
    ctx.setLineDash([2, 4]);
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = acc;
    ctx.beginPath();
    ctx.moveTo(view.X(geo.stats.w / 2), view.Y(0)); ctx.lineTo(view.X(geo.stats.w / 2), view.Y(geo.stats.h));
    ctx.moveTo(view.X(0), view.Y(geo.stats.h / 2)); ctx.lineTo(view.X(geo.stats.w), view.Y(geo.stats.h / 2));
    ctx.stroke();
    ctx.restore();
  }

  /* --------------------------------------------------------- unit render */
  function motifOutline(path, uW, band, strokeMM, mirror) {
    var pts = path.pts.map(function (p) {
      var u = mirror ? 1 - p[0] : p[0];
      return [u * uW, p[1] * band];
    });
    if (path.kind === 'fill') return [pts];
    var wm = path.w && path.w.length === path.pts.length ? path.w : path.pts.map(function () { return 1; });
    var widths = wm.map(function (m) { return Math.max(0.4, m * strokeMM); });
    return RK.strokeOutline(pts, widths, false, 6);
  }
  function drawUnit() {
    var cv = $('cvUnit'), geo = S.lastGeo;
    if (!geo) return;
    var uW = geo.stats.uX, band = geo.stats.band;
    var view = fit(cv, { x0: 0, y0: 0, x1: uW, y1: band }, 26);
    S.unitView = view;
    var ctx = view.ctx;
    sheetRect(view, uW, band);
    gridLines(view, { x0: 0, y0: 0, x1: uW, y1: band }, niceStep(20 / view.s));
    /* the mirrored half, so he sees the pair while drawing */
    if (S.rule.symmetry !== 'same') {
      ctx.save();
      ctx.globalAlpha = 0.20;
      S.rule.motif.forEach(function (p) {
        motifOutline(p, uW, band, geo.stats.strokeX, true).forEach(function (ring) {
          polyPath(ctx, view, ring); ctx.fillStyle = css('--accent'); ctx.fill();
        });
      });
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = css('--accent'); ctx.globalAlpha = 0.45; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(view.X(uW), view.Y(0)); ctx.lineTo(view.X(uW), view.Y(band)); ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    S.rule.motif.forEach(function (p) {
      motifOutline(p, uW, band, geo.stats.strokeX, false).forEach(function (ring) {
        for (var i = 0; i < ring.length; i++) {
          var x = view.X(ring[i][0]), y = view.Y(ring[i][1]);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath();
      });
    });
    ctx.fillStyle = css('--ink'); ctx.globalAlpha = 0.92; ctx.fill('nonzero'); ctx.globalAlpha = 1;
    /* node handles on the selected path */
    if (S.mode === 'node' && S.sel && S.rule.motif[S.sel.p]) {
      var path = S.rule.motif[S.sel.p];
      path.pts.forEach(function (pt, i) {
        var x = view.X(pt[0] * uW), y = view.Y(pt[1] * band);
        var on = S.sel.n === i;
        ctx.beginPath();
        ctx.rect(x - (on ? 4.5 : 3), y - (on ? 4.5 : 3), on ? 9 : 6, on ? 9 : 6);
        ctx.fillStyle = on ? css('--accent') : css('--sheet');
        ctx.fill();
        ctx.strokeStyle = on ? css('--accent') : css('--ink2');
        ctx.lineWidth = 1;
        ctx.stroke();
      });
    }
    /* mm caption */
    ctx.fillStyle = css('--muted');
    ctx.font = '11px "Segoe UI",system-ui,sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(mm(uW) + ' × ' + mm(band) + ' mm', 10, view.h - 8);
  }

  /* --------------------------------------------------------------- stats */
  var lastBit = null;
  function updateBit(geo) {
    var b = RK.bitReport(geo, S.rule.bit);
    lastBit = b;
    $('sGap').textContent = isFinite(b.gap) ? mm(b.gap) + ' مم' : 'مفيش';
    document.querySelectorAll('#segFill button').forEach(function (x) { x.classList.toggle('on', x.dataset.fill === S.rule.fillMode); });
    var msg = $('bitMsg'), fix = $('bitFix');
    if (isFinite(b.gap) && !b.ok) {
      msg.style.color = css('--bad');
      msg.innerHTML = 'البنطة ' + mm(S.rule.bit) + ' مم مش هتدخل: أضيق فراغ ' + mm(b.gap) +
        ' مم بين ' + b.aName + ' و' + b.bName + ' عند (' + Math.round(b.at[0]) + ', ' + Math.round(b.at[1]) + ').';
      fix.hidden = false;
    } else {
      msg.style.color = css('--good');
      msg.innerHTML = isFinite(b.gap)
        ? 'أضيق فراغ ' + mm(b.gap) + ' مم — البنطة تعدّي.'
        : 'مفيش فراغ بين خطين متوازيين أضيق من البنطة.';
      fix.hidden = true;
    }
  }
  function updateStats(geo) {
    var s = geo.stats;
    $('sUnits').textContent = s.nX + ' × ' + s.nY;
    $('sUnitW').textContent = mm(s.uX) + ' مم';
    $('sStroke').textContent = mm(s.strokeX) + ' مم';
    $('sCut').textContent = (s.cutLen / 1000).toFixed(1) + ' م';
    $('sCont').textContent = s.contours;
    var d = $('dropList');
    if (!s.dropped.length) {
      d.innerHTML = 'كل التفاصيل ليها مكان في المقاس ده.';
      d.style.color = css('--muted');
    } else {
      var names = {};
      s.dropped.forEach(function (x) { names[x.name] = (names[x.name] || 0) + 1; });
      var list = Object.keys(names).map(function (k) { return '<li>' + k + ' × ' + names[k] + '</li>'; }).join('');
      d.innerHTML = 'شُالت بالقاعدة (خطها أرفع من ' + mm(S.rule.minFeature) + ' مم في المقاس ده):<ul>' + list + '</ul>';
      d.style.color = css('--warn');
    }
    $('status').innerHTML =
      '<span>الوحدات <b>' + s.nX + ' × ' + s.nY + '</b></span><span class="sep">|</span>' +
      '<span>عرض الوحدة <b>' + mm(s.uX) + ' مم</b></span><span class="sep">|</span>' +
      '<span>المسافة على الضلع <b>' + mm(s.gapY || 0) + ' مم</b></span><span class="sep">|</span>' +
      '<span>الخط <b>' + mm(s.strokeX) + ' مم</b></span><span class="sep">|</span>' +
      '<span>المقاس <b>' + s.w + ' × ' + s.h + ' مم</b></span><span class="sep">|</span>' +
      '<span>طول القص <b>' + (s.cutLen / 1000).toFixed(1) + ' م</b></span><span class="sep">|</span>' +
      '<span>خطوط مغلقة <b>' + s.contours + '</b></span>' +
      (s.dropped.length ? '<span class="sep">|</span><span style="color:var(--warn)">تفاصيل مشالة <b>' + s.dropped.length + '</b></span>' : '');
    $('borderHint').textContent = s.w + ' × ' + s.h + ' مم · ' + s.nX + ' وحدة في الضلع · خط ' + mm(s.strokeX) + ' مم';
  }

  /* ------------------------------------------------------------- compare */
  function compareSpecs() {
    return [
      { key: '60 سم', note: 'مشتق من القاعدة', w: 600, h: 240, hero: false },
      { key: '90 سم', note: 'مشتق من القاعدة', w: 900, h: 360, hero: true },
      { key: '120 سم', note: 'مشتق من القاعدة', w: 1200, h: 480, hero: false },
      { key: '90 سم', note: 'تكبير 1.5× للرسمة القديمة', scaleFrom: 600, hero: false, bad: true }
    ];
  }
  function drawRegion(canvas, geo, region, pxmm, cells) {
    var c = setup(canvas);
    var s = Math.min(pxmm, (c.w - 20) / (region.x1 - region.x0), (c.h - 16) / (region.y1 - region.y0));
    var ox = (c.w - (region.x1 - region.x0) * s) / 2;
    var oy = (c.h - (region.y1 - region.y0) * s) / 2;
    var view = {
      ctx: c.ctx, w: c.w, h: c.h, s: s,
      X: function (x) { return ox + (x - region.x0) * s; },
      Y: function (y) { return c.h - oy - (y - region.y0) * s; }
    };
    var ctx = view.ctx;
    ctx.fillStyle = css('--sheet');
    ctx.fillRect(0, 0, c.w, c.h);
    gridLines(view, region, niceStep(24 / s));
    if (cells) {
      ctx.save();
      ctx.strokeStyle = css('--accent'); ctx.globalAlpha = 0.35; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
      geo.cells.forEach(function (cl) {
        var x0, y0, w, h, b = geo.stats.band;
        var off = b + (cl.gap || 0) + cl.i * (cl.uW + (cl.gap || 0));
        if (cl.side === 'top') { x0 = off; y0 = geo.stats.h - b; w = cl.uW; h = b; }
        else if (cl.side === 'bottom') { x0 = off; y0 = 0; w = cl.uW; h = b; }
        else if (cl.side === 'left') { x0 = 0; y0 = off; w = b; h = cl.uW; }
        else { x0 = geo.stats.w - b; y0 = off; w = b; h = cl.uW; }
        ctx.strokeRect(view.X(x0), view.Y(y0 + h), w * s, h * s);
      });
      ctx.restore();
    }
    fillContours(ctx, view, geo, 0.94);
    geo.contours.forEach(function (ct) {
      if (ct.layer === 'MOTIF' || ct.layer === 'CORNER') return;
      polyPath(ctx, view, ct.pts);
      ctx.strokeStyle = ct.layer === 'OUTER' ? css('--ink') : css('--ink2');
      ctx.lineWidth = 1.1; ctx.stroke();
    });
  }
  function buildCompare() {
    var cmp = $('cmp');
    cmp.innerHTML = '';
    var specs = compareSpecs();
    var head = document.createElement('div');
    head.className = 'head';
    head.innerHTML = '<h3>زخرفة واحدة، أربع نتايج</h3>' +
      '<span class="note">التلاتة الأولى مشتقة من نفس القاعدة · الرابعة هي الطريقة القديمة: تكبير الرسمة · التفصيلة تحت كل إطار مرسومة بنفس المقياس في الأربعة</span>';
    cmp.appendChild(head);
    var jobs = [];
    var grid = document.createElement('div');
    grid.className = 'grid';
    grid.style.gridTemplateColumns = 'repeat(' + specs.length + ',1fr)';
    cmp.appendChild(grid);

    specs.forEach(function (spec) {
      var geo, unitNote;
      if (spec.scaleFrom) {
        var src = deep(S.rule); src.w = 600; src.h = 240;
        var g0 = RK.derive(src), k = 1.5;
        geo = {
          contours: g0.contours.map(function (c) { return { pts: c.pts.map(function (p) { return [p[0] * k, p[1] * k]; }), closed: true, layer: c.layer }; }),
          stats: Object.assign({}, g0.stats, { w: 900, h: 360, uX: g0.stats.uX * k, strokeX: g0.stats.strokeX * k }),
          cells: g0.cells.map(function (c) { return Object.assign({}, c, { uW: c.uW * k }); })
        };
        unitNote = geo.stats.nX + ' وحدة (مكبّرة)';
      } else {
        var r = deep(S.rule); r.w = spec.w; r.h = spec.h;
        geo = RK.derive(r);
        unitNote = geo.stats.nX + ' وحدة';
      }
      var card = document.createElement('div');
      card.className = 'card' + (spec.hero ? ' hero' : '') + (spec.bad ? ' bad' : '');
      var t = document.createElement('div');
      t.className = 't';
      t.innerHTML = '<span class="k">' + spec.key + '</span><span class="v">' + unitNote + ' · خط ' + mm(geo.stats.strokeX) + ' مم</span>';
      card.appendChild(t);
      var cv = document.createElement('canvas');
      cv.className = 'thumb';
      card.appendChild(cv);
      var cap = document.createElement('div');
      cap.className = 'd';
      cap.textContent = spec.note + ' · قص ' + (geo.stats.cutLen / 1000).toFixed(1) + ' م' +
        (geo.stats.dropped.length ? ' · ' + geo.stats.dropped.length + ' تفصيلة مشالة' : '');
      card.appendChild(cap);
      var dv = document.createElement('canvas');
      dv.className = 'detail';
      card.appendChild(dv);
      grid.appendChild(card);
      jobs.push(function () {
        drawGeo(cv, geo, { pad: 14, cells: true });
        var region = { x0: -5, y0: geo.stats.h - 56, x1: 215, y1: geo.stats.h + 5 };
        drawRegion(dv, geo, region, 2.7, true);
      });
    });
    /* force layout before measuring the canvases: a card drawn against a
       pre-layout width comes out blank */
    void grid.getBoundingClientRect();
    jobs.forEach(function (j) { j(); });
    var lg = document.createElement('div');
    lg.className = 'legend';
    lg.innerHTML = '<span>التفصيلة: ركن الإطار وأول وحدة، بنفس المقياس في الأربعة — قارن سماكة الخط وحجم الوحدة</span>' +
      '<span>الأرقام فوق كل إطار: عدد الوحدات في الضلع الطويل وسماكة الخط الفعلية</span>';
    cmp.appendChild(lg);
  }

  /* ---------------------------------------------------------------- draw */
  var raf = null;
  function render() {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(doRender);
  }
  function doRender() {
    var geo = RK.derive(S.rule);
    S.lastGeo = geo;
    updateStats(geo);
    updateBit(geo);
    if (S.view === 'edit') {
      drawGeo($('cvBorder'), geo, { pad: 24, cells: true });
      drawUnit();
    } else {
      buildCompare();
    }
  }

  /* --------------------------------------------------------------- inputs */
  function syncInputs() {
    var r = S.rule;
    $('rkW').value = r.w; $('rkH').value = r.h; $('rkBand').value = r.band;
    $('rkUnit').value = r.unitTarget; $('rkCount').value = r.count;
    $('rkStroke').value = r.stroke; $('rkMin').value = r.minFeature;
    $('rkBit').value = r.bit;
    $('rkName').value = r.name || '';
    $('rowCount').hidden = r.countMode !== 'fixed';
    document.querySelectorAll('#segCount button').forEach(function (b) { b.classList.toggle('on', b.dataset.cm === r.countMode); });
    document.querySelectorAll('#segSym button').forEach(function (b) { b.classList.toggle('on', b.dataset.sym === r.symmetry); });
    document.querySelectorAll('#segCorner button').forEach(function (b) { b.classList.toggle('on', b.dataset.corner === r.corner); });
  }
  function readInputs() {
    var r = S.rule;
    r.w = +$('rkW').value || 600; r.h = +$('rkH').value || 240;
    r.band = +$('rkBand').value || 45;
    r.unitTarget = +$('rkUnit').value || 100;
    r.count = +$('rkCount').value || 6;
    r.stroke = +$('rkStroke').value || 5.6;
    r.minFeature = +$('rkMin').value || 0.9;
    r.bit = +$('rkBit').value || 3;
    r.name = $('rkName').value || r.name;
  }
  function bind() {
    ['rkW', 'rkH', 'rkBand', 'rkUnit', 'rkCount', 'rkStroke', 'rkMin', 'rkBit'].forEach(function (id) {
      $(id).addEventListener('input', function () { readInputs(); render(); });
    });
    $('rkName').addEventListener('input', function () { S.rule.name = $('rkName').value; });
    document.querySelectorAll('[data-size]').forEach(function (b) {
      b.addEventListener('click', function () {
        var w = +b.dataset.size;
        S.rule.w = w; S.rule.h = Math.round(w * 0.4);
        syncInputs(); render();
      });
    });
    document.querySelectorAll('#segCount button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.rule.countMode = b.dataset.cm; syncInputs(); render();
      });
    });
    document.querySelectorAll('#segSym button').forEach(function (b) {
      b.addEventListener('click', function () { S.rule.symmetry = b.dataset.sym; syncInputs(); render(); });
    });
    document.querySelectorAll('#segCorner button').forEach(function (b) {
      b.addEventListener('click', function () { S.rule.corner = b.dataset.corner; syncInputs(); render(); });
    });
    $('rkPreset').addEventListener('change', function () {
      S.undo.push(deep(S.rule.motif));
      S.rule.motif = RK.PRESETS[this.value]();
      if (this.value === 'ribbon') S.rule.cornerMotif = RK.PRESETS.cornerPlain();
      render();
    });
    document.querySelectorAll('#segMode button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.mode = b.dataset.mode; S.sel = null; S.drag = null;
        document.querySelectorAll('#segMode button').forEach(function (x) { x.classList.toggle('on', x.dataset.mode === S.mode); });
        $('unitHint').textContent = S.mode === 'node' ? 'اسحب أي نقطة · Shift يمسحها' : 'ارسم هنا مرة واحدة — القلم بيتحرك بالمليمتر';
        render();
      });
    });
    document.querySelectorAll('#segFill button').forEach(function (b) {
      b.addEventListener('click', function () {
        S.rule.fillMode = b.dataset.fill;
        document.querySelectorAll('#segFill button').forEach(function (x) { x.classList.toggle('on', x.dataset.fill === S.rule.fillMode); });
        $('unitHint').textContent = S.rule.fillMode === 'corner'
          ? 'الركن بياخد الباقي — الوحدة تفضل بنفس مقاسها'
          : 'الوحدات بتتوزع بمسافات متساوية — الوحدة تفضل بنفس مقاسها';
        render();
      });
    });
    document.addEventListener('keydown', function (e) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && S.mode === 'node' && S.sel && S.rule.motif[S.sel.p]) {
        e.preventDefault();
        S.undo.push(deep(S.rule.motif));
        S.rule.motif.splice(S.sel.p, 1);
        S.sel = null; render();
      }
    });
    $('fixDrop').addEventListener('click', function () {
      var b = lastBit; if (!b || b.a < 0) return;
      var srcs = [S.lastGeo.contours[b.a].src, S.lastGeo.contours[b.b].src].filter(Boolean);
      if (!srcs.length) return;
      S.undo.push(deep(S.rule.motif));
      var idx = srcs[0].path;
      S.rule.motif.splice(idx, 1);
      render();
    });
    $('fixWiden').addEventListener('click', function () {
      var res = RK.widenToClear(S.rule, S.rule.bit);
      if (res.already) { $('bitMsg').textContent = 'البنطة بتعدّي أصلاً.'; return; }
      if (res.ok) {
        S.undo.push(deep(S.rule.motif));
        S.rule.unitTarget = res.unit;
        syncInputs(); render();
        $('bitMsg').innerHTML = 'اتوسّعت الوحدة لـ ' + res.unit + ' مم والفراغ بقى ' + res.gap.toFixed(1) + ' مم.';
        return;
      }
      /* a gap inside the unit does not move when the unit grows */
      $('bitMsg').innerHTML = 'التوسيع مش هينفع: الفراغ بين ' + res.a + ' و' + res.b +
        ' ثابت جوه الوحدة (' + res.gap.toFixed(1) + ' مم)، والضلع مابيساعش وحدة أكبر من ' +
        res.room + ' مم. ادمج الخطين أو اشطب واحد.';
    });
    $('fixMerge').addEventListener('click', function () {
      var res = RK.mergeTight(S.rule, S.rule.bit);
      if (res.already) { $('bitMsg').textContent = 'البنطة بتعدّي أصلاً.'; return; }
      if (res.ok) {
        S.undo.push(deep(S.rule.motif));
        S.rule.motif = res.motif;
        render();
        $('bitMsg').innerHTML = 'اتدمجوا في خط واحد والفراغ بقى ' + res.gap.toFixed(1) + ' مم.';
        return;
      }
      if (res.why === 'fold') {
        $('bitMsg').innerHTML = 'الدمج مش هينفع هنا: ' + res.a + ' و' + res.b +
          ' متوازيين، ولو اتدمجوا بيعملوا كوع مقفول (' + res.gap.toFixed(1) +
          ' مم) البنطة مش هتدخله. وسّع أو اشطب.';
      } else if (res.why === 'narrow') {
        $('bitMsg').innerHTML = 'اتدمجوا وبقى الفراغ ' + res.after.toFixed(1) +
          ' مم — لسه أقل من البنطة. اشطب أو وسّع.';
      } else {
        $('bitMsg').textContent = 'مفيش اتنين خطوط يتدمجوا.';
      }
    });
    $('fixDrop').addEventListener('click', function () {
      var b = lastBit; if (!b || b.a < 0) return;
      var srcs = [S.lastGeo.contours[b.a].src, S.lastGeo.contours[b.b].src].filter(Boolean);
      if (!srcs.length) return;
      S.undo.push(deep(S.rule.motif));
      var idx = srcs[0].path;
      S.rule.motif.splice(idx, 1);
      render();
    });
    $('fixWiden').addEventListener('click', function () {
      var res = RK.widenToClear(S.rule, S.rule.bit);
      if (res.already) { $('bitMsg').textContent = 'البنطة بتعدّي أصلاً.'; return; }
      if (res.ok) {
        S.undo.push(deep(S.rule.motif));
        S.rule.unitTarget = res.unit;
        syncInputs(); render();
        $('bitMsg').innerHTML = 'اتوسّعت الوحدة لـ ' + res.unit + ' مم والفراغ بقى ' + res.gap.toFixed(1) + ' مم.';
        return;
      }
      /* a gap inside the unit does not move when the unit grows */
      $('bitMsg').innerHTML = 'التوسيع مش هينفع: الفراغ بين ' + res.a + ' و' + res.b +
        ' ثابت جوه الوحدة (' + res.gap.toFixed(1) + ' مم)، والضلع مابيساعش وحدة أكبر من ' +
        res.room + ' مم. ادمج الخطين أو اشطب واحد.';
    });
    $('fixMerge').addEventListener('click', function () {
      var b = lastBit; if (!b || b.a < 0 || b.b < 0) return;
      var ca = S.lastGeo.contours[b.a], cb = S.lastGeo.contours[b.b];
      if (!ca.src || !cb.src || ca.src.path === cb.src.path) return;
      S.undo.push(deep(S.rule.motif));
      var A = S.rule.motif[ca.src.path], B = S.rule.motif[cb.src.path];
      if (!A || !B) return;
      var a0 = A.pts[0], a1 = A.pts[A.pts.length - 1], b0 = B.pts[0], b1 = B.pts[B.pts.length - 1];
      var d00 = Math.hypot(a0[0] - b0[0], a0[1] - b0[1]), d01 = Math.hypot(a0[0] - b1[0], a0[1] - b1[1]);
      var d10 = Math.hypot(a1[0] - b0[0], a1[1] - b0[1]), d11 = Math.hypot(a1[0] - b1[0], a1[1] - b1[1]);
      var best = Math.min(d00, d01, d10, d11);
      var ptsA = A.pts.slice(), ptsB = B.pts.slice();
      if (best === d01) ptsB.reverse();
      else if (best === d10) { ptsA.reverse(); }
      else if (best === d11) { ptsA.reverse(); ptsB.reverse(); }
      var joined = ptsA.concat(ptsB);
      var wsum = (A.w && A.w.length ? A.w[0] : 1) + (B.w && B.w.length ? B.w[0] : 1);
      S.rule.motif[ca.src.path] = {
        pts: joined, w: joined.map(function () { return wsum / 2; }), closed: false,
        kind: 'stroke', tier: 0, gap: 2, name: (A.name || 'خط') + ' + ' + (B.name || 'خط')
      };
      S.rule.motif.splice(cb.src.path, 1);
      render();
    });
    $('btnUndo').addEventListener('click', undo);
    $('btnClear').addEventListener('click', function () {
      S.undo.push(deep(S.rule.motif)); S.rule.motif = []; render();
    });
    $('btnEdit').addEventListener('click', function () { S.view = 'edit'; $('cmp').classList.add('hidden'); $('paneUnit').classList.remove('hidden'); $('paneBorder').classList.remove('hidden'); $('btnEdit').classList.add('on'); $('btnCompare').classList.remove('on'); render(); });
    $('btnCompare').addEventListener('click', function () { S.view = 'compare'; $('cmp').classList.remove('hidden'); $('paneUnit').classList.add('hidden'); $('paneBorder').classList.add('hidden'); $('btnCompare').classList.add('on'); $('btnEdit').classList.remove('on'); render(); });
    $('btnTheme').addEventListener('click', function () {
      var d = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', d ? 'light' : 'dark');
      $('btnTheme').textContent = d ? 'غامق' : 'فاتح';
      render();
    });
    $('btnHelp').addEventListener('click', function () { $('help').classList.remove('hidden'); });
    $('btnHelpClose').addEventListener('click', function () { $('help').classList.add('hidden'); });
    $('btnSave').addEventListener('click', saveLib);
    $('btnDXF').addEventListener('click', function () {
      readInputs();
      var geo = RK.derive(S.rule);
      download('ornament-' + Math.round(S.rule.w) + 'x' + Math.round(S.rule.h) + '.dxf', RK.dxf(geo, S.rule), 'application/dxf');
    });
    $('btnJSON').addEventListener('click', function () {
      readInputs();
      download((S.rule.name || 'ornament') + '.rule.json', JSON.stringify({ rulekeeper: RK.VERSION, rule: S.rule }, null, 1), 'application/json');
    });
    window.addEventListener('resize', render);
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    });
    bindDrawing();
  }
  function undo() {
    if (!S.undo.length) return;
    S.rule.motif = S.undo.pop();
    render();
  }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1200);
  }

  /* --------------------------------------------------------------- drawing */
  function bindDrawing() {
    var cv = $('cvUnit');
    function toCell(e) {
      var v = S.unitView; if (!v) return null;
      var r = cv.getBoundingClientRect();
      var x = e.clientX - r.left, y = e.clientY - r.top;
      var geo = S.lastGeo, uW = geo.stats.uX, band = geo.stats.band;
      /* invert fit: X(x)=ox+(x-0)*s ; Y(y)=h-oy-(y-0)*s */
      var ox = (v.w - uW * v.s) / 2, oy = (v.h - band * v.s) / 2;
      var mmx = (x - ox) / v.s, mmy = (v.h - oy - y) / v.s;
      return [RK.clamp(mmx / uW, 0, 1), RK.clamp(mmy / band, 0, 1)];
    }
    function add(e) {
      var p = toCell(e); if (!p) return;
      var last = S.cur[S.cur.length - 1];
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.004) return;
      S.cur.push(p);
    }
    function screenOf(u, v) {
      var g = S.lastGeo, vw = S.unitView;
      if (!g || !vw) return [0, 0];
      var ox = (vw.w - g.stats.uX * vw.s) / 2, oy = (vw.h - g.stats.band * vw.s) / 2;
      return [ox + u * g.stats.uX * vw.s, vw.h - oy - v * g.stats.band * vw.s];
    }
    function hitNode(e) {
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 11;
      S.rule.motif.forEach(function (path, pi) {
        path.pts.forEach(function (pt, ni) {
          var sp = screenOf(pt[0], pt[1]);
          var d = Math.hypot(sp[0] - x, sp[1] - y);
          if (d < bd) { bd = d; best = { p: pi, n: ni }; }
        });
      });
      return best;
    }
    function hitPath(e) {
      var r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = null, bd = 10;
      S.rule.motif.forEach(function (path, pi) {
        for (var i = 0; i < path.pts.length; i++) {
          var a = screenOf(path.pts[i][0], path.pts[i][1]);
          var b = screenOf(path.pts[Math.min(i + 1, path.pts.length - 1)][0], path.pts[Math.min(i + 1, path.pts.length - 1)][1]);
          var vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
          var t = l2 ? RK.clamp(((x - a[0]) * vx + (y - a[1]) * vy) / l2, 0, 1) : 0;
          var d = Math.hypot(x - (a[0] + t * vx), y - (a[1] + t * vy));
          if (d < bd) { bd = d; best = { p: pi, n: -1 }; }
        }
      });
      return best;
    }
    cv.addEventListener('pointerdown', function (e) {
      if (S.view !== 'edit') return;
      if (S.mode === 'node') {
        var hit = hitNode(e);
        if (hit) {
          if (e.shiftKey && S.rule.motif[hit.p].pts.length > 2) {
            S.undo.push(deep(S.rule.motif));
            S.rule.motif[hit.p].pts.splice(hit.n, 1);
            if (S.rule.motif[hit.p].w.length > S.rule.motif[hit.p].pts.length) S.rule.motif[hit.p].w.splice(hit.n, 1);
            S.sel = null;
            render();
            return;
          }
          S.undo.push(deep(S.rule.motif));
          S.sel = hit; S.drag = hit;
          cv.setPointerCapture(e.pointerId);
          e.preventDefault();
          return;
        }
        var hp = hitPath(e);
        S.sel = hp;
        render();
        return;
      }
      S.drawing = true; S.cur = []; add(e);
      cv.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    cv.addEventListener('pointermove', function (e) {
      if (S.drag) {
        var p = toCell(e);
        if (p) {
          S.rule.motif[S.drag.p].pts[S.drag.n] = p;
          render();
        }
        return;
      }
      if (S.drawing) { add(e); preview(); }
    });
    cv.addEventListener('pointerup', function (e) {
      if (S.drag) { S.drag = null; render(); return; }
      if (!S.drawing) return;
      S.drawing = false;
      add(e);
      if (S.cur.length > 2) {
        var pts = RK.chaikin(RK.rdp(S.cur, 0.0022), 1);
        S.undo.push(deep(S.rule.motif));
        S.rule.motif.push({
          pts: pts, w: pts.map(function () { return S.brush; }), closed: false,
          kind: 'stroke', tier: 0, gap: 2.0, name: 'خط يد'
        });
        render();
      } else { S.cur = []; render(); }
    });
    function preview() {
      /* draw the live stroke on top without re-deriving */
      if (!S.unitView || !S.lastGeo) return;
      drawUnit();
      var v = S.unitView, ctx = v.ctx, geo = S.lastGeo;
      var pts = S.cur.map(function (p) { return [p[0] * geo.stats.uX, p[1] * geo.stats.band]; });
      if (pts.length < 2) return;
      var widths = pts.map(function () { return Math.max(0.4, S.brush * geo.stats.strokeX); });
      RK.strokeOutline(pts, widths, false, 6).forEach(function (ring) {
        polyPath(ctx, v, ring); ctx.fillStyle = css('--ink'); ctx.globalAlpha = 0.92; ctx.fill(); ctx.globalAlpha = 1;
      });
    }
  }

  /* --------------------------------------------------------------- library */
  function loadLib() {
    try { S.lib = JSON.parse(localStorage.getItem('rk.lib.v2') || '[]'); } catch (e) { S.lib = []; }
    if (!Array.isArray(S.lib)) S.lib = [];
    if (!S.lib.length) {
      S.lib = [{ name: 'إطار الكرمة', saved: Date.now(), rule: RK.defaultRule() }];
      localStorage.setItem('rk.lib.v2', JSON.stringify(S.lib));
    }
    drawLib();
  }
  function saveLib() {
    S.lib = S.lib.filter(function (x) { return x.name !== S.rule.name; });
    S.lib.unshift({ name: S.rule.name || 'بدون اسم', saved: Date.now(), rule: deep(S.rule) });
    localStorage.setItem('rk.lib.v2', JSON.stringify(S.lib));
    drawLib();
  }
  function drawLib() {
    var box = $('lib'); box.innerHTML = '';
    S.lib.forEach(function (item, idx) {
      var row = document.createElement('div');
      row.className = 'librow';
      var d = new Date(item.saved || Date.now());
      row.innerHTML = '<span class="n"></span><span class="d">' + d.getDate() + '/' + (d.getMonth() + 1) + '</span><button class="x" title="امسح">×</button>';
      row.querySelector('.n').textContent = item.name;
      row.addEventListener('click', function () {
        S.rule = deep(item.rule); S.undo = []; syncInputs(); render();
      });
      row.querySelector('.x').addEventListener('click', function (e) {
        e.stopPropagation();
        S.lib.splice(idx, 1);
        localStorage.setItem('rk.lib.v2', JSON.stringify(S.lib));
        drawLib();
      });
      box.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    syncInputs();
    bind();
    loadLib();
    $('btnEdit').classList.add('on');
    render();
    window.RKUI = {
      state: S,
      rule: function () { return S.rule; },
      geo: function () { return RK.derive(S.rule); },
      dxf: function () { return RK.dxf(RK.derive(S.rule), S.rule); },
      setRule: function (r) { S.rule = r; syncInputs(); render(); },
      screenOf: function (u, v) {
        var g = S.lastGeo, vw = S.unitView;
        if (!g || !vw) return null;
        var ox = (vw.w - g.stats.uX * vw.s) / 2, oy = (vw.h - g.stats.band * vw.s) / 2;
        return [ox + u * g.stats.uX * vw.s, vw.h - oy - v * g.stats.band * vw.s];
      },
      setMode: function (m) {
        S.mode = m;
        document.querySelectorAll('#segMode button').forEach(function (x) { x.classList.toggle('on', x.dataset.mode === m); });
        render();
      },
      /* drives a real pointer stroke through the same handlers a finger would */
      simulate: function (cellPts) {
        var cv = $('cvUnit'), v = S.unitView, geo = S.lastGeo, r = cv.getBoundingClientRect();
        if (!v || !geo) return false;
        var ox = (v.w - geo.stats.uX * v.s) / 2, oy = (v.h - geo.stats.band * v.s) / 2;
        function at(p) {
          return { clientX: r.left + ox + p[0] * geo.stats.uX * v.s,
                   clientY: r.top + (v.h - oy - p[1] * geo.stats.band * v.s) };
        }
        var first = at(cellPts[0]);
        cv.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ bubbles: true, pointerId: 1 }, first)));
        for (var i = 1; i < cellPts.length; i++) {
          cv.dispatchEvent(new PointerEvent('pointermove', Object.assign({ bubbles: true, pointerId: 1 }, at(cellPts[i]))));
        }
        cv.dispatchEvent(new PointerEvent('pointerup', Object.assign({ bubbles: true, pointerId: 1 }, at(cellPts[cellPts.length - 1]))));
        return true;
      },
      view: function (v) {
        S.view = v;
        if (v === 'compare') {
          $('cmp').classList.remove('hidden'); $('paneUnit').classList.add('hidden'); $('paneBorder').classList.add('hidden');
          $('btnCompare').classList.add('on'); $('btnEdit').classList.remove('on');
        }
        render();
      }
    };
    if (location.hash.indexOf('compare') >= 0) window.RKUI.view('compare');
    if (location.hash.indexOf('dark') >= 0) { document.documentElement.setAttribute('data-theme', 'dark'); $('btnTheme').textContent = 'فاتح'; render(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
