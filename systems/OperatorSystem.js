(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  const OPERATOR_TYPE = Object.freeze({
    AIRLINE: "airline",
    CHARTER: "charter",
    FBO: "fbo",
    GA_PRIVATE: "ga_private",
    FLIGHT_SCHOOL: "flight_school",
    RENTAL: "rental",
  });

  const OPERATOR_RULES = {
    [OPERATOR_TYPE.AIRLINE]: {
      scheduled: true,
      flightRules: "IFR",
      requiredFacility: "terminal",
      requiresCatering: true,
      turnaroundSec: 20,
    },
    [OPERATOR_TYPE.CHARTER]: {
      scheduled: false,
      flightRules: "IFR",
      requiredFacility: "terminal",
      requiresCatering: true,
      turnaroundSec: 15,
    },
    [OPERATOR_TYPE.FBO]: {
      scheduled: false,
      flightRules: "IFR",
      requiredFacility: "fbo",
      requiresCatering: false,
      turnaroundSec: 12,
    },
    [OPERATOR_TYPE.GA_PRIVATE]: {
      scheduled: false,
      flightRules: "VFR",
      requiredFacility: "ga",
      requiresCatering: false,
      turnaroundSec: 8,
    },
    [OPERATOR_TYPE.FLIGHT_SCHOOL]: {
      scheduled: false,
      flightRules: "VFR",
      requiredFacility: "ga",
      requiresCatering: false,
      turnaroundSec: 8,
    },
    [OPERATOR_TYPE.RENTAL]: {
      scheduled: false,
      flightRules: "VFR",
      requiredFacility: "ga",
      requiresCatering: false,
      turnaroundSec: 8,
    },
  };

  /**
   * Coordinates operator dispatch, airport facility checks, and parked aircraft servicing.
   */
  function OperatorSystem() {}

  OperatorSystem.prototype.getProfile = function (operatorType) {
    return OPERATOR_RULES[operatorType] || OPERATOR_RULES[OPERATOR_TYPE.AIRLINE];
  };

  OperatorSystem.prototype.canOperateAtAirport = function (
    operatorType,
    airportEntity
  ) {
    const profile = this.getProfile(operatorType);
    const facilities = airportEntity?.traits?.facilities || [];
    return facilities.includes(profile.requiredFacility);
  };

  OperatorSystem.prototype.evaluateDispatch = function (
    entity,
    airportEntity,
    weather,
    trafficCount
  ) {
    const t = entity.traits || {};
    const opType = t.operatorType || OPERATOR_TYPE.AIRLINE;
    const profile = this.getProfile(opType);

    if (airportEntity && !this.canOperateAtAirport(opType, airportEntity)) {
      return {
        status: "cancelled",
        reason: `Airport lacks ${profile.requiredFacility} facility`,
      };
    }

    const severity = weather ? weather.getSeverity() : "VMC";
    if (profile.flightRules === "VFR" && severity === "IMC") {
      if (opType === OPERATOR_TYPE.FLIGHT_SCHOOL) {
        return { status: "cancelled", reason: "IMC below training minimums" };
      }
      return { status: "delayed", reason: "IMC below VFR minimums" };
    }

    if (severity === "IMC" && (trafficCount || 0) >= 6) {
      return { status: "delayed", reason: "Weather & traffic flow delay" };
    }

    return { status: "ready", reason: null };
  };

  OperatorSystem.prototype.computeIfrDispatchRates = function (
    minutesToBlockOut
  ) {
    const cfg =
      FlightStrip.SIM.rules?.dispatchRules?.ifrClearanceWindow || {};
    const optWin = cfg.optimalWindowMinutesBeforeBlockOut || [10, 20];
    const peakClearance = cfg.clearancePeakRatePerSec ?? 0.03;
    const delayStart = cfg.delayCrossfadeStartMin ?? 0;
    const cancelStart = cfg.cancelCrossfadeStartMin ?? -10;
    const maxDelay = cfg.maxDelayRatePerSec ?? 0.02;
    const maxCancel = cfg.maxCancelRatePerSec ?? 0.015;

    let clearanceRate = 0;
    if (minutesToBlockOut >= optWin[0] && minutesToBlockOut <= optWin[1]) {
      clearanceRate = peakClearance;
    } else if (minutesToBlockOut > optWin[1]) {
      const dist = minutesToBlockOut - optWin[1];
      clearanceRate = peakClearance * Math.max(0.05, 1 - dist / 20);
    } else {
      // Approaching or past block-out: urgency rises
      clearanceRate = peakClearance * 1.25;
    }

    let delayRate = 0;
    if (minutesToBlockOut <= delayStart) {
      const past = delayStart - minutesToBlockOut;
      delayRate = maxDelay * Math.min(1, past / 15);
    }

    let cancelRate = 0;
    if (minutesToBlockOut <= cancelStart) {
      const past = cancelStart - minutesToBlockOut;
      cancelRate = maxCancel * Math.min(1, past / 20);
    }

    return { clearanceRate, delayRate, cancelRate };
  };

  OperatorSystem.prototype.triggerClearanceRequest = function (
    entity,
    airportEntity,
    events
  ) {
    const t = entity.traits;
    if (!t.turnaround) return false;
    if (t.turnaround.clearanceRequested || t.ifrCleared) return false;
    if (
      t.turnaround.dispatchStatus === "cancelled" ||
      t.turnaround.dispatchStatus === "cancelling"
    ) {
      return false;
    }

    // Procedural requirement: flight plan must be filed with dest ICAO, cruise FL, and SID (if applicable)
    if (!t.turnaround.flightPlanFiled) {
      return false;
    }
    const fp = t.flightPlan || {
      destinationIcao: t.icao || null,
      plannedCruiseFl: t.filedFl ?? null,
      sid: t.sidStar || null,
    };
    if (!fp.destinationIcao || !Number.isFinite(Number(fp.plannedCruiseFl))) {
      return false;
    }
    t.flightPlan = fp;

    t.turnaround.clearanceRequested = true;
    const resp = airportEntity
      ? FlightStrip.SIM.resolveResponsiblePosition(airportEntity, "delivery")
      : { position: "center" };
    const aptCode = airportEntity?.traits?.icao || airportEntity?.id || "TEST";
    const callsign = t.callsign || String(entity.id);
    const spoken =
      typeof FlightStrip.verbalizeCallsign === "function"
        ? FlightStrip.verbalizeCallsign(callsign)
        : callsign;
    const standId = t.standId || t.plannedGate || "A1";
    const cruiseFl = String(fp.plannedCruiseFl).padStart(3, "0");
    const sidPart = fp.sid ? ` via ${fp.sid}` : "";
    const message = `${aptCode} ${resp.position}, ${spoken}, parked at ${standId}, requesting IFR clearance to ${fp.destinationIcao}, flight level ${cruiseFl}${sidPart}`;

    if (events) {
      events.emit("ifr_clearance_requested", {
        entity,
        flightPlan: fp,
        standId,
        message,
      });
    }
    return true;
  };

  OperatorSystem.prototype.stepParkedTurnaround = function (
    entity,
    airportEntity,
    weather,
    dtSeconds,
    trafficCount,
    events
  ) {
    const t = entity.traits;
    if (t.phase !== PHASE.PARKED) return;

    const opType = t.operatorType || OPERATOR_TYPE.AIRLINE;
    const profile = this.getProfile(opType);
    const model = FlightStrip.SIM.getAircraftModel(t.acType);

    if (!t.turnaround) {
      t.turnaround = {
        progressSec: 0,
        requiredSec: profile.turnaroundSec,
        fuelServiced: false,
        cateringServiced: !profile.requiresCatering,
        paxBoarded: false,
        flightPlanFiled: false,
        weatherBriefed: false,
        clearanceRequested: false,
        dispatchStatus: "servicing",
        dispatchReason: null,
      };
    }

    const ta = t.turnaround;
    if (ta.dispatchStatus === "cancelled") return;

    // Reverse wind-down when cancelling
    if (ta.dispatchStatus === "cancelling") {
      ta.progressSec = Math.max(0, ta.progressSec - dtSeconds);
      const revRatio = ta.progressSec / Math.max(1, ta.requiredSec);
      if (revRatio < 0.9) ta.paxBoarded = false;
      if (revRatio < 0.75 && profile.requiresCatering) ta.cateringServiced = false;
      if (revRatio < 0.5) ta.fuelServiced = false;
      if (revRatio < 0.25) ta.weatherBriefed = false;
      if (ta.progressSec <= 0) {
        ta.flightPlanFiled = false;
        ta.clearanceRequested = false;
        t.ifrCleared = false;
        ta.dispatchStatus = "cancelled";
      }
      return;
    }

    if (airportEntity && !this.canOperateAtAirport(opType, airportEntity)) {
      ta.dispatchStatus = "cancelling";
      ta.dispatchReason = `Airport lacks ${profile.requiredFacility} facility`;
      return;
    }

    ta.progressSec = Math.min(ta.requiredSec, ta.progressSec + dtSeconds);
    const ratio = Math.min(1, ta.progressSec / Math.max(1, ta.requiredSec));

    if (ratio >= 0.25 && !ta.weatherBriefed) {
      ta.weatherBriefed = true;
    }
    if (ratio >= 0.5 && !ta.fuelServiced) {
      ta.fuelServiced = true;
      if (model) {
        t.fuelKg = Math.round(model.fuelCapacityKg * 0.75);
      }
    }
    if (ratio >= 0.75 && !ta.cateringServiced) {
      ta.cateringServiced = true;
    }
    if (ratio >= 0.9 && !ta.paxBoarded) {
      ta.paxBoarded = true;
      if (model && !Number.isFinite(t.pax)) {
        t.pax = Math.round(model.maxPax * 0.8);
      }
      t.souls = (t.pax || 0) + (t.crew || 0);
    }
    if (ratio >= 1 && !ta.flightPlanFiled) {
      ta.flightPlanFiled = true;
      t.flightRules = profile.flightRules;
      t.flightPlan = {
        destinationIcao: t.icao || "KJFK",
        plannedCruiseFl: t.filedFl ?? 350,
        sid: t.sidStar || null,
      };
    }

    if (ratio >= 1) {
      const decision = this.evaluateDispatch(
        entity,
        airportEntity,
        weather,
        trafficCount
      );
      ta.dispatchStatus = decision.status;
      ta.dispatchReason = decision.reason;
    }

    // Procedural IFR clearance window & delay/cancel crossfade
    if (profile.flightRules === "IFR" && Number.isFinite(t.plannedBlockOutMs)) {
      const minToBlockOut = (t.plannedBlockOutMs - Date.now()) / 60000;
      const rates = this.computeIfrDispatchRates(minToBlockOut);

      if (
        ta.flightPlanFiled &&
        !ta.clearanceRequested &&
        !t.ifrCleared &&
        Math.random() < rates.clearanceRate * dtSeconds
      ) {
        this.triggerClearanceRequest(entity, airportEntity, events);
      }

      if (rates.cancelRate > 0 && Math.random() < rates.cancelRate * dtSeconds) {
        ta.dispatchStatus = "cancelling";
        ta.dispatchReason = "Flight cancelled past block-out";
      } else if (
        rates.delayRate > 0 &&
        ta.dispatchStatus !== "delayed" &&
        Math.random() < rates.delayRate * dtSeconds
      ) {
        ta.dispatchStatus = "delayed";
        ta.dispatchReason = "Delayed past block-out";
        ta.clearanceRequested = false;
        t.ifrCleared = false;
      }
    }
  };

  FlightStrip.OPERATOR_TYPE = OPERATOR_TYPE;
  FlightStrip.OperatorSystem = OperatorSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
