(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;

  /**
   * Manages aircraft phase state, engines, lights, safety status, flaps, and gear.
   */
  function AircraftHandlingSystem() {}

  AircraftHandlingSystem.prototype.syncSystems = function (entity) {
    const t = entity.traits;
    const model = FlightStrip.SIM.getAircraftModel(t.acType);
    const totalEngines = model?.engines ?? 2;
    const minTaxi = model?.minEnginesForTaxi ?? 1;

    if (!t.phase) t.phase = PHASE.FLYING;
    if (!t.lights) t.lights = { beacon: true, taxi: false, strobe: true };

    switch (t.phase) {
      case PHASE.PARKED:
        t.enginesRunning = 0;
        t.inSafety = true;
        t.lights.beacon = false;
        t.lights.taxi = false;
        t.lights.strobe = false;
        t.gearDown = true;
        t.flaps = 0;
        break;

      case PHASE.TOWED:
        t.inSafety = false;
        t.lights.beacon = true;
        t.lights.taxi = false;
        t.lights.strobe = false;
        t.gearDown = true;
        if (!Number.isFinite(t.enginesRunning)) t.enginesRunning = 0;
        break;

      case PHASE.TAXI:
        t.inSafety = false;
        t.lights.beacon = true;
        t.lights.taxi = true;
        t.lights.strobe = false;
        t.gearDown = true;
        if (!Number.isFinite(t.enginesRunning) || t.enginesRunning < minTaxi) {
          t.enginesRunning = minTaxi;
        }
        break;

      case PHASE.TAKE_OFF:
        t.inSafety = false;
        t.lights.beacon = true;
        t.lights.taxi = true;
        t.lights.strobe = true;
        t.enginesRunning = totalEngines;
        t.gearDown = true;
        t.flaps = t.flaps || 10;
        break;

      case PHASE.LANDING:
        t.inSafety = false;
        t.lights.beacon = true;
        t.lights.taxi = true;
        t.lights.strobe = true;
        t.enginesRunning = totalEngines;
        t.gearDown = true;
        t.flaps = 30;
        break;

      case PHASE.FLYING:
      default:
        t.inSafety = false;
        t.lights.beacon = true;
        t.lights.taxi = false;
        t.lights.strobe = true;
        t.enginesRunning = totalEngines;
        t.gearDown = false;
        t.flaps = 0;
        break;
    }
  };

  AircraftHandlingSystem.prototype.setPhase = function (entity, nextPhase) {
    entity.traits.phase = nextPhase;
    this.syncSystems(entity);
  };

  AircraftHandlingSystem.prototype.canTaxi = function (entity) {
    const t = entity.traits;
    const model = FlightStrip.SIM.getAircraftModel(t.acType);
    const minTaxi = model?.minEnginesForTaxi ?? 1;
    return (t.enginesRunning || 0) >= minTaxi;
  };

  AircraftHandlingSystem.prototype.stepPhaseTransitions = function (
    entity,
    airportElevFt
  ) {
    const t = entity.traits;
    const elev = Number.isFinite(airportElevFt) ? airportElevFt : 0;

    if (t.phase === PHASE.TAKE_OFF) {
      const vs = FlightStrip.SIM.computeVSpeeds(t.acType, t.weightKg);
      const v2 = vs?.v2Kts || 150;
      if (entity.z >= elev + 400 && (t.iasKts || 0) >= v2) {
        this.setPhase(entity, PHASE.FLYING);
      }
    } else if (t.phase === PHASE.LANDING) {
      if (entity.z <= elev + 5 && (t.gsKts || 0) <= 25) {
        entity.z = elev;
        this.setPhase(entity, PHASE.TAXI);
      }
    }
  };

  FlightStrip.AircraftHandlingSystem = AircraftHandlingSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
