/* A_7308 SSV Interactive Showcase — Hong Kong Housing Stress & Community Service Accessibility
   Streamlined, single-screen interactive map experience. 100% offline local computation. */
(function () {
  "use strict";

  const BUNDLE = window.STUDY_BUNDLE;
  if (!BUNDLE) {
    document.body.innerHTML =
      '<div style="padding:32px;font-family:sans-serif;">未找到数据包 <code>data/study_bundle.js</code>，请先运行 <code>python scripts/build_analysis.py</code>。</div>';
    return;
  }

  const AUDIT = BUNDLE.audit;
  const RECORDS = BUNDLE.records;
  const MISSING_66 = BUNDLE.missing_target_records;
  const FACILITIES = BUNDLE.facilities || [];
  const GEOM = BUNDLE.geometry;

  const WALK_SPEED = (AUDIT.facility_audit && AUDIT.facility_audit.walk_speed_m_per_min) || 75.0;
  const DETOUR = (AUDIT.facility_audit && AUDIT.facility_audit.network_detour_factor) || 1.3;
  const FULL_EXTENT = GEOM.extent && GEOM.extent.length === 4 ? GEOM.extent : [801022, 801684, 863538, 846903];

  const RECORD_BY_KEY = new Map(RECORDS.map((r) => [r.lsbg, r]));
  const MISSING_BY_KEY = new Map(MISSING_66.map((r) => [r.lsbg, r]));

  // 基于 EPSG:2326 真实平面坐标计算各街区面积（km²）与人口密度（人/km²）
  // 全港人口密度 <500 人/km² 的 49 个街区占 64.3% 陆地面积但仅占 1.36% 人口（主要为郊野山体、水塘与离岛）
  const LOW_DENS_TH = 500;
  const DENSITY_BY_KEY = new Map();
  (function computeDensities() {
    if (!GEOM.available) return;
    const ringArea = (ring) => {
      let a = 0;
      for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      return Math.abs(a) * 0.5;
    };
    for (const r of [...RECORDS, ...MISSING_66]) {
      const g = GEOM.polygons[r.lsbg];
      if (!g) continue;
      let m2 = 0;
      for (const poly of g.p) {
        if (!poly.length) continue;
        m2 += ringArea(poly[0]);
        for (let h = 1; h < poly.length; h++) m2 -= ringArea(poly[h]);
      }
      const km2 = Math.max(0.0001, m2 / 1e6);
      const dens = (r.t_pop || 0) / km2;
      DENSITY_BY_KEY.set(r.lsbg, { km2, dens, isLowDens: dens < LOW_DENS_TH });
    }
  })();

  const FACILITY_CATS = [
    { id: "clr", name: "社区客厅", color: "#0D9488", count: FACILITIES.filter((f) => f.cat === "clr").length },
    { id: "ifsc", name: "家庭中心", color: "#1D4ED8", count: FACILITIES.filter((f) => f.cat === "ifsc").length },
    { id: "elderly", name: "长者中心", color: "#B45309", count: FACILITIES.filter((f) => f.cat === "elderly").length },
    { id: "chcc", name: "社区会堂", color: "#6D28D9", count: FACILITIES.filter((f) => f.cat === "chcc").length },
    { id: "clinic", name: "公营诊所", color: "#BE123C", count: FACILITIES.filter((f) => f.cat === "clinic").length },
  ];
  const FAC_CAT_BY_ID = Object.fromEntries(FACILITY_CATS.map((c) => [c.id, c]));

  const STATE = {
    activeQ: "q1",
    version: "with_spatial",
    mapMode: "actual",
    ruleMode: "threshold",
    threshold: 50.0,
    quotaK: 50,
    showImputed66: false,
    showFacilitiesOnMap: true,
    muteLowDensity: true,
    walkMinutes: 15,
    activeFacCats: new Set(["clr", "ifsc"]),
    sitingBudget: 3,
    wStress: 40,
    wLowInc: 35,
    wElderly: 25,
    sitingIncludeMissing66: false,
    selectedLsbg: null,
    hoveredLsbg: null,
    mapViewBox: [...FULL_EXTENT],
    drawerOpen: false,
    tableSearch: "",
    tableFilter: "all",
    tableFold: "all",
    tableSort: "err_desc",
    tablePage: 1,
    pageSize: 15,
  };

  const SEQ_BURDEN = [
    [0, [244, 240, 231]],
    [15, [245, 214, 157]],
    [30, [238, 155, 77]],
    [45, [212, 85, 42]],
    [60, [127, 29, 29]],
  ];
  const DIV_ERR = [
    [-40, [23, 96, 125]],
    [-15, [126, 189, 209]],
    [0, [245, 243, 238]],
    [15, [242, 165, 121]],
    [40, [185, 28, 28]],
    [90, [105, 12, 18]],
  ];
  const SEQ_WALK = [
    [0, [223, 243, 238]],
    [8, [138, 207, 194]],
    [15, [242, 214, 146]],
    [25, [224, 122, 68]],
    [40, [139, 38, 38]],
  ];

  function interpStops(val, stops) {
    if (val <= stops[0][0]) return `rgb(${stops[0][1].join(",")})`;
    for (let i = 1; i < stops.length; i++) {
      const [v1, c1] = stops[i - 1];
      const [v2, c2] = stops[i];
      if (val <= v2) {
        const t = (val - v1) / (v2 - v1);
        return `rgb(${Math.round(c1[0] + (c2[0] - c1[0]) * t)},${Math.round(c1[1] + (c2[1] - c1[1]) * t)},${Math.round(c1[2] + (c2[2] - c1[2]) * t)})`;
      }
    }
    return `rgb(${stops[stops.length - 1][1].join(",")})`;
  }

  function getPred(r) { return STATE.version === "with_spatial" ? r.pred_ws : r.pred_co; }
  function getErr(r) { return STATE.version === "with_spatial" ? r.err_ws : r.err_co; }
  function getPredRank(r) { return STATE.version === "with_spatial" ? r.rank_ws : r.rank_co; }
  function walkingRadiusMetres(mins = STATE.walkMinutes) { return (mins * WALK_SPEED) / DETOUR; }

  function nearestWalkMinutes(rec) {
    if (STATE.activeFacCats.size === 0) return 999;
    let minM = Infinity;
    for (const cat of STATE.activeFacCats) {
      const d = rec[`d_${cat}`];
      if (typeof d === "number" && d < minM) minM = d;
    }
    return Number.isFinite(minM) ? (minM * DETOUR) / WALK_SPEED : 999;
  }

  let cachedThEval = null;
  let cachedQuotaEval = null;
  let cachedWalkMap = new Map();
  let cachedSiting = null;

  function computeThresholdEval(threshold) {
    let tp = 0, fn = 0, fp = 0, tn = 0;
    const statusMap = new Map();
    for (const r of RECORDS) {
      const a = r.y_true >= threshold, p = getPred(r) >= threshold;
      let st = "tn";
      if (a && p) { tp++; st = "tp"; }
      else if (a && !p) { fn++; st = "fn"; }
      else if (!a && p) { fp++; st = "fp"; }
      else { tn++; st = "tn"; }
      statusMap.set(r.lsbg, st);
    }
    return {
      threshold, tp, fn, fp, tn,
      actualDenom: tp + fn, predDenom: tp + fp,
      recall: tp + fn > 0 ? tp / (tp + fn) : null,
      precision: tp + fp > 0 ? tp / (tp + fp) : null,
      statusMap,
    };
  }

  function computeQuotaEval(kInput) {
    const k = Math.max(1, Math.min(RECORDS.length, Math.round(kInput)));
    const sortedTrue = [...RECORDS].sort((a, b) => (b.y_true - a.y_true) || a.lsbg.localeCompare(b.lsbg));
    const sortedPred = [...RECORDS].sort((a, b) => (getPred(b) - getPred(a)) || a.lsbg.localeCompare(b.lsbg));
    const cutoffTrue = sortedTrue[k - 1].y_true;
    const strictlyAbove = RECORDS.filter((r) => r.y_true > cutoffTrue + 1e-9);
    const tiedAtTrue = RECORDS.filter((r) => Math.abs(r.y_true - cutoffTrue) <= 1e-9);
    const slotsForTies = k - strictlyAbove.length;
    const hasBoundaryTie = tiedAtTrue.length > slotsForTies;

    const trueSet = new Set(sortedTrue.slice(0, k).map((r) => r.lsbg));
    const predSet = new Set(sortedPred.slice(0, k).map((r) => r.lsbg));
    const certainHits = strictlyAbove.filter((r) => predSet.has(r.lsbg)).length;
    const tiedHits = tiedAtTrue.filter((r) => predSet.has(r.lsbg)).length;
    const tiedMiss = tiedAtTrue.length - tiedHits;
    const maxOverlap = certainHits + Math.min(slotsForTies, tiedHits);
    const minOverlap = certainHits + Math.max(0, slotsForTies - tiedMiss);

    let tp = 0, fn = 0, fp = 0, tn = 0, ge50InQuota = 0;
    const statusMap = new Map();
    for (const r of RECORDS) {
      const inT = trueSet.has(r.lsbg), inP = predSet.has(r.lsbg);
      if (inP && r.y_true >= 50) ge50InQuota++;
      let st = "tn";
      if (inT && inP) { tp++; st = "tp"; }
      else if (inT && !inP) { fn++; st = "fn"; }
      else if (!inT && inP) { fp++; st = "fp"; }
      else { tn++; st = "tn"; }
      statusMap.set(r.lsbg, st);
    }
    return {
      k, cutoffTrue, tp, fn, fp, tn, ge50InQuota,
      hasBoundaryTie, tiedAtTrueKeys: tiedAtTrue.map((r) => r.lsbg),
      minOverlap, maxOverlap, statusMap,
    };
  }

  function computeLiveSiting() {
    const radM = walkingRadiusMetres(STATE.walkMinutes);
    const r2 = radM * radM;
    const wSum = Math.max(1, STATE.wStress + STATE.wLowInc + STATE.wElderly);
    const ws = STATE.wStress / wSum, wl = STATE.wLowInc / wSum, we = STATE.wElderly / wSum;
    const pool = STATE.sitingIncludeMissing66
      ? [...RECORDS, ...MISSING_66.map((m) => ({ ...m, y_true: m.pred_imputed_co, is_imputed: true }))]
      : RECORDS;

    const items = [];
    for (const r of pool) {
      const g = GEOM.polygons[r.lsbg];
      if (!g) continue;
      const wMin = cachedWalkMap.get(r.lsbg) ?? nearestWalkMinutes(r);
      const stressVal = r.y_true ?? 28.6;
      const stressNorm = Math.min(1, Math.max(0, (stressVal - 20) / 40));
      const incVal = r.median_income_hkd;
      const lowIncNorm = incVal == null ? 0.5 : Math.min(1, Math.max(0, (65000 - incVal) / 50000));
      const eldNorm = Math.min(1, Math.max(0, (r.age_65plus_pct || 0) / 35));
      const demandScore = (r.t_pop || 0) * Math.max(0.05, ws * stressNorm + wl * lowIncNorm + we * eldNorm);
      items.push({
        lsbg: r.lsbg, district_zh: r.district_zh || "", x: g.c[0], y: g.c[1],
        covered: wMin <= STATE.walkMinutes, y_true: stressVal,
        t_pop: r.t_pop || 0, ten_te: r.ten_te || 0,
        elderly_pop: Math.round(((r.t_pop || 0) * (r.age_65plus_pct || 0)) / 100),
        score: demandScore,
      });
    }

    const uncovIndices = [];
    for (let i = 0; i < items.length; i++) if (!items[i].covered) uncovIndices.push(i);
    const candIndices = [...uncovIndices].sort((a, b) => items[b].score - items[a].score).slice(0, 260);
    const covMask = items.map((it) => it.covered);

    const sites = [];
    const newlyCoveredKeys = new Set();
    for (let rank = 1; rank <= STATE.sitingBudget; rank++) {
      let bestCi = -1, bestGain = -1, bestMembers = [];
      for (const ci of candIndices) {
        const cx = items[ci].x, cy = items[ci].y;
        let gain = 0;
        const members = [];
        for (const ui of uncovIndices) {
          if (covMask[ui]) continue;
          const dx = cx - items[ui].x, dy = cy - items[ui].y;
          if (dx * dx + dy * dy <= r2) { gain += items[ui].score; members.push(ui); }
        }
        if (gain > bestGain) { bestGain = gain; bestCi = ci; bestMembers = members; }
      }
      if (bestCi < 0 || bestGain <= 0) break;
      let pop = 0, tenants = 0, elderly = 0, ge40 = 0;
      for (const mi of bestMembers) {
        covMask[mi] = true;
        newlyCoveredKeys.add(items[mi].lsbg);
        pop += items[mi].t_pop; tenants += items[mi].ten_te; elderly += items[mi].elderly_pop;
        if (items[mi].y_true >= 40) ge40++;
      }
      const s = items[bestCi];
      sites.push({ rank, lsbg: s.lsbg, district_zh: s.district_zh, x: s.x, y: s.y, pop, tenants, elderly, lsugs: bestMembers.length, ge40 });
    }
    return {
      radiusM: radM, sites, newlyCoveredKeys,
      totalPop: sites.reduce((a, b) => a + b.pop, 0),
      totalTenants: sites.reduce((a, b) => a + b.tenants, 0),
      totalElderly: sites.reduce((a, b) => a + b.elderly, 0),
      totalLsugs: sites.reduce((a, b) => a + b.lsugs, 0),
      totalGe40: sites.reduce((a, b) => a + b.ge40, 0),
    };
  }

  function refreshComputations(opts = {}) {
    const needEval = opts.forceAll || STATE.activeQ === "q3" || STATE.drawerOpen || !cachedThEval;
    if (needEval) {
      cachedThEval = computeThresholdEval(STATE.threshold);
      cachedQuotaEval = computeQuotaEval(STATE.quotaK);
    }
    if (opts.forceAll || opts.walkDirty || cachedWalkMap.size === 0) {
      cachedWalkMap = new Map();
      for (const r of RECORDS) cachedWalkMap.set(r.lsbg, nearestWalkMinutes(r));
      for (const m of MISSING_66) cachedWalkMap.set(m.lsbg, nearestWalkMinutes(m));
    }
    if (opts.forceAll || STATE.activeQ === "q4" || STATE.mapMode === "siting" || !cachedSiting) {
      cachedSiting = computeLiveSiting();
    }
  }

  function activeStatusMap() { return STATE.ruleMode === "threshold" ? cachedThEval.statusMap : cachedQuotaEval.statusMap; }

  // Map & Scatter Rendering
  const mapCanvas = document.getElementById("hk-map-canvas");
  const mapWrap = document.getElementById("map-canvas-wrap");
  const mapTooltip = document.getElementById("map-tooltip");
  const scatterCanvas = document.getElementById("scatter-canvas");
  const scatterWrap = document.getElementById("scatter-canvas-wrap");

  let hatchCache = null;
  function getHatch(ctx) {
    if (hatchCache) return hatchCache;
    const c = document.createElement("canvas");
    c.width = 8; c.height = 8;
    const p = c.getContext("2d");
    p.fillStyle = "#E6E1D6"; p.fillRect(0, 0, 8, 8);
    p.strokeStyle = "#8C96A4"; p.lineWidth = 1.25;
    p.beginPath(); p.moveTo(-2, 8); p.lineTo(8, -2); p.moveTo(0, 10); p.lineTo(10, 0); p.stroke();
    hatchCache = ctx.createPattern(c, "repeat");
    return hatchCache;
  }

  function fitTransform(width, height, viewBox, pad = 12) {
    const [minX, minY, maxX, maxY] = viewBox;
    const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
    const availW = Math.max(10, width - pad * 2), availH = Math.max(10, height - pad * 2);
    const scale = Math.min(availW / spanX, availH / spanY);
    const offX = pad + (availW - spanX * scale) / 2;
    const offY = pad + (availH - spanY * scale) / 2;
    return {
      scale,
      toScreen(x, y) { return [offX + (x - minX) * scale, height - (offY + (y - minY) * scale)]; },
      toWorld(sx, sy) { return [minX + (sx - offX) / scale, minY + (height - sy - offY) / scale]; },
    };
  }

  function tracePolygon(ctx, polys, tf) {
    ctx.beginPath();
    for (const rings of polys) {
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const [sx, sy] = tf.toScreen(ring[i][0], ring[i][1]);
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
      }
    }
  }

  function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  function hitTestMap(wx, wy) {
    if (!GEOM.available) return null;
    for (const key in GEOM.polygons) {
      const item = GEOM.polygons[key];
      const [minX, minY, maxX, maxY] = item.b;
      if (wx < minX || wx > maxX || wy < minY || wy > maxY) continue;
      for (const poly of item.p) {
        if (poly.length > 0 && pointInRing(wx, wy, poly[0])) {
          let hole = false;
          for (let h = 1; h < poly.length; h++) if (pointInRing(wx, wy, poly[h])) { hole = true; break; }
          if (!hole) return key;
        }
      }
    }
    return null;
  }

  let facScreenPts = [];
  const baseCanvas = document.createElement("canvas");
  let baseDirty = true;
  let lastBaseKey = "";

  function invalidateMapBase() { baseDirty = true; }

  function drawMap(redrawBase = false) {
    const fallbackEl = document.getElementById("map-fallback");
    if (!GEOM.available) {
      mapCanvas.hidden = true; fallbackEl.hidden = false;
      fallbackEl.innerHTML = `<strong>未载入官方空间边界</strong><p>${escapeHtml(GEOM.missing_reason)}</p>`;
      return;
    }
    mapCanvas.hidden = false; fallbackEl.hidden = true;

    const rect = mapWrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(200, Math.floor(rect.width)), h = Math.max(200, Math.floor(rect.height));
    const pw = Math.floor(w * dpr), ph = Math.floor(h * dpr);
    if (mapCanvas.width !== pw || mapCanvas.height !== ph) {
      mapCanvas.width = pw; mapCanvas.height = ph;
      baseCanvas.width = pw; baseCanvas.height = ph;
      baseDirty = true;
    }

    const baseKey = `${w}x${h}|${STATE.mapMode}|${STATE.activeQ}|${STATE.version}|${STATE.showImputed66}|${STATE.showFacilitiesOnMap}|${STATE.muteLowDensity}|${STATE.walkMinutes}|${STATE.threshold}|${STATE.sitingBudget}|${STATE.mapViewBox.join(",")}`;
    const tf = fitTransform(w, h, STATE.mapViewBox, 12);

    if (redrawBase || baseDirty || baseKey !== lastBaseKey) {
      const bctx = baseCanvas.getContext("2d");
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.fillStyle = "#E7EEF2"; bctx.fillRect(0, 0, w, h);
      const hatch = getHatch(bctx);
      const isServiceMap = STATE.mapMode === "walk" || STATE.mapMode === "gap" || STATE.mapMode === "siting";

      for (const m of MISSING_66) {
        const g = GEOM.polygons[m.lsbg];
        if (!g) continue;
        const lowD = isServiceMap && STATE.muteLowDensity && (DENSITY_BY_KEY.get(m.lsbg)?.isLowDens);
        tracePolygon(bctx, g.p, tf);
        if (lowD && !(STATE.mapMode === "siting" && cachedSiting.newlyCoveredKeys.has(m.lsbg))) {
          bctx.fillStyle = "#DFDFDA";
        } else if (STATE.mapMode === "walk") bctx.fillStyle = interpStops(cachedWalkMap.get(m.lsbg) ?? 40, SEQ_WALK);
        else if (STATE.mapMode === "siting") {
          const isNew = cachedSiting.newlyCoveredKeys.has(m.lsbg);
          bctx.fillStyle = isNew ? "#75C4B8" : ((cachedWalkMap.get(m.lsbg) ?? 40) <= STATE.walkMinutes ? "#E6ECEA" : hatch);
        } else if (STATE.showImputed66 && (STATE.mapMode === "actual" || STATE.mapMode === "pred")) {
          bctx.fillStyle = interpStops(m.pred_imputed_co, SEQ_BURDEN);
        } else bctx.fillStyle = hatch;
        bctx.fill("evenodd");
        bctx.strokeStyle = lowD ? "#C8CAC3" : (STATE.showImputed66 ? "#B45309" : "#8D97A5");
        bctx.lineWidth = STATE.showImputed66 && !lowD ? 0.9 : 0.4;
        bctx.stroke();
      }

      for (const rec of RECORDS) {
        const g = GEOM.polygons[rec.lsbg];
        if (!g) continue;
        const wMin = cachedWalkMap.get(rec.lsbg) ?? 40;
        const lowD = isServiceMap && STATE.muteLowDensity && (DENSITY_BY_KEY.get(rec.lsbg)?.isLowDens);
        let fill = "#DDD";
        if (lowD && !(STATE.mapMode === "siting" && cachedSiting.newlyCoveredKeys.has(rec.lsbg))) {
          fill = "#DFDFDA";
        } else if (STATE.mapMode === "actual") fill = interpStops(rec.y_true, SEQ_BURDEN);
        else if (STATE.mapMode === "pred") fill = interpStops(getPred(rec), SEQ_BURDEN);
        else if (STATE.mapMode === "error") fill = interpStops(getErr(rec), DIV_ERR);
        else if (STATE.mapMode === "walk") fill = interpStops(wMin, SEQ_WALK);
        else if (STATE.mapMode === "gap") {
          const hi = rec.y_true >= STATE.threshold, und = wMin > STATE.walkMinutes;
          fill = hi && und ? "#B91C1C" : hi ? "#E89A54" : und ? "#DFCFC1" : "#DCEBE8";
        } else if (STATE.mapMode === "siting") {
          if (cachedSiting.newlyCoveredKeys.has(rec.lsbg)) fill = "#4DB0A2";
          else if (wMin <= STATE.walkMinutes) fill = "#E6ECEA";
          else fill = rec.y_true >= 40 ? "#D97B66" : "#EFE6D5";
        }
        tracePolygon(bctx, g.p, tf);
        bctx.fillStyle = fill; bctx.fill("evenodd");
        bctx.strokeStyle = lowD ? "#C8CAC3" : "rgba(45,55,68,0.22)"; bctx.lineWidth = 0.4; bctx.stroke();
      }

      facScreenPts = [];
      if (STATE.showFacilitiesOnMap) {
        for (const f of FACILITIES) {
          if (!STATE.activeFacCats.has(f.cat)) continue;
          const [sx, sy] = tf.toScreen(f.e, f.n);
          if (sx < -10 || sx > w + 10 || sy < -10 || sy > h + 10) continue;
          facScreenPts.push({ f, sx, sy });
          const meta = FAC_CAT_BY_ID[f.cat];
          bctx.beginPath();
          bctx.arc(sx, sy, f.cat === "clr" ? 4.2 : 2.9, 0, Math.PI * 2);
          bctx.fillStyle = meta ? meta.color : "#0F6E61";
          bctx.fill();
          bctx.strokeStyle = "#FFF"; bctx.lineWidth = 1.05; bctx.stroke();
        }
      }

      if (STATE.activeQ === "q4" || STATE.mapMode === "siting") {
        const rPx = cachedSiting.radiusM * tf.scale;
        for (const site of cachedSiting.sites) {
          const [sx, sy] = tf.toScreen(site.x, site.y);
          bctx.save();
          bctx.beginPath(); bctx.arc(sx, sy, rPx, 0, Math.PI * 2);
          bctx.fillStyle = "rgba(15,110,97,0.16)"; bctx.fill();
          bctx.setLineDash([5, 3]); bctx.strokeStyle = "#0F6E61"; bctx.lineWidth = 1.7; bctx.stroke();
          bctx.restore();

          bctx.beginPath(); bctx.arc(sx, sy, 11, 0, Math.PI * 2);
          bctx.fillStyle = "#0F6E61"; bctx.fill();
          bctx.strokeStyle = "#FFF"; bctx.lineWidth = 2.3; bctx.stroke();
          bctx.fillStyle = "#FFF"; bctx.font = "700 11.5px sans-serif";
          bctx.textAlign = "center"; bctx.textBaseline = "middle";
          bctx.fillText(String(site.rank), sx, sy + 0.5);
          bctx.textBaseline = "alphabetic";
        }
      }

      const barM = (STATE.mapViewBox[2] - STATE.mapViewBox[0]) > 25000 ? 10000 : 2000;
      const barPx = barM * tf.scale;
      const bx = w - barPx - 14, by = h - 12;
      bctx.fillStyle = "rgba(255,255,255,0.86)"; bctx.fillRect(bx - 6, by - 15, barPx + 12, 19);
      bctx.strokeStyle = "#334155"; bctx.lineWidth = 1.3;
      bctx.beginPath();
      bctx.moveTo(bx, by - 2); bctx.lineTo(bx + barPx, by - 2);
      bctx.moveTo(bx, by - 6); bctx.lineTo(bx, by - 2);
      bctx.moveTo(bx + barPx, by - 6); bctx.lineTo(bx + barPx, by - 2);
      bctx.stroke();
      bctx.fillStyle = "#1E293B"; bctx.font = "10.5px sans-serif"; bctx.textAlign = "center";
      bctx.fillText(barM >= 1000 ? `${barM / 1000} km` : `${barM} m`, bx + barPx / 2, by - 5);

      baseDirty = false;
      lastBaseKey = baseKey;
    }

    // 毫秒级合成底图 + 仅重绘悬停/选中高亮边界
    const ctx = mapCanvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(baseCanvas, 0, 0, w, h);

    if (STATE.hoveredLsbg && GEOM.polygons[STATE.hoveredLsbg] && STATE.hoveredLsbg !== STATE.selectedLsbg) {
      tracePolygon(ctx, GEOM.polygons[STATE.hoveredLsbg].p, tf);
      ctx.strokeStyle = "#1E4E79"; ctx.lineWidth = 1.7; ctx.stroke();
    }
    if (STATE.selectedLsbg && GEOM.polygons[STATE.selectedLsbg]) {
      const sg = GEOM.polygons[STATE.selectedLsbg];
      tracePolygon(ctx, sg.p, tf);
      ctx.strokeStyle = "#FFF"; ctx.lineWidth = 3.6; ctx.stroke();
      ctx.strokeStyle = "#182026"; ctx.lineWidth = 1.9; ctx.stroke();
      const [cx, cy] = tf.toScreen(sg.c[0], sg.c[1]);
      ctx.beginPath(); ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.strokeStyle = "#FFF"; ctx.lineWidth = 2.8; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.strokeStyle = "#182026"; ctx.lineWidth = 1.5; ctx.stroke();
    }
  }

  function renderMapHeaderAndLegend() {
    const ver = AUDIT.versions[STATE.version];
    const pillsWrap = document.getElementById("map-mode-pills");
    const heading = document.getElementById("map-heading");
    const legend = document.getElementById("map-legend-footer");

    const modeConfigs = {
      q1: [["actual", "真实压力"], ["pred", "模型预测"]],
      q2: [["walk", "步行时间"], ["actual", "租房压力"]],
      q3: [["gap", "双重遗漏"], ["error", "模型低估"]],
      q4: [["siting", "新增选址"], ["walk", "现有缺口"]],
    };
    const opts = modeConfigs[STATE.activeQ];
    if (!opts.some(([id]) => id === STATE.mapMode)) STATE.mapMode = opts[0][0];

    pillsWrap.innerHTML = opts.map(([id, lbl]) =>
      `<button type="button" class="tab-btn ${STATE.mapMode === id ? "active" : ""}" data-map-mode="${id}">${lbl}</button>`
    ).join("");
    pillsWrap.querySelectorAll("[data-map-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        STATE.mapMode = btn.dataset.mapMode;
        syncQ1CompareBtn();
        renderMapHeaderAndLegend();
        drawMap();
      });
    });

    const heads = {
      actual: "全港 1,746 街区：真实房租占收入比",
      pred: `RF 模型预测的香港（最高仅 ${ver.pred_max_pct.toFixed(1)}%，深红高压区消失）`,
      error: "模型预测偏差（真实 − 预测：红 = 低估，蓝 = 高估）",
      walk: `步行至所选社区设施估算时间（上限 ${STATE.walkMinutes} 分钟）`,
      gap: `双重遗漏：房租 ≥${STATE.threshold}% 且步行超 ${STATE.walkMinutes} 分钟`,
      siting: `新增 ${STATE.sitingBudget} 座中心推荐落点与 ${STATE.walkMinutes} 分钟覆盖圈`,
    };
    heading.textContent = heads[STATE.mapMode];

    const facSwatches = FACILITY_CATS.filter((c) => STATE.activeFacCats.has(c.id))
      .map((c) => `<span><i class="fac-swatch" style="background:${c.color}"></i>${c.name}(${c.count})</span>`).join("");
    const isServiceMap = STATE.mapMode === "walk" || STATE.mapMode === "gap" || STATE.mapMode === "siting";
    const lowDensWrap = document.getElementById("mute-lowdens-wrap");
    if (lowDensWrap) lowDensWrap.hidden = !isServiceMap;
    const lowDensLegend = isServiceMap && STATE.muteLowDensity
      ? `<span><i class="fac-swatch" style="background:#DFDFDA;border-color:#AEB2A9"></i>郊野/水体/低密(&lt;500人/km²)</span>`
      : "";

    if (STATE.mapMode === "actual" || STATE.mapMode === "pred") {
      const tickPct = Math.min(100, (ver.pred_max_pct / 60) * 100).toFixed(1);
      legend.innerHTML = `
        <div class="ramp-wrap">
          <span>0%</span>
          <div class="ramp-bar-container" style="background:linear-gradient(90deg,rgb(244,240,231),rgb(245,214,157),rgb(238,155,77),rgb(212,85,42),rgb(127,29,29));">
            <span class="ceiling-tick" style="left:${tickPct}%;" title="RF 预测上限 ${ver.pred_max_pct.toFixed(1)}%"></span>
          </div>
          <span>60%+ <small>(黑线=模型上限)</small></span>
        </div>
        <div class="legend-items"><span><i class="hatch-swatch"></i>未公布 66区</span>${STATE.showFacilitiesOnMap ? facSwatches : ""}<span>· 点击地图看街区详情</span></div>`;
    } else if (STATE.mapMode === "error") {
      legend.innerHTML = `
        <div class="ramp-wrap">
          <span>高估(蓝)</span>
          <div class="ramp-bar-container" style="background:linear-gradient(90deg,rgb(23,96,125),rgb(245,243,238),rgb(185,28,28));"></div>
          <span>低估(红)</span>
        </div>
        <div class="legend-items"><span><i class="hatch-swatch"></i>未公布 66区</span><span>· 点击地图看详情</span></div>`;
    } else if (STATE.mapMode === "walk") {
      legend.innerHTML = `
        <div class="ramp-wrap">
          <span>0分(可达)</span>
          <div class="ramp-bar-container" style="background:linear-gradient(90deg,rgb(223,243,238),rgb(242,214,146),rgb(139,38,38));"></div>
          <span>40分+(缺口)</span>
        </div>
        <div class="legend-items">${lowDensLegend}${STATE.showFacilitiesOnMap ? facSwatches : ""}</div>`;
    } else if (STATE.mapMode === "gap") {
      legend.innerHTML = `<div class="legend-items">
        <span><i class="fac-swatch" style="background:#B91C1C"></i>双重遗漏</span>
        <span><i class="fac-swatch" style="background:#E89A54"></i>高压可达</span>
        <span><i class="fac-swatch" style="background:#DFCFC1"></i>非高压缺服务</span>
        <span><i class="fac-swatch" style="background:#DCEBE8"></i>压力较低且可达</span>
        ${lowDensLegend}
      </div>`;
    } else {
      legend.innerHTML = `<div class="legend-items">
        <span><i class="fac-swatch" style="background:#0F6E61"></i>拟建新中心(#1–#${STATE.sitingBudget})</span>
        <span><i class="fac-swatch" style="background:#4DB0A2"></i>新覆盖街区</span>
        <span><i class="fac-swatch" style="background:#D97B66"></i>仍待覆盖高压区</span>
        <span><i class="fac-swatch" style="background:#E6ECEA"></i>已有设施覆盖</span>
        ${lowDensLegend}
      </div>`;
    }
  }

  let plottedPoints = [];
  function drawScatterChart() {
    if (STATE.activeQ !== "q1") return;
    const rect = scatterWrap.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width), h = Math.floor(rect.height);
    if (scatterCanvas.width !== Math.floor(w * dpr) || scatterCanvas.height !== Math.floor(h * dpr)) {
      scatterCanvas.width = Math.floor(w * dpr); scatterCanvas.height = Math.floor(h * dpr);
    }
    const ctx = scatterCanvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#FCFBF8"; ctx.fillRect(0, 0, w, h);
    plottedPoints = [];
    const ver = AUDIT.versions[STATE.version];

    const padL = 34, padR = 10, padT = 12, padB = 24;
    const pw = w - padL - padR, ph = h - padT - padB;
    const xToPx = (v) => padL + (v / 162) * pw;
    const yToPx = (v) => padT + ph - (v / 62) * ph;

    ctx.strokeStyle = "#ECE8DE"; ctx.fillStyle = "#707B86"; ctx.font = "10px sans-serif";
    ctx.textAlign = "right";
    for (const yt of [0, 20, 40, 60]) {
      const py = yToPx(yt);
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(w - padR, py); ctx.stroke();
      ctx.fillText(`${yt}%`, padL - 4, py + 3);
    }
    ctx.textAlign = "center";
    for (const xt of [0, 50, 100, 150]) {
      const px = xToPx(xt);
      ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, padT + ph); ctx.stroke();
      ctx.fillText(`${xt}%`, px, padT + ph + 12);
    }

    ctx.fillStyle = "rgba(196,62,44,0.06)";
    ctx.fillRect(xToPx(50), yToPx(50), w - padR - xToPx(50), padT + ph - yToPx(50));

    const pyCeil = yToPx(ver.pred_max_pct);
    ctx.save();
    ctx.strokeStyle = "#B8650A"; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(padL, pyCeil); ctx.lineTo(w - padR, pyCeil); ctx.stroke();
    ctx.fillStyle = "#9A4D06"; ctx.textAlign = "right"; ctx.font = "600 10px sans-serif";
    ctx.fillText(`RF 上限 ${ver.pred_max_pct.toFixed(1)}%`, w - padR - 2, pyCeil - 4);
    ctx.restore();

    let selPt = null;
    for (const r of RECORDS) {
      const sx = xToPx(r.y_true), sy = yToPx(getPred(r));
      plottedPoints.push({ lsbg: r.lsbg, sx, sy });
      const hi = r.y_true >= 50;
      ctx.beginPath(); ctx.arc(sx, sy, hi ? 3.0 : 2.0, 0, Math.PI * 2);
      ctx.fillStyle = hi ? "#C43E2C" : "rgba(130,144,160,0.48)"; ctx.fill();
      if (r.lsbg === STATE.selectedLsbg) selPt = { sx, sy };
    }
    if (selPt) {
      ctx.beginPath(); ctx.arc(selPt.sx, selPt.sy, 6, 0, Math.PI * 2);
      ctx.fillStyle = "#C43E2C"; ctx.fill();
      ctx.strokeStyle = "#182026"; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  function syncQ1CompareBtn() {
    const btn = document.getElementById("q1-toggle-compare-btn");
    if (!btn) return;
    const isPred = STATE.mapMode === "pred";
    btn.classList.toggle("is-toggled", isPred);
    btn.textContent = isPred ? "切回「真实香港地图」（重现 62 个高压区）" : "切换看「RF 模型预测的香港」（深红消失）";
  }

  function renderQ1Pane() {
    const ver = AUDIT.versions[STATE.version];
    document.getElementById("q1-ge50-count").textContent = `${ver.actual_ge50_count} 区`;
    document.getElementById("q1-mae-val").textContent = ver.mae_fold_mean_pp.toFixed(2);
    document.getElementById("q1-max-pred").textContent = `${ver.pred_max_pct.toFixed(1)}%`;
    syncQ1CompareBtn();

    const chips = document.getElementById("q1-story-chips");
    const picks = [
      ["15328L", "东区 15328L · 156%", "全港最重 · 独居长者私楼"],
      ["42303", "屯门 42303 · 135%", "97.5%自住户掩盖租客"],
    ];
    chips.innerHTML = picks.map(([id, t, sub]) =>
      `<button type="button" class="case-chip" data-fly-lsbg="${id}"><strong>${t}</strong><span>${sub}</span></button>`
    ).join("");
    chips.querySelectorAll("[data-fly-lsbg]").forEach((b) =>
      b.addEventListener("click", () => selectLsbg(b.dataset.flyLsbg, { zoomMap: true }))
    );
  }

  function renderFacilityPills(containerId) {
    const el = document.getElementById(containerId);
    el.innerHTML = FACILITY_CATS.map((c) => {
      const on = STATE.activeFacCats.has(c.id);
      return `<label class="fac-pill ${on ? "checked" : ""}">
        <input type="checkbox" data-fac-cat="${c.id}" ${on ? "checked" : ""} />
        <i class="fac-swatch" style="background:${c.color}"></i>
        <span>${c.name} ${c.count}</span>
      </label>`;
    }).join("");
    el.querySelectorAll("[data-fac-cat]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) STATE.activeFacCats.add(cb.dataset.facCat);
        else STATE.activeFacCats.delete(cb.dataset.facCat);
        updateAll({ walkDirty: true });
      });
    });
  }

  function renderQ2Pane() {
    document.getElementById("q2-walk-val").textContent = String(STATE.walkMinutes);
    document.getElementById("q2-walk-slider").value = String(STATE.walkMinutes);
    document.getElementById("q2-radius-note").textContent = `(约 ${Math.round(walkingRadiusMetres())}m)`;
    renderFacilityPills("q2-facility-checks");

    let uncovPop = 0, uncovTenants = 0, uncovElderly = 0, uncovLsugs = 0;
    for (const r of [...RECORDS, ...MISSING_66]) {
      if ((cachedWalkMap.get(r.lsbg) ?? 999) > STATE.walkMinutes) {
        uncovLsugs++; uncovPop += r.t_pop || 0; uncovTenants += r.ten_te || 0;
        uncovElderly += Math.round(((r.t_pop || 0) * (r.age_65plus_pct || 0)) / 100);
      }
    }
    const activeCount = FACILITIES.filter((f) => STATE.activeFacCats.has(f.cat)).length;
    document.getElementById("q2-gap-summary").innerHTML = `
      <div class="impact-big-row">
        <div><span class="impact-num">${(uncovPop / 10000).toFixed(1)}万</span><span class="impact-lbl">超步行圈居民</span></div>
        <div><span class="impact-num">${(uncovTenants / 10000).toFixed(1)}万户</span><span class="impact-lbl">租房家庭</span></div>
        <div><span class="impact-num">${uncovLsugs}</span><span class="impact-lbl">缺口街区(/1,746)</span></div>
      </div>
      <div>已选 <strong>${activeCount}</strong> 间设施，含 <strong>${(uncovElderly / 10000).toFixed(1)} 万</strong>名 65 岁+长者步行超 ${STATE.walkMinutes} 分钟。</div>`;
  }

  function renderQ3Pane() {
    let dCount = 0, dPop = 0, dTen = 0, totalHi = 0;
    for (const r of RECORDS) {
      if (r.y_true >= STATE.threshold) {
        totalHi++;
        if ((cachedWalkMap.get(r.lsbg) ?? 999) > STATE.walkMinutes) {
          dCount++; dPop += r.t_pop || 0; dTen += r.ten_te || 0;
        }
      }
    }
    document.getElementById("q3-double-gap-summary").innerHTML = `
      <div class="impact-big-row">
        <div><span class="impact-num">${dCount}/${totalHi}</span><span class="impact-lbl">高压且缺服务区</span></div>
        <div><span class="impact-num">${(dPop / 10000).toFixed(1)}万</span><span class="impact-lbl">涉及居民</span></div>
        <div><span class="impact-num">${dTen.toLocaleString()}</span><span class="impact-lbl">受影响租户(户)</span></div>
      </div>
      <div>≥${STATE.threshold}% 高压街区中，有 <strong>${dCount} 个</strong>步行 ${STATE.walkMinutes} 分钟内无所选支援中心。</div>`;

    const recStr = cachedThEval.recall !== null ? `${cachedThEval.tp}/${cachedThEval.actualDenom} (${(cachedThEval.recall * 100).toFixed(1)}%)` : "未定义(实正=0)";
    const precStr = cachedThEval.precision !== null ? `${cachedThEval.tp}/${cachedThEval.predDenom} (${(cachedThEval.precision * 100).toFixed(1)}%)` : "未定义(预正=0)";
    document.getElementById("threshold-metrics-readout").innerHTML = `
      <div class="readout-grid">
        <div class="readout-cell"><div class="r-label">命中</div><div class="r-val c-care">${cachedThEval.tp}</div></div>
        <div class="readout-cell"><div class="r-label">漏掉</div><div class="r-val c-stress">${cachedThEval.fn}</div></div>
        <div class="readout-cell"><div class="r-label">误报</div><div class="r-val c-warn">${cachedThEval.fp}</div></div>
        <div class="readout-cell"><div class="r-label">排除</div><div class="r-val">${cachedThEval.tn}</div></div>
      </div>
      <div>召回：<strong>${recStr}</strong> ｜ 精确：<strong>${precStr}</strong></div>`;

    const tieTxt = cachedQuotaEval.hasBoundaryTie
      ? `第 ${cachedQuotaEval.k} 名(${cachedQuotaEval.cutoffTrue.toFixed(1)}%)有 ${cachedQuotaEval.tiedAtTrueKeys.length} 区并列（${cachedQuotaEval.tiedAtTrueKeys.join("、")}），重叠 [${cachedQuotaEval.minOverlap}, ${cachedQuotaEval.maxOverlap}]`
      : `第 ${cachedQuotaEval.k} 名真实线 ${cachedQuotaEval.cutoffTrue.toFixed(1)}% 无并列，结果唯一`;
    document.getElementById("quota-metrics-readout").innerHTML = `
      <div class="readout-grid">
        <div class="readout-cell"><div class="r-label">前${cachedQuotaEval.k}重叠</div><div class="r-val c-care">${cachedQuotaEval.tp}/${cachedQuotaEval.k}</div></div>
        <div class="readout-cell"><div class="r-label">漏选</div><div class="r-val c-stress">${cachedQuotaEval.fn}</div></div>
        <div class="readout-cell"><div class="r-label">误占</div><div class="r-val c-warn">${cachedQuotaEval.fp}</div></div>
        <div class="readout-cell"><div class="r-label">含≥50%</div><div class="r-val">${cachedQuotaEval.ge50InQuota}区</div></div>
      </div>
      <div>${tieTxt}</div>`;

    const h = AUDIT.ge50_heterogeneity_audit;
    document.getElementById("q3-het-insight").innerHTML =
      `<strong>纯模型排序的隐蔽错配：</strong>62 个高压区里有 <strong>${h.low_income_lt30k_count} 个</strong>月入 &lt;HK$3万基层区（前 50 名额命中 <strong>${h.hit_by_top50_quota_low_income_count}</strong>），而命中的 <strong>${h.hit_by_top50_quota_high_income_count} 区</strong>全落在月入 ≥HK$8万高端私楼区。`;
  }

  function renderQ4Pane() {
    document.getElementById("siting-budget-val").textContent = String(STATE.sitingBudget);
    document.getElementById("siting-budget-slider").value = String(STATE.sitingBudget);
    document.getElementById("q4-walk-val").textContent = String(STATE.walkMinutes);
    document.getElementById("q4-walk-slider").value = String(STATE.walkMinutes);
    renderFacilityPills("q4-facility-checks");

    const wSum = Math.max(1, STATE.wStress + STATE.wLowInc + STATE.wElderly);
    document.getElementById("w-stress-pct").textContent = `${Math.round((STATE.wStress / wSum) * 100)}%`;
    document.getElementById("w-lowinc-pct").textContent = `${Math.round((STATE.wLowInc / wSum) * 100)}%`;
    document.getElementById("w-elderly-pct").textContent = `${Math.round((STATE.wElderly / wSum) * 100)}%`;

    document.getElementById("siting-result-banner").innerHTML = `
      <div class="impact-big-row">
        <div><span class="impact-num">${cachedSiting.totalPop.toLocaleString()}</span><span class="impact-lbl">新覆盖居民(人)</span></div>
        <div><span class="impact-num">${cachedSiting.totalTenants.toLocaleString()}</span><span class="impact-lbl">租房家庭(户)</span></div>
        <div><span class="impact-num">${cachedSiting.totalElderly.toLocaleString()}</span><span class="impact-lbl">65岁+长者(人)</span></div>
      </div>
      <div>新建 <strong>${cachedSiting.sites.length} 座</strong>补齐 <strong>${cachedSiting.totalLsugs} 个</strong>缺口街区（含 ${cachedSiting.totalGe40} 个 ≥40% 偏高压区）。</div>`;

    const sduMap = AUDIT.sdu_by_district || {};
    const list = document.getElementById("siting-sites-list");
    list.innerHTML = cachedSiting.sites.map((s) => {
      const sdu = sduMap[s.district_zh];
      return `<button type="button" class="site-rec-card" data-fly-lsbg="${escapeHtml(s.lsbg)}">
        <div class="site-rec-head"><span>#${s.rank} ${escapeHtml(s.district_zh)} ${escapeHtml(s.lsbg)}</span><span class="c-care">+${(s.pop / 10000).toFixed(1)} 万</span></div>
        <div class="site-rec-meta">覆盖 ${s.lsugs} 街区 · 租户 ${s.tenants.toLocaleString()} 户 · 长者 ${s.elderly.toLocaleString()}${sdu ? ` · 本区官方劏房 ${sdu.sdu_dh.toLocaleString()} 户` : ""}</div>
      </button>`;
    }).join("");
    list.querySelectorAll("[data-fly-lsbg]").forEach((b) =>
      b.addEventListener("click", () => selectLsbg(b.dataset.flyLsbg, { zoomMap: true }))
    );
  }

  function renderSpotlight() {
    const el = document.getElementById("spotlight-detail");
    if (!STATE.selectedLsbg) { el.hidden = true; return; }
    el.hidden = false;

    const isMissing = MISSING_BY_KEY.has(STATE.selectedLsbg);
    const r = isMissing ? MISSING_BY_KEY.get(STATE.selectedLsbg) : RECORD_BY_KEY.get(STATE.selectedLsbg);
    if (!r) return;

    const sdu = (AUDIT.sdu_by_district || {})[r.district_zh];
    const sduStr = sdu ? ` · 所在${r.district_zh}官方劏房 ${sdu.sdu_dh.toLocaleString()} 户` : "";
    const walkPills = FACILITY_CATS.map((c) => {
      const dm = r[`d_${c.id}`];
      const mins = typeof dm === "number" ? (dm * DETOUR) / WALK_SPEED : null;
      return `<div class="walk-pill ${mins !== null && mins > STATE.walkMinutes ? "is-far" : ""}"><span>${c.name}</span><strong>${mins !== null ? mins.toFixed(0) + " 分" : "—"}</strong></div>`;
    }).join("");

    if (isMissing) {
      el.innerHTML = `<div class="spotlight-grid">
        <div>
          <div><span class="spot-code">${escapeHtml(r.lsbg)}</span><span class="badge badge-warn">未公布 (${escapeHtml(r.source_code)})</span></div>
          <div style="font-weight:700;margin:3px 0;">${escapeHtml(r.district_zh)} · ${escapeHtml(r.lsbg_eng)}</div>
          <div class="tiny-note">${escapeHtml(r.reason_zh)}${sduStr}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <button type="button" class="mini-btn" id="focus-selected-map-btn">放大</button>
            <button type="button" class="mini-btn" id="clear-selected-btn">关闭 (Esc)</button>
          </div>
        </div>
        <div class="spot-metrics">
          <div><div class="spot-m-lbl">官方普查</div><div class="spot-m-val">缺失</div></div>
          <div><div class="spot-m-lbl">模型补估参考</div><div class="spot-m-val c-warn">${r.pred_imputed_co.toFixed(1)}%</div></div>
          <div><div class="spot-m-lbl">居民 / 租户</div><div class="spot-m-val">${r.t_pop.toLocaleString()}</div><div class="spot-m-sub">${r.ten_te} 租户</div></div>
        </div>
        <div><div class="mini-label">步行至 5 类官方设施（红=超${STATE.walkMinutes}分）</div><div class="walk-pills">${walkPills}</div></div>
      </div>`;
    } else {
      const pred = getPred(r), err = getErr(r), wMin = cachedWalkMap.get(r.lsbg) ?? 999;
      el.innerHTML = `<div class="spotlight-grid">
        <div>
          <div>
            <span class="spot-code">${escapeHtml(r.lsbg)}</span>
            <span class="badge badge-fold">第${r.fold}折</span>
            <span class="badge ${wMin > STATE.walkMinutes ? "badge-fn" : "badge-tp"}">${wMin > STATE.walkMinutes ? `超步行圈(${wMin.toFixed(0)}分)` : `可达(${wMin.toFixed(0)}分)`}</span>
          </div>
          <div style="font-weight:700;margin:3px 0;">${escapeHtml(r.district_zh)} · ${escapeHtml(r.lsbg_eng)}</div>
          <div class="tiny-note">${r.t_pop.toLocaleString()}人 · 租户 ${r.ten_te}户(${r.tenant_share_pct}%) · 长者 ${r.age_65plus_pct.toFixed(1)}% · 月入 ${r.median_income_hkd ? "HK$" + r.median_income_hkd.toLocaleString() : "—"}${sduStr}</div>
          <div style="display:flex;gap:6px;margin-top:8px;">
            <button type="button" class="mini-btn" id="focus-selected-map-btn">放大街区</button>
            <button type="button" class="mini-btn" id="clear-selected-btn">关闭 (Esc)</button>
          </div>
        </div>
        <div class="spot-metrics">
          <div><div class="spot-m-lbl">真实租收比</div><div class="spot-m-val">${r.y_true.toFixed(1)}%</div><div class="spot-m-sub">全港第 ${r.rank_true} 重</div></div>
          <div><div class="spot-m-lbl">模型预测</div><div class="spot-m-val c-care">${pred.toFixed(1)}%</div><div class="spot-m-sub">第 ${getPredRank(r)} 名</div></div>
          <div><div class="spot-m-lbl">偏差(实−预)</div><div class="spot-m-val" style="color:${err >= 0 ? "var(--c-stress)" : "#17607D"}">${err >= 0 ? "+" : ""}${err.toFixed(1)}pp</div><div class="spot-m-sub">${err >= 0 ? "模型低估" : "模型高估"}</div></div>
        </div>
        <div><div class="mini-label">步行至 5 类官方设施（红=超${STATE.walkMinutes}分）</div><div class="walk-pills">${walkPills}</div></div>
      </div>`;
    }
    const fBtn = document.getElementById("focus-selected-map-btn");
    if (fBtn) fBtn.addEventListener("click", () => zoomToLsbg(r.lsbg));
    const cBtn = document.getElementById("clear-selected-btn");
    if (cBtn) cBtn.addEventListener("click", () => selectLsbg(null));
  }

  function zoomToLsbg(lsbg) {
    if (!GEOM.available || !GEOM.polygons[lsbg]) return;
    const [minX, minY, maxX, maxY] = GEOM.polygons[lsbg].b;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const hw = Math.max(2400, (maxX - minX) * 2.5), hh = Math.max(1800, (maxY - minY) * 2.5);
    STATE.mapViewBox = [cx - hw, cy - hh, cx + hw, cy + hh];
    drawMap();
  }

  function selectLsbg(lsbg, opts = {}) {
    STATE.selectedLsbg = lsbg;
    renderSpotlight();
    drawMap();
    drawScatterChart();
    if (STATE.drawerOpen) renderTable();
    if (opts.zoomMap && lsbg) zoomToLsbg(lsbg);
  }

  // Audit Drawer Table & Methodology Tables
  function getFilteredRows() {
    const q = STATE.tableSearch.trim().toLowerCase();
    if (STATE.tableFilter === "target_missing") {
      return MISSING_66.filter((m) => !q || `${m.lsbg} ${m.lsbg_eng} ${m.district_zh}`.toLowerCase().includes(q))
        .map((m) => ({ isMissing: true, rec: m }));
    }
    const stMap = activeStatusMap();
    const list = RECORDS.filter((r) => {
      if (STATE.tableFold !== "all" && String(r.fold) !== STATE.tableFold) return false;
      const wMin = cachedWalkMap.get(r.lsbg) ?? 999, st = stMap.get(r.lsbg);
      if (STATE.tableFilter === "double_gap" && !(r.y_true >= STATE.threshold && wMin > STATE.walkMinutes)) return false;
      if (STATE.tableFilter === "underserved" && !(wMin > STATE.walkMinutes)) return false;
      if (STATE.tableFilter === "fn" && st !== "fn") return false;
      if (STATE.tableFilter === "tp" && st !== "tp") return false;
      if (STATE.tableFilter === "fp" && st !== "fp") return false;
      if (STATE.tableFilter === "actual_ge50" && r.y_true < 50) return false;
      if (STATE.tableFilter === "spatial_missing" && !r.spatial_missing) return false;
      if (q && !`${r.lsbg} ${r.lsbg_eng} ${r.district_zh} ${r.district_en}`.toLowerCase().includes(q)) return false;
      return true;
    });
    list.sort((a, b) => {
      if (STATE.tableSort === "err_desc") return getErr(b) - getErr(a);
      if (STATE.tableSort === "err_asc") return getErr(a) - getErr(b);
      if (STATE.tableSort === "walk_desc") return (cachedWalkMap.get(b.lsbg) ?? 999) - (cachedWalkMap.get(a.lsbg) ?? 999);
      if (STATE.tableSort === "actual_desc") return b.y_true - a.y_true || a.lsbg.localeCompare(b.lsbg);
      if (STATE.tableSort === "pred_desc") return getPred(b) - getPred(a) || a.lsbg.localeCompare(b.lsbg);
      return a.lsbg.localeCompare(b.lsbg);
    });
    return list.map((r) => ({ isMissing: false, rec: r }));
  }

  function renderTable() {
    const rows = getFilteredRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / STATE.pageSize));
    if (STATE.tablePage > totalPages) STATE.tablePage = totalPages;
    const start = (STATE.tablePage - 1) * STATE.pageSize;
    const pageRows = rows.slice(start, start + STATE.pageSize);
    document.getElementById("table-count-summary").textContent = `共 ${rows.length.toLocaleString()} 个街区（第 ${rows.length ? start + 1 : 0}–${start + pageRows.length} 条）`;
    document.getElementById("page-indicator").textContent = `${STATE.tablePage} / ${totalPages}`;
    document.getElementById("prev-page-btn").disabled = STATE.tablePage <= 1;
    document.getElementById("next-page-btn").disabled = STATE.tablePage >= totalPages;

    const tbody = document.getElementById("lsug-table-body");
    if (!pageRows.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;padding:16px;color:var(--ink-muted);">无匹配街区</td></tr>';
      return;
    }
    const stMap = activeStatusMap();
    const badges = {
      tp: '<span class="badge badge-tp">命中</span>', fn: '<span class="badge badge-fn">漏选</span>',
      fp: '<span class="badge badge-fp">误报</span>', tn: '<span class="badge badge-tn">排除</span>',
    };
    tbody.innerHTML = pageRows.map(({ isMissing, rec }) => {
      const sel = STATE.selectedLsbg === rec.lsbg ? "selected-row" : "";
      const wMin = cachedWalkMap.get(rec.lsbg) ?? 999;
      if (isMissing) {
        return `<tr tabindex="0" data-row-lsbg="${escapeHtml(rec.lsbg)}" class="${sel}">
          <td><code>${escapeHtml(rec.lsbg)}</code></td><td>${escapeHtml(rec.district_zh)} · ${escapeHtml(rec.lsbg_eng)}</td><td>—</td>
          <td class="num-col">缺失(${escapeHtml(rec.source_code)})</td><td class="num-col">补估${rec.pred_imputed_co.toFixed(1)}%</td><td class="num-col">—</td>
          <td class="num-col">${wMin > 200 ? ">120分" : wMin.toFixed(0) + "分"}</td><td><span class="badge badge-warn">未公布</span></td><td>${rec.ten_te}/${rec.dh}户</td></tr>`;
      }
      const err = getErr(rec);
      return `<tr tabindex="0" data-row-lsbg="${escapeHtml(rec.lsbg)}" class="${sel}">
        <td><code>${escapeHtml(rec.lsbg)}</code></td><td>${escapeHtml(rec.district_zh)} · ${escapeHtml(rec.lsbg_eng)}</td><td>${rec.fold}</td>
        <td class="num-col"><strong>${rec.y_true.toFixed(1)}%</strong></td><td class="num-col">${getPred(rec).toFixed(1)}%</td>
        <td class="num-col" style="color:${err >= 0 ? "var(--c-stress)" : "#17607D"};font-weight:600;">${err >= 0 ? "+" : ""}${err.toFixed(1)}</td>
        <td class="num-col">${wMin > 200 ? ">120分" : wMin.toFixed(0) + "分"}</td><td>${badges[stMap.get(rec.lsbg)]}</td><td>${rec.ten_te}户(${rec.tenant_share_pct}%)</td></tr>`;
    }).join("");

    const trs = Array.from(tbody.querySelectorAll("tr[data-row-lsbg]"));
    trs.forEach((tr, idx) => {
      tr.addEventListener("click", () => selectLsbg(tr.dataset.rowLsbg, { zoomMap: true }));
      tr.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectLsbg(tr.dataset.rowLsbg, { zoomMap: true }); }
        else if (ev.key === "ArrowDown" && idx + 1 < trs.length) { ev.preventDefault(); trs[idx + 1].focus(); }
        else if (ev.key === "ArrowUp" && idx - 1 >= 0) { ev.preventDefault(); trs[idx - 1].focus(); }
      });
    });
  }

  function renderMethodologyTables() {
    const ver = AUDIT.versions[STATE.version];
    document.getElementById("baseline-decomp-text").textContent = AUDIT.baseline.decomposition_note;
    document.getElementById("final-one-sentence").textContent = AUDIT.core_answer_one_sentence;
    document.querySelector("#fold-summary-table tbody").innerHTML = ver.folds.map((f) =>
      `<tr><td>第${f.fold}折</td><td class="num-col">${f.n}</td><td class="num-col"><strong>${f.actual_ge50_count}</strong></td><td class="num-col">${f.actual_max_pct.toFixed(1)}%</td><td class="num-col">${f.pred_max_pct.toFixed(2)}%</td><td class="num-col">${f.mae_pp.toFixed(3)}</td></tr>`
    ).join("");
    document.querySelector("#calib-pred-table tbody").innerHTML = ver.calibration_by_pred.map((b) =>
      `<tr><td>${escapeHtml(b.bin)}</td><td class="num-col">${b.n}</td><td class="num-col">${b.mean_actual_pct.toFixed(1)}%</td><td class="num-col"><strong>${b.actual_ge50_count}</strong></td></tr>`
    ).join("");
    document.querySelector("#calib-actual-table tbody").innerHTML = ver.selection_by_actual.map((b) =>
      `<tr><td>${escapeHtml(b.bin)}</td><td class="num-col">${b.n}</td><td class="num-col">${b.mean_pred_pct.toFixed(1)}%</td><td class="num-col">${b.mean_error_pp >= 0 ? "+" : ""}${b.mean_error_pp.toFixed(1)}</td></tr>`
    ).join("");
    document.querySelector("#extension-table tbody").innerHTML = AUDIT.extension_benchmarks.map((e) =>
      `<tr><td>${escapeHtml(e.label)}</td><td class="num-col">${e.mae_pp.toFixed(3)}</td><td class="num-col">${e.max_pred_pct.toFixed(1)}%</td><td class="num-col">${e.tp_at_50pct}/${e.fp_at_50pct}误</td><td class="num-col">${e.top50_overlap}/50</td></tr>`
    ).join("");
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function switchQuestion(qId) {
    STATE.activeQ = qId;
    document.querySelectorAll("[data-qtab]").forEach((b) => {
      const act = b.dataset.qtab === qId;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", String(act));
    });
    ["q1", "q2", "q3", "q4"].forEach((id) => { document.getElementById(`pane-${id}`).hidden = id !== qId; });
    STATE.mapMode = { q1: "actual", q2: "walk", q3: "gap", q4: "siting" }[qId];
    updateAll();
  }

  let rafUpdateId = 0;
  function scheduleUpdate(opts = {}) {
    if (rafUpdateId) cancelAnimationFrame(rafUpdateId);
    rafUpdateId = requestAnimationFrame(() => {
      rafUpdateId = 0;
      updateAll(opts);
    });
  }

  function updateAll(opts = {}) {
    refreshComputations(opts);
    invalidateMapBase();
    renderMapHeaderAndLegend();
    if (STATE.activeQ === "q1" || opts.forceAll) renderQ1Pane();
    if (STATE.activeQ === "q2" || opts.forceAll) renderQ2Pane();
    if (STATE.activeQ === "q3" || opts.forceAll) renderQ3Pane();
    if (STATE.activeQ === "q4" || opts.forceAll) renderQ4Pane();
    drawMap(true);
    if (STATE.activeQ === "q1") drawScatterChart();
    if (STATE.selectedLsbg) renderSpotlight();
    if (opts.forceAll || opts.versionChanged) renderMethodologyTables();
    if (STATE.drawerOpen) renderTable();
  }

  function initEvents() {
    document.querySelectorAll("[data-qtab]").forEach((b) => b.addEventListener("click", () => switchQuestion(b.dataset.qtab)));
    document.querySelectorAll("[data-version]").forEach((btn) => {
      btn.addEventListener("click", () => {
        STATE.version = btn.dataset.version;
        document.querySelectorAll("[data-version]").forEach((b) => {
          const act = b.dataset.version === STATE.version;
          b.classList.toggle("active", act); b.setAttribute("aria-pressed", String(act));
        });
        updateAll({ forceAll: true, versionChanged: true });
      });
    });

    document.getElementById("q1-toggle-compare-btn").addEventListener("click", () => {
      STATE.mapMode = STATE.mapMode === "pred" ? "actual" : "pred";
      syncQ1CompareBtn(); renderMapHeaderAndLegend(); drawMap(true);
    });
    document.getElementById("toggle-imputed-66").addEventListener("change", (e) => { STATE.showImputed66 = e.target.checked; drawMap(true); });

    const setWalk = (v) => { STATE.walkMinutes = Math.max(5, Math.min(30, Number(v) || 15)); scheduleUpdate(); };
    document.getElementById("q2-walk-slider").addEventListener("input", (e) => setWalk(e.target.value));
    document.getElementById("q4-walk-slider").addEventListener("input", (e) => setWalk(e.target.value));
    document.getElementById("q2-preset-ssv-btn").addEventListener("click", () => { STATE.activeFacCats = new Set(["clr", "ifsc"]); updateAll({ walkDirty: true }); });

    const thBtn = document.getElementById("activate-threshold-mode");
    const quBtn = document.getElementById("activate-quota-mode");
    const setRuleMode = (m) => {
      STATE.ruleMode = m;
      const isTh = m === "threshold";
      thBtn.classList.toggle("active", isTh); thBtn.setAttribute("aria-pressed", String(isTh));
      quBtn.classList.toggle("active", !isTh); quBtn.setAttribute("aria-pressed", String(!isTh));
      document.getElementById("q3-threshold-controls").hidden = !isTh;
      document.getElementById("q3-quota-controls").hidden = isTh;
      updateAll();
    };
    thBtn.addEventListener("click", () => setRuleMode("threshold"));
    quBtn.addEventListener("click", () => setRuleMode("quota"));

    const thSlider = document.getElementById("threshold-slider"), thInput = document.getElementById("threshold-input");
    const applyTh = (v) => {
      const n = Math.max(2, Math.min(160, Number(v) || 50));
      STATE.threshold = n; thInput.value = String(n); thSlider.value = String(Math.min(100, Math.max(5, n)));
      document.querySelectorAll("[data-th-preset]").forEach((b) => b.classList.toggle("active", Number(b.dataset.thPreset) === n));
      setRuleMode("threshold");
    };
    document.querySelectorAll("[data-th-preset]").forEach((b) => b.addEventListener("click", () => applyTh(Number(b.dataset.thPreset))));
    thSlider.addEventListener("input", () => applyTh(thSlider.value));
    thInput.addEventListener("change", () => applyTh(thInput.value));
    thInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyTh(thInput.value); } });

    const qSlider = document.getElementById("quota-slider"), qInput = document.getElementById("quota-input");
    const applyQ = (v) => {
      const n = Math.max(1, Math.min(500, Math.round(Number(v) || 50)));
      STATE.quotaK = n; qInput.value = String(n); qSlider.value = String(Math.min(250, Math.max(5, n)));
      document.querySelectorAll("[data-quota-preset]").forEach((b) => b.classList.toggle("active", Number(b.dataset.quotaPreset) === n));
      setRuleMode("quota");
    };
    document.querySelectorAll("[data-quota-preset]").forEach((b) => b.addEventListener("click", () => applyQ(Number(b.dataset.quotaPreset))));
    qSlider.addEventListener("input", () => applyQ(qSlider.value));
    qInput.addEventListener("change", () => applyQ(qInput.value));
    qInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyQ(qInput.value); } });

    document.getElementById("siting-budget-slider").addEventListener("input", (e) => { STATE.sitingBudget = Math.max(1, Math.min(6, Number(e.target.value) || 3)); scheduleUpdate(); });
    document.getElementById("w-stress").addEventListener("input", (e) => { STATE.wStress = Number(e.target.value); scheduleUpdate(); });
    document.getElementById("w-lowinc").addEventListener("input", (e) => { STATE.wLowInc = Number(e.target.value); scheduleUpdate(); });
    document.getElementById("w-elderly").addEventListener("input", (e) => { STATE.wElderly = Number(e.target.value); scheduleUpdate(); });
    document.getElementById("reset-weights-btn").addEventListener("click", () => {
      STATE.wStress = 40; STATE.wLowInc = 35; STATE.wElderly = 25;
      document.getElementById("w-stress").value = "40";
      document.getElementById("w-lowinc").value = "35";
      document.getElementById("w-elderly").value = "25";
      updateAll();
    });
    document.getElementById("siting-include-missing-66").addEventListener("change", (e) => { STATE.sitingIncludeMissing66 = e.target.checked; updateAll(); });

    document.getElementById("show-facilities-on-map").addEventListener("change", (e) => { STATE.showFacilitiesOnMap = e.target.checked; renderMapHeaderAndLegend(); drawMap(true); });
    document.getElementById("mute-lowdens-on-map").addEventListener("change", (e) => { STATE.muteLowDensity = e.target.checked; renderMapHeaderAndLegend(); drawMap(true); });
    const scaleMap = (f) => {
      const [minX, minY, maxX, maxY] = STATE.mapViewBox;
      const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
      const hw = Math.max(800, Math.min(45000, ((maxX - minX) / 2) * f));
      const hh = Math.max(600, Math.min(35000, ((maxY - minY) / 2) * f));
      STATE.mapViewBox = [cx - hw, cy - hh, cx + hw, cy + hh];
      drawMap();
    };
    document.getElementById("zoom-in-btn").addEventListener("click", () => scaleMap(0.68));
    document.getElementById("zoom-out-btn").addEventListener("click", () => scaleMap(1.45));
    document.getElementById("zoom-reset-btn").addEventListener("click", () => { STATE.mapViewBox = [...FULL_EXTENT]; drawMap(); });

    let dragging = false, moved = false, startScr = null, startBox = null, moveRaf = 0;
    mapCanvas.addEventListener("mousedown", (e) => { dragging = true; moved = false; startScr = [e.clientX, e.clientY]; startBox = [...STATE.mapViewBox]; });
    window.addEventListener("mouseup", () => { dragging = false; });
    mapCanvas.addEventListener("mousemove", (e) => {
      if (moveRaf) return;
      const clientX = e.clientX, clientY = e.clientY;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        const rect = mapCanvas.getBoundingClientRect();
        const sx = clientX - rect.left, sy = clientY - rect.top;
        if (dragging && startScr) {
          const dx = clientX - startScr[0], dy = clientY - startScr[1];
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
          const tf = fitTransform(rect.width, rect.height, startBox, 12);
          STATE.mapViewBox = [startBox[0] - dx / tf.scale, startBox[1] + dy / tf.scale, startBox[2] - dx / tf.scale, startBox[3] + dy / tf.scale];
          drawMap(true); return;
        }
        for (const fp of facScreenPts) {
          if ((fp.sx - sx) ** 2 + (fp.sy - sy) ** 2 <= 49) {
            mapTooltip.hidden = false;
            const meta = FAC_CAT_BY_ID[fp.f.cat];
            mapTooltip.innerHTML = `<div><strong>${escapeHtml(fp.f.name)}</strong></div><div style="color:#86EFAC;">${meta ? meta.name : ""} · ${escapeHtml(fp.f.dist)}</div>`;
            positionTooltip(mapTooltip, rect, sx, sy);
            return;
          }
        }
        const tf = fitTransform(rect.width, rect.height, STATE.mapViewBox, 12);
        const [wx, wy] = tf.toWorld(sx, sy);
        const hit = hitTestMap(wx, wy);
        if (hit !== STATE.hoveredLsbg) { STATE.hoveredLsbg = hit; drawMap(false); }
        if (hit) showLsbgTooltip(mapTooltip, rect, sx, sy, hit);
        else mapTooltip.hidden = true;
      });
    });
    mapCanvas.addEventListener("mouseleave", () => { mapTooltip.hidden = true; STATE.hoveredLsbg = null; drawMap(); });
    mapCanvas.addEventListener("click", (e) => {
      if (moved) return;
      const rect = mapCanvas.getBoundingClientRect();
      const tf = fitTransform(rect.width, rect.height, STATE.mapViewBox, 12);
      const [wx, wy] = tf.toWorld(e.clientX - rect.left, e.clientY - rect.top);
      selectLsbg(hitTestMap(wx, wy));
    });
    mapCanvas.addEventListener("wheel", (e) => { e.preventDefault(); scaleMap(e.deltaY < 0 ? 0.8 : 1.25); }, { passive: false });

    scatterCanvas.addEventListener("click", (e) => {
      const rect = scatterCanvas.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      let best = null, bd = 144;
      for (const pt of plottedPoints) {
        const d = (pt.sx - sx) ** 2 + (pt.sy - sy) ** 2;
        if (d <= bd) { bd = d; best = pt.lsbg; }
      }
      if (best) selectLsbg(best, { zoomMap: true });
    });

    const drawerBtn = document.getElementById("toggle-audit-drawer-btn");
    const drawerBody = document.getElementById("audit-drawer-body");
    drawerBtn.addEventListener("click", () => {
      STATE.drawerOpen = !STATE.drawerOpen;
      drawerBody.hidden = !STATE.drawerOpen;
      drawerBtn.setAttribute("aria-expanded", String(STATE.drawerOpen));
      drawerBtn.textContent = STATE.drawerOpen ? "收起查账与方法审计 ▴" : "展开查账与方法审计 ▾";
      if (STATE.drawerOpen) renderTable();
    });
    document.getElementById("table-search").addEventListener("input", (e) => { STATE.tableSearch = e.target.value; STATE.tablePage = 1; renderTable(); });
    document.getElementById("table-filter").addEventListener("change", (e) => { STATE.tableFilter = e.target.value; STATE.tablePage = 1; renderTable(); });
    document.getElementById("table-fold").addEventListener("change", (e) => { STATE.tableFold = e.target.value; STATE.tablePage = 1; renderTable(); });
    document.getElementById("table-sort").addEventListener("change", (e) => { STATE.tableSort = e.target.value; STATE.tablePage = 1; renderTable(); });
    document.getElementById("clear-filters-btn").addEventListener("click", () => {
      STATE.tableSearch = ""; STATE.tableFilter = "all"; STATE.tableFold = "all"; STATE.tableSort = "err_desc"; STATE.tablePage = 1;
      document.getElementById("table-search").value = "";
      document.getElementById("table-filter").value = "all";
      document.getElementById("table-fold").value = "all";
      document.getElementById("table-sort").value = "err_desc";
      renderTable();
    });
    document.getElementById("prev-page-btn").addEventListener("click", () => { if (STATE.tablePage > 1) { STATE.tablePage--; renderTable(); } });
    document.getElementById("next-page-btn").addEventListener("click", () => { STATE.tablePage++; renderTable(); });

    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && STATE.selectedLsbg) selectLsbg(null); });
    let rTimer = null;
    window.addEventListener("resize", () => { clearTimeout(rTimer); rTimer = setTimeout(() => { drawMap(); drawScatterChart(); }, 60); });
  }

  function positionTooltip(el, rect, sx, sy) {
    el.style.left = `${Math.min(rect.width - 230, Math.max(8, sx + 12))}px`;
    el.style.top = `${Math.min(rect.height - 86, Math.max(8, sy + 12))}px`;
  }

  function showLsbgTooltip(el, rect, sx, sy, lsbg) {
    el.hidden = false;
    const wMin = cachedWalkMap.get(lsbg) ?? 999;
    const walkTxt = wMin > 200 ? ">120分" : `${wMin.toFixed(0)}分`;
    const dInfo = DENSITY_BY_KEY.get(lsbg);
    const densTag = dInfo && dInfo.isLowDens ? ` · <span style="color:#CBD5E1;">郊野/低密 ${Math.round(dInfo.dens)}人/km²</span>` : "";
    if (MISSING_BY_KEY.has(lsbg)) {
      const m = MISSING_BY_KEY.get(lsbg);
      el.innerHTML = `<div><strong>${escapeHtml(m.lsbg)}</strong> · ${escapeHtml(m.district_zh)}${densTag}</div><div>未公布(${escapeHtml(m.source_code)}) · RF补估 ${m.pred_imputed_co.toFixed(1)}% · 步行 ${walkTxt}</div>`;
    } else {
      const r = RECORD_BY_KEY.get(lsbg);
      el.innerHTML = `<div><strong>${escapeHtml(r.lsbg)}</strong> · ${escapeHtml(r.district_zh)}${densTag}</div><div>真实 <strong>${r.y_true.toFixed(1)}%</strong> ｜ 模型预测 <strong>${getPred(r).toFixed(1)}%</strong> ｜ 步行 ${walkTxt}</div>`;
    }
    positionTooltip(el, rect, sx, sy);
  }

  initEvents();
  updateAll({ forceAll: true, walkDirty: true, versionChanged: true });
})();
