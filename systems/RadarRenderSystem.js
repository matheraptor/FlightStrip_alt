(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const ENTITY_TYPE = root.ENTITY_TYPE;
  const NM_TO_METERS = 1852;

  const RADAR_CONFIG = Object.freeze({
    BLIP_REFRESH_MS: 1000,
    TRACK_LEADER_PX: 22,
    HISTORY_MAX_POINTS: 8,
    HISTORY_DOT_RADIUS_PX: 2,
    DEFAULT_SHOW_TRACK: true,
    DEFAULT_SHOW_HISTORY: true,
    DEFAULT_SHOW_RWY_LABELS: false,
    DEFAULT_SHOW_AIRPORT_IDS: true,
    DEFAULT_SHOW_SIDS: true,
    DEFAULT_SHOW_STARS: true,
    MIN_METERS_PER_PIXEL: 5,
    DEFAULT_SECTOR_RANGE_NM: 15,
    DEFAULT_RING_STEP_NM: 5,
  });

  /**
   * 2D Canvas radar renderer using a single metersPerPixel projection.
   * World coordinates: +x = East (m), +y = North (m).
   * @param {HTMLCanvasElement} canvas
   * @param {Object} [options]
   */
  function RadarRenderSystem(canvas, options) {
    const opts = options || {};
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext("2d") : null;
    this.sectorRangeNm =
      Number.isFinite(opts.sectorRangeNm) && opts.sectorRangeNm > 0
        ? opts.sectorRangeNm
        : RADAR_CONFIG.DEFAULT_SECTOR_RANGE_NM;
    this.presetRingStepNm =
      Number.isFinite(opts.presetRingStepNm) && opts.presetRingStepNm > 0
        ? opts.presetRingStepNm
        : RADAR_CONFIG.DEFAULT_RING_STEP_NM;
    this.metersPerPixel = Number.isFinite(opts.metersPerPixel)
      ? opts.metersPerPixel
      : 60;
    this.centerX = Number.isFinite(opts.centerX) ? opts.centerX : 0;
    this.centerY = Number.isFinite(opts.centerY) ? opts.centerY : 0;
    this.selectedEntityId = opts.selectedEntityId || null;

    this.showTrack =
      opts.showTrack !== undefined
        ? Boolean(opts.showTrack)
        : RADAR_CONFIG.DEFAULT_SHOW_TRACK;
    this.showHistory =
      opts.showHistory !== undefined
        ? Boolean(opts.showHistory)
        : RADAR_CONFIG.DEFAULT_SHOW_HISTORY;
    this.showRwyLabels =
      opts.showRwyLabels !== undefined
        ? Boolean(opts.showRwyLabels)
        : RADAR_CONFIG.DEFAULT_SHOW_RWY_LABELS;
    this.showAirportIds =
      opts.showAirportIds !== undefined
        ? Boolean(opts.showAirportIds)
        : RADAR_CONFIG.DEFAULT_SHOW_AIRPORT_IDS;
    this.showSids =
      opts.showSids !== undefined
        ? Boolean(opts.showSids)
        : RADAR_CONFIG.DEFAULT_SHOW_SIDS;
    this.showStars =
      opts.showStars !== undefined
        ? Boolean(opts.showStars)
        : RADAR_CONFIG.DEFAULT_SHOW_STARS;

    this.vectoringState = null; // { entityId, mouseX, mouseY }

    this.navaidVisibility = {};
    for (const typeCode of Object.values(ENTITY_TYPE.NAVAID)) {
      this.navaidVisibility[typeCode] = true;
    }
    if (opts.navaidVisibility && typeof opts.navaidVisibility === "object") {
      Object.assign(this.navaidVisibility, opts.navaidVisibility);
    }
    this.blipRefreshMs =
      Number.isFinite(opts.blipRefreshMs) && opts.blipRefreshMs > 0
        ? opts.blipRefreshMs
        : RADAR_CONFIG.BLIP_REFRESH_MS;

    this._lastBlipRefreshTime = -Infinity;
    this._blipSnapshots = new Map();
    this._blipHistory = new Map();
  }

  RadarRenderSystem.prototype.worldToScreen = function (wx, wy) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    return {
      x: w / 2 + (wx - this.centerX) / this.metersPerPixel,
      y: h / 2 - (wy - this.centerY) / this.metersPerPixel,
    };
  };

  RadarRenderSystem.prototype.screenToWorld = function (sx, sy) {
    const w = this.canvas.width;
    const h = this.canvas.height;
    return {
      x: this.centerX + (sx - w / 2) * this.metersPerPixel,
      y: this.centerY - (sy - h / 2) * this.metersPerPixel,
    };
  };

  RadarRenderSystem.prototype.fitToRange = function (rangeNm) {
    if (Number.isFinite(rangeNm) && rangeNm > 0) {
      this.sectorRangeNm = rangeNm;
    }
    const minDim = Math.min(
      this.canvas?.width || 800,
      this.canvas?.height || 600
    );
    const maxRadiusMeters = this.sectorRangeNm * NM_TO_METERS;
    this.metersPerPixel = maxRadiusMeters / (minDim * 0.44);
  };

  RadarRenderSystem.prototype.getRingPlan = function (rangeNm) {
    const maxNm =
      Number.isFinite(rangeNm) && rangeNm > 0 ? rangeNm : this.sectorRangeNm;
    let step = this.presetRingStepNm;
    if (maxNm > 150) {
      step = Math.max(step, 25);
    } else if (maxNm > 60) {
      step = Math.max(step, 10);
    }

    const rings = [];
    let matchedPreset = false;
    for (let r = step; r <= maxNm + 1e-6; r += step) {
      const isMax = Math.abs(r - maxNm) < 1e-6;
      if (isMax) matchedPreset = true;
      rings.push({
        nm: Number(r.toFixed(2)),
        styleName: isMax ? "maxRangeRing" : "defaultRing",
      });
    }

    if (!matchedPreset) {
      rings.push({
        nm: Number(maxNm.toFixed(2)),
        styleName: "maxRangeRing",
      });
    }

    return rings;
  };

  RadarRenderSystem.prototype.zoomBy = function (factor, screenX, screenY) {
    const minDim = Math.min(
      this.canvas?.width || 800,
      this.canvas?.height || 600
    );
    const maxMpp = Math.max(
      400,
      (this.sectorRangeNm * NM_TO_METERS * 3) / minDim
    );
    const next = Math.min(maxMpp, Math.max(5, this.metersPerPixel * factor));
    if (next === this.metersPerPixel) return;

    if (Number.isFinite(screenX) && Number.isFinite(screenY) && this.canvas) {
      const before = this.screenToWorld(screenX, screenY);
      this.metersPerPixel = next;
      const after = this.screenToWorld(screenX, screenY);
      this.centerX += before.x - after.x;
      this.centerY += before.y - after.y;
    } else {
      this.metersPerPixel = next;
    }
  };

  RadarRenderSystem.prototype.panByPixels = function (dx, dy) {
    this.centerX -= dx * this.metersPerPixel;
    this.centerY += dy * this.metersPerPixel;
  };

  RadarRenderSystem.prototype.getThemeColors = function () {
    const style =
      typeof getComputedStyle === "function" && this.canvas
        ? getComputedStyle(document.documentElement)
        : null;
    const read = (name, fallback) =>
      style ? style.getPropertyValue(name).trim() || fallback : fallback;

    return {
      bg: read("--radar-bg", "#06110b"),
      ring: read("--radar-ring", "rgba(56, 224, 128, 0.14)"),
      defaultRing: read("--radar-ring", "rgba(56, 224, 128, 0.14)"),
      maxRangeRing: read("--radar-max-ring", "rgba(82, 255, 155, 0.55)"),
      gridText: read("--radar-muted", "#4b8c68"),
      runway: read("--radar-runway", "#9ef7c2"),
      protectedArea: read("--radar-protected", "rgba(56, 224, 128, 0.25)"),
      fix: read("--radar-fix", "#5fd4ff"),
      ilsStyle: read("--radar-ils-style", "notched"),
      ilsStroke: read("--radar-ils-stroke", "#5fd4ff"),
      ilsFill: read("--radar-ils-fill", "rgba(95, 212, 255, 0.12)"),
      airport: read("--radar-airport", "#ffd166"),
      aircraft: read("--radar-aircraft", "#8a948e"),
      selected: read("--radar-selected", "#ffffff"),
      unhandedDim: read("--radar-unhanded-dim", "#1d6639"),
      unhandedBright: read("--radar-unhanded-bright", "#39ff88"),
      emergDim: read("--radar-emerg-dim", "#7a1c1c"),
      emergBright: read("--radar-emerg-bright", "#ff2e2e"),
      routeArr: read("--radar-route-arr", "#8b1e1e"),
      routeDep: read("--radar-route-dep", "#1b6e32"),
    };
  };

  RadarRenderSystem.prototype.refreshBlips = function (entities, nowMs) {
    const now = Number.isFinite(nowMs)
      ? nowMs
      : typeof performance !== "undefined"
      ? performance.now()
      : Date.now();

    if (now - this._lastBlipRefreshTime < this.blipRefreshMs) {
      return false;
    }
    this._lastBlipRefreshTime = now;

    const list = Array.isArray(entities) ? entities : [];
    const activeIds = new Set();

    for (const entity of list) {
      if (entity.type < ENTITY_TYPE.AIRCRAFT.GENERIC || entity.type >= 800) {
        continue;
      }
      activeIds.add(entity.id);

      const prev = this._blipSnapshots.get(entity.id);
      if (prev) {
        let hist = this._blipHistory.get(entity.id);
        if (!hist) {
          hist = [];
          this._blipHistory.set(entity.id, hist);
        }
        hist.push({ x: prev.x, y: prev.y });
        if (hist.length > RADAR_CONFIG.HISTORY_MAX_POINTS) {
          hist.shift();
        }
      }

      this._blipSnapshots.set(entity.id, {
        id: entity.id,
        x: entity.x,
        y: entity.y,
        z: entity.z,
        hdg: entity.hdg,
        traits: structuredClone(entity.traits || {}),
      });
    }

    for (const id of this._blipSnapshots.keys()) {
      if (!activeIds.has(id)) {
        this._blipSnapshots.delete(id);
        this._blipHistory.delete(id);
      }
    }

    return true;
  };

  RadarRenderSystem.prototype.render = function (entities, nowMs) {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const colors = this.getThemeColors();

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, w, h);

    const list = Array.isArray(entities) ? entities : [];
    for (const entity of list) {
      if (
        (entity.type === ENTITY_TYPE.AIRPORT.MARKER ||
          entity.type === ENTITY_TYPE.META) &&
        Number.isFinite(entity.traits?.range) &&
        entity.traits.range > 0
      ) {
        this.sectorRangeNm = entity.traits.range;
        break;
      }
    }

    this.drawRangeRings(colors);
    const airportMap = new Map();
    for (const entity of list) {
      if (entity.type === ENTITY_TYPE.AIRPORT.MARKER) {
        airportMap.set(entity.id, entity);
        if (entity.traits?.code) airportMap.set(entity.traits.code, entity);
      }
    }

    for (const entity of list) {
      if (entity.type === ENTITY_TYPE.AIRPORT.MARKER) {
        this.drawAirportProcedures(entity, list, colors);
      }
    }

    for (const entity of list) {
      if (entity.type === ENTITY_TYPE.AIRPORT.RUNWAY) {
        const apt = airportMap.get(entity.traits?.airportId);
        this.drawRunway(entity, colors, apt);
      }
    }
    for (const entity of list) {
      if (entity.type === ENTITY_TYPE.AIRPORT.MARKER) {
        this.drawAirport(entity, colors);
      } else if (
        entity.type >= 500 &&
        entity.type < 600 &&
        this.navaidVisibility[entity.type] !== false
      ) {
        this.drawFix(entity, colors);
      }
    }

    this.refreshBlips(list, nowMs);
    for (const blip of this._blipSnapshots.values()) {
      if (blip.id === this.selectedEntityId) {
        this.drawRouting(blip, colors);
      }
    }
    for (const blip of this._blipSnapshots.values()) {
      this.drawAircraft(blip, colors);
    }

    if (this.vectoringState) {
      this.drawMouseVectorLine(colors);
    }
  };

  RadarRenderSystem.prototype.computeMouseVectorHdg = function (
    blipX,
    blipY,
    mouseSx,
    mouseSy
  ) {
    const pos = this.worldToScreen(blipX, blipY);
    const dx = mouseSx - pos.x;
    const dy = pos.y - mouseSy; // +Y is North
    const raw = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    return (Math.round(raw / 5) * 5) % 360;
  };

  RadarRenderSystem.prototype.drawMouseVectorLine = function (colors) {
    const vs = this.vectoringState;
    if (!vs) return;
    const blip = this._blipSnapshots.get(vs.entityId);
    if (!blip) return;
    const pos = this.worldToScreen(blip.x, blip.y);
    const hdg = this.computeMouseVectorHdg(blip.x, blip.y, vs.mouseX, vs.mouseY);
    const hdgStr = String(hdg).padStart(3, "0");

    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = "#54c7ff";
    ctx.fillStyle = "#54c7ff";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    ctx.lineTo(vs.mouseX, vs.mouseY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = "bold 11px monospace";
    ctx.fillText(`HDG ${hdgStr}°`, vs.mouseX + 10, vs.mouseY - 6);
    ctx.restore();
  };

  RadarRenderSystem.prototype.drawRangeRings = function (colors) {
    const ctx = this.ctx;
    const origin = this.worldToScreen(0, 0);
    const rings = this.getRingPlan(this.sectorRangeNm);
    const ringStyles = {
      defaultRing: {
        strokeStyle: colors.defaultRing,
        lineWidth: 1,
        font: "11px monospace",
      },
      maxRangeRing: {
        strokeStyle: colors.maxRangeRing,
        lineWidth: 2.5,
        font: "bold 11px monospace",
      },
    };

    ctx.save();
    ctx.fillStyle = colors.gridText;

    for (const ring of rings) {
      const pxRadius = (ring.nm * NM_TO_METERS) / this.metersPerPixel;
      const style = ringStyles[ring.styleName] || ringStyles.defaultRing;
      ctx.strokeStyle = style.strokeStyle;
      ctx.lineWidth = style.lineWidth;
      ctx.font = style.font;
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, pxRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(`${ring.nm}nm`, origin.x + pxRadius + 4, origin.y - 4);
    }

    // Crosshairs through origin
    ctx.strokeStyle = colors.defaultRing;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, origin.y);
    ctx.lineTo(this.canvas.width, origin.y);
    ctx.moveTo(origin.x, 0);
    ctx.lineTo(origin.x, this.canvas.height);
    ctx.stroke();
    ctx.restore();
  };

  RadarRenderSystem.prototype.drawAirportProcedures = function (
    airportEntity,
    entities,
    colors
  ) {
    const procs = airportEntity?.traits?.procedures;
    if (!procs) return;
    const ctx = this.ctx;
    const aptPos = this.worldToScreen(airportEntity.x, airportEntity.y);

    const drawGroup = (mapObj, color, kind) => {
      if (!mapObj || typeof mapObj !== "object") return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([4, 4]);
      ctx.font = "10px monospace";

      for (const [procName, fixNames] of Object.entries(mapObj)) {
        const wps = FlightStrip.SIM.resolveProcedureWaypoints(
          entities,
          kind,
          procName
        );
        if (wps.length === 0) continue;

        ctx.beginPath();
        if (kind === "SID") {
          ctx.moveTo(aptPos.x, aptPos.y);
          for (const wp of wps) {
            const pt = this.worldToScreen(wp.x, wp.y);
            ctx.lineTo(pt.x, pt.y);
          }
        } else {
          for (let i = 0; i < wps.length; i++) {
            const pt = this.worldToScreen(wps[i].x, wps[i].y);
            if (i === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
        }
        ctx.stroke();

        const labelPt = this.worldToScreen(wps[0].x, wps[0].y);
        ctx.fillText(procName, labelPt.x + 6, labelPt.y - 6);
      }
      ctx.restore();
    };

    if (this.showSids) {
      drawGroup(procs.sids, colors.routeDep, "SID");
    }
    if (this.showStars) {
      drawGroup(procs.stars, colors.routeArr, "STAR");
    }
  };

  RadarRenderSystem.prototype.drawAirport = function (entity, colors) {
    const ctx = this.ctx;
    const pos = this.worldToScreen(entity.x, entity.y);
    const code = entity.traits?.code || entity.id;
    const isSelected = entity.id === this.selectedAirportId;

    ctx.save();
    ctx.strokeStyle = isSelected ? colors.selected : colors.airport;
    ctx.fillStyle = isSelected ? colors.selected : colors.airport;
    ctx.lineWidth = isSelected ? 2 : 1.5;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 5, 0, Math.PI * 2);
    ctx.stroke();

    if (this.showAirportIds) {
      ctx.font = "bold 12px monospace";
      ctx.fillText(code, pos.x + 10, pos.y + 16);
    }
    ctx.restore();
  };

  RadarRenderSystem.prototype.drawIlsFeather = function (
    ctx,
    startX,
    direction,
    colors
  ) {
    const featherLenPx = (10 * NM_TO_METERS) / this.metersPerPixel;
    const endX = startX + direction * featherLenPx;

    ctx.save();
    ctx.strokeStyle = colors.ilsStroke;
    ctx.fillStyle = colors.ilsFill;
    ctx.lineWidth = 1;

    if (colors.ilsStyle === "feather") {
      const halfSpreadPx = Math.max(4, featherLenPx * 0.045);
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(endX, -halfSpreadPx);
      ctx.lineTo(endX, halfSpreadPx);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(endX, 0);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      // Default "notched" style: centerline with regular 1 nm perpendicular notches
      ctx.beginPath();
      ctx.moveTo(startX, 0);
      ctx.lineTo(endX, 0);
      ctx.stroke();

      const stepPx = NM_TO_METERS / this.metersPerPixel;
      const notchHalfPx = 4;
      ctx.beginPath();
      for (let nm = 1; nm <= 10; nm++) {
        const nx = startX + direction * nm * stepPx;
        const half = nm % 5 === 0 ? notchHalfPx * 1.6 : notchHalfPx;
        ctx.moveTo(nx, -half);
        ctx.lineTo(nx, half);
      }
      ctx.stroke();
    }

    ctx.restore();
  };

  RadarRenderSystem.prototype.drawRunway = function (
    entity,
    colors,
    airportEntity
  ) {
    const ctx = this.ctx;
    const pos = this.worldToScreen(entity.x, entity.y);
    const lengthM = entity.traits?.length || 2560;
    const widthM = entity.traits?.width || 45;
    const protectedM = entity.traits?.protectedArea || 0;

    const lengthPx = Math.max(8, lengthM / this.metersPerPixel);
    const widthPx = Math.max(3, widthM / this.metersPerPixel);
    const protPx = protectedM / this.metersPerPixel;

    const primaryId = String(entity.traits?.rwyId || "");
    const rwyCfg = airportEntity?.traits?.runwayConfig?.find(
      (r) => r.rwyId === primaryId
    );
    const oppId = rwyCfg?.oppositeId || "";
    const primaryState = rwyCfg?.ends?.[primaryId] ?? "both";
    const oppState = oppId ? rwyCfg?.ends?.[oppId] ?? "off" : "off";

    const ilsToggleOn =
      this.navaidVisibility[ENTITY_TYPE.NAVAID.ILS] !== false &&
      this.navaidVisibility[ENTITY_TYPE.NAVAID.ILS_LOC] !== false;

    const showPrimaryIls =
      ilsToggleOn &&
      (primaryState === "both" || primaryState === "arr") &&
      Boolean(entity.traits?.approach?.ils);
    const showOppIls =
      ilsToggleOn &&
      (oppState === "both" || oppState === "arr") &&
      Boolean(entity.traits?.oppositeApproach?.ils);

    // Heading 0 = North (-Y on canvas), clockwise positive
    const rad = ((entity.hdg - 90) * Math.PI) / 180;

    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rad);

    // ILS markings extending from active arrival threshold
    if (showPrimaryIls) {
      this.drawIlsFeather(ctx, -lengthPx / 2, -1, colors);
    }
    if (showOppIls) {
      this.drawIlsFeather(ctx, lengthPx / 2, 1, colors);
    }

    // Protected area
    if (protPx > 0) {
      ctx.strokeStyle = colors.protectedArea;
      ctx.lineWidth = 1;
      ctx.strokeRect(
        -lengthPx / 2 - protPx,
        -widthPx / 2 - protPx,
        lengthPx + protPx * 2,
        widthPx + protPx * 2
      );
    }

    // Runway surface
    ctx.fillStyle = colors.runway;
    ctx.fillRect(-lengthPx / 2, -widthPx / 2, lengthPx, widthPx);

    ctx.restore();

    if (this.showRwyLabels) {
      ctx.save();
      ctx.fillStyle = colors.runway;
      ctx.font = "bold 11px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const drawThresholdLabel = (label, offsetAlongRwyPx) => {
        const lx = pos.x + Math.cos(rad) * offsetAlongRwyPx;
        const ly = pos.y + Math.sin(rad) * offsetAlongRwyPx;
        ctx.fillText(label, lx, ly);
      };

      if (primaryState !== "off" && primaryId) {
        drawThresholdLabel(primaryId, -lengthPx / 2 - 14);
      }
      if (oppState !== "off" && oppId) {
        drawThresholdLabel(oppId, lengthPx / 2 + 14);
      }
      ctx.restore();
    }
  };

  RadarRenderSystem.prototype.drawFix = function (entity, colors) {
    const ctx = this.ctx;
    const pos = this.worldToScreen(entity.x, entity.y);
    const label = entity.traits?.label || entity.id;
    const r = 5;

    ctx.save();
    ctx.strokeStyle = colors.fix;
    ctx.fillStyle = colors.fix;
    ctx.lineWidth = 1.5;

    // Triangle symbol for navaid fix
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y - r);
    ctx.lineTo(pos.x + r, pos.y + r);
    ctx.lineTo(pos.x - r, pos.y + r);
    ctx.closePath();
    ctx.stroke();

    ctx.font = "11px monospace";
    ctx.fillText(label, pos.x + 8, pos.y + 4);
    ctx.restore();
  };

  RadarRenderSystem.prototype.drawAircraft = function (entity, colors) {
    const ctx = this.ctx;
    const pos = this.worldToScreen(entity.x, entity.y);
    const isSelected = entity.id === this.selectedEntityId;
    const isEmergency =
      entity.traits?.squawk === "7700" || entity.traits?.emergency === true;
    const isHanded = entity.traits?.handed !== false;
    const color = isEmergency
      ? isSelected
        ? colors.emergBright
        : colors.emergDim
      : !isHanded
      ? isSelected
        ? colors.unhandedBright
        : colors.unhandedDim
      : isSelected
      ? colors.selected
      : colors.aircraft;
    const baseAlpha = isEmergency ? 1 : isSelected ? 1 : 0.65;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.globalAlpha = baseAlpha;

    // Blip history trail
    if (this.showHistory) {
      const history = this._blipHistory.get(entity.id) || [];
      const total = history.length;
      for (let i = 0; i < total; i++) {
        const pt = this.worldToScreen(history[i].x, history[i].y);
        ctx.globalAlpha =
          baseAlpha * (0.15 + 0.55 * ((i + 1) / Math.max(1, total)));
        ctx.beginPath();
        ctx.arc(
          pt.x,
          pt.y,
          RADAR_CONFIG.HISTORY_DOT_RADIUS_PX,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.globalAlpha = baseAlpha;
    }

    ctx.lineWidth = isSelected ? 2 : 1.5;

    // Target blip
    ctx.strokeRect(pos.x - 4, pos.y - 4, 8, 8);

    // Track (heading leader line)
    if (this.showTrack) {
      const rad = (entity.hdg * Math.PI) / 180;
      const leaderPx = RADAR_CONFIG.TRACK_LEADER_PX;
      const lx = pos.x + Math.sin(rad) * leaderPx;
      const ly = pos.y - Math.cos(rad) * leaderPx;

      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(lx, ly);
      ctx.stroke();
    }

    // Data block:
    // [callsign] [acType]
    // [alt (incl. ↑/↓ + commanded alt if applicable)] [spd in tens of kt]
    const callsign = entity.traits?.callsign || String(entity.id);
    const acType = entity.traits?.acType || "";
    const line1 = acType ? `${callsign} ${acType}` : callsign;

    const altFl = Math.round(entity.z / 100)
      .toString()
      .padStart(3, "0");
    const targetAlt = entity.traits?.targetAlt;
    let altText = altFl;
    if (
      Number.isFinite(targetAlt) &&
      Math.round(targetAlt) !== Math.round(entity.z)
    ) {
      const arrow = targetAlt > entity.z ? "↑" : "↓";
      const cmdFl = Math.round(targetAlt / 100)
        .toString()
        .padStart(3, "0");
      altText = `${altFl} ${arrow} ${cmdFl}`;
    }

    const spdTens = Math.round(
      ((entity.traits?.gsKts ?? entity.traits?.speedKts) || 0) / 10
    )
      .toString()
      .padStart(2, "0");

    ctx.font = "bold 11px monospace";
    ctx.fillText(line1, pos.x + 10, pos.y - 10);
    ctx.font = "11px monospace";
    ctx.fillText(`${altText} ${spdTens}`, pos.x + 10, pos.y + 4);
    ctx.restore();
  };

  RadarRenderSystem.prototype.pickAircraftAtScreenPos = function (sx, sy, maxDistPx) {
    const threshold = Number.isFinite(maxDistPx) ? maxDistPx : 18;
    let bestId = null;
    let bestDist = threshold;

    for (const blip of this._blipSnapshots.values()) {
      const pos = this.worldToScreen(blip.x, blip.y);
      const dist = Math.hypot(pos.x - sx, pos.y - sy);
      if (dist <= bestDist) {
        bestDist = dist;
        bestId = blip.id;
      }
    }

    return bestId;
  };

  RadarRenderSystem.prototype.pickAirportAtScreenPos = function (
    sx,
    sy,
    entities,
    maxDistPx
  ) {
    const threshold = Number.isFinite(maxDistPx) ? maxDistPx : 18;
    const list = Array.isArray(entities) ? entities : [];
    let bestId = null;
    let bestDist = threshold;

    for (const entity of list) {
      if (entity.type !== ENTITY_TYPE.AIRPORT.MARKER) continue;
      const pos = this.worldToScreen(entity.x, entity.y);
      const dist = Math.hypot(pos.x - sx, pos.y - sy);
      if (dist <= bestDist) {
        bestDist = dist;
        bestId = entity.id;
      }
    }

    return bestId;
  };

  RadarRenderSystem.prototype.drawRouting = function (blip, colors) {
    const routing = blip.traits?.routing;
    if (!routing) return;

    const waypoints = Array.isArray(routing.waypoints) ? routing.waypoints : [];
    if (waypoints.length === 0 && !routing.hold) return;

    const ctx = this.ctx;
    const isDep = String(blip.traits?.opType || "ARR").toUpperCase() === "DEP";
    const routeColor = isDep ? colors.routeDep : colors.routeArr;
    const start = this.worldToScreen(blip.x, blip.y);

    ctx.save();
    ctx.strokeStyle = routeColor;
    ctx.fillStyle = routeColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);

    if (waypoints.length > 0) {
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      for (const wp of waypoints) {
        const pt = this.worldToScreen(wp.x, wp.y);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();

      ctx.setLineDash([]);
      for (const wp of waypoints) {
        const pt = this.worldToScreen(wp.x, wp.y);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Placeholder holding pattern indicator at hold fix
    if (routing.hold && waypoints.length > 0) {
      const holdPt = this.worldToScreen(waypoints[0].x, waypoints[0].y);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.ellipse(holdPt.x + 12, holdPt.y, 16, 8, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  };
  FlightStrip.RADAR_CONFIG = RADAR_CONFIG;
  FlightStrip.RadarRenderSystem = RadarRenderSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
