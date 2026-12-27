(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  /**
   * Models pilot workload, response delays, and phase-specific command refusals/errors.
   */
  function PilotBehaviorSystem() {}

  PilotBehaviorSystem.prototype.isLowFuel = function (entity) {
    const t = entity?.traits || {};
    const model = FlightStrip.SIM.getAircraftModel(t.acType);
    const reserveKg = (model?.fuelFlowKgPerHr || 2000) * 0.5;
    return Number.isFinite(t.fuelKg) && t.fuelKg <= reserveKg;
  };

  PilotBehaviorSystem.prototype.getWorkload = function (entity) {
    const phase = entity?.traits?.phase || PHASE.FLYING;
    if (this.isLowFuel(entity)) return "high";
    if (phase === PHASE.TAKE_OFF || phase === PHASE.LANDING) return "high";
    if (phase === PHASE.FLYING) return "normal";
    return "low";
  };

  PilotBehaviorSystem.prototype.evaluateCommand = function (entity, cmdName) {
    const workload = this.getWorkload(entity);
    const phase = entity?.traits?.phase || PHASE.FLYING;
    const cmd = String(cmdName || "").toUpperCase();

    if (
      phase === PHASE.LANDING &&
      (cmd === "STAR" || cmd === "SID" || cmd === "HOLD")
    ) {
      return {
        accepted: false,
        workload,
        delaySec: 4,
        reason: "Unable, established on final approach",
      };
    }

    return {
      accepted: true,
      workload,
      delaySec: workload === "high" ? 3 : workload === "normal" ? 1 : 0.5,
      reason: null,
    };
  };

  PilotBehaviorSystem.prototype.triggerFailure = function (entity, kind) {
    const t = entity.traits;
    const failureKind = String(kind || "general").toLowerCase();
    const squawk =
      failureKind === "comms"
        ? "7600"
        : failureKind === "hijack"
        ? "7500"
        : "7700";

    t.failure = {
      kind: failureKind,
      panpan: squawk === "7700",
      declaredAt: Date.now(),
    };
    t.squawk = squawk;
    t.emergency = squawk === "7700";
    t.opType = "ARR";

    const callsign = t.callsign || String(entity.id);
    const spoken =
      typeof FlightStrip.verbalizeCallsign === "function"
        ? FlightStrip.verbalizeCallsign(callsign)
        : callsign;

    if (squawk === "7700") {
      return `PAN PAN PAN, ${spoken}, ${failureKind} failure, squawking 7700, requesting return to field`;
    }
    return `${spoken}, squawking ${squawk} (${failureKind})`;
  };

  FlightStrip.PilotBehaviorSystem = PilotBehaviorSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
