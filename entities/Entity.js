(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const ENTITY_TYPE = root.ENTITY_TYPE;

  /**
   * Core simulation entity.
   * Positions (x, y) are in meters; altitude/elevation (z) is in feet;
   * heading (hdg) is in degrees strictly within [0, 360).
   * @param {Object} [data]
   */
  function Entity(data) {
    this.initialize(data);
  }

  Entity.prototype.initialize = function (data) {
    const src = data && typeof data === "object" ? data : {};

    if (typeof src.id === "string" && src.id.length > 0) {
      this.id = src.id;
    } else if (Number.isFinite(src.id)) {
      this.id = src.id;
    } else {
      this.id = Date.now();
    }

    this.type = Number.isFinite(src.type) ? src.type : ENTITY_TYPE.META;
    this.x = Number.isFinite(Number(src.x)) ? Number(src.x) : 0;
    this.y = Number.isFinite(Number(src.y)) ? Number(src.y) : 0;
    this.z = Number.isFinite(Number(src.z)) ? Number(src.z) : 0;

    const rawHdg = src.hdg !== undefined ? src.hdg : 0;
    this.hdg = FlightStrip.UTILS.normalizeHdg(rawHdg);

    this.traits =
      src.traits && typeof src.traits === "object"
        ? structuredClone(src.traits)
        : {};
  };

  Entity.prototype.toJSON = function () {
    return {
      id: this.id,
      type: this.type,
      x: this.x,
      y: this.y,
      z: this.z,
      hdg: this.hdg,
      traits: structuredClone(this.traits),
    };
  };

  Entity.fromJSON = function (json) {
    return new Entity(json);
  };

  root.Entity = Entity;
  FlightStrip.Entity = Entity;
})(typeof globalThis !== "undefined" ? globalThis : window);
