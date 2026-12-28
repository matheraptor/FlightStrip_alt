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
    this.simClockMs = Number.isFinite(opts.startTimeMs)
      ? opts.startTimeMs
      : Date.now();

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
    this.operators = new FlightStrip.OperatorSystem();
    this.events = new FlightStrip.EventSystem();
    this.events.setClockProvider(() => this.simClockMs);

    // Ensure AAL123 has filed its flight plan before the 12s clearance request if still parked
    this.events.on("need_ifr_clearance", (payload) => {
      const ac = payload?.entityId ? this.findAircraft(payload.entityId) : null;
      const apt = this.entities.find(
        (e) => e.type === ENTITY_TYPE.AIRPORT.MARKER
      );
      if (ac) {
        if (ac.traits?.turnaround && !ac.traits.turnaround.flightPlanFiled) {
          ac.traits.turnaround.flightPlanFiled = true;
          ac.traits.flightPlan = ac.traits.flightPlan || {
            destinationIcao: ac.traits.icao || "TEST",
            plannedCruiseFl: ac.traits.filedFl ?? 350,
            sid: ac.traits.sidStar || null,
          };
        }
        this.operators.triggerClearanceRequest(ac, apt, this.events);
      }
    });

    this.events.on("ifr_clearance_requested", ({ entity, message }) => {
      if (entity) {
        this.recordPilotMessage(
          entity,
          message,
          FlightStrip.MESSAGE_GRAVITY.GREEN,
          FlightStrip.MESSAGE_URGENCY.LOW
        );
      }
    });

    this.events.on("radio_message", (payload) => {
      if (!payload || !payload.message) return;
      if (
        (payload.sender === "recipient" || payload.sender === "pilot") &&
        payload.entity
      ) {
        this.recordPilotMessage(
          payload.entity,
          payload.message,
          payload.gravity || payload.tone || FlightStrip.MESSAGE_GRAVITY.GREEN,
          payload.urgency || FlightStrip.MESSAGE_URGENCY.NORMAL
        );
      }
    });

    this.events.on("radio_check", (payload) => {
      const p = payload || {};
      const sender = p.sender || "player"; // "player" or "recipient"
      const tone = p.tone || (sender === "player" ? "player" : "normal");
      const apt = this.entities.find(
        (e) => e.type === ENTITY_TYPE.AIRPORT.MARKER
      );
      const aptName = apt?.traits?.name || apt?.id || "Jersy";
      const posName = p.positionName || `${aptName} approach`;
      const ac = p.entityId ? this.findAircraft(p.entityId) : this.getAircraft()[0];
      const cs = ac?.traits?.callsign || p.callsign || "AAL123";
      const spokenCs =
        typeof FlightStrip.verbalizeCallsign === "function"
          ? FlightStrip.verbalizeCallsign(cs)
          : cs;

      const opposite = sender === "player" ? spokenCs : posName;
      const rawMsg = `${opposite}, radio check.`;
      const message =
        sender === "recipient" && ac
          ? `[${cs}] ${rawMsg}`
          : rawMsg;
      if (sender === "recipient" && ac) {
        this.recordPilotMessage(ac, message, tone);
      }
      this.events.emit("radio_message", {
        message,
        tone,
        gravity:
          tone === "distressed"
            ? FlightStrip.MESSAGE_GRAVITY.RED
            : tone === "noisy"
            ? FlightStrip.MESSAGE_GRAVITY.YELLOW
            : FlightStrip.MESSAGE_GRAVITY.GREEN,
        sender,
        entity: ac,
      });
    });

    // Environmental signals sensed by crew -> cascading PIREP radio message event
    const handleCrewPirep = (signalType, payload) => {
      const ac = payload?.entityId
        ? this.findAircraft(payload.entityId)
        : this.getAircraft()[0];
      if (!ac) return;
      const cs = ac.traits?.callsign || String(ac.id);
      const spokenCs =
        typeof FlightStrip.verbalizeCallsign === "function"
          ? FlightStrip.verbalizeCallsign(cs)
          : cs;
      const desc =
        signalType === "birds_spotted"
          ? "birds spotted near runway"
          : "moderate turbulence reported";
      this.events.dispatchEvent({
        type: "crew_pirep",
        entityId: ac.id,
        durationSec: 1.5,
        onComplete: () => {
          const msg = `[${cs}] ${spokenCs}, PIREP: ${desc}.`;
          this.recordPilotMessage(ac, msg, "yellow");
          this.events.emit("radio_message", {
            message: msg,
            gravity: FlightStrip.MESSAGE_GRAVITY.YELLOW,
            urgency: FlightStrip.MESSAGE_URGENCY.HIGH,
            sender: "recipient",
            entity: ac,
          });
        },
      });
    };

    this.events.onSignal("birds_spotted", (p) => handleCrewPirep("birds_spotted", p));
    this.events.onSignal("weather_turbulence", (p) =>
      handleCrewPirep("weather_turbulence", p)
    );
  }

  SimulationSystem.prototype.recordPilotMessage = function (
    entityOrId,
    text,
    gravityOrTone,
    urgency
  ) {
    const ac =
      typeof entityOrId === "object"
        ? entityOrId
        : this.findAircraft(entityOrId);
    if (!ac || !text) return;
    const gravityMap = {
      normal: FlightStrip.MESSAGE_GRAVITY.GREEN,
      noisy: FlightStrip.MESSAGE_GRAVITY.YELLOW,
      distressed: FlightStrip.MESSAGE_GRAVITY.RED,
    };
    const gravity = gravityMap[gravityOrTone] || gravityOrTone || FlightStrip.MESSAGE_GRAVITY.GREEN;
    ac.traits.lastPilotMessage = {
      text,
      gravity,
      tone:
        gravity === "red"
          ? "distressed"
          : gravity === "yellow"
          ? "noisy"
          : "normal",
      urgency: urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
    };
  };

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
    const defaultFuel = model ? Math.round(model.fuelCapacityKg * 0.6) : 10000;
    const defaultPax = model ? Math.round(model.maxPax * 0.8) : 120;
    const defaultCrew = model && model.maxPax <= 10 ? 1 : 5;
    const pax = opts.pax ?? defaultPax;
    const crew = opts.crew ?? defaultCrew;
    const fuelKg = opts.fuelKg ?? defaultFuel;
    const computedWeight = model
      ? Math.min(
          model.weightsKg.mtow,
          model.weightsKg.empty + pax * 85 + crew * 85 + fuelKg
        )
      : 65000;
    const defaultWeight = opts.weightKg ?? Math.round(computedWeight);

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
          operatorType: opts.operatorType || "airline",
          operatorId: opts.operatorId || String(opts.callsign || "AAL123").slice(0, 3),
          flightRules: opts.flightRules || "IFR",
          squawk:
            opts.squawk ||
            ((opts.flightRules || "IFR") === "VFR"
              ? "1200"
              : FlightStrip.SIM.assignIfrSquawk(this.entities)),
          emergency: Boolean(opts.emergency) || opts.squawk === "7700",
          phase: opts.phase || PHASE.FLYING,
          flightSubPhase: opts.flightSubPhase || null,
          handed:
            opts.handed !== undefined
              ? Boolean(opts.handed)
              : (opts.controller || (isDep ? "tower" : "approach")) === "approach",
          controller: opts.controller || (isDep ? "tower" : "approach"),
          plannedTime: opts.plannedTime || defaultTime,
          plannedBlockOutMs:
            opts.plannedBlockOutMs ?? Date.now() + 12 * 60000,
          icao: opts.icao || "KJFK",
          sidStar: opts.sidStar !== undefined ? opts.sidStar : "MERIT2",
          filedFl: opts.filedFl ?? 360,
          plannedGate: opts.plannedGate || "B14",
          standId: opts.standId || opts.plannedGate || "B14",
          flightPlan: opts.flightPlan || null,
          pendingReadback: opts.pendingReadback || null,
          routing: opts.routing || null,
          pax,
          crew,
          souls: pax + crew,
          weightKg: defaultWeight,
          fuelKg,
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

  SimulationSystem.prototype.getMsa = function () {
    for (const e of this.entities) {
      if (
        (e.type === ENTITY_TYPE.AIRPORT.MARKER ||
          e.type === ENTITY_TYPE.META) &&
        Number.isFinite(e.traits?.msa) &&
        e.traits.msa >= 0
      ) {
        return e.traits.msa;
      }
    }
    return 2500;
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

  SimulationSystem.prototype.getTimezone = function () {
    for (const e of this.entities) {
      if (
        (e.type === ENTITY_TYPE.AIRPORT.MARKER ||
          e.type === ENTITY_TYPE.META) &&
        typeof e.traits?.timezone === "string"
      ) {
        return e.traits.timezone;
      }
    }
    return "UTC+0";
  };

  SimulationSystem.prototype.formatClock = function (useLocal) {
    const tz = this.getTimezone();
    const offsetHours = useLocal
      ? FlightStrip.SIM.parseTimezoneOffsetHours(tz)
      : 0;
    const d = new Date(this.simClockMs + offsetHours * 3600000);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ss = String(d.getUTCSeconds()).padStart(2, "0");
    return {
      time: `${hh}:${mm}:${ss}`,
      label: useLocal ? tz : "UTC",
    };
  };

  SimulationSystem.prototype.step = function (dtSeconds) {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
    this.elapsedSeconds += dtSeconds;
    this.simClockMs += dtSeconds * 1000;

    const airport = this.entities.find(
      (e) => e.type === ENTITY_TYPE.AIRPORT.MARKER
    );
    const airportElevFt = airport?.z ?? 0;
    const acCount = this.getAircraft().length;

    this.events.step(dtSeconds);

    for (const entity of this.entities) {
      if (entity.type < ENTITY_TYPE.AIRCRAFT.GENERIC || entity.type >= 800) {
        continue;
      }
      if (
        entity.traits?.phase === PHASE.PARKED ||
        entity.traits?.phase === PHASE.READYING ||
        entity.traits?.phase === PHASE.READY
      ) {
        this.operators.stepParkedTurnaround(
          entity,
          airport,
          this.weather,
          dtSeconds,
          acCount,
          this.events
        );
      }
      this.physics.stepAircraft(entity, dtSeconds, this.weather);
      this.handling.stepPhaseTransitions(entity, airportElevFt);
    }

    this.atc.step(this.entities, airport, this.weather, dtSeconds, this.events);
  };

  SimulationSystem.prototype.getScopeFeed = function () {
    const feed = [];
    for (const e of this.entities) {
      if (e.type >= ENTITY_TYPE.AIRCRAFT.GENERIC && e.type < 800) {
        const phase = e.traits?.phase;
        if (phase !== PHASE.FLYING && phase !== PHASE.INBOUND) {
          continue;
        }
        const gs = e.traits?.gsKts ?? e.traits?.speedKts ?? 0;
        feed.push({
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
            phase,
            flightSubPhase: e.traits?.flightSubPhase,
            handed: e.traits?.handed !== false,
            squawk: e.traits?.squawk,
            emergency: e.traits?.emergency || e.traits?.squawk === "7700",
            targetAlt: e.traits?.targetAlt,
            routing: e.traits?.routing,
            gsKts: gs,
            speedKts: gs,
          },
        });
      } else {
        feed.push(e);
      }
    }
    return feed;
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
