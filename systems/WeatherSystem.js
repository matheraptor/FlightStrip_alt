(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  /**
   * Manages sector weather state (wind, visibility, ceiling, OAT, METAR/TAF)
   * as the single source of truth for both ATC wind readouts and airport weather displays.
   * @param {Object} [options]
   */
  function WeatherSystem(options) {
    const opts = options || {};
    this.windDirDeg = Number.isFinite(opts.windDirDeg) ? opts.windDirDeg : 270;
    this.windSpeedKts = Number.isFinite(opts.windSpeedKts) ? opts.windSpeedKts : 10;
    this.visibilitySm = Number.isFinite(opts.visibilitySm) ? opts.visibilitySm : 10;
    this.ceilingFt = Number.isFinite(opts.ceilingFt) ? opts.ceilingFt : 4000;
    this.oatC = Number.isFinite(opts.oatC) ? opts.oatC : 18;
    this.dewpointC = Number.isFinite(opts.dewpointC) ? opts.dewpointC : 8;
    this.altimeterInHg = Number.isFinite(opts.altimeterInHg) ? opts.altimeterInHg : 29.92;
    this.clouds = opts.clouds || "FEW040";
    this.precipitation = opts.precipitation || "";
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

  WeatherSystem.prototype.generateMetar = function (icao, simClockMs) {
    const code = String(icao || "SDJS").toUpperCase();
    const d = new Date(Number.isFinite(simClockMs) ? simClockMs : Date.now());
    const day = String(d.getUTCDate()).padStart(2, "0");
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const wDir = String(Math.round(this.windDirDeg)).padStart(3, "0");
    const wSpd = String(Math.round(this.windSpeedKts)).padStart(2, "0");
    const vis = `${Math.round(this.visibilitySm)}SM`;
    const wx = this.precipitation ? ` ${this.precipitation}` : "";
    const altStr = `A${Math.round(this.altimeterInHg * 100)}`;
    const temp = String(Math.round(this.oatC)).padStart(2, "0");
    const dew = String(Math.round(this.dewpointC)).padStart(2, "0");
    return `${code} ${day}${hh}${mm}Z ${wDir}${wSpd}KT ${vis}${wx} ${this.clouds} ${temp}/${dew} ${altStr}`;
  };

  WeatherSystem.prototype.generateTaf = function (icao, simClockMs) {
    const code = String(icao || "SDJS").toUpperCase();
    const d = new Date(Number.isFinite(simClockMs) ? simClockMs : Date.now());
    const day = String(d.getUTCDate()).padStart(2, "0");
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const endDay = String(new Date(d.getTime() + 24 * 3600000).getUTCDate()).padStart(2, "0");
    const wDir = String(Math.round(this.windDirDeg)).padStart(3, "0");
    const wSpd = String(Math.round(this.windSpeedKts)).padStart(2, "0");
    const vis = `${Math.round(this.visibilitySm)}SM`;
    return `TAF ${code} ${day}${hh}00Z ${day}${hh}/${endDay}${hh} ${wDir}${wSpd}KT ${vis} ${this.clouds} TEMPO ${day}${hh}/${endDay}${hh} ${wDir}${String(Math.round(this.windSpeedKts + 5)).padStart(2, "0")}KT`;
  };

  WeatherSystem.prototype.emitWeatherReport = function (
    airportEntity,
    events,
    simClockMs
  ) {
    const icao = airportEntity?.traits?.icao || airportEntity?.id || "SDJS";
    const metar = this.generateMetar(icao, simClockMs);
    const taf = this.generateTaf(icao, simClockMs);
    if (airportEntity?.traits) {
      airportEntity.traits.metar = metar;
      airportEntity.traits.taf = taf;
    }
    if (events) {
      events.emit("weather_metar", { icao, metar, taf, entity: airportEntity });
    }
    return { metar, taf };
  };

  FlightStrip.WeatherSystem = WeatherSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
