(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  function formatUtcTimestamp(ms) {
    const d = new Date(Number.isFinite(ms) ? ms : Date.now());
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const ss = String(d.getUTCSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  /**
   * Lightweight, ephemeral procedural event engine with progress timers,
   * direct cascading triggers, and signal broadcasting.
   */
  function EventSystem() {
    this._listeners = new Map();
    this._signalListeners = new Map();
    this._scheduled = [];
    this._activeEvents = [];
    this._nextId = 1;
    this._clockProvider = () => Date.now();
  }

  EventSystem.prototype.setClockProvider = function (fn) {
    if (typeof fn === "function") {
      this._clockProvider = fn;
    }
  };

  EventSystem.prototype.getUtcTimestamp = function () {
    return formatUtcTimestamp(this._clockProvider());
  };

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
    const timestampUtc =
      payload && payload.timestampUtc ? payload.timestampUtc : this.getUtcTimestamp();
    const enriched =
      payload && typeof payload === "object"
        ? { ...payload, timestampUtc }
        : { value: payload, timestampUtc };
    for (const fn of list.slice()) {
      fn(enriched);
    }
  };

  EventSystem.prototype.onSignal = function (signalName, handler) {
    if (typeof handler !== "function") return;
    let list = this._signalListeners.get(signalName);
    if (!list) {
      list = [];
      this._signalListeners.set(signalName, list);
    }
    list.push(handler);
  };

  EventSystem.prototype.emitSignal = function (signalName, payload) {
    const list = this._signalListeners.get(signalName);
    if (list) {
      for (const fn of list.slice()) {
        fn(payload);
      }
    }
    // Also notify active ephemeral events sensitive to this signal
    for (const ev of this._activeEvents.slice()) {
      if (ev.sensitiveSignals && ev.sensitiveSignals.includes(signalName)) {
        if (typeof ev.onSignal === "function") {
          ev.onSignal(signalName, payload, ev, this);
        }
      }
    }
  };

  /**
   * Dispatch a lightweight ephemeral event with a progress timer.
   * Automatically fades out upon completion and fires cascading triggers/signals.
   */
  EventSystem.prototype.dispatchEvent = function (spec) {
    const s = spec || {};
    const ev = {
      id: s.id || `evt_${this._nextId++}`,
      type: s.type || "generic_event",
      entityId: s.entityId || null,
      timestampUtc: this.getUtcTimestamp(),
      elapsedSec: 0,
      durationSec: Math.max(0.01, Number(s.durationSec) || 0.01),
      progress: 0,
      payload: s.payload || {},
      triggers: Array.isArray(s.triggers) ? s.triggers.slice() : [],
      sensitiveSignals: Array.isArray(s.sensitiveSignals)
        ? s.sensitiveSignals.slice()
        : [],
      emitsSignal: s.emitsSignal || null,
      onProgress: s.onProgress || null,
      onSignal: s.onSignal || null,
      onComplete: s.onComplete || null,
      state: "active",
    };

    this._activeEvents.push(ev);
    return ev;
  };

  EventSystem.prototype.getActiveEvents = function (entityId) {
    if (!entityId) return this._activeEvents.slice();
    return this._activeEvents.filter((e) => e.entityId === entityId);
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

    // 1. Legacy scheduled one-shots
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

    // 2. Active ephemeral events with progress timers
    const completed = [];
    const stillActive = [];
    for (const ev of this._activeEvents) {
      ev.elapsedSec += dtSeconds;
      ev.progress = Math.min(1, ev.elapsedSec / ev.durationSec);
      if (typeof ev.onProgress === "function") {
        ev.onProgress(ev, this);
      }
      if (ev.elapsedSec >= ev.durationSec) {
        ev.state = "completed";
        completed.push(ev);
      } else {
        stillActive.push(ev);
      }
    }
    this._activeEvents = stillActive;

    for (const ev of completed) {
      if (typeof ev.onComplete === "function") {
        ev.onComplete(ev, this);
      }
      this.emit(ev.type, { ...ev.payload, event: ev, entityId: ev.entityId });
      if (ev.emitsSignal) {
        this.emitSignal(ev.emitsSignal, {
          ...ev.payload,
          entityId: ev.entityId,
          sourceEvent: ev.type,
        });
      }
      for (const child of ev.triggers) {
        const childSpec =
          typeof child === "function" ? child(ev, this) : child;
        if (childSpec) {
          this.dispatchEvent(childSpec);
        }
      }
    }
  };

  FlightStrip.EventSystem = EventSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
