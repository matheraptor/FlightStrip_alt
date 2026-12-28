(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  function emitAtcAndPilotReadback(
    events,
    airportEntity,
    posId,
    ac,
    atcPhrase,
    pilotPhrase,
    urgency,
    onReadbackDone
  ) {
    if (!events) return;
    const tag = FlightStrip.SIM.formatPositionTag(airportEntity, posId);
    const cs = ac.traits?.callsign || ac.id;
    const spokenCs =
      typeof FlightStrip.verbalizeCallsign === "function"
        ? FlightStrip.verbalizeCallsign(cs)
        : cs;
    const atcMsg = `[${tag}] ${spokenCs}, ${atcPhrase}.`;
    const pilotMsg = `[${cs}] ${pilotPhrase}, ${spokenCs}.`;

    events.emit("radio_message", {
      message: atcMsg,
      gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
      urgency: urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
      sender: "ai",
      entity: ac,
    });

    events.dispatchEvent({
      type: "pilot_readback",
      entityId: ac.id,
      durationSec: 3,
      onComplete: () => {
        events.emit("radio_message", {
          message: pilotMsg,
          gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
          sender: "pilot",
          entity: ac,
        });
        if (typeof onReadbackDone === "function") {
          onReadbackDone();
        }
      },
    });
  }

  /**
   * Intent-driven procedural ATC pipeline:
   * evaluates each aircraft's current intent -> selects matching procedure -> executes & emits result.
   */
  function ATCLogicSystem() {}

  ATCLogicSystem.prototype.getDepartureHandoffTarget = function (airportEntity) {
    return FlightStrip.SIM.resolveResponsiblePosition(
      airportEntity,
      "departure"
    );
  };

  ATCLogicSystem.prototype.canHandoffToTower = function (entity, airportEntity) {
    if (!entity || !airportEntity) return false;
    const t = entity.traits || {};
    if (t.phase !== PHASE.FLYING) return false;

    const distNm =
      Math.hypot(entity.x - airportEntity.x, entity.y - airportEntity.y) / 1852;
    if (distNm < 0 || distNm > 20) return false;

    const isRotary = entity.type === root.ENTITY_TYPE.AIRCRAFT.ROTARY;
    const onFinal =
      t.flightSubPhase === "on-final" ||
      t.routing?.kind === "APPROACH" ||
      (isRotary && t.routing?.kind === "HELIPAD");

    return Boolean(onFinal);
  };

  ATCLogicSystem.prototype.handoffToTower = function (
    entity,
    airportEntity,
    events
  ) {
    if (!this.canHandoffToTower(entity, airportEntity)) {
      return {
        ok: false,
        reason: "Aircraft must be on final within 0-20 nm for Tower handoff",
      };
    }
    const towerPos = FlightStrip.SIM.resolveResponsiblePosition(
      airportEntity,
      "tower"
    );
    const freq = airportEntity?.traits?.frequencies?.[towerPos.position] || "118.10";
    const t = entity.traits;
    t.controller = towerPos.position;
    t.handed = towerPos.mode === "active" || towerPos.mode === "shared";

    if (events) {
      const spokenCs =
        typeof FlightStrip.verbalizeCallsign === "function"
          ? FlightStrip.verbalizeCallsign(t.callsign || entity.id)
          : t.callsign || entity.id;
      events.emit("radio_message", {
        message: `${spokenCs}, contact ${towerPos.position} on ${freq}.`,
        gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
        urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
        sender: "player",
        entity,
      });
    }
    return { ok: true, position: towerPos.position, mode: towerPos.mode };
  };

  ATCLogicSystem.prototype.computeLiftoffHandoffDelaySec = function (
    entity,
    airportEntity,
    weather,
    trafficCount
  ) {
    const rules = FlightStrip.SIM.rules?.handoffRules?.towerLiftoffHandoff || {};
    let delay = Number.isFinite(rules.baseDelaySec) ? rules.baseDelaySec : 12;

    if ((trafficCount || 0) >= 4) {
      const range = rules.busyTrafficDelayRangeSec || [5, 20];
      delay += (range[0] + range[1]) / 2;
    }

    if (weather && weather.isPoorWeather()) {
      const factor = Number.isFinite(rules.poorWeatherPullForwardFactor)
        ? rules.poorWeatherPullForwardFactor
        : 0.5;
      delay *= factor;
    }

    if (
      rules.requireFirstTurnCompleteForRouting &&
      entity?.traits?.routing &&
      entity.traits.turnDir
    ) {
      delay += 5;
    }

    return delay;
  };

  /**
   * Derive an aircraft's current procedural intent from its phase & state.
   */
  ATCLogicSystem.prototype.resolveIntent = function (ac, airportEntity) {
    const t = ac.traits || {};
    if (
      (t.phase === PHASE.PARKED ||
        t.phase === PHASE.READYING ||
        t.phase === PHASE.READY) &&
      t.turnaround?.clearanceRequested &&
      !t.ifrCleared &&
      !t.pendingReadback
    ) {
      return "request_ifr_clearance";
    }
    if (t.phase === PHASE.READY && t.ifrCleared && !t.pushbackApproved) {
      return "request_pushback";
    }
    if (t.phase === PHASE.TAXI_OUT && t.taxiReady && !t.taxiApproved) {
      return "request_taxi";
    }
    if (t.phase === PHASE.BEFORE_TAKEOFF) {
      return "request_takeoff";
    }
    if (
      t.phase === PHASE.FLYING &&
      t.opType === "ARR" &&
      t.controller === "center" &&
      !t.aiApproachHandoffPending
    ) {
      const distNm =
        Math.hypot(ac.x - airportEntity.x, ac.y - airportEntity.y) / 1852;
      const sectorRange = airportEntity.traits?.range || 15;
      if (distNm <= sectorRange) {
        return "handoff_center_to_approach";
      }
    }
    if (
      t.phase === PHASE.FLYING &&
      t.opType === "ARR" &&
      t.controller === "approach" &&
      t.handed !== false &&
      t.flightSubPhase === "descending" &&
      !t.routing &&
      !t.approachRequested
    ) {
      return "request_approach_clearance";
    }
    if (
      t.phase === PHASE.FLYING &&
      t.opType === "ARR" &&
      t.controller === "tower" &&
      !t.aiLandingCleared &&
      this.canHandoffToTower(ac, airportEntity)
    ) {
      return "request_landing_clearance";
    }
    if (t.phase === PHASE.FLYING && t.controller === "tower") {
      return "handoff_departure";
    }
    if (t.phase === PHASE.TAXI_IN) {
      return "taxi_in_to_stand";
    }
    return null;
  };

  ATCLogicSystem.prototype.step = function (
    entities,
    airportEntity,
    weather,
    dtSeconds,
    events
  ) {
    if (!airportEntity) return;

    const acList = entities.filter((e) => e.type >= 700 && e.type < 800);
    const dursFor = (ac) =>
      FlightStrip.SIM.computeEventDurations(ac, airportEntity, weather, 0, 0);

    for (const ac of acList) {
      const t = ac.traits;
      const intent = this.resolveIntent(ac, airportEntity);
      t.intent = intent;

      if (intent && !t.intentBusy) {
        this.processIntent(intent, ac, entities, airportEntity, weather, dtSeconds, events, dursFor(ac));
      }

      // Sector escape: FLYING departing aircraft routed toward destination beyond sector range -> OUTBOUND
      if (t.phase === PHASE.FLYING && t.opType === "DEP") {
        const rangeMeters = (airportEntity.traits?.range || 15) * 1852;
        const distFromCenter = Math.hypot(
          ac.x - airportEntity.x,
          ac.y - airportEntity.y
        );
        if (distFromCenter > rangeMeters) {
          const destinations = FlightStrip.SIM.getSectorDestinations(entities);
          const destObj = destinations.find(
            (d) =>
              String(d.icao).toUpperCase() ===
              String(t.flightPlan?.destinationIcao || t.icao || "").toUpperCase()
          );
          if (
            !destObj ||
            FlightStrip.SIM.isRoutedTowardDestination(ac, destObj, 60)
          ) {
            t.phase = PHASE.OUTBOUND;
          }
        }
      }
    }
  };

  ATCLogicSystem.prototype.processIntent = function (
    intent,
    ac,
    entities,
    airportEntity,
    weather,
    dtSeconds,
    events,
    durs
  ) {
    const t = ac.traits;

    if (intent === "request_ifr_clearance") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "delivery");
      if (ctrl.mode !== "staff") return;
      t.intentBusy = true;

      const squawk = FlightStrip.SIM.assignIfrSquawk(entities);
      const sidName = t.flightPlan?.sid || t.sidStar || "MERIT1";
      const destIcao = t.flightPlan?.destinationIcao || t.icao || "SDJS";
      const cruiseFl = t.flightPlan?.plannedCruiseFl || t.filedFl || 350;
      const initFl = 100;
      t.flightRules = "IFR";
      t.squawk = squawk;
      t.targetAlt = initFl * 100;
      t.pendingReadback = { destIcao, sidName, altFt: initFl * 100, squawk };
      t.routing = {
        kind: "SID",
        name: sidName,
        waypoints: FlightStrip.SIM.resolveProcedureWaypoints(entities, "SID", sidName),
        hold: null,
      };

      if (!events) {
        t.pendingReadback = null;
        t.ifrCleared = true;
        t.intentBusy = false;
        return;
      }

      const destName = FlightStrip.SIM.resolveAirportName(entities, destIcao);
      const clauses = new FlightStrip.DialogueSystem().buildIfrClearanceClauses({
        destName,
        sidName,
        altFt: initFl * 100,
        cruiseFl,
        expectMin: 10,
        squawk,
        transitionAltitude: airportEntity.traits?.transitionAltitude || 18000,
      });
      const phrase = clauses.join(", ");
      const readback = phrase.charAt(0).toUpperCase() + phrase.slice(1);
      emitAtcAndPilotReadback(
        events,
        airportEntity,
        ctrl.position,
        ac,
        phrase,
        readback,
        FlightStrip.MESSAGE_URGENCY.LOW,
        () => {
          const tag = FlightStrip.SIM.formatPositionTag(airportEntity, ctrl.position);
          const spokenCs = FlightStrip.verbalizeCallsign(t.callsign || ac.id);
          events.emit("radio_message", {
            message: `[${tag}] ${spokenCs}, readback correct.`,
            gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
            urgency: FlightStrip.MESSAGE_URGENCY.LOW,
            sender: "ai",
            entity: ac,
          });
          t.pendingReadback = null;
          t.ifrCleared = true;
          t.lastPilotMessage = null;
          t.intentBusy = false;
        }
      );
      return;
    }

    if (intent === "request_pushback") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "ground");
      t.pushbackRequested = true;
      const cs = t.callsign || ac.id;
      const spokenCs = FlightStrip.verbalizeCallsign(cs);
      const stand = FlightStrip.verbalizeAlphanum(t.standId || t.plannedGate || "B14");
      const aptName = airportEntity.traits?.name || "Jersy";
      const reqMsg = `[${cs}] ${aptName} ${ctrl.position}, ${spokenCs}, parked at ${stand}, ready for pushback.`;

      if (!events) return;
      if (ctrl.mode !== "staff") {
        // Player controls Ground/Tower: emit pilot request once and wait for player
        if (!t.pushbackRequestSent) {
          t.pushbackRequestSent = true;
          events.emit("radio_message", {
            message: reqMsg,
            gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
            urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
            sender: "pilot",
            entity: ac,
          });
        }
        return;
      }

      t.intentBusy = true;
      events.emit("radio_message", {
        message: reqMsg,
        gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
        urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
        sender: "pilot",
        entity: ac,
      });

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        ctrl.position,
        ac,
        "pushback approved, facing west",
        "Pushback approved, facing west",
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          t.pushbackApproved = true;
          t.lastPilotMessage = null;
          t.phase = PHASE.PUSHBACK;
          events.dispatchEvent({
            type: "ai_pushback",
            entityId: ac.id,
            durationSec: durs.pushbackSec,
            triggers: [
              () => ({
                type: "ai_engine_start",
                entityId: ac.id,
                durationSec: durs.engineStartSec,
                onComplete: () => {
                  t.phase = PHASE.TAXI_OUT;
                  t.taxiReady = true;
                  t.intentBusy = false;
                },
              }),
            ],
          });
        }
      );
      return;
    }

    if (intent === "request_taxi") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "ground");
      if (ctrl.mode !== "staff" || !events) return;
      t.intentBusy = true;

      const cs = t.callsign || ac.id;
      const spokenCs = FlightStrip.verbalizeCallsign(cs);
      const aptName = airportEntity.traits?.name || "Jersy";
      events.emit("radio_message", {
        message: `[${cs}] ${aptName} ${ctrl.position}, ${spokenCs}, ready to taxi.`,
        gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
        urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
        sender: "pilot",
        entity: ac,
      });

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        ctrl.position,
        ac,
        "taxi to holding point runway two-seven",
        "Taxi to holding point runway two-seven",
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          t.taxiApproved = true;
          t.lastPilotMessage = null;
          events.dispatchEvent({
            type: "ai_taxi_out",
            entityId: ac.id,
            durationSec: durs.taxiSec,
            onComplete: () => {
              t.phase = PHASE.BEFORE_TAKEOFF;
              t.intentBusy = false;
              events.emit("radio_message", {
                message: `[${cs}] ${aptName} tower, ${spokenCs}, holding short runway two-seven, ready for departure.`,
                gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
                urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
                sender: "pilot",
                entity: ac,
              });
            },
          });
        }
      );
      return;
    }

    if (intent === "request_takeoff") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "tower");
      if (ctrl.mode !== "staff" || !events) return;
      t.intentBusy = true;
      const wind = weather ? weather.getWind() : { dirDeg: 270, speedKts: 10 };
      const wStr = `${FlightStrip.speakDigits(String(Math.round(wind.dirDeg)).padStart(3, "0"), "-")} at ${FlightStrip.speakDigits(String(Math.round(wind.speedKts)), "-")}`;

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        "tower",
        ac,
        `runway two-seven, wind ${wStr}, cleared for takeoff`,
        "Cleared for takeoff runway two-seven",
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          events.dispatchEvent({
            type: "ai_takeoff_roll",
            entityId: ac.id,
            durationSec: durs.takeoffSec,
            onComplete: () => {
              ac.x = 1280;
              ac.y = 0;
              ac.hdg = 270;
              t.targetHdg = 270;
              t.phase = PHASE.TAKE_OFF;
              t.intentBusy = false;
            },
          });
        }
      );
      return;
    }

    if (intent === "request_landing_clearance") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "tower");
      if (ctrl.mode !== "staff" || !events) return;
      t.intentBusy = true;
      t.aiLandingCleared = true;

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        "tower",
        ac,
        "runway two-seven, cleared to land",
        "Cleared to land runway two-seven",
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          t.phase = PHASE.LANDING;
          t.intentBusy = false;
        }
      );
      return;
    }

    if (intent === "handoff_center_to_approach") {
      const centerCtrl = FlightStrip.SIM.resolveResponsiblePosition(
        airportEntity,
        "center"
      );
      if (centerCtrl.mode !== "staff") return;
      t.intentBusy = true;
      t.aiApproachHandoffPending = true;

      const appCtrl = FlightStrip.SIM.resolveResponsiblePosition(
        airportEntity,
        "approach"
      );
      const freq = airportEntity?.traits?.frequencies?.[appCtrl.position] || "119.10";
      const aptName = airportEntity.traits?.name || "Jersy";
      const cs = t.callsign || ac.id;
      const spokenCs = FlightStrip.verbalizeCallsign(cs);

      if (!events) {
        t.controller = appCtrl.position;
        t.handed = appCtrl.mode === "active" || appCtrl.mode === "shared";
        t.intentBusy = false;
        t.aiApproachHandoffPending = false;
        return;
      }

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        "center",
        ac,
        `contact ${aptName} ${appCtrl.position} on ${FlightStrip.speakDigits(freq, " ")}`,
        `${aptName} ${appCtrl.position} on ${FlightStrip.speakDigits(freq, " ")}`,
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          t.controller = appCtrl.position;
          t.handed = appCtrl.mode === "active" || appCtrl.mode === "shared";
          t.intentBusy = false;
          t.aiApproachHandoffPending = false;
          const flStr = String(Math.round((ac.z || 0) / 100)).padStart(3, "0");
          events.emit("radio_message", {
            message: `[${cs}] ${aptName} ${appCtrl.position}, ${spokenCs}, with you descending flight level ${FlightStrip.speakDigits(flStr, "-")}.`,
            gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
            urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
            sender: "pilot",
            entity: ac,
          });
        }
      );
      return;
    }

    if (intent === "request_approach_clearance") {
      if (!events) return;
      t.intentBusy = true;
      t.approachRequested = true;
      const aptName = airportEntity.traits?.name || "Jersy";
      const cs = t.callsign || ac.id;
      const spokenCs = FlightStrip.verbalizeCallsign(cs);
      events.dispatchEvent({
        type: "pilot_approach_request",
        entityId: ac.id,
        durationSec: 6,
        onComplete: () => {
          t.intentBusy = false;
          if (!t.routing && t.phase === PHASE.FLYING) {
            events.emit("radio_message", {
              message: `[${cs}] ${aptName} approach, ${spokenCs}, requesting vectors or approach clearance for landing.`,
              gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
              urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
              sender: "pilot",
              entity: ac,
            });
          }
        },
      });
      return;
    }

    if (intent === "handoff_departure") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "tower");
      if (ctrl.mode !== "staff") return;

      t.handoffTimerSec = (t.handoffTimerSec || 0) + dtSeconds;
      const needed = this.computeLiftoffHandoffDelaySec(ac, airportEntity, weather, entities.length);
      if (t.handoffTimerSec < needed) return;

      t.intentBusy = true;
      const nextCtrl = this.getDepartureHandoffTarget(airportEntity);
      const freq = airportEntity?.traits?.frequencies?.[nextCtrl.position] || "119.10";
      const aptName = airportEntity.traits?.name || "Jersy";
      const spokenCs = FlightStrip.verbalizeCallsign(t.callsign || ac.id);

      if (!events) {
        t.controller = nextCtrl.position;
        t.handed = nextCtrl.mode === "active" || nextCtrl.mode === "shared";
        t.intentBusy = false;
        return;
      }

      emitAtcAndPilotReadback(
        events,
        airportEntity,
        "tower",
        ac,
        `contact ${aptName} ${nextCtrl.position} on ${FlightStrip.speakDigits(freq, " ")}`,
        `${aptName} ${nextCtrl.position} on ${FlightStrip.speakDigits(freq, " ")}`,
        FlightStrip.MESSAGE_URGENCY.NORMAL,
        () => {
          t.controller = nextCtrl.position;
          t.handed = nextCtrl.mode === "active" || nextCtrl.mode === "shared";
          t.intentBusy = false;
          const flStr = String(Math.round((ac.z || 0) / 100)).padStart(3, "0");
          events.emit("radio_message", {
            message: `[${t.callsign || ac.id}] ${aptName} ${nextCtrl.position}, ${spokenCs}, with you passing ${FlightStrip.speakDigits(flStr, "-")}.`,
            gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
            urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
            sender: "pilot",
            entity: ac,
          });
        }
      );
      return;
    }

    if (intent === "taxi_in_to_stand") {
      const ctrl = FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "ground");
      if (ctrl.mode !== "staff" || !events) return;
      t.intentBusy = true;
      events.dispatchEvent({
        type: "ai_taxi_in",
        entityId: ac.id,
        durationSec: durs.taxiSec,
        triggers: [
          () => ({
            type: "ai_shutdown_unload",
            entityId: ac.id,
            durationSec: durs.boardingSec,
            onComplete: () => {
              t.enginesRunning = 0;
              t.paxBoarded = false;
              t.fuelServiced = false;
              t.cateringServiced = false;
              t.phase = PHASE.PARKED;
              t.intentBusy = false;
            },
          }),
        ],
      });
    }
  };

  FlightStrip.ATCLogicSystem = ATCLogicSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
