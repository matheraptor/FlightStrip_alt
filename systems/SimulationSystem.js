(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const ENTITY_TYPE = root.ENTITY_TYPE;
  const Entity = root.Entity;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  /**
   * SimulationSystem orchestrator: coordinates Weather, Physics, AircraftHandling,
   * PilotBehavior, and ATCLogic systems over the entity list.
   * @param {Entity[]} [initialEntities]
   * @param {Object} [options]
   */
  function SimulationSystem(initialEntities, options) {
    const opts = options || {};
    this.entities = Array.isArray(initialEntities) ? initialEntities.slice() : [];
    this.elapsedSeconds = 0;

    this.weather = new FlightStrip.WeatherSystem(
      opts.weather || {
        windDirDeg: Number.isFinite(opts.windDirDeg) ? opts.windDirDeg : 0,
        windSpeedKts: Number.isFinite(opts.windSpeedKts) ? opts.windSpeedKts : 0,
      }
    );
    this.physics = new FlightStrip.PhysicsSystem();
    this.handling = new FlightStrip.AircraftHandlingSystem();
    this.pilot = new FlightStrip.PilotBehaviorSystem();
    this.atc = new FlightStrip.ATCLogicSystem();
  }

  SimulationSystem.prototype.spawnTestAircraft = function (overrides) {
    const opts = overrides || {};
    const acType = opts.acType || "B738";
    const model = FlightStrip.SIM.getAircraftModel(acType);
    const entityType =
      opts.type ?? FlightStrip.SIM.getEntityTypeForModel(acType);

    const now = new Date(Date.now() + 10 * 60000);
    const defaultTime = `${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}`;

    const isDep = String(opts.opType || "ARR").toUpperCase() === "DEP";
    const defaultWeight = model
      ? isDep
        ? Math.round(model.weightsKg.mtow * 0.9)
        : model.weightsKg.mlw
      : 65000;
    const defaultFuel = model ? Math.round(model.fuelCapacityKg * 0.6) : 10000;

    const initialZ = opts.z ?? 4000;
    const rawIas = opts.iasKts ?? opts.speedKts ?? 210;
    const initialIas = FlightStrip.SIM.clampIasForModel(
      rawIas,
      acType,
      opts.weightKg ?? defaultWeight
    );
    const wind = this.weather.getWind();
    const initialTas = FlightStrip.SIM.iasToTasKts(initialIas, initialZ);
    const initialGs = FlightStrip.SIM.tasToGsKts(
      initialTas,
      opts.hdg ?? 250,
      wind.dirDeg,
      wind.speedKts
    );

    const aircraft = new Entity({
      id: opts.id || "AAL123",
      type: entityType,
      x: opts.x ?? 16000,
      y: opts.y ?? 4000,
      z: initialZ,
      hdg: opts.hdg ?? 250,
      traits: Object.assign(
        {
          callsign: opts.callsign || "AAL123",
          acType,
          wakeCategory: model?.wakeCategory || "M",
          opType: opts.opType || "ARR",
          phase: opts.phase || PHASE.FLYING,
          controller: opts.controller || (isDep ? "tower" : "approach"),
          plannedTime: opts.plannedTime || defaultTime,
          icao: opts.icao || "KJFK",
          sidStar: opts.sidStar !== undefined ? opts.sidStar : "MERIT2",
          filedFl: opts.filedFl ?? 360,
          plannedGate: opts.plannedGate || "B14",
          routing: opts.routing || null,
          weightKg: opts.weightKg ?? defaultWeight,
          fuelKg: opts.fuelKg ?? defaultFuel,
          iasKts: initialIas,
          targetIasKts: initialIas,
          tasKts: initialTas,
          gsKts: initialGs,
          speedKts: initialGs,
          targetHdg: opts.targetHdg ?? opts.hdg ?? 250,
          targetAlt: opts.targetAlt ?? initialZ,
          turnRateDegPerSec: 3,
          climbRateFpm: 1500,
          accelRateKtsPerSec: 5,
          turnDir: null,
        },
        opts.traits || {}
      ),
    });

    this.handling.syncSystems(aircraft);
    this.entities.push(aircraft);
    return aircraft;
  };

  SimulationSystem.prototype.getAircraft = function () {
    return this.entities.filter(
      (e) => e.type >= ENTITY_TYPE.AIRCRAFT.GENERIC && e.type < 800
    );
  };

  SimulationSystem.prototype.findAircraft = function (idOrCallsign) {
    const key = String(idOrCallsign).toUpperCase();
    return this.getAircraft().find(
      (e) =>
        String(e.id).toUpperCase() === key ||
        String(e.traits?.callsign || "").toUpperCase() === key
    );
  };

  SimulationSystem.prototype.getTransitionAltitude = function () {
    for (const e of this.entities) {
      if (
        (e.type === ENTITY_TYPE.AIRPORT.MARKER ||
          e.type === ENTITY_TYPE.META) &&
        Number.isFinite(e.traits?.transitionAltitude) &&
        e.traits.transitionAltitude > 0
      ) {
        return e.traits.transitionAltitude;
      }
    }
    return 18000;
  };

  SimulationSystem.prototype.findNavaidOrAirport = function (idOrLabel) {
    const key = String(idOrLabel || "").toUpperCase();
    return this.entities.find(
      (e) =>
        (e.type === ENTITY_TYPE.NAVAID.FIX ||
          e.type === ENTITY_TYPE.AIRPORT.MARKER) &&
        (String(e.id).toUpperCase() === key ||
          String(e.traits?.label || "").toUpperCase() === key ||
          String(e.traits?.code || "").toUpperCase() === key)
    );
  };

  SimulationSystem.prototype.step = function (dtSeconds) {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
    this.elapsedSeconds += dtSeconds;

    const airport = this.entities.find(
      (e) => e.type === ENTITY_TYPE.AIRPORT.MARKER
    );
    const airportElevFt = airport?.z ?? 0;

    for (const entity of this.entities) {
      if (entity.type < ENTITY_TYPE.AIRCRAFT.GENERIC || entity.type >= 800) {
        continue;
      }
      this.physics.stepAircraft(entity, dtSeconds, this.weather);
      this.handling.stepPhaseTransitions(entity, airportElevFt);
    }

    this.atc.step(this.entities, airport, this.weather, dtSeconds);
  };

  SimulationSystem.prototype.getScopeFeed = function () {
    return this.entities.map((e) => {
      if (e.type >= ENTITY_TYPE.AIRCRAFT.GENERIC && e.type < 800) {
        const gs = e.traits?.gsKts ?? e.traits?.speedKts ?? 0;
        return {
          id: e.id,
          type: e.type,
          x: e.x,
          y: e.y,
          z: e.z,
          hdg: e.hdg,
          traits: {
            callsign: e.traits?.callsign,
            acType: e.traits?.acType,
            opType: e.traits?.opType,
            phase: e.traits?.phase,
            targetAlt: e.traits?.targetAlt,
            routing: e.traits?.routing,
            gsKts: gs,
            speedKts: gs,
          },
        };
      }
      return e;
    });
  };

  SimulationSystem.prototype.exportSnapshot = function () {
    return JSON.stringify(
      this.entities.map((e) => e.toJSON()),
      null,
      2
    );
  };

  SimulationSystem.prototype.importSnapshot = function (jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!Array.isArray(parsed)) {
      throw new Error("Snapshot JSON must be an array of entities.");
    }
    this.entities = parsed.map((item) => Entity.fromJSON(item));
    return this.entities;
  };

  FlightStrip.SimulationSystem = SimulationSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
