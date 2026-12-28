(function (root) {
  "use strict";

  const ENTITY_TYPE = Object.freeze({
    META: 0,
    TAG: 1,
    LABEL: 100,
    GEO: 200,
    CONSTRUCT: 300,
    AIRPORT: Object.freeze({
      MARKER: 400,
      RUNWAY: 401,
      TAXIWAY: 402,
      LANE: 403,
      ROAD: 404,
      PAVEMENT: 405,
      APRON: 406,
      STAND: 407,
      TOWER: 411,
      HANGAR: 412,
      FIRE_STATION: 413,
      FBO: 414,
      TERMINAL: 415,
      CARGO: 416,
      MILITARY: 417,
    }),
    NAVAID: Object.freeze({
      FIX: 501,
      RNAV: 502,
      NDB: 503,
      VOR: 504,
      VOR_DME: 505,
      VOR_TAC: 506,
      ILS: 507,
      ILS_LOC: 508,
    }),
    VEHICLE: Object.freeze({
      GENERIC: 600,
    }),
    AIRCRAFT: Object.freeze({
      GENERIC: 700,
      PROP: 701,
      ROTARY: 702,
      TURBOPROP: 703,
      JET: 704,
    }),
  });

  const AIRCRAFT_PHASE = Object.freeze({
    PARKED: "parked",
    READYING: "readying",
    READY: "ready",
    PUSHBACK: "pushback",
    TOWED: "pushback",
    TAXI: "taxi-out",
    TAXI_OUT: "taxi-out",
    BEFORE_TAKEOFF: "before-takeoff",
    TAKE_OFF: "take-off",
    INBOUND: "inbound",
    FLYING: "flying",
    OUTBOUND: "outbound",
    LANDING: "landing",
    TAXI_IN: "taxi-in",
    SHUTDOWN: "shutdown",
  });

  const FlightStrip = (root.FlightStrip = root.FlightStrip || {});
  FlightStrip.AIRCRAFT_PHASE = AIRCRAFT_PHASE;

  FlightStrip.MESSAGE_GRAVITY = Object.freeze({
    GREEN: "green",   // Standard 5x5 / low impact
    YELLOW: "yellow", // Poor transmission (<5x5) / medium impact
    RED: "red",       // Distressed / high impact (emergency)
  });

  FlightStrip.MESSAGE_URGENCY = Object.freeze({
    LOW: 1,
    NORMAL: 2,
    HIGH: 3,
    MAX: 4,
  });

  FlightStrip.KEYBINDINGS = {
    TIME_1X: "F1",
    TIME_2X: "F2",
    TIME_4X: "F3",
  };

  FlightStrip.setKeybinding = function (action, key) {
    if (action in FlightStrip.KEYBINDINGS && typeof key === "string" && key.trim()) {
      FlightStrip.KEYBINDINGS[action] = key.trim();
    }
  };

  FlightStrip.UTILS = {
    /**
     * Normalize a heading in degrees into [0, 360).
     * Negative, NaN, or non-finite values are invalid and fall back to 0.
     * @param {number} hdg
     * @returns {number}
     */
    normalizeHdg(hdg) {
      const isBlankOrBool =
        hdg === null ||
        hdg === undefined ||
        typeof hdg === "boolean" ||
        (typeof hdg === "string" && hdg.trim() === "");
      const value = isBlankOrBool ? NaN : Number(hdg);

      if (!Number.isFinite(value) || value < 0) {
        console.error("[UTIL].normalizeHdg: Invalid heading:", hdg);
        return 0;
      }

      return value % 360;
    },
  };

  FlightStrip.SIM = FlightStrip.SIM || {};

  root.ENTITY_TYPE = ENTITY_TYPE;
})(typeof globalThis !== "undefined" ? globalThis : window);
