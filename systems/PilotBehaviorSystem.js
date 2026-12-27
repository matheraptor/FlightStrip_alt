(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  /**
   * Models pilot workload, response delays, and phase-specific command refusals/errors.
   */
  function PilotBehaviorSystem() {}

  PilotBehaviorSystem.prototype.getWorkload = function (entity) {
    const phase = entity?.traits?.phase || PHASE.FLYING;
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

  FlightStrip.PilotBehaviorSystem = PilotBehaviorSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
