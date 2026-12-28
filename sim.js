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

    const eventTimings = {
      BOARDING_PAX_PER_MIN: 15,
      DEFAULT_FUEL_KG_PER_SEC: 20,
      CATERING_SEC_PER_PAX: 2.5,
      CREW_BRIEFING_BASE_SEC: 300,
      PUSHBACK_BASE_SEC: 150,
      ENGINE_START_SEC_PER_ENGINE: 40,
      TAXI_BASE_SEC: 180,
      TAKEOFF_BASE_SEC: 35,
      LANDING_BASE_SEC: 40,
      DEICING_BASE_SEC: 180,
      CARGO_KG_PER_SEC: 25,
      TUG_CHOCKS_SEC: 45,
      RWY_VACATE_BASE_SEC: 30,
    };
    FlightStrip.SIM.EVENT_TIMINGS = Object.freeze(eventTimings);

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
    const msa =
      Number.isFinite(Number(sectorJson.msa)) && Number(sectorJson.msa) >= 0
        ? Number(sectorJson.msa)
        : 2500;
    const timezone =
      typeof sectorJson.timezone === "string" && sectorJson.timezone.trim()
        ? sectorJson.timezone.trim()
        : "UTC+0";
    const destinations = Array.isArray(sectorJson.destinations)
      ? structuredClone(sectorJson.destinations)
      : [];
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
        approach: "active",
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
          if (["off", "staff", "shared", "active"].includes(v)) {
            positionConfig[k] = v;
          }
        }
      }
      if (!Object.values(positionConfig).includes("active")) {
        if (positionConfig.approach === "shared") positionConfig.approach = "active";
        else if (positionConfig.center === "shared") positionConfig.center = "active";
        else positionConfig.approach = "active";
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
            boardingScalar: Number.isFinite(Number(airport.boardingScalar))
              ? Number(airport.boardingScalar)
              : 1.0,
            cateringScalar: Number.isFinite(Number(airport.cateringScalar))
              ? Number(airport.cateringScalar)
              : 1.0,
            fuelRateKgPerSec: Number.isFinite(Number(airport.fuelRateKgPerSec))
              ? Number(airport.fuelRateKgPerSec)
              : 20,
            frequencies: structuredClone(
              airport.frequencies || {
                delivery: "121.65",
                ground: "121.90",
                tower: "118.10",
                approach: "119.10",
                departure: "124.30",
                center: "132.45",
              }
            ),
            positions: Object.keys(positionConfig),
            positionConfig,
            procedures: structuredClone(airport.procedures || {}),
            mode,
            range,
            transitionAltitude,
            msa,
            timezone,
            destinations,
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

    if (Array.isArray(sectorJson.operators)) {
      FlightStrip.SIM.loadOperators(sectorJson);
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

  const POSITION_SUFFIX = {
    delivery: "DEL",
    ground: "GND",
    tower: "TWR",
    approach: "APP",
    departure: "DEP",
    center: "CTR",
  };

  FlightStrip.SIM.formatPositionTag = function (airportEntity, posId) {
    const icao =
      airportEntity?.traits?.icao || airportEntity?.id || "SDJS";
    const key = String(posId || "center").toLowerCase();
    const suffix = POSITION_SUFFIX[key] || key.toUpperCase();
    return `${icao}_${suffix}`;
  };

  FlightStrip.SIM.toggleAirportPosition = function (airportEntity, posId) {
    const cfg = airportEntity?.traits?.positionConfig;
    if (!cfg || !(posId in cfg)) return null;

    // Cycle: off -> staff -> shared -> active -> off
    const cur = cfg[posId];
    if (cur === "off") {
      cfg[posId] = "staff";
    } else if (cur === "staff") {
      cfg[posId] = "shared";
    } else if (cur === "shared") {
      // Promoting a position to ACTIVE demotes any previous ACTIVE to SHARED
      for (const [k, v] of Object.entries(cfg)) {
        if (k !== posId && v === "active") {
          cfg[k] = "shared";
        }
      }
      cfg[posId] = "active";
    } else {
      cfg[posId] = "off";
    }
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
      (kind === "SID" ? ["MERIT"] : kind === "STAR" ? ["FINAL", "SDJS"] : ["FINAL", "SDJS"]);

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

  FlightStrip.SIM.resolveViaTarget = function (entities, name) {
    const list = Array.isArray(entities) ? entities : [];
    const key = String(name || "").trim().toUpperCase();
    const airport = list.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
    const procs = airport?.traits?.procedures || {};

    if (procs.sids && procs.sids[key]) {
      return {
        kind: "SID",
        name: key,
        waypoints: FlightStrip.SIM.resolveProcedureWaypoints(list, "SID", key),
      };
    }
    if (procs.stars && procs.stars[key]) {
      return {
        kind: "STAR",
        name: key,
        waypoints: FlightStrip.SIM.resolveProcedureWaypoints(list, "STAR", key),
      };
    }
    if (procs.approaches && procs.approaches[key]) {
      return {
        kind: "APPROACH",
        name: key,
        waypoints: FlightStrip.SIM.resolveProcedureWaypoints(
          list,
          "APPROACH",
          key
        ),
      };
    }

    const fix = list.find(
      (e) =>
        (e.type === ENTITY_TYPE.NAVAID.FIX ||
          e.type === ENTITY_TYPE.AIRPORT.MARKER) &&
        (String(e.id).toUpperCase() === key ||
          String(e.traits?.label || "").toUpperCase() === key ||
          String(e.traits?.code || "").toUpperCase() === key)
    );
    if (fix) {
      const wpId = fix.traits?.label || fix.traits?.code || fix.id;
      return {
        kind: "FIX",
        name: wpId,
        waypoints: [{ id: wpId, x: fix.x, y: fix.y }],
      };
    }
    return null;
  };

  FlightStrip.SIM.parseTimezoneOffsetHours = function (tzStr) {
    const raw = String(tzStr || "UTC+0").trim().toUpperCase();
    if (raw === "UTC" || raw === "Z") return 0;
    const m = /^UTC\s*([+-])\s*(\d+(?:\.\d+)?)$/.exec(raw);
    if (!m) return 0;
    const sign = m[1] === "-" ? -1 : 1;
    return sign * Number(m[2]);
  };

  FlightStrip.SIM.resolveAirportName = function (entities, icaoOrId) {
    const key = String(icaoOrId || "").trim().toUpperCase();
    const list = Array.isArray(entities) ? entities : [];
    const apt = list.find(
      (e) =>
        e.type === ENTITY_TYPE.AIRPORT.MARKER &&
        (String(e.id).toUpperCase() === key ||
          String(e.traits?.icao || "").toUpperCase() === key ||
          String(e.traits?.code || "").toUpperCase() === key)
    );
    return apt?.traits?.name || icaoOrId;
  };

  FlightStrip.SIM.computeMedianDelayMinutes = function (delaysMin) {
    const valid = (Array.isArray(delaysMin) ? delaysMin : [])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n >= 0)
      .sort((a, b) => a - b);
    if (valid.length === 0) return 0;
    const mid = Math.floor(valid.length / 2);
    return valid.length % 2 === 1
      ? valid[mid]
      : (valid[mid - 1] + valid[mid]) / 2;
  };

  FlightStrip.SIM.computeEventDurations = function (
    entity,
    airportEntity,
    weather,
    sectorMedianDelayMin,
    airportMedianDelayMin
  ) {
    const T = FlightStrip.SIM.EVENT_TIMINGS || {
      BOARDING_PAX_PER_MIN: 15,
      DEFAULT_FUEL_KG_PER_SEC: 20,
      CATERING_SEC_PER_PAX: 2.5,
      CREW_BRIEFING_BASE_SEC: 300,
      PUSHBACK_BASE_SEC: 150,
      ENGINE_START_SEC_PER_ENGINE: 40,
      TAXI_BASE_SEC: 180,
      TAKEOFF_BASE_SEC: 35,
      LANDING_BASE_SEC: 40,
      DEICING_BASE_SEC: 180,
      CARGO_KG_PER_SEC: 25,
      TUG_CHOCKS_SEC: 45,
      RWY_VACATE_BASE_SEC: 30,
    };
    const t = entity?.traits || {};
    const model = FlightStrip.SIM.getAircraftModel(t.acType);
    const pax = Number.isFinite(t.pax) ? t.pax : model ? Math.round(model.maxPax * 0.8) : 120;
    const fuelTargetKg = model ? Math.round(model.fuelCapacityKg * 0.75) : 14000;
    const fuelToAddKg = Math.max(0, fuelTargetKg - (t.fuelKg || 0));

    const boardingScalar = airportEntity?.traits?.boardingScalar ?? 1.0;
    const cateringScalar = airportEntity?.traits?.cateringScalar ?? 1.0;
    const fuelRate = airportEntity?.traits?.fuelRateKgPerSec ?? T.DEFAULT_FUEL_KG_PER_SEC;

    const boardingSec = Math.max(
      10,
      (pax / T.BOARDING_PAX_PER_MIN) * 60 * boardingScalar
    );
    const fuellingSec = Math.max(10, fuelToAddKg / Math.max(1, fuelRate));
    const cateringSec = Math.max(10, pax * T.CATERING_SEC_PER_PAX * cateringScalar);

    // Crew briefing: base * weather gravity scalar (>= 1.0) * max(airport, sector) median delay scalar (>= 1.0)
    let weatherScalar = 1.0;
    if (weather) {
      const sev = weather.getSeverity();
      if (sev === "MVMC") weatherScalar += 0.25;
      else if (sev === "IMC") weatherScalar += 0.6;
    }
    const effectiveDelayMin = Math.max(
      Number(airportMedianDelayMin) || 0,
      Number(sectorMedianDelayMin) || 0
    );
    const trafficScalar = 1.0 + Math.min(1.5, effectiveDelayMin / 30);
    const crewBriefingSec =
      T.CREW_BRIEFING_BASE_SEC * weatherScalar * trafficScalar;

    const wakeScalars = { L: 0.7, M: 1.0, H: 1.35, J: 1.5 };
    const wakeScalar = wakeScalars[model?.wakeCategory || t.wakeCategory || "M"] || 1.0;
    const pushbackSec = T.PUSHBACK_BASE_SEC * wakeScalar;

    const engines = model?.engines || 2;
    const engineStartSec = T.ENGINE_START_SEC_PER_ENGINE * engines;

    const routeComplexity = Math.max(1, (t.taxiPlan?.taxiways?.length || 2) / 2);
    const taxiSec = T.TAXI_BASE_SEC * routeComplexity;

    const weightRatio =
      model?.weightsKg?.mtow && Number.isFinite(t.weightKg)
        ? Math.max(0.65, Math.min(1.1, t.weightKg / model.weightsKg.mtow))
        : 0.9;
    const takeoffSec = T.TAKEOFF_BASE_SEC * weightRatio;
    const landingSec = T.LANDING_BASE_SEC * weightRatio;

    const deicingNeeded =
      weather && Number.isFinite(weather.oatC) && weather.oatC <= 2 && weather.precipitation;
    const deicingSec = deicingNeeded ? T.DEICING_BASE_SEC * wakeScalar : 0;

    const cargoKg = Number.isFinite(t.cargoKg) ? t.cargoKg : pax * 20;
    const cargoSec = Math.max(10, cargoKg / T.CARGO_KG_PER_SEC);
    const tugChocksSec = T.TUG_CHOCKS_SEC;
    const brakingScalar = weather?.isPoorWeather() ? 1.3 : 1.0;
    const rwyVacateSec = T.RWY_VACATE_BASE_SEC * weightRatio * brakingScalar;

    return {
      boardingSec,
      fuellingSec,
      cateringSec,
      crewBriefingSec,
      pushbackSec,
      engineStartSec,
      taxiSec,
      takeoffSec,
      landingSec,
      deicingSec,
      cargoSec,
      tugChocksSec,
      rwyVacateSec,
    };
  };

  FlightStrip.SIM.operatorsCatalog = new Map();

  FlightStrip.SIM.loadOperators = function (operatorsJson) {
    FlightStrip.SIM.operatorsCatalog.clear();
    const list = Array.isArray(operatorsJson?.operators)
      ? operatorsJson.operators
      : [];
    for (const op of list) {
      if (op && op.id) {
        FlightStrip.SIM.operatorsCatalog.set(op.id, structuredClone(op));
      }
    }
    return FlightStrip.SIM.operatorsCatalog;
  };

  FlightStrip.SIM.getOperator = function (id) {
    return FlightStrip.SIM.operatorsCatalog.get(id) || null;
  };

  FlightStrip.SIM.getSectorDestinations = function (entities) {
    const list = Array.isArray(entities) ? entities : [];
    const apt = list.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
    return apt?.traits?.destinations || [];
  };

  FlightStrip.SIM.isRoutedTowardDestination = function (entity, destObj, toleranceDeg) {
    if (!entity || !destObj || !Number.isFinite(destObj.bearingDeg)) return false;
    const tol = Number.isFinite(toleranceDeg) ? toleranceDeg : 45;
    const diff = Math.abs(((entity.hdg - destObj.bearingDeg + 540) % 360) - 180);
    return diff <= tol;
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
