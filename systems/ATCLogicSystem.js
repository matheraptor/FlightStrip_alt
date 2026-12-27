(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  /**
   * Coordinates control position hierarchy, AI-staffed positions, and handoffs.
   */
  function ATCLogicSystem() {}

  ATCLogicSystem.prototype.getDepartureHandoffTarget = function (airportEntity) {
    const dep = FlightStrip.SIM.resolveResponsiblePosition(
      airportEntity,
      "departure"
    );
    return dep;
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

  ATCLogicSystem.prototype.step = function (
    entities,
    airportEntity,
    weather,
    dtSeconds
  ) {
    if (!airportEntity) return;
    const towerPos = FlightStrip.SIM.resolveResponsiblePosition(
      airportEntity,
      "tower"
    );
    if (towerPos.mode !== "staff") return;

    const acList = entities.filter(
      (e) => e.type >= 700 && e.type < 800
    );

    for (const ac of acList) {
      const t = ac.traits;
      if (t.phase === PHASE.FLYING && t.controller === "tower") {
        t.handoffTimerSec = (t.handoffTimerSec || 0) + dtSeconds;
        const needed = this.computeLiftoffHandoffDelaySec(
          ac,
          airportEntity,
          weather,
          acList.length
        );
        if (t.handoffTimerSec >= needed) {
          const nextCtrl = this.getDepartureHandoffTarget(airportEntity);
          t.controller = nextCtrl.position;
        }
      }
    }
  };

  FlightStrip.ATCLogicSystem = ATCLogicSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
