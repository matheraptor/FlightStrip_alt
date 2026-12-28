(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const PHASE = FlightStrip.AIRCRAFT_PHASE;
  const KNOTS_TO_MPS = 0.514444;

  /**
   * General kinematics and aerodynamics per aircraft phase.
   */
  function PhysicsSystem() {}

  PhysicsSystem.prototype.stepTurn = function (entity, dtSeconds) {
    const traits = entity.traits;
    const targetHdg = FlightStrip.UTILS.normalizeHdg(
      traits.targetHdg !== undefined ? traits.targetHdg : entity.hdg
    );
    const turnRate = Number.isFinite(traits.turnRateDegPerSec)
      ? traits.turnRateDegPerSec
      : 3;
    const maxTurnStep = turnRate * dtSeconds;

    let delta = 0;
    if (traits.turnDir === "L") {
      const leftMag = (entity.hdg - targetHdg + 360) % 360;
      if (leftMag <= maxTurnStep) {
        delta = -leftMag;
        traits.turnDir = null;
      } else {
        delta = -maxTurnStep;
      }
    } else if (traits.turnDir === "R") {
      const rightMag = (targetHdg - entity.hdg + 360) % 360;
      if (rightMag <= maxTurnStep) {
        delta = rightMag;
        traits.turnDir = null;
      } else {
        delta = maxTurnStep;
      }
    } else {
      const shortest = ((targetHdg - entity.hdg + 540) % 360) - 180;
      if (Math.abs(shortest) <= maxTurnStep) {
        delta = shortest;
      } else {
        delta = Math.sign(shortest) * maxTurnStep;
      }
    }

    if (delta !== 0) {
      const wrappedNext = (((entity.hdg + delta) % 360) + 360) % 360;
      entity.hdg = FlightStrip.UTILS.normalizeHdg(wrappedNext);
    }
  };

  PhysicsSystem.prototype.stepAircraft = function (entity, dtSeconds, weather) {
    const t = entity.traits;
    const phase = t.phase || PHASE.FLYING;

    if (
      phase === PHASE.PARKED ||
      phase === PHASE.READYING ||
      phase === PHASE.READY ||
      phase === PHASE.SHUTDOWN
    ) {
      t.iasKts = 0;
      t.tasKts = 0;
      t.gsKts = 0;
      t.speedKts = 0;
      t.fuelFlowKgPerHr = 0;
      t.projectedTrack = { x: entity.x, y: entity.y };
      return;
    }

    if (
      phase === PHASE.PUSHBACK ||
      phase === PHASE.TAXI_OUT ||
      phase === PHASE.TAXI_IN ||
      phase === PHASE.BEFORE_TAKEOFF
    ) {
      this.stepTurn(entity, dtSeconds);
      const defaultSpd =
        phase === PHASE.PUSHBACK
          ? 5
          : phase === PHASE.BEFORE_TAKEOFF
          ? 0
          : 15;
      const groundTarget =
        t.targetGsKts !== undefined ? t.targetGsKts : defaultSpd;
      t.iasKts = 0;
      t.tasKts = 0;
      t.gsKts = groundTarget;
      t.speedKts = groundTarget;
      t.fuelFlowKgPerHr = phase === PHASE.PUSHBACK ? 0 : 300;

      const mps = groundTarget * KNOTS_TO_MPS;
      const rad = (entity.hdg * Math.PI) / 180;
      entity.x += Math.sin(rad) * mps * dtSeconds;
      entity.y += Math.cos(rad) * mps * dtSeconds;
      t.projectedTrack = {
        x: entity.x + Math.sin(rad) * mps * 30,
        y: entity.y + Math.cos(rad) * mps * 30,
      };
      return;
    }

    // Airborne or Take-Off / Landing
    if (
      phase === PHASE.FLYING &&
      t.routing &&
      Array.isArray(t.routing.waypoints) &&
      t.routing.waypoints.length > 0 &&
      !t.turnDir
    ) {
      const wp = t.routing.waypoints[0];
      const dx = wp.x - entity.x;
      const dy = wp.y - entity.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 500) {
        t.routing.waypoints.shift();
        if (t.routing.waypoints.length === 0) {
          if (t.routing.kind === "APPROACH") {
            t.phase = PHASE.LANDING;
          }
          if (!t.routing.hold) {
            t.routing = null;
          }
        }
      } else {
        const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
        t.targetHdg = FlightStrip.UTILS.normalizeHdg(bearing);
      }
    }

    this.stepTurn(entity, dtSeconds);

    const model = FlightStrip.SIM.getAircraftModel(t.acType);
    const vs = FlightStrip.SIM.computeVSpeeds(t.acType, t.weightKg);

    if (phase === PHASE.TAKE_OFF && (!t.targetIasKts || t.targetIasKts < 180)) {
      t.targetIasKts = model?.speeds?.climbIasKts || 250;
    }

    // Altitude update (feet)
    const targetAlt = Number.isFinite(t.targetAlt) ? t.targetAlt : entity.z;
    const climbRateFps = (t.climbRateFpm || 1500) / 60;
    const maxAltStep = climbRateFps * dtSeconds;
    const altDiff = targetAlt - entity.z;

    const canClimb =
      phase !== PHASE.TAKE_OFF || (t.iasKts || 0) >= (vs?.vrKts || 120);
    if (canClimb) {
      if (Math.abs(altDiff) <= maxAltStep) {
        entity.z = targetAlt;
      } else {
        entity.z += Math.sign(altDiff) * maxAltStep;
      }
    }

    // IAS update
    const currentIas = Number.isFinite(t.iasKts) ? t.iasKts : t.speedKts || 210;
    const rawTargetIas = Number.isFinite(t.targetIasKts)
      ? t.targetIasKts
      : currentIas;
    const clampedTargetIas =
      phase === PHASE.TAKE_OFF || phase === PHASE.LANDING
        ? Math.max(0, rawTargetIas)
        : FlightStrip.SIM.clampIasForModel(rawTargetIas, t.acType, t.weightKg);

    const accelStep = (t.accelRateKtsPerSec || 5) * dtSeconds;
    const iasDiff = clampedTargetIas - currentIas;
    const nextIas =
      Math.abs(iasDiff) <= accelStep
        ? clampedTargetIas
        : currentIas + Math.sign(iasDiff) * accelStep;

    const tasKts = FlightStrip.SIM.iasToTasKts(nextIas, entity.z);
    const wind = weather ? weather.getWind() : { dirDeg: 0, speedKts: 0 };
    const gsKts = FlightStrip.SIM.tasToGsKts(
      tasKts,
      entity.hdg,
      wind.dirDeg,
      wind.speedKts
    );

    t.iasKts = nextIas;
    t.tasKts = tasKts;
    t.gsKts = gsKts;
    t.speedKts = gsKts;

    // Altitude-dependent fuel burn (lower air density at altitude = more efficient fuel flow)
    const altClamped = Math.max(0, Math.min(45000, entity.z));
    const sigma = Math.pow(Math.max(0.15, 1 - 6.8755856e-6 * altClamped), 4.2561);
    const baseFlow = model?.fuelFlowKgPerHr ?? 2500;
    const effectiveFlow = baseFlow * Math.sqrt(sigma);
    t.fuelFlowKgPerHr = effectiveFlow;
    if (Number.isFinite(t.fuelKg)) {
      const burned = (effectiveFlow / 3600) * dtSeconds;
      t.fuelKg = Math.max(0, t.fuelKg - burned);
      if (Number.isFinite(t.weightKg)) {
        t.weightKg = Math.max(model?.weightsKg?.empty || 0, t.weightKg - burned);
      }
    }

    // Stall margin tracking
    t.stallMarginKts = nextIas - (vs?.minIasKts || 120);

    // Position update (meters) driven by Ground Speed (GS)
    const speedMps = gsKts * KNOTS_TO_MPS;
    const rad = (entity.hdg * Math.PI) / 180;
    entity.x += Math.sin(rad) * speedMps * dtSeconds;
    entity.y += Math.cos(rad) * speedMps * dtSeconds;

    // 60-second projected track
    t.projectedTrack = {
      x: entity.x + Math.sin(rad) * speedMps * 60,
      y: entity.y + Math.cos(rad) * speedMps * 60,
    };
  };

  FlightStrip.PhysicsSystem = PhysicsSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
