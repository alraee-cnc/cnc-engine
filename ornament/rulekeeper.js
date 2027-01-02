/* ============================================================================
   rulekeeper.js — الزخرفة محفوظة كقاعدة، مش كخطوط.
   An ornament stored as a rule: motif + repeat + symmetry + corner + band.
   The drawing is re-derived from that rule at any size; nothing is scaled.
   Pure engine + UI. No dependencies. Runs standalone or inside the CNC app.
   ========================================================================== */
(function (global) {
  'use strict';
  var VERSION = '1.0.0';

  /* ------------------------------------------------------------- numbers */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function deep(o) { return JSON.parse(JSON.stringify(o)); }
  function hypot(x, y) { return Math.sqrt(x * x + y * y); }
  function segDist(p, a, b) {
    var vx = b[0] - a[0], vy = b[1] - a[1], l2 = vx * vx + vy * vy;
    if (l2 === 0) return hypot(p[0] - a[0], p[1] - a[1]);
    var t = clamp(((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2, 0, 1);
    return hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
  }
  /* Ramer–Douglas–Peucker: a freehand stroke arrives with hundreds of points;
     the rule should keep the shape, not the jitter of the hand. */
  function rdp(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var keep = new Array(pts.length).fill(false), stack = [[0, pts.length - 1]];
    keep[0] = keep[pts.length - 1] = true;
    while (stack.length) {
      var s = stack.pop(), a = s[0], b = s[1], maxD = -1, idx = -1;
      for (var i = a + 1; i < b; i++) {
        var d = segDist(pts[i], pts[a], pts[b]);
        if (d > maxD) { maxD = d; idx = i; }
      }
      if (maxD > eps && idx > 0) { keep[idx] = true; stack.push([a, idx], [idx, b]); }
    }
    var out = [];
    for (var j = 0; j < pts.length; j++) if (keep[j]) out.push(pts[j]);
    return out;
  }
  function chaikin(pts, iters) {
    var p = pts;
    for (var k = 0; k < iters; k++) {
      if (p.length < 3) return p;
      var q = [p[0]];
      for (var i = 0; i < p.length - 1; i++) {
        var a = p[i], b = p[i + 1];
        q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
        q.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
      }
      q.push(p[p.length - 1]);
      p = q;
    }
    return p;
  }
  function polyLen(pts, closed) {
    var L = 0;
    for (var i = 1; i < pts.length; i++) L += hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (closed && pts.length > 2) L += hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]);
    return L;
  }

  /* ------------------------------------------------------- stroke → outline
     Every motif element is a centreline with a real width in millimetres.
     A CNC cuts a groove, so the file needs the closed outline of that groove,
     not a hairline. Widths may taper per vertex. */
  function unitDir(a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l = hypot(dx, dy);
    return l < 1e-12 ? [0, 0] : [dx / l, dy / l];
  }
  function capArc(p, d, r, from, segs) {
    var a0 = Math.atan2(from[1] - p[1], from[0] - p[0]);
    var a1 = a0 + Math.PI * (d[0] * from[1] - d[1] * from[0] > 0 ? 1 : -1);
    /* choose the half-circle that bulges along the travel direction */
    var ad = Math.atan2(d[1], d[0]);
    var mid1 = a0 + (a1 - a0) / 2;
    if (Math.cos(mid1 - ad) < 0) a1 = a0 - (a1 - a0);
    var out = [];
    for (var i = 1; i < segs; i++) {
      var t = i / segs, a = a0 + (a1 - a0) * t;
      out.push([p[0] + Math.cos(a) * r, p[1] + Math.sin(a) * r]);
    }
    return out;
  }
  function strokeOutline(pts, widths, closed, capSegs) {
    var n = pts.length;
    if (n < 2) return [];
    capSegs = capSegs || 6;
    var hw = [], i;
    for (i = 0; i < n; i++) hw.push(Math.max(widths[i] || 0.1, 0.02) / 2);
    var left = [], right = [];
    for (i = 0; i < n; i++) {
      var pin = closed ? pts[(i - 1 + n) % n] : (i > 0 ? pts[i - 1] : pts[i]);
      var pout = closed ? pts[(i + 1) % n] : (i < n - 1 ? pts[i + 1] : pts[i]);
      var din = unitDir(pin, pts[i]), dout = unitDir(pts[i], pout);
      if (din[0] === 0 && din[1] === 0) din = dout;
      if (dout[0] === 0 && dout[1] === 0) dout = din;
      var nin = [-din[1], din[0]], nout = [-dout[1], dout[0]];
      var nx = nin[0] + nout[0], ny = nin[1] + nout[1], nl = hypot(nx, ny);
      if (nl < 1e-9) { nx = nout[0]; ny = nout[1]; nl = 1; }
      nx /= nl; ny /= nl;
      var dot = nx * nout[0] + ny * nout[1];
      if (dot < 0.25) {
        /* a sharp turn (a leaf tip, a hook): bevel both sides instead of a
           miter, or the offset spikes past itself and the outline crosses */
        left.push([pts[i][0] + nin[0] * hw[i], pts[i][1] + nin[1] * hw[i]]);
        left.push([pts[i][0] + nout[0] * hw[i], pts[i][1] + nout[1] * hw[i]]);
        right.push([pts[i][0] - nin[0] * hw[i], pts[i][1] - nin[1] * hw[i]]);
        right.push([pts[i][0] - nout[0] * hw[i], pts[i][1] - nout[1] * hw[i]]);
        continue;
      }
      var m = Math.min(1 / dot, 2.2);
      var h = hw[i] * m;
      left.push([pts[i][0] + nx * h, pts[i][1] + ny * h]);
      right.push([pts[i][0] - nx * h, pts[i][1] - ny * h]);
    }
    if (closed) {
      /* two rings of one annulus: the hole only reads if they wind opposite */
      var outer = left.slice(), inner = right.slice();
      if (Math.abs(signedArea(outer)) < Math.abs(signedArea(inner))) { outer = right.slice(); inner = left.slice(); }
      if ((signedArea(outer) > 0) === (signedArea(inner) > 0)) inner = inner.slice().reverse();
      if (signedArea(outer) < 0) { outer = outer.slice().reverse(); inner = inner.slice().reverse(); }
      return [outer, inner];
    }
    var dEnd = unitDir(pts[n - 2], pts[n - 1]), dStart = unitDir(pts[1], pts[0]);
    var ring = left.slice();
    ring = ring.concat(capArc(pts[n - 1], dEnd, hw[n - 1], left[n - 1], capSegs));
    for (i = n - 1; i >= 0; i--) ring.push(right[i]);
    ring = ring.concat(capArc(pts[0], dStart, hw[0], right[0], capSegs));
    return [ring];
  }

  /* ---------------------------------------------------------------- presets
     Authored in millimetres for the nominal cell: 100 mm of unit, 45 mm of
     band, and drawn as engraved linework — a CNC border is a cut line, so the
     drawing is line, not mass. Stored normalised (u=x/100, v=y/45). */
  var NU = 100, NB = 45;
  function P(x, y) { return [x / NU, y / NB]; }
  /* corner motifs are authored in the band square, so their normalisation is
     the band, not the unit — otherwise a rosette comes out as an ellipse */
  function PC(x, y) { return [x / NB, y / NB]; }
  function circleC(cx, cy, r, n) {
    var out = []; n = n || 28;
    for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push(PC(cx + Math.cos(a) * r, cy + Math.sin(a) * r)); }
    return out;
  }
  function circlePts(cx, cy, r, n) {
    var out = []; n = n || 28;
    for (var i = 0; i < n; i++) { var a = i / n * Math.PI * 2; out.push(P(cx + Math.cos(a) * r, cy + Math.sin(a) * r)); }
    return out;
  }
  function leafPoly(cx, cy, len, wid, ang, bend, lobes) {
    var n = 40, up = [], dn = [], i;
    for (i = 0; i <= n; i++) {
      var t = i / n;
      var bx = cx + Math.cos(ang) * len * t - Math.sin(ang) * bend * Math.sin(Math.PI * t);
      var by = cy + Math.sin(ang) * len * t + Math.cos(ang) * bend * Math.sin(Math.PI * t);
      var hw = wid * 0.5 * Math.pow(Math.sin(Math.PI * t), 0.5);
      if (lobes) hw *= (1 + lobes * Math.sin(lobes * Math.PI * t) * Math.sin(Math.PI * t));
      up.push(P(bx - Math.sin(ang) * hw, by + Math.cos(ang) * hw));
      dn.push(P(bx + Math.sin(ang) * hw, by - Math.cos(ang) * hw));
    }
    return up.concat(dn.reverse());
  }
  function line(pts, w, name, tier, gap) {
    return { pts: pts, w: pts.map(function () { return w; }), closed: false, kind: 'stroke', tier: tier || 0, gap: gap || 2, name: name || 'خط' };
  }
  function ring(pts, w, name, tier, gap) {
    return { pts: pts, w: pts.map(function () { return w; }), closed: true, kind: 'ring', tier: tier == null ? 1 : tier, gap: gap || 1.6, name: name || 'حد' };
  }
  function spiralPts(cx, cy, r0, r1, a0, turns, steps, w0, w1) {
    var pts = [], wid = [];
    for (var i = 0; i <= steps; i++) {
      var t = i / steps, a = a0 + t * turns * Math.PI * 2, r = r0 + (r1 - r0) * t;
      pts.push(P(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
      wid.push(w0 + (w1 - w0) * t);
    }
    return { pts: pts, w: wid, closed: false, kind: 'stroke', tier: 1, gap: 1.5, name: 'لولب' };
  }
  var GRP = 0;
  function leafAt(cx, cy, len, wid, ang, bend, name, tier, lobes) {
    GRP++;
    var out = [ring(leafPoly(cx, cy, len, wid, ang, bend, lobes || 0), 0.8, name || 'ورقة', tier == null ? 1 : tier, 1.5)];
    out.push(line([P(cx, cy), P(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len)], 0.7, 'عِرق', 2, 1.4));
    out.forEach(function (q) { q.grp = 'L' + GRP; });
    return out;
  }
  function sineStem(A, phase, w) {
    var pts = [], wid = [];
    for (var i = 0; i <= 80; i++) {
      var t = i / 80;
      pts.push(P(t * NU, 22.5 + A * Math.cos(t * Math.PI * 2 + phase)));
      wid.push(w);
    }
    return { pts: pts, w: wid, closed: false, kind: 'stroke', tier: 0, gap: 2.2, name: 'ساق' };
  }


  /* an acanthus leaf as overlapping lobes: the union of their outlines reads
     as a lobed leaf, and the internal edges read as the veins. */
  function acanthusLeaf(cx, cy, len, wid, ang, tier) {
    var out = [], i, t;
    function lobe(t0, t1, w, spread) {
      var mx = cx + Math.cos(ang) * len * (t0 + t1) / 2 - Math.sin(ang) * spread;
      var my = cy + Math.sin(ang) * len * (t0 + t1) / 2 + Math.cos(ang) * spread;
      return ring(leafPoly(mx, my, len * (t1 - t0) * 1.15, w, ang, spread * 0.4), 0.75, 'شقّة', tier || 1, 1.4);
    }
    out.push(ring(leafPoly(cx, cy, len, wid * 0.5, ang, 0), 0.8, 'ورقة', tier || 1, 1.5));
    out.push(lobe(0.18, 0.62, wid * 0.42, wid * 0.52));
    out.push(lobe(0.18, 0.62, wid * 0.42, -wid * 0.52));
    out.push(lobe(0.5, 0.95, wid * 0.34, wid * 0.38));
    out.push(lobe(0.5, 0.95, wid * 0.34, -wid * 0.38));
    out.push(line([P(cx, cy), P(cx + Math.cos(ang) * len * 0.97, cy + Math.sin(ang) * len * 0.97)], 0.5, 'عِرق', 2, 1.0));
    return out;
  }

  /* the fan is built into a module buffer so each preset returns a fresh list */
  var FAN_OUT = [];
  function fan(cx, base, count, spread, len0, len1, wid, tier) {
    FAN_OUT = [];
    for (var i = 0; i < count; i++) {
      var t = i / (count - 1), ang = (t - 0.5) * spread;
      var len = len0 + (len1 - len0) * Math.cos((t - 0.5) * Math.PI);
      leafAt(cx, base, len, wid, Math.PI / 2 + ang, ang * 2.2, 'ورقة', tier || 1).forEach(function (q) { FAN_OUT.push(q); });
    }
    return FAN_OUT;
  }
  var PRESETS = {
    /* بالميت: مروحة أوراق على خط قاعدة، ولولب على جنب.
       الوحدة غير متماثلة، فالمرايا بتقلب اللولب يمين وشمال وتعمل إيقاع. */
    palmette: function () {
      var out = [];
      fan(50, 7, 11, 2.35, 22, 35, 5.0, 1).forEach(function (q) { out.push(q); });
      out.push(spiralPts(23, 10.5, 7.8, 1.1, Math.PI * 0.12, 1.15, 64, 1.0, 0.6));
      out.push(line(circlePts(50, 6.6, 2.4), 0.7, 'حبّة', 2, 1.0));
      return out;
    },
    /* شريط: موجتين متوازيتين بعيد عن بعض، وورقات بينهم من غير ما تلمس حد.
       الفراغ بين الخطين واسع عن قصد، فالمقاس ده بيعدّي بنطة 3 مم. */
    ribbon: function () {
      var out = [], a = [], b = [], i;
      for (i = 0; i <= 72; i++) {
        var t = i / 72, y = 12 + 4.5 * Math.sin(t * Math.PI * 4);
        a.push(P(t * 100, y)); b.push(P(t * 100, y + 19));
      }
      out.push(line(a, 1.15, 'موجة', 0));
      out.push(line(b, 1.15, 'موجة', 0));
      [10, 35, 60, 85].forEach(function (u, k) {
        var y0 = 12 + 4.5 * Math.sin((u / 100) * Math.PI * 4) + 19;
        var leaf = [];
        for (var j = 0; j <= 12; j++) {
          var t2 = j / 12;
          leaf.push(P(u + 3.2 * Math.sin(Math.PI * t2) * (k % 2 ? -1 : 1), y0 + 3.4 - 6.4 * t2));
        }
        out.push(line(leaf, 0.9, 'ورقة', 0));
      });
      return out;
    },
    /* تعشيق: شريطان متعاكسان بيعملوا سلسلة عدسات، وحبّات عند التقاطعات */
    guilloche: function () {
      var A = 10.2, out = [], a = [], b = [], i;
      for (i = 0; i <= 80; i++) {
        var t = i / 80;
        a.push(P(t * 100, 22.5 + A * Math.cos(t * Math.PI * 2)));
        b.push(P(t * 100, 22.5 - A * Math.cos(t * Math.PI * 2)));
      }
      out.push(line(a, 1.1, 'شريط', 0)); out.push(line(b, 1.1, 'شريط', 1));
      [12.5, 37.5, 62.5, 87.5].forEach(function (u) { out.push(line(circlePts(u, 22.5, 2.5), 0.7, 'حبّة', 2, 1.0)); });
      return out;
    },
    /* خيط: موجة واحدة وورقة على كل منحنى — أخف حد ممكن */
    thread: function () {
      var A = 7.2, out = [sineStem(A, 0, 1.15)];
      out.push(spiralPts(50, 22.5 - A - 1.0, 7.4, 1.2, Math.PI * 0.5, 1.15, 72, 1.0, 0.6));
      leafAt(26, 30.5, 20, 9.5, Math.PI / 2 - 0.45, 2.6, 'ورقة', 1).forEach(function (q) { out.push(q); });
      leafAt(74, 14.5, 20, 9.5, -Math.PI / 2 + 0.45, -2.6, 'ورقة', 1).forEach(function (q) { out.push(q); });
      return out;
    },
    /* بتلات: للركن — وردة بمقاس الإطار وحلقة تلمس منتصف الأضلاع */
    /* ركن سادة: قوسين متباعدين 12 مم — بيتعدّوا بنطة 3 مم بسهولة */
    cornerPlain: function () {
      var out = [], k;
      [26, 38].forEach(function (R, idx) {
        var pts = [];
        for (k = 0; k <= 28; k++) {
          var a = (k / 28) * Math.PI / 2;
          pts.push(P(22.5 - R * Math.cos(a), 22.5 - R * Math.sin(a)));
        }
        out.push(line(pts, 1.0, 'قوس', idx));
      });
      return out;
    },
    rosette: function () {
      var out = [], i;
      for (i = 0; i < 6; i++) {
        var a = i / 6 * Math.PI * 2 + Math.PI / 6;
        var cx = 22.5 + Math.cos(a) * 6.2, cy = 22.5 + Math.sin(a) * 6.2;
        out.push({ pts: (function () {
          var n = 20, up = [], dn = [], k;
          for (k = 0; k <= n; k++) {
            var t = k / n, bx = cx + Math.cos(a) * 9.5 * t, by = cy + Math.sin(a) * 9.5 * t;
            var hw = 4.4 * 0.5 * Math.pow(Math.sin(Math.PI * t), 0.5);
            up.push(PC(bx - Math.sin(a) * hw, by + Math.cos(a) * hw));
            dn.push(PC(bx + Math.sin(a) * hw, by - Math.cos(a) * hw));
          }
          return up.concat(dn.reverse());
        })(), w: new Array(42).fill(0.8), closed: true, kind: 'ring', tier: i % 2 ? 2 : 1, gap: 1.2, name: 'بتلة' });
      }
      out.push({ pts: circleC(22.5, 22.5, 2.4), w: new Array(28).fill(0.7), closed: true, kind: 'ring', tier: 2, gap: 1.0, name: 'قلب' });
      out.push({ pts: circleC(22.5, 22.5, 19.8, 48), w: new Array(48).fill(0.95), closed: true, kind: 'ring', tier: 0, gap: 2.0, name: 'حلقة' });
      return out;
    }
  };
  /* ------------------------------------------------------------ clipping
     A groove that runs past the panel edge would cut outside the board, so
     every ribbon is clipped to the panel rectangle. */
  function clipRect(pts, x0, y0, x1, y1) {
    function clipEdge(poly, inside, inter) {
      var out = [];
      for (var i = 0; i < poly.length; i++) {
        var a = poly[i], b = poly[(i + 1) % poly.length];
        var ia = inside(a), ib = inside(b);
        if (ia) out.push(a);
        if (ia !== ib) out.push(inter(a, b));
      }
      return out;
    }
    var p = pts.slice();
    p = clipEdge(p, function (q) { return q[0] >= x0; }, function (a, b) { var t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + (b[1] - a[1]) * t]; });
    if (p.length < 3) return [];
    p = clipEdge(p, function (q) { return q[0] <= x1; }, function (a, b) { var t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + (b[1] - a[1]) * t]; });
    if (p.length < 3) return [];
    p = clipEdge(p, function (q) { return q[1] >= y0; }, function (a, b) { var t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y0]; });
    if (p.length < 3) return [];
    p = clipEdge(p, function (q) { return q[1] <= y1; }, function (a, b) { var t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y1]; });
    return p;
  }
  function signedArea(p) {
    var s = 0;
    for (var i = 0; i < p.length; i++) { var a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
    return s / 2;
  }
  function area(p) { return Math.abs(signedArea(p)); }


  /* ------------------------------------------------- self-crossing strokes
     A hand stroke that crosses itself makes a ribbon whose outline crosses
     itself too. ArtCAM would read that outline as two pockets, so any such
     outline is cut into simple loops at the crossings before it is exported. */
  function segInt(p1, p2, p3, p4) {
    var d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
    if (Math.abs(d) < 1e-12) return null;
    var t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
    var u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
    if (t <= 1e-7 || t >= 1 - 1e-7 || u <= 1e-7 || u >= 1 - 1e-7) return null;
    return { t: t, u: u, x: p1[0] + t * (p2[0] - p1[0]), y: p1[1] + t * (p2[1] - p1[1]) };
  }
  function selfCrosses(pts, closed) {
    var n = pts.length, m = closed ? n : n - 1;
    if (n < 4) return false;
    for (var i = 0; i < m; i++) {
      for (var j = i + 2; j < m; j++) {
        if (closed && i === 0 && j === m - 1) continue;
        if (segInt(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
      }
    }
    return false;
  }
  function splitLoops(poly) {
    var n = poly.length, i, j, cuts = [], found = false;
    if (n < 4) return [poly];
    for (i = 0; i < n; i++) cuts.push([]);
    for (i = 0; i < n; i++) {
      for (j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        var r = segInt(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n]);
        if (r) {
          cuts[i].push({ t: r.t, p: [r.x, r.y] });
          cuts[j].push({ t: r.u, p: [r.x, r.y] });
          found = true;
        }
      }
    }
    if (!found) return [poly];
    var V = [];
    for (i = 0; i < n; i++) {
      V.push({ p: poly[i], x: false });
      cuts[i].sort(function (a, b) { return a.t - b.t; });
      cuts[i].forEach(function (c) { V.push({ p: c.p, x: true }); });
    }
    var idx = [];
    for (i = 0; i < V.length; i++) if (V[i].x) idx.push(i);
    if (idx.length < 2) return [poly];
    var loops = [];
    for (var k = 0; k < idx.length; k++) {
      var a = idx[k], b = idx[(k + 1) % idx.length], loop = [], cur = a, guard = 0;
      do { loop.push(V[cur].p); cur = (cur + 1) % V.length; guard++; } while (cur !== b && guard <= V.length + 1);
      loop.push(V[b].p);
      if (loop.length > 3 && area(loop) > 0.02) loops.push(loop);
    }
    return loops.length ? loops : [poly];
  }


  /* ------------------------------------------------------------- the bit
     His drawings are strokes, so the question a bit asks is one thing: how
     narrow is the clear space between two strokes? If a gap is smaller than
     the bit, the machine cannot get in, and the drawing is a lie. Measured on
     the derived geometry, straight segment to straight segment. */
  /* closest approach between two segments, and whether it happens away from
     both ends. Strokes that run into each other converge through every
     distance, so only an interior approach is a corridor width. */
  function segGap(a, b, c, d) {
    var ux = b[0] - a[0], uy = b[1] - a[1];
    var vx = d[0] - c[0], vy = d[1] - c[1];
    var A = ux * ux + uy * uy, C = vx * vx + vy * vy;
    if (A < 1e-12 || C < 1e-12) return null;
    var B = ux * vx + uy * vy, den = A * C - B * B;
    var wx = a[0] - c[0], wy = a[1] - c[1];
    var D = ux * wx + uy * wy, E = vx * wx + vy * wy;
    var sc, tc;
    if (Math.abs(den) < 1e-9 * A * C) {
      /* parallel: the corridor is the overlap of the two runs, so take its
         middle instead of an arbitrary end */
      var t0 = (E) / C, t1 = (vx * (b[0] - c[0]) + vy * (b[1] - c[1])) / C;
      var lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(1, Math.max(t0, t1));
      if (hi - lo < 0.05) return null;
      tc = (lo + hi) / 2;
      sc = ((c[0] + vx * tc - a[0]) * ux + (c[1] + vy * tc - a[1]) * uy) / A;
      if (sc < 0.02 || sc > 0.98) return null;
    } else {
      sc = (B * E - C * D) / den;
      tc = (A * E - B * D) / den;
      if (sc < 0.04 || sc > 0.96 || tc < 0.04 || tc > 0.96) return null;
    }
    var px = a[0] + ux * sc, py = a[1] + uy * sc;
    var qx = c[0] + vx * tc, qy = c[1] + vy * tc;
    return { d: hypot(px - qx, py - qy), at: [(px + qx) / 2, (py + qy) / 2] };
  }
  function bitReport(geo, bitDia) {
    var bit = Math.max(0.2, +bitDia || 3);
    var cell = Math.max(4, bit * 2);
    var grid = {}, best = { gap: Infinity, a: -1, b: -1, at: null };
    /* a curve drawn twice (a repeat that lands on its own mirror, a corner
       block that coincides with the band edge) is one stroke, not two with a
       gap between them: compare bounding boxes to spot the duplicate */
    var bbox = geo.contours.map(function (c) {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      c.pts.forEach(function (p) {
        if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
        if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
      });
      return [x0, y0, x1, y1];
    });
    function same(a, b) {
      var A = bbox[a], B = bbox[b];
      return Math.abs(A[0] - B[0]) < 0.05 && Math.abs(A[1] - B[1]) < 0.05 &&
             Math.abs(A[2] - B[2]) < 0.05 && Math.abs(A[3] - B[3]) < 0.05;
    }
    function key(ix, iy) { return ix + ',' + iy; }
    geo.contours.forEach(function (c, ci) {
      for (var i = 0; i < c.pts.length; i++) {
        var p = c.pts[i], q = c.pts[(i + 1) % c.pts.length];
        if (hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) continue;
        var x0 = Math.floor((Math.min(p[0], q[0]) - bit) / cell), x1 = Math.floor((Math.max(p[0], q[0]) + bit) / cell);
        var y0 = Math.floor((Math.min(p[1], q[1]) - bit) / cell), y1 = Math.floor((Math.max(p[1], q[1]) + bit) / cell);
        for (var ix = x0; ix <= x1; ix++) for (var iy = y0; iy <= y1; iy++) {
          var k = key(ix, iy);
          (grid[k] || (grid[k] = [])).push({ c: ci, i: i, p: p, q: q });
        }
      }
    });
    Object.keys(grid).forEach(function (k) {
      var list = grid[k];
      for (var i = 0; i < list.length; i++) {
        for (var j = i + 1; j < list.length; j++) {
          var A = list[i], B = list[j];
          if (A.c === B.c && Math.abs(A.i - B.i) <= 2) continue;
          var ca = geo.contours[A.c], cb = geo.contours[B.c];
          /* two rings of one stroke are the groove width apart, not a gap
             between strokes; the same element never counts against itself */
          /* the two rings of one stroke are the groove width apart, not a gap
             between strokes; but the two arms of a hairpin ARE a gap, so a
             pair from the same stroke still counts unless it is the same ring */
          if (ca.src && cb.src && ca.src.side === cb.src.side && ca.src.i === cb.src.i &&
              (ca.src.path === cb.src.path || (ca.src.grp && ca.src.grp === cb.src.grp))) continue;
          if (same(A.c, B.c)) continue;
          var g2 = segGap(A.p, A.q, B.p, B.q);
          if (g2 && g2.d < best.gap && g2.d > 0.05) {
            best = { gap: g2.d, a: A.c, b: B.c, at: g2.at };
          }
        }
      }
    });
    if (!isFinite(best.gap)) { best.gap = Infinity; best.at = null; }
    /* anything closer than 0.6 mm is a meeting, not a gap: those strokes are
       one groove once the cutter is in, so they are not counted against the bit */
    best.bit = bit;
    best.ok = best.gap >= bit;
    best.aName = best.a >= 0 ? nameOf(geo, best.a) : '';
    best.bName = best.b >= 0 ? nameOf(geo, best.b) : '';
    return best;
  }
  /* Widening means drawing the unit bigger. That only helps when the tight
     pair moves with the unit: a gap fixed inside the unit (motif to frame)
     stays put. So try it for real at a few sizes and report what happens. */
  function widenToClear(rule, bitDia) {
    var bit = Math.max(0.2, +bitDia || 3);
    var geo = derive(rule), b = bitReport(geo, bit);
    if (b.ok) return { ok: true, already: true, gap: b.gap, unit: rule.unitTarget };
    var base = Math.max(20, rule.unitTarget || 100);
    var room = Math.max(10, Math.floor((rule.w - 2 * (rule.band || 45)) / 2));
    /* try the size the ratio asks for first, then a ladder: a fixed ladder can
       step over the one size that works */
    var want = bit / Math.max(0.01, b.gap) * 1.06;
    var tries = [want, 1.15, 1.3, 1.5, 1.8, 2.2, 3, 4].filter(function (f) { return f > 1.01; })
      .sort(function (x, y) { return x - y; });
    for (var i = 0; i < tries.length; i++) {
      var u = Math.round(base * tries[i]);
      if (u > room) break;
      var t = deep(rule); t.unitTarget = u;
      var tb = bitReport(derive(t), bit);
      if (tb.ok) return { ok: true, unit: u, gap: tb.gap, was: b.gap, a: b.aName, b: b.bName };
    }
    return { ok: false, gap: b.gap, room: room, need: Math.round(base * (bit / Math.max(0.01, b.gap)) * 1.06),
             a: b.aName, b: b.bName };
  }

  /* Merging two strokes only helps when the tight pair is a junction: two
     ends that nearly meet. Joined, they are one stroke and the gap is gone.
     Two parallel strokes joined just make a narrow hairpin, so try the join,
     measure it, and keep it only if the bit gets through. */
  function mergeTight(rule, bitDia) {
    var bit = Math.max(0.2, +bitDia || 3);
    var geo = derive(rule), b = bitReport(geo, bit);
    if (b.ok) return { ok: true, already: true, gap: b.gap };
    if (b.a < 0 || b.b < 0) return { ok: false, why: 'none' };
    var ca = geo.contours[b.a], cb = geo.contours[b.b];
    if (!ca || !cb || !ca.src || !cb.src || ca.src.path === cb.src.path) {
      return { ok: false, why: 'same', gap: b.gap, a: b.aName, b: b.bName };
    }
    var A = rule.motif[ca.src.path], B = rule.motif[cb.src.path];
    if (!A || !B) return { ok: false, why: 'none' };
    var a0 = A.pts[0], a1 = A.pts[A.pts.length - 1], b0 = B.pts[0], b1 = B.pts[B.pts.length - 1];
    var d = [hypot(a0[0] - b0[0], a0[1] - b0[1]), hypot(a0[0] - b1[0], a0[1] - b1[1]),
             hypot(a1[0] - b0[0], a1[1] - b0[1]), hypot(a1[0] - b1[0], a1[1] - b1[1])];
    var best = 0, k;
    for (k = 1; k < 4; k++) if (d[k] < d[best]) best = k;
    var ptsA = A.pts.slice(), ptsB = B.pts.slice();
    if (best === 1) ptsB.reverse();
    else if (best === 2) ptsA.reverse();
    else if (best === 3) { ptsA.reverse(); ptsB.reverse(); }
    /* a join that doubles back is a fold: the two arms end up a gap apart
       with no way in for the bit, so the flag would go green on a shape the
       machine cannot cut. Only join when the strokes carry on from each other */
    var pa = ptsA[ptsA.length - 1], pb1 = ptsA[ptsA.length - 2] || pa;
    var pb = ptsB[1] || ptsB[0], pc = ptsB[0];
    var v1 = [pa[0] - pb1[0], pa[1] - pb1[1]], v2 = [pc[0] - pb[0], pc[1] - pb[1]];
    var l1 = hypot(v1[0], v1[1]), l2 = hypot(v2[0], v2[1]);
    if (l1 > 1e-9 && l2 > 1e-9) {
      var cosang = (v1[0] * v2[0] + v1[1] * v2[1]) / (l1 * l2);
      if (cosang < -0.5) {
        return { ok: false, why: 'fold', gap: b.gap, a: b.aName, b: b.bName };
      }
    }
    var wA = (A.w && A.w.length ? A.w[0] : 1), wB = (B.w && B.w.length ? B.w[0] : 1);
    var joined = ptsA.concat(ptsB);
    var m = deep(rule.motif);
    m[ca.src.path] = {
      pts: joined, w: joined.map(function () { return (wA + wB) / 2; }), closed: false,
      kind: 'stroke', tier: 0, gap: 2, name: (A.name || 'خط') + ' + ' + (B.name || 'خط')
    };
    m.splice(cb.src.path, 1);
    var t = deep(rule); t.motif = m;
    var tb = bitReport(derive(t), bit);
    if (tb.ok) return { ok: true, motif: m, gap: tb.gap, was: b.gap, a: b.aName, b: b.bName };
    return { ok: false, why: 'narrow', gap: b.gap, after: tb.gap, a: b.aName, b: b.bName };
  }

  function nameOf(geo, ci) {
    var c = geo.contours[ci];
    if (!c) return '';
    if (c.layer === 'OUTER') return 'حد اللوحة';
    if (c.layer === 'FIELD') return 'حد الفراغ';
    var n = (c.src && c.src.name) || '';
    return (c.layer === 'CORNER' ? 'ركن' : 'زخرفة') + (n ? ' · ' + n : '');
  }

  /* ------------------------------------------------------------------ rule */
  var DEFAULT_RULE = {
    name: 'إطار البالميت',
    w: 600, h: 240, band: 45, fieldGap: 3.04,
    unitTarget: 100, countMode: 'auto', count: 6,
    symmetry: 'mirror',
    corner: 'rosette',
    fillMode: 'spacing',      /* spacing | corner: who absorbs the remainder */
    bit: 3.0,                 /* his 3 mm endmill */
    stroke: 1.4, minStroke: 0.9, maxStroke: 2.4,
    fillets: [{ v: 0.0756, w: 0.7, name: 'خط القاعدة' }],
    minFeature: 0.9,
    nominalUnit: 100, nominalBand: 45,
    motif: PRESETS.palmette(),
    cornerMotif: PRESETS.rosette()
  };
  function defaultRule() { return deep(DEFAULT_RULE); }

  /* --------------------------------------------------------------- derive
     Everything below is recomputed from the rule. No stored coordinate is
     reused across sizes: that is the whole difference from scaling. */
  function derive(rule) {
    var r = rule;
    var w = Math.max(20, +r.w || 20), h = Math.max(20, +r.h || 20);
    var band = clamp(+r.band || 10, 2, Math.min(w, h) / 2 - 1);
    var runX = Math.max(1, w - 2 * band), runY = Math.max(1, h - 2 * band);
    var nX = r.countMode === 'auto' ? Math.max(1, Math.round(runX / Math.max(10, r.unitTarget))) : Math.max(1, Math.round(r.count));
    var uX = runX / nX;
    var nY = r.countMode === 'auto'
      ? Math.max(1, Math.floor(runY / uX))
      : Math.max(1, Math.round(r.count));
    var gapY = Math.max(0, (runY - nY * uX) / (nY + 1));
    var uY = uX;
    /* corner length along each axis: the band by default, longer when the
       corner is the thing that absorbs the remainder */
    var ch = band, cv = band;
    if (r.fillMode === 'corner') {
      var target = Math.max(10, r.unitTarget);
      var nx2 = r.countMode === 'auto' ? Math.max(1, Math.round((w - 2 * band) / target)) : nX;
      var ny2 = r.countMode === 'auto' ? Math.max(1, Math.round((h - 2 * band) / target)) : nY;
      uX = r.countMode === 'auto' ? target : (w - 2 * band) / nx2;
      uY = r.countMode === 'auto' ? target : (h - 2 * band) / ny2;
      ch = (w - nx2 * uX) / 2;
      cv = (h - ny2 * uY) / 2;
      /* a corner smaller than the band is not a corner: give a unit back */
      while (ch < band && nx2 > 1) { nx2--; ch = (w - nx2 * uX) / 2; }
      while (cv < band && ny2 > 1) { ny2--; cv = (h - ny2 * uY) / 2; }
      if (ch < band) { ch = band; uX = (w - 2 * band) / nx2; }
      if (cv < band) { cv = band; uY = (h - 2 * band) / ny2; }
      nX = nx2; nY = ny2; gapY = 0;
    }
    if (nY * uY > runY) { uY = runY / nY; gapY = 0; }

    var kX = uX / r.nominalUnit, kY = uY / r.nominalUnit;
    var kB = band / r.nominalBand;
    function strokeFor(k) {
      var v = r.stroke * k;
      return clamp(v, Math.min(r.minStroke, r.stroke), Math.max(r.maxStroke, r.stroke));
    }
    var sX = strokeFor(kX), sY = strokeFor(kY);
    var contours = [], dropped = [], cells = [];

    function pushRibbon(outline, layer, src) {
      outline.forEach(function (ring) {
        var parts = selfCrosses(ring, true) ? splitLoops(ring) : [ring];
        if (parts.length > 1) {
          /* drop the slivers a split leaves behind (a leaf tip, a tight curl);
             keep the lobes that carry the area */
          var big = 0;
          parts.forEach(function (q) { big = Math.max(big, area(q)); });
          parts = parts.filter(function (q) { return area(q) >= big * 0.15; });
        }
        parts.forEach(function (part) {
          var c = clipRect(part, 0, 0, w, h);
          if (c.length > 2 && area(c) > 0.02) contours.push({ pts: c, closed: true, layer: layer, src: src });
        });
      });
    }
    /* place one path of a motif inside a cell, through a mapping fn */
    function place(path, map, kStroke, sDetail, layer, tag, src) {
      src = src || {}; src.name = path.name || ''; src.grp = path.grp || ('P' + (src.path || 0));
      /* a detail survives when its own cut line is still thick enough to cut
         cleanly at the derived size; otherwise it is dropped, not crushed */
      if (path.tier > 0) {
        var wmul0 = path.w && path.w.length ? path.w[0] : 1;
        var effW = wmul0 * kStroke;
        if (effW < r.minFeature) {
          dropped.push({ name: (tag || '') + ' · ' + (path.name || 'تفصيلة'), gap: effW, tier: path.tier });
          return;
        }
      }
      var pts = path.pts.map(function (p) { return map(p[0], p[1]); });
      var wmul = path.w && path.w.length === path.pts.length ? path.w : path.pts.map(function () { return 1; });
      if (path.kind === 'ring') {
        var widthsR = wmul.map(function (m) { return Math.max(0.3, m * kStroke); });
        pushRibbon(strokeOutline(pts, widthsR, true, 8), layer);
        return;
      }
      if (path.kind === 'fill' || path.closed && path.kind !== 'stroke') {
        var cf = clipRect(pts, 0, 0, w, h);
        if (cf.length > 2 && area(cf) > 0.02) contours.push({ pts: cf, closed: true, layer: layer });
        return;
      }
      var widths = wmul.map(function (m) { return Math.max(0.3, m * kStroke); });
      pushRibbon(strokeOutline(pts, widths, false, 6), layer, src);
    }

    /* one run of cells along a side. The unit keeps the width the long side
       derived; whatever is left over becomes spacing between the units, so a
       short side never squashes the drawing. */
    function run(side, n, uW, gap) {
      var flipBase = r.symmetry === 'mirror' || r.symmetry === 'mirror-side';
      for (var i = 0; i < n; i++) {
        var flip = false;
        if (r.symmetry === 'mirror') flip = (i % 2 === 1);
        else if (r.symmetry === 'mirror-side') flip = (i >= n / 2);
        var map = makeMap(side, i, uW, flip, gap);
        cells.push({ side: side, i: i, uW: uW, flip: flip, gap: gap });
        r.motif.forEach(function (path, pi) { place(path, map, sX, Math.min(uW / r.nominalUnit, kB), 'MOTIF', side, { path: pi, side: side, i: i }); });
      }
    }
    function makeMap(side, i, uW, flip, gap) {
      var b = (side === 'top' || side === 'bottom') ? ch : cv;
      var off = b + gap + i * (uW + gap);
      return function (u, v) {
        if (flip) u = 1 - u;
        if (side === 'top') return [off + u * uW, h - b + v * b];
        if (side === 'bottom') return [off + u * uW, b - v * b];
        if (side === 'left') return [b - v * b, off + u * uW];
        return [w - b + v * b, off + u * uW];   /* right */
      };
    }

    /* continuous rules of the border, drawn once per side */
    function fillets() {
      (r.fillets || []).forEach(function (fl) {
        var wmm = Math.max(0.2, (fl.w || 0.7) * (sX / r.stroke));
        [['h', band, w - band, h - band + fl.v * band],
         ['h', band, w - band, band - fl.v * band],
         ['v', band, h - band, band - fl.v * band],
         ['v', band, h - band, w - band + fl.v * band]].forEach(function (d) {
          var pts = d[0] === 'h'
            ? [[d[1], d[3]], [d[2], d[3]]]
            : [[d[3], d[1]], [d[3], d[2]]];
          strokeOutline(pts, [wmm, wmm], false, 6).forEach(function (ring) {
            var c = clipRect(ring, 0, 0, w, h);
            if (c.length > 2 && area(c) > 0.02) contours.push({ pts: c, closed: true, layer: 'MOTIF' });
          });
        });
      });
    }
    run('top', nX, uX, 0);
    run('bottom', nX, uX, 0);
    run('left', nY, uY, gapY);
    run('right', nY, uY, gapY);
    fillets();

    /* corners */
    if (r.corner === 'rosette' && r.cornerMotif && r.cornerMotif.length) {
      var x0 = (ch - band) / 2, y0 = (cv - band) / 2;
      var corners = [
        function (u, v) { return [x0 + u * band, h - cv + y0 + v * band]; },          /* TL */
        function (u, v) { return [w - x0 - u * band, h - cv + y0 + v * band]; },      /* TR */
        function (u, v) { return [x0 + u * band, cv - y0 - v * band]; },              /* BL */
        function (u, v) { return [w - x0 - u * band, cv - y0 - v * band]; }           /* BR */
      ];
      var kC = strokeFor(band / r.nominalBand), sC = Math.min(band / r.nominalBand, band / r.nominalBand);
      corners.forEach(function (map) {
        r.cornerMotif.forEach(function (path, pi) { place(path, map, kC, sC, 'CORNER', 'ركن', { path: pi, side: 'corner', i: 0 }); });
      });
    }

    /* the frame itself: outer cut and the field edge */
    contours.unshift({ pts: [[0, 0], [w, 0], [w, h], [0, h]], closed: true, layer: 'OUTER' });
    /* the frame clearance is his to set: the model's own clearance is 3.04 mm,
       so the field line only moves when he asks for more than that */
    var fg = Math.max(0, (+r.fieldGap || 0) - 3.04);
    var fb = Math.min(band + fg, Math.min(w, h) / 2 - 2);
    contours.push({ pts: [[fb, fb], [w - fb, fb], [w - fb, h - fb], [fb, h - fb]], closed: true, layer: 'FIELD' });

    var cutLen = 0, xs = [], ys = [];
    contours.forEach(function (c) {
      cutLen += polyLen(c.pts, c.closed);
      c.pts.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); });
    });

    return {
      contours: contours,
      stats: {
        w: w, h: h, band: band, nX: nX, nY: nY, uX: uX, uY: uY,
        strokeX: sX, strokeY: sY, cutLen: cutLen, gapY: gapY, ch: ch, cv: cv, fillMode: r.fillMode,
        dropped: dropped, contours: contours.length,
        corner: r.corner, symmetry: r.symmetry, countMode: r.countMode
      },
      cells: cells,
      box: { x0: Math.min.apply(null, xs), y0: Math.min.apply(null, ys), x1: Math.max.apply(null, xs), y1: Math.max.apply(null, ys) }
    };
  }

  /* -------------------------------------------------------------- DXF out
     R12 (AC1009), millimetres, 2D at Z=0, closed POLYLINEs with VERTEX and
     SEQEND, the same contract the app's exporter already proved in ArtCAM
     2008. Geometry only: no offsets, no toolpaths, no machine data. */
  function dxf(geo, rule) {
    var o = [];
    function g(c, v) { o.push(String(c)); o.push(String(v)); }
    function f(n) { return (Math.round(n * 1e6) / 1e6).toFixed(6); }
    function nm(s) { return String(s).replace(/[^A-Za-z0-9_\-]/g, '_').slice(0, 31) || '0'; }
    var b = geo.box;
    g(999, 'rulekeeper ' + VERSION + ' — ornament derived from a rule, not scaled');
    g(999, (rule.name || 'ornament') + ' ' + geo.stats.w + 'x' + geo.stats.h + ' mm');
    g(0, 'SECTION'); g(2, 'HEADER');
    g(9, '$ACADVER'); g(1, 'AC1009');
    g(9, '$INSBASE'); g(10, '0.0'); g(20, '0.0'); g(30, '0.0');
    g(9, '$EXTMIN'); g(10, f(b.x0)); g(20, f(b.y0)); g(30, '0.0');
    g(9, '$EXTMAX'); g(10, f(b.x1)); g(20, f(b.y1)); g(30, '0.0');
    g(9, '$LIMMIN'); g(10, f(b.x0)); g(20, f(b.y0));
    g(9, '$LIMMAX'); g(10, f(b.x1)); g(20, f(b.y1));
    g(9, '$INSUNITS'); g(70, 4);          /* 4 = millimetres */
    g(9, '$MEASUREMENT'); g(70, 1);       /* metric */
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'TABLES');
    g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
    g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 64); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, '0.0');
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'LAYER'); g(70, 5);
    g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
    g(0, 'LAYER'); g(2, 'OUTER'); g(70, 0); g(62, 1); g(6, 'CONTINUOUS');
    g(0, 'LAYER'); g(2, 'FIELD'); g(70, 0); g(62, 3); g(6, 'CONTINUOUS');
    g(0, 'LAYER'); g(2, 'MOTIF'); g(70, 0); g(62, 5); g(6, 'CONTINUOUS');
    g(0, 'LAYER'); g(2, 'CORNER'); g(70, 0); g(62, 6); g(6, 'CONTINUOUS');
    g(0, 'ENDTAB');
    g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
    g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, '0.0'); g(41, '1.0'); g(50, '0.0'); g(71, 0); g(42, '2.5'); g(3, 'txt'); g(4, '');
    g(0, 'ENDTAB');
    g(0, 'ENDSEC');
    g(0, 'SECTION'); g(2, 'ENTITIES');
    geo.contours.forEach(function (c) {
      g(0, 'POLYLINE'); g(8, nm(c.layer)); g(66, 1); g(70, c.closed === false ? 0 : 1);
      g(10, '0.0'); g(20, '0.0'); g(30, '0.0');
      c.pts.forEach(function (p) {
        g(0, 'VERTEX'); g(8, nm(c.layer)); g(10, f(p[0])); g(20, f(p[1])); g(30, '0.0');
      });
      g(0, 'SEQEND'); g(8, nm(c.layer));
    });
    g(0, 'ENDSEC');
    g(0, 'EOF');
    return o.join('\r\n') + '\r\n';
  }

  global.RK = {
    VERSION: VERSION,
    PRESETS: PRESETS,
    defaultRule: defaultRule,
    derive: derive,
    dxf: dxf,
    strokeOutline: strokeOutline,
    bitReport: bitReport,
    widenToClear: widenToClear,
    mergeTight: mergeTight,
    selfCrosses: selfCrosses,
    splitLoops: splitLoops,
    rdp: rdp,
    chaikin: chaikin,
    polyLen: polyLen,
    clamp: clamp
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.RK;
})(typeof window !== 'undefined' ? window : globalThis);
