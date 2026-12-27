(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  /**
   * Lightweight pub/sub and timed event bus for organic & manual simulation events.
   */
  function EventSystem() {
    this._listeners = new Map();
    this._scheduled = [];
  }

  EventSystem.prototype.on = function (eventName, handler) {
    if (typeof handler !== "function") return;
    let list = this._listeners.get(eventName);
    if (!list) {
      list = [];
      this._listeners.set(eventName, list);
    }
    list.push(handler);
  };

  EventSystem.prototype.off = function (eventName, handler) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    this._listeners.set(
      eventName,
      list.filter((fn) => fn !== handler)
    );
  };

  EventSystem.prototype.emit = function (eventName, payload) {
    const list = this._listeners.get(eventName);
    if (!list) return;
    for (const fn of list.slice()) {
      fn(payload);
    }
  };

  EventSystem.prototype.schedule = function (eventName, payload, delaySeconds) {
    this._scheduled.push({
      eventName,
      payload,
      remainingSec: Math.max(0, Number(delaySeconds) || 0),
    });
  };

  EventSystem.prototype.step = function (dtSeconds) {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return;
    const due = [];
    const pending = [];

    for (const item of this._scheduled) {
      item.remainingSec -= dtSeconds;
      if (item.remainingSec <= 0) {
        due.push(item);
      } else {
        pending.push(item);
      }
    }

    this._scheduled = pending;
    for (const item of due) {
      this.emit(item.eventName, item.payload);
    }
  };

  FlightStrip.EventSystem = EventSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
