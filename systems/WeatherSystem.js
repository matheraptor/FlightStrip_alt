(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  /**
   * Manages sector weather state (wind, visibility, ceiling, severity).
   * @param {Object} [options]
   */
  function WeatherSystem(options) {
    const opts = options || {};
    this.windDirDeg = Number.isFinite(opts.windDirDeg) ? opts.windDirDeg : 270;
    this.windSpeedKts = Number.isFinite(opts.windSpeedKts) ? opts.windSpeedKts : 10;
    this.visibilitySm = Number.isFinite(opts.visibilitySm) ? opts.visibilitySm : 10;
    this.ceilingFt = Number.isFinite(opts.ceilingFt) ? opts.ceilingFt : 4000;
  }

  WeatherSystem.prototype.getSeverity = function () {
    if (this.visibilitySm < 3 || this.ceilingFt < 1000) return "IMC";
    if (this.visibilitySm < 5 || this.ceilingFt < 3000) return "MVMC";
    return "VMC";
  };

  WeatherSystem.prototype.isPoorWeather = function () {
    return this.getSeverity() !== "VMC";
  };

  WeatherSystem.prototype.getWind = function () {
    return {
      dirDeg: this.windDirDeg,
      speedKts: this.windSpeedKts,
    };
  };

  FlightStrip.WeatherSystem = WeatherSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
