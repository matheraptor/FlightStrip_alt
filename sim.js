(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const ENTITY_TYPE = root.ENTITY_TYPE;
  const Entity = root.Entity;

  /**
   * Hydrate a sector JSON object into an array of Entity instances.
   * @param {Object} sectorJson
   * @returns {Entity[]}
   */
  FlightStrip.SIM.loadSector = function (sectorJson) {
    if (!sectorJson || typeof sectorJson !== "object") {
      return [];
    }

    const entities = [];
    const mode = sectorJson.mode || "approach";
    const range =
      Number.isFinite(Number(sectorJson.range)) && Number(sectorJson.range) > 0
        ? Number(sectorJson.range)
        : 15;
    const transitionAltitude =
      Number.isFinite(Number(sectorJson.transitionAltitude)) &&
      Number(sectorJson.transitionAltitude) > 0
        ? Number(sectorJson.transitionAltitude)
        : 18000;
    const airports = Array.isArray(sectorJson.airports) ? sectorJson.airports : [];

    for (const airport of airports) {
      const rwys = Array.isArray(airport.rwys) ? airport.rwys : [];
      const fixes = Array.isArray(airport.fixes) ? airport.fixes : [];
      const rwyIds = rwys.map((r) => r.id);

      const runwayConfig = rwys.map((r) => {
        const primary = String(r.id);
        const opp = r.oppositeId
          ? String(r.oppositeId)
          : deriveOppositeRunwayId(primary);
        return {
          rwyId: primary,
          oppositeId: opp,
          ends: {
            [primary]: "both",
            [opp]: "off",
          },
        };
      });

      const defaultPositions = {
        delivery: "off",
        ground: "off",
        tower: "staff",
        approach: "shared",
        departure: "off",
        center: "staff",
      };
      let positionConfig = Object.assign({}, defaultPositions);
      if (Array.isArray(airport.positions)) {
        for (const k of Object.keys(positionConfig)) positionConfig[k] = "off";
        for (const posId of airport.positions) {
          if (posId in positionConfig) positionConfig[posId] = "staff";
        }
      } else if (airport.positions && typeof airport.positions === "object") {
        for (const [k, v] of Object.entries(airport.positions)) {
          if (["off", "staff", "shared"].includes(v)) {
            positionConfig[k] = v;
          }
        }
      }

      entities.push(
        new Entity({
          id: airport.id,
          type: ENTITY_TYPE.AIRPORT.MARKER,
          x: airport.x ?? 0,
          y: airport.y ?? 0,
          z: airport.z ?? 0,
          hdg: 0,
          traits: {
            code: airport.id,
            icao: airport.icao || airport.id,
            iata: airport.iata || "",
            name: airport.name || airport.id,
            metar: airport.metar || "METAR UNAVAILABLE",
            facilities: Array.isArray(airport.facilities)
              ? airport.facilities.slice()
              : ["terminal", "ga"],
            positions: Object.keys(positionConfig),
            positionConfig,
            procedures: structuredClone(airport.procedures || {}),
            mode,
            range,
            transitionAltitude,
            rwyIds,
            runwayConfig,
          },
        })
      );

      for (const rwy of rwys) {
        entities.push(
          new Entity({
            id: `${airport.id}_RWY_${rwy.id}`,
            type: ENTITY_TYPE.AIRPORT.RUNWAY,
            x: rwy.x ?? airport.x ?? 0,
            y: rwy.y ?? airport.y ?? 0,
            z: rwy.z ?? airport.z ?? 0,
            hdg: rwy.hdg ?? 0,
            traits: {
              airportId: airport.id,
              rwyId: rwy.id,
              length: rwy.length ?? 2560,
              width: rwy.width ?? 45,
              protectedArea: rwy.protectedArea ?? 60,
              displacedThreshold: rwy.displacedThreshold ?? 0,
              chevrons: rwy.chevrons ?? 0,
              holdArea: rwy.holdArea ?? 75,
              markings: rwy.markings ?? {},
              lighting: rwy.lighting ?? {},
              approach: rwy.approach ?? {},
            },
          })
        );
      }

      for (const fix of fixes) {
        entities.push(
          new Entity({
            id: fix.id,
            type: ENTITY_TYPE.NAVAID.FIX,
            x: fix.x ?? 0,
            y: fix.y ?? 0,
            z: fix.z ?? 0,
            hdg: 0,
            traits: {
              label: fix.id,
              airportId: airport.id,
            },
          })
        );
      }
    }

    return entities;
  };

  function deriveOppositeRunwayId(rwyId) {
    const m = /^(\d{1,2})([LCR]?)$/.exec(String(rwyId).trim().toUpperCase());
    if (!m) return `${rwyId}_OPP`;
    const num = Number(m[1]);
    const oppNum = ((num + 17) % 36) + 1;
    const suffixMap = { L: "R", R: "L", C: "C", "": "" };
    return String(oppNum).padStart(2, "0") + (suffixMap[m[2]] || "");
  }

  FlightStrip.SIM.rules = {
    controlHierarchy: { positions: [] },
    handoffRules: {},
    runwayRules: {
      allowOppositeEnds: false,
      allowRoleRefinementOnSingleRunway: false,
      applyConfigChangesToExistingStrips: false,
    },
  };

  FlightStrip.SIM.loadRules = function (rulesJson) {
    if (!rulesJson || typeof rulesJson !== "object") {
      return FlightStrip.SIM.rules;
    }
    FlightStrip.SIM.rules = structuredClone(rulesJson);
    return FlightStrip.SIM.rules;
  };

  FlightStrip.SIM.toggleRunwayEnd = function (airportEntity, endId) {
    const config = airportEntity?.traits?.runwayConfig;
    if (!Array.isArray(config)) return null;

    const targetId = String(endId);
    const rwy = config.find((r) => Object.prototype.hasOwnProperty.call(r.ends, targetId));
    if (!rwy) return null;

    const allowSingleRefinement = Boolean(
      FlightStrip.SIM.rules?.runwayRules?.allowRoleRefinementOnSingleRunway
    );
    const isSingleRunway = config.length === 1;

    if (rwy.ends[targetId] === "off") {
      for (const key of Object.keys(rwy.ends)) {
        rwy.ends[key] = key === targetId ? "both" : "off";
      }
    } else if (isSingleRunway && !allowSingleRefinement) {
      rwy.ends[targetId] = "both";
    } else {
      const cycle = { both: "arr", arr: "dep", dep: "both" };
      rwy.ends[targetId] = cycle[rwy.ends[targetId]] || "both";
    }

    return rwy.ends;
  };

  FlightStrip.SIM.toggleAirportPosition = function (airportEntity, posId) {
    const cfg = airportEntity?.traits?.positionConfig;
    if (!cfg || !(posId in cfg)) return null;
    const cycle = { off: "staff", staff: "shared", shared: "off" };
    cfg[posId] = cycle[cfg[posId]] || "off";
    return cfg[posId];
  };

  FlightStrip.SIM.resolveResponsiblePosition = function (airportEntity, role) {
    const cfg = airportEntity?.traits?.positionConfig || {};
    const isOn = (id) => cfg[id] && cfg[id] !== "off";

    const fallbackChains = {
      delivery: ["delivery", "ground", "tower", "center"],
      ground: ["ground", "tower", "center"],
      tower: ["tower", "center"],
      departure: ["departure", "approach", "center"],
      approach: ["approach", "center"],
      center: ["center"],
    };

    const chain = fallbackChains[role] || ["center"];
    for (const candidate of chain) {
      if (isOn(candidate)) {
        return { position: candidate, mode: cfg[candidate] };
      }
    }
    return { position: "center", mode: cfg.center || "staff" };
  };

  FlightStrip.SIM.selectRunwayForNewStrip = function (airportEntity, opType) {
    const config = airportEntity?.traits?.runwayConfig;
    if (!Array.isArray(config)) return null;
    const isDep = String(opType || "ARR").toUpperCase() === "DEP";
    const desiredRole = isDep ? "dep" : "arr";

    for (const rwy of config) {
      for (const [endId, state] of Object.entries(rwy.ends)) {
        if (state === "both" || state === desiredRole) {
          return endId;
        }
      }
    }
    return null;
  };

  const RESERVED_SQUAWKS = new Set(["1200", "7500", "7600", "7700"]);

  FlightStrip.SIM.isReservedSquawk = function (code) {
    return RESERVED_SQUAWKS.has(String(code || "").trim());
  };

  FlightStrip.SIM.isValidSquawk = function (code) {
    return /^[0-7]{4}$/.test(String(code || "").trim());
  };

  FlightStrip.SIM.assignIfrSquawk = function (entities) {
    const used = new Set(
      (Array.isArray(entities) ? entities : [])
        .map((e) => e.traits?.squawk)
        .filter(Boolean)
    );
    for (let attempt = 0; attempt < 200; attempt++) {
      let code = "";
      for (let i = 0; i < 4; i++) {
        code += String(Math.floor(Math.random() * 8));
      }
      if (!RESERVED_SQUAWKS.has(code) && !used.has(code)) {
        return code;
      }
    }
    return "2001";
  };

  FlightStrip.SIM.resolveProcedureWaypoints = function (
    entities,
    kind,
    procName
  ) {
    const list = Array.isArray(entities) ? entities : [];
    const airport = list.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
    const procs = airport?.traits?.procedures || {};
    const key = String(procName || "").toUpperCase();
    const bucket =
      kind === "SID"
        ? procs.sids
        : kind === "STAR"
        ? procs.stars
        : procs.approaches;

    const names =
      (bucket && bucket[key]) ||
      (kind === "SID" ? ["MERIT"] : kind === "STAR" ? ["FINAL", "TEST"] : ["FINAL", "TEST"]);

    return names
      .map((n) =>
        list.find(
          (e) =>
            (e.type === ENTITY_TYPE.NAVAID.FIX ||
              e.type === ENTITY_TYPE.AIRPORT.MARKER) &&
            (String(e.id).toUpperCase() === n.toUpperCase() ||
              String(e.traits?.label || "").toUpperCase() === n.toUpperCase() ||
              String(e.traits?.code || "").toUpperCase() === n.toUpperCase())
        )
      )
      .filter(Boolean)
      .map((e) => ({
        id: e.traits?.label || e.traits?.code || e.id,
        x: e.x,
        y: e.y,
      }));
  };

  FlightStrip.SIM.aircraftCatalog = { categories: {}, models: {} };

  FlightStrip.SIM.loadAircraftCatalog = function (catalogJson) {
    if (!catalogJson || typeof catalogJson !== "object") {
      return FlightStrip.SIM.aircraftCatalog;
    }
    FlightStrip.SIM.aircraftCatalog = {
      categories: structuredClone(catalogJson.categories || {}),
      models: structuredClone(catalogJson.models || {}),
    };
    return FlightStrip.SIM.aircraftCatalog;
  };

  FlightStrip.SIM.getAircraftModel = function (acType) {
    if (!acType) return null;
    const key = String(acType).trim().toUpperCase();
    return FlightStrip.SIM.aircraftCatalog.models[key] || null;
  };

  FlightStrip.SIM.getEntityTypeForModel = function (acType) {
    const model = FlightStrip.SIM.getAircraftModel(acType);
    if (!model) return ENTITY_TYPE.AIRCRAFT.GENERIC;
    const cat = FlightStrip.SIM.aircraftCatalog.categories[model.category];
    return cat && Number.isFinite(cat.entityType)
      ? cat.entityType
      : ENTITY_TYPE.AIRCRAFT.GENERIC;
  };

  /**
   * Compute weight-adjusted V-speeds and approach/min IAS for an aircraft model.
   */
  FlightStrip.SIM.computeVSpeeds = function (modelOrType, weightKg) {
    const model =
      typeof modelOrType === "string"
        ? FlightStrip.SIM.getAircraftModel(modelOrType)
        : modelOrType;
    if (!model || !model.speeds) return null;

    const mtow = model.weightsKg?.mtow || 1;
    const effectiveWeight = Number.isFinite(weightKg) ? weightKg : mtow;
    const ratio = Math.sqrt(Math.max(0.5, Math.min(1.15, effectiveWeight / mtow)));

    return {
      v1Kts: Math.round((model.speeds.v1Kts || 0) * ratio),
      vrKts: Math.round((model.speeds.vrKts || 0) * ratio),
      v2Kts: Math.round((model.speeds.v2Kts || 0) * ratio),
      approachIasKts: Math.round((model.speeds.approachIasKts || 0) * ratio),
      minIasKts: Math.round((model.speeds.minIasKts || 0) * ratio),
      maxIasKts: model.speeds.maxIasKts || 350,
    };
  };

  /**
   * Convert Indicated Airspeed (IAS) to True Airspeed (TAS) using ISA density ratio.
   */
  FlightStrip.SIM.iasToTasKts = function (iasKts, altitudeFt) {
    const alt = Math.max(0, Math.min(45000, Number(altitudeFt) || 0));
    const sigma = Math.pow(Math.max(0.15, 1 - 6.8755856e-6 * alt), 4.2561);
    return iasKts / Math.sqrt(sigma);
  };

  /**
   * Convert True Airspeed (TAS) + wind into Ground Speed (GS) in knots.
   */
  FlightStrip.SIM.tasToGsKts = function (tasKts, hdgDeg, windDirDeg, windSpeedKts) {
    const windSpd = Number(windSpeedKts) || 0;
    if (windSpd === 0) return tasKts;

    const acRad = ((Number(hdgDeg) || 0) * Math.PI) / 180;
    // Wind direction is FROM; vector TO is +180 deg
    const windToRad = (((Number(windDirDeg) || 0) + 180) * Math.PI) / 180;

    const vx = Math.sin(acRad) * tasKts + Math.sin(windToRad) * windSpd;
    const vy = Math.cos(acRad) * tasKts + Math.cos(windToRad) * windSpd;
    return Math.hypot(vx, vy);
  };

  FlightStrip.SIM.clampIasForModel = function (iasKts, modelOrType, weightKg) {
    const vs = FlightStrip.SIM.computeVSpeeds(modelOrType, weightKg);
    if (!vs) return Math.max(40, iasKts);
    return Math.min(vs.maxIasKts, Math.max(vs.minIasKts, iasKts));
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
