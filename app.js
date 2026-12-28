(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  async function loadJson(relativePath) {
    if (typeof require === "function") {
      try {
        const fs = require("fs");
        const path = require("path");
        const parts = relativePath.split("/");
        const raw = fs.readFileSync(path.join(process.cwd(), ...parts), "utf8");
        return JSON.parse(raw);
      } catch (_err) {
        // Fall through to fetch
      }
    }
    const resp = await fetch(relativePath);
    if (!resp.ok) {
      throw new Error(`Failed to load ${relativePath} (${resp.status})`);
    }
    return resp.json();
  }

  function setLoadProgress(pct, message, isError) {
    const bar = document.getElementById("loadscreen-bar-fill");
    const pctEl = document.getElementById("loadscreen-pct");
    const logEl = document.getElementById("loadscreen-log");
    if (bar && Number.isFinite(pct)) {
      bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }
    if (pctEl && Number.isFinite(pct)) {
      pctEl.textContent = `${Math.round(pct)}%`;
    }
    if (message) {
      if (isError) console.error("[LOAD]", message);
      else console.log("[LOAD]", message);
      if (logEl) {
        const li = document.createElement("li");
        li.textContent = message;
        if (isError) li.classList.add("load-error");
        logEl.appendChild(li);
        logEl.scrollTop = logEl.scrollHeight;
      }
    }
  }

  async function bootstrap() {
    const loadStartMs = Date.now();
    const minLoadMs = Number.isFinite(root.FlightStrip?.LOADSCREEN_MIN_MS)
      ? root.FlightStrip.LOADSCREEN_MIN_MS
      : 3000;
    setLoadProgress(10, "Initializing UI bindings...");
    const loadscreen = document.getElementById("loadscreen");
    const canvas = document.getElementById("radar-canvas");
    const stripListEl = document.getElementById("strip-list");
    const commandForm = document.getElementById("command-form");
    const commandInput = document.getElementById("command-input");
    const commandStatus = document.getElementById("command-status");
    const commandLog = document.getElementById("command-log");
    const toggleRwyLabels = document.getElementById("toggle-rwy-labels");
    const toggleAirportIds = document.getElementById("toggle-airport-ids");
    const toggleTrack = document.getElementById("toggle-track");
    const toggleHistory = document.getElementById("toggle-history");
    const toggleSids = document.getElementById("toggle-sids");
    const toggleStars = document.getElementById("toggle-stars");
    const navaidTogglesEl = document.getElementById("navaid-toggles");
    const commandHelpBtn = document.getElementById("command-help-btn");
    const commandHelpWindow = document.getElementById("command-help-window");
    const commandHelpClose = document.getElementById("command-help-close");
    const commandHelpList = document.getElementById("command-help-list");
    const airportInfoWindow = document.getElementById("airport-info-window");
    const airportWindowTitle = document.getElementById("airport-window-title");
    const airportWindowBody = document.getElementById("airport-window-body");
    const airportWindowClose = document.getElementById("airport-window-close");
    const sectorInfoBtn = document.getElementById("sector-info-btn");
    const sectorInfoWindow = document.getElementById("sector-info-window");
    const sectorInfoBody = document.getElementById("sector-info-body");
    const sectorInfoClose = document.getElementById("sector-info-close");
    const pauseBtn = document.getElementById("pause-btn");
    const simClockBtn = document.getElementById("sim-clock-btn");
    const ctxMenuEl = document.getElementById("contextual-cmd-menu");
    const ctxFlightHeader = document.getElementById("ctx-flight-header");
    const ctxRequestText = document.getElementById("ctx-request-text");
    const ctxClearancePreview = document.getElementById("ctx-clearance-preview");
    const ctxOptionsList = document.getElementById("ctx-options-list");
    const numPickerWindow = document.getElementById("number-picker-window");
    const numPickerTitle = document.getElementById("number-picker-title");
    const numPickerDigitsEl = document.getElementById("number-picker-digits");
    const numPickerClose = document.getElementById("number-picker-close");
    const numPickerApply = document.getElementById("number-picker-apply");
    const speedBtns = Array.from(document.querySelectorAll(".speed-btn"));
    const snapshotBtn = document.getElementById("snapshot-btn");
    const restoreBtn = document.getElementById("restore-btn");

    setLoadProgress(25, "Loading sector, aircraft, and rules configs...");
    const [sectorJson, aircraftJson, rulesJson] = await Promise.all([
      loadJson("data/sector.json"),
      loadJson("data/aircraft.json"),
      loadJson("data/rules.json"),
    ]);
    setLoadProgress(50, "Registering aircraft catalog, operators & rules...");
    FlightStrip.SIM.loadAircraftCatalog(aircraftJson);
    FlightStrip.SIM.loadRules(rulesJson);
    setLoadProgress(65, "Hydrating sector entities...");
    const sectorEntities = FlightStrip.SIM.loadSector(sectorJson);

    const sim = new FlightStrip.SimulationSystem(sectorEntities);

    // 1. AAL123: scheduled to depart for EGLL
    const testAc = sim.spawnTestAircraft({
      id: "AAL123",
      callsign: "AAL123",
      acType: "B738",
      opType: "DEP",
      phase: root.FlightStrip.AIRCRAFT_PHASE.PARKED,
      operatorType: root.FlightStrip.OPERATOR_TYPE.AIRLINE,
      icao: "EGLL",
      sidStar: "MERIT1",
      filedFl: 350,
      standId: "B14",
      plannedBlockOutMs: Date.now() + 12 * 60000,
      x: 200,
      y: 150,
      z: 120,
      hdg: 270,
    });
    sim.operators.dispatchFlight(testAc, sim.entities[0], sim.weather, sim.events);

    // 2. DAL321: arriving from KLAX, spawns as unhanded green blip at 15 nm edge with Center -> hands off to Approach
    sim.spawnTestAircraft({
      id: "DAL321",
      callsign: "DAL321",
      acType: "A320",
      opType: "ARR",
      phase: root.FlightStrip.AIRCRAFT_PHASE.FLYING,
      flightSubPhase: "descending",
      handed: false,
      controller: "center",
      operatorType: root.FlightStrip.OPERATOR_TYPE.AIRLINE,
      icao: "KLAX",
      sidStar: "MERIT2",
      filedFl: 340,
      plannedGate: "A04",
      x: -25500,
      y: -9300,
      z: 6000,
      hdg: 70,
      iasKts: 220,
      targetAlt: 4000,
    });

    sim.events.on("ifr_clearance_requested", ({ message, timestampUtc }) => {
      commandStatus.textContent = message;
      appendLog(message, "normal", timestampUtc);
      renderContextualMenu();
    });

    sim.events.on("radio_message", ({ message, tone, gravity, timestampUtc }) => {
      const resolvedTone =
        tone ||
        (gravity === "red"
          ? "distressed"
          : gravity === "yellow"
          ? "noisy"
          : "normal");
      commandStatus.textContent = message;
      appendLog(message, resolvedTone, timestampUtc);
      renderContextualMenu();
    });

    // Guarantee AAL123 calls in for IFR clearance within the first 2 minutes if not yet requested
    sim.events.schedule("need_ifr_clearance", { entityId: "AAL123" }, 12);

    const radar = new FlightStrip.RadarRenderSystem(canvas, {
      sectorRangeNm: sectorJson.range,
      selectedEntityId: testAc.id,
    });

    const cmdSys = new FlightStrip.CommandSystem(sim);
    let lastSnapshot = null;
    let paused = false;
    let timeScale = 1;
    let clockUseLocal = false;
    let lastStripsHtml = "";
    let ctxPage = 0;
    let ctxCategory = null;
    let pickerState = null;
    let currentCtxBindings = new Map();

    function renderNumberPickerDigits() {
      if (!pickerState) return;
      numPickerDigitsEl.innerHTML = pickerState.digits
        .map(
          (val, idx) => `<div class="fl-digit-col">
            <button type="button" data-num-idx="${idx}" data-num-dir="1">+</button>
            <span class="fl-digit-val">${val}</span>
            <button type="button" data-num-idx="${idx}" data-num-dir="-1">-</button>
          </div>`
        )
        .join("");
    }

    function openNumberPicker(config) {
      const count = config.digitsCount || 3;
      const maxDigit = Number.isFinite(config.maxDigit) ? config.maxDigit : 9;
      const raw = String(config.initialValue ?? "")
        .replace(/\D/g, "")
        .padStart(count, "0")
        .slice(-count);
      pickerState = {
        digits: raw.split("").map((d) => Math.min(maxDigit, Number(d) || 0)),
        maxDigit,
        onApply: config.onApply,
      };
      numPickerTitle.textContent = config.title || "SELECT VALUE";
      numPickerApply.textContent = config.applyLabel || "Apply";
      renderNumberPickerDigits();
      numPickerWindow.classList.remove("hidden");
    }

    numPickerWindow.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-num-idx]");
      if (!btn || !pickerState) return;
      const idx = Number(btn.dataset.numIdx);
      const dir = Number(btn.dataset.numDir);
      const mod = pickerState.maxDigit + 1;
      pickerState.digits[idx] = (pickerState.digits[idx] + dir + mod) % mod;
      renderNumberPickerDigits();
    });

    numPickerClose.addEventListener("click", () => {
      numPickerWindow.classList.add("hidden");
      pickerState = null;
    });

    numPickerApply.addEventListener("click", () => {
      if (!pickerState) return;
      const valueStr = pickerState.digits.join("");
      const cb = pickerState.onApply;
      numPickerWindow.classList.add("hidden");
      pickerState = null;
      if (typeof cb === "function") cb(valueStr);
    });

    function runCommandString(raw) {
      const result = cmdSys.execute(raw);
      const ts = sim.formatClock(false).time;
      commandStatus.textContent = result.message;
      appendLog(result.message, result.confused ? "noisy" : "player", ts);
      if (result.readback) {
        const g = result.readbackMeta?.gravity;
        const rbTone =
          g === "red" ? "distressed" : g === "yellow" ? "noisy" : "normal";
        appendLog(result.readback, rbTone, ts);
      }
      renderContextualMenu();
      return result;
    }

    function renderContextualMenu() {
      const ac = radar.selectedEntityId
        ? sim.findAircraft(radar.selectedEntityId)
        : null;
      if (!ac) {
        ctxMenuEl.classList.add("hidden");
        currentCtxBindings.clear();
        return;
      }

      ctxMenuEl.classList.remove("hidden");
      const t = ac.traits || {};
      const cs = t.callsign || String(ac.id);
      const fl = String(Math.round((ac.z || 0) / 100)).padStart(3, "0");
      const sq = t.squawk || "----";
      const standOrPos = t.phase === root.FlightStrip.AIRCRAFT_PHASE.PARKED
        ? `Stand ${t.standId || t.plannedGate || "--"}`
        : `FL${fl}`;
      ctxFlightHeader.textContent = `${cs} | ${t.acType || "----"} | ${(t.phase || "").toUpperCase()} | ${standOrPos} | SQ ${sq}`;

      ctxRequestText.className = "ctx-request-text";
      if (!cmdSys.isControlledByPlayer(ac)) {
        const ctrl = (t.controller || "tower").toUpperCase();
        ctxRequestText.textContent = `With ${ctrl} (AI) — not on your frequency.`;
      } else if (t.lastPilotMessage && t.lastPilotMessage.text) {
        ctxRequestText.textContent = t.lastPilotMessage.text;
        if (t.lastPilotMessage.tone) {
          ctxRequestText.classList.add(t.lastPilotMessage.tone);
        }
      } else {
        ctxRequestText.textContent = "No pending request (crew busy).";
      }

      if (ctxCategory === "ifr_clearance" || ctxCategory === "ifr_route") {
        ctxClearancePreview.textContent = cmdSys.getIfrDraftPreview(ac);
        ctxClearancePreview.classList.remove("hidden");
      } else {
        ctxClearancePreview.textContent = "";
        ctxClearancePreview.classList.add("hidden");
      }

      const allOpts = cmdSys.getContextualOptions(ac, ctxCategory);
      const pageSize = 8;
      const totalPages = Math.max(1, Math.ceil(allOpts.length / pageSize));
      if (ctxPage >= totalPages) ctxPage = totalPages - 1;
      if (ctxPage < 0) ctxPage = 0;

      const slice = allOpts.slice(ctxPage * pageSize, (ctxPage + 1) * pageSize);
      currentCtxBindings.clear();
      const rows = [];

      slice.forEach((opt, i) => {
        const keyNum = String(i + 1);
        currentCtxBindings.set(keyNum, opt);
        const disabledAttr = opt.disabled ? " disabled" : "";
        rows.push(
          `<button type="button" class="ctx-option-btn" data-ctx-key="${keyNum}"${disabledAttr}>
            <span class="ctx-option-key">${keyNum}</span>
            <span>${opt.label}</span>
          </button>`
        );
      });

      if (ctxPage > 0) {
        currentCtxBindings.set("9", { type: "prev" });
        rows.push(
          `<button type="button" class="ctx-option-btn" data-ctx-key="9">
            <span class="ctx-option-key">9</span>
            <span>Previous page...</span>
          </button>`
        );
      }
      if (ctxPage < totalPages - 1) {
        currentCtxBindings.set("0", { type: "next" });
        rows.push(
          `<button type="button" class="ctx-option-btn" data-ctx-key="0">
            <span class="ctx-option-key">0</span>
            <span>Next page...</span>
          </button>`
        );
      }

      ctxOptionsList.innerHTML = rows.join("");
    }

    function activateCtxKey(key) {
      const action = currentCtxBindings.get(key);
      if (!action || action.disabled) return false;
      if (action.type === "next") {
        ctxPage++;
        renderContextualMenu();
        return true;
      }
      if (action.type === "prev") {
        ctxPage = Math.max(0, ctxPage - 1);
        renderContextualMenu();
        return true;
      }
      if (action.action === "category") {
        ctxCategory = action.category;
        ctxPage = 0;
        renderContextualMenu();
        return true;
      }
      if (action.action === "back") {
        ctxCategory = null;
        ctxPage = 0;
        renderContextualMenu();
        return true;
      }
      if (action.action === "set_ifr_route") {
        const ac = sim.findAircraft(radar.selectedEntityId);
        if (ac) {
          if (!ac.traits.ifrDraft) ac.traits.ifrDraft = {};
          ac.traits.ifrDraft.route = action.route;
          ctxCategory = "ifr_clearance";
          ctxPage = 0;
          renderContextualMenu();
        }
        return true;
      }
      if (action.action === "manual_fl") {
        const ac = sim.findAircraft(radar.selectedEntityId);
        if (ac) {
          openNumberPicker({
            title: "SELECT FL",
            digitsCount: 3,
            maxDigit: 9,
            initialValue: Math.round((ac.traits?.targetAlt ?? ac.z ?? 4000) / 100),
            applyLabel: "Assign FL",
            onApply: (flStr) => {
              const flVal = Number(flStr);
              const verb = flVal * 100 >= ac.z ? "CM" : "DM";
              const cs = ac.traits?.callsign || String(ac.id);
              runCommandString(`${cs} ${verb} ${flStr}`);
            },
          });
        }
        return true;
      }
      if (action.action === "number_picker") {
        const ac = sim.findAircraft(radar.selectedEntityId);
        if (!ac) return false;
        if (!ac.traits.ifrDraft) ac.traits.ifrDraft = {};
        if (action.pickerKind === "ifr_init_fl") {
          openNumberPicker({
            title: "INITIAL CLIMB FL",
            digitsCount: 3,
            maxDigit: 9,
            initialValue: ac.traits.ifrDraft.initFl || "100",
            applyLabel: "Set Altitude",
            onApply: (flStr) => {
              ac.traits.ifrDraft.initFl = flStr;
              renderContextualMenu();
            },
          });
        } else if (action.pickerKind === "ifr_expect_min") {
          openNumberPicker({
            title: "EXPECT CRUISE IN (MIN)",
            digitsCount: 2,
            maxDigit: 9,
            initialValue: ac.traits.ifrDraft.expectMin ?? 10,
            applyLabel: "Set Minutes",
            onApply: (minStr) => {
              ac.traits.ifrDraft.expectMin = Number(minStr);
              renderContextualMenu();
            },
          });
        } else if (action.pickerKind === "ifr_squawk") {
          openNumberPicker({
            title: "ASSIGN SQUAWK (OCTAL)",
            digitsCount: 4,
            maxDigit: 7,
            initialValue:
              ac.traits.ifrDraft.squawk ||
              FlightStrip.SIM.assignIfrSquawk(sim.entities),
            applyLabel: "Set Squawk",
            onApply: (sqStr) => {
              ac.traits.ifrDraft.squawk = sqStr;
              renderContextualMenu();
            },
          });
        }
        return true;
      }
      if (action.action === "mouse_vector") {
        const ac = sim.findAircraft(radar.selectedEntityId);
        if (ac) {
          const pos = radar.worldToScreen(ac.x, ac.y);
          radar.vectoringState = {
            entityId: ac.id,
            mouseX: pos.x,
            mouseY: pos.y,
          };
          commandStatus.textContent = `Move mouse on radar & click to assign heading to ${ac.traits?.callsign || ac.id}`;
        }
        return true;
      }
      if (action.command) {
        ctxCategory = null;
        runCommandString(action.command);
        return true;
      }
      return false;
    }

    ctxOptionsList.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ctx-key]");
      if (!btn) return;
      activateCtxKey(btn.dataset.ctxKey);
    });

    function updateClockDisplay() {
      const clk = sim.formatClock(clockUseLocal);
      simClockBtn.textContent = `${clk.time} ${clk.label}`;
    }

    simClockBtn.addEventListener("click", () => {
      clockUseLocal = !clockUseLocal;
      updateClockDisplay();
    });

    function setTimeScale(scale) {
      timeScale = scale;
      for (const btn of speedBtns) {
        btn.classList.toggle("active", Number(btn.dataset.speed) === scale);
      }
    }

    for (const btn of speedBtns) {
      btn.addEventListener("click", () => {
        setTimeScale(Number(btn.dataset.speed) || 1);
      });
    }

    window.addEventListener("keydown", (e) => {
      const kb = root.FlightStrip.KEYBINDINGS;
      if (e.key === kb.TIME_1X) {
        e.preventDefault();
        setTimeScale(1);
        return;
      } else if (e.key === kb.TIME_2X) {
        e.preventDefault();
        setTimeScale(2);
        return;
      } else if (e.key === kb.TIME_4X) {
        e.preventDefault();
        setTimeScale(4);
        return;
      }

      const activeTag = document.activeElement?.tagName;
      if (activeTag !== "INPUT" && activeTag !== "TEXTAREA" && /^[0-9]$/.test(e.key)) {
        if (activateCtxKey(e.key)) {
          e.preventDefault();
        }
      }
    });

    function selectAircraft(entityId) {
      radar.selectedEntityId = entityId || null;
      cmdSys.setSelected(entityId || null);
      ctxPage = 0;
      ctxCategory = null;
      radar.vectoringState = null;

      if (entityId) {
        const ac = sim.findAircraft(entityId);
        if (ac) {
          const cs = ac.traits?.callsign || String(ac.id);
          commandInput.value = `${cs} `;
          commandStatus.textContent = `Selected ${cs}`;
        }
      } else {
        commandInput.value = "";
        commandStatus.textContent = "Selection cleared";
      }
      renderContextualMenu();
    }

    function renderCommandHelp() {
      const defs = cmdSys.getCommandDefinitions();
      commandHelpList.innerHTML = defs
        .map((def) => {
          const aliases =
            def.aliases && def.aliases.length > 0
              ? ` <span class="help-cmd-aliases">(aliases: ${def.aliases.join(", ")})</span>`
              : "";
          return `<div class="help-cmd-item">
            <div><span class="help-cmd-syntax">${def.syntax}</span>${aliases}</div>
            <div class="help-cmd-desc">${def.description}</div>
          </div>`;
        })
        .join("");
    }

    commandHelpBtn.addEventListener("click", () => {
      renderCommandHelp();
      commandHelpWindow.classList.toggle("hidden");
    });

    commandHelpClose.addEventListener("click", () => {
      commandHelpWindow.classList.add("hidden");
    });

    function renderSectorInfo() {
      const airports = sim.entities.filter(
        (e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER
      );
      const transAlt = sim.getTransitionAltitude();
      const msa = sim.getMsa();
      const tz = sim.getTimezone();
      const ops = Array.from(FlightStrip.SIM.operatorsCatalog.values());
      const dests = FlightStrip.SIM.getSectorDestinations(sim.entities);

      const aptHtml = airports
        .map((a) => {
          const t = a.traits || {};
          const procs = t.procedures || {};
          const sids = Object.keys(procs.sids || {}).join(", ") || "None";
          const stars = Object.keys(procs.stars || {}).join(", ") || "None";
          const apps = Object.keys(procs.approaches || {}).join(", ") || "None";
          return `<div class="help-cmd-item">
            <div class="help-cmd-syntax">${t.icao || a.id} / ${t.iata || ""} — ${t.name || ""} (${a.z} ft)</div>
            <div class="help-cmd-desc">SIDs: ${sids} | STARs: ${stars} | Approaches: ${apps}</div>
          </div>`;
        })
        .join("");

      const opsHtml = ops
        .map((o) => `<span>${o.id} (${o.operatorType})</span>`)
        .join(", ");
      const destHtml = dests
        .map((d) => `<span>${d.icao} (${d.bearingDeg}° / ${d.distanceNm}nm)</span>`)
        .join(", ");

      sectorInfoBody.innerHTML = `
        <div class="airport-meta-row"><span>Mode / Range</span><strong>${sectorJson.mode || "approach"} / ${sectorJson.range || 15} nm</strong></div>
        <div class="airport-meta-row"><span>Transition Altitude</span><strong>${transAlt} ft</strong></div>
        <div class="airport-meta-row"><span>Minimum Safe Altitude (MSA)</span><strong>${msa} ft</strong></div>
        <div class="airport-meta-row"><span>Timezone</span><strong>${tz}</strong></div>
        <div><div class="panel-heading">Airports & Procedures</div>${aptHtml}</div>
        <div><div class="panel-heading">Operators</div><div>${opsHtml || "None"}</div></div>
        <div><div class="panel-heading">Destinations</div><div>${destHtml || "None"}</div></div>
      `;
    }

    sectorInfoBtn.addEventListener("click", () => {
      renderSectorInfo();
      sectorInfoWindow.classList.toggle("hidden");
    });

    sectorInfoClose.addEventListener("click", () => {
      sectorInfoWindow.classList.add("hidden");
    });

    function renderAirportWindow(airportEntity) {
      const t = airportEntity.traits || {};
      const icaoIata = t.iata ? `${t.icao} / ${t.iata}` : t.icao || airportEntity.id;
      airportWindowTitle.textContent = `${icaoIata} — ${t.name || airportEntity.id}`;

      const positionsHtml = Object.entries(t.positionConfig || {})
        .map(([posId, state]) => {
          const stateClass = state !== "off" ? ` ${state}` : "";
          return `<button type="button" class="pos-btn${stateClass}" data-pos-id="${posId}">
            ${posId.toUpperCase()}: ${state.toUpperCase()}
          </button>`;
        })
        .join("");

      const rwyHtml = (t.runwayConfig || [])
        .map((rwy) => {
          const btns = Object.entries(rwy.ends)
            .map(([endId, state]) => {
              const activeClass = state !== "off" ? " active" : "";
              return `<button type="button" class="rwy-btn${activeClass}" data-rwy-end="${endId}">
                RWY ${endId}: ${state.toUpperCase()}
              </button>`;
            })
            .join("");
          return `<div class="rwy-btn-row">${btns}</div>`;
        })
        .join("");

      const wx = sim.weather.emitWeatherReport(
        airportEntity,
        null,
        sim.simClockMs
      );
      airportWindowBody.innerHTML = `
        <div class="airport-meta-row"><span>ICAO / IATA</span><strong>${icaoIata}</strong></div>
        <div class="airport-meta-row"><span>Name</span><strong>${t.name || ""}</strong></div>
        <div class="airport-meta-row"><span>Elevation ASL</span><strong>${airportEntity.z} ft</strong></div>
        <div>
          <div class="panel-heading">Control Positions (OFF / STAFF / SHARED / ACTIVE)</div>
          <div class="pos-grid">${positionsHtml}</div>
        </div>
        <div>
          <div class="panel-heading">Latest METAR</div>
          <div class="airport-metar">${wx.metar}</div>
        </div>
        <div>
          <div class="panel-heading">TAF</div>
          <div class="airport-metar">${wx.taf}</div>
        </div>
        <div>
          <div class="panel-heading">Runway Config (New Strips)</div>
          ${rwyHtml}
        </div>
      `;
    }

    function openAirportWindow(airportId) {
      const airportEntity = sim.entities.find(
        (e) => e.id === airportId && e.type === root.ENTITY_TYPE.AIRPORT.MARKER
      );
      if (!airportEntity) return;
      radar.selectedAirportId = airportEntity.id;
      renderAirportWindow(airportEntity);
      airportInfoWindow.classList.remove("hidden");
    }

    airportWindowBody.addEventListener("click", (e) => {
      const rwyBtn = e.target.closest("[data-rwy-end]");
      const posBtn = e.target.closest("[data-pos-id]");
      if ((!rwyBtn && !posBtn) || !radar.selectedAirportId) return;

      const airportEntity = sim.entities.find(
        (ent) => ent.id === radar.selectedAirportId
      );
      if (!airportEntity) return;

      if (rwyBtn) {
        FlightStrip.SIM.toggleRunwayEnd(airportEntity, rwyBtn.dataset.rwyEnd);
      } else if (posBtn) {
        FlightStrip.SIM.toggleAirportPosition(
          airportEntity,
          posBtn.dataset.posId
        );
      }
      renderAirportWindow(airportEntity);
    });

    airportWindowClose.addEventListener("click", () => {
      radar.selectedAirportId = null;
      airportInfoWindow.classList.add("hidden");
    });

    selectAircraft(testAc.id);

    function resizeCanvas() {
      const rect = canvas.parentElement.getBoundingClientRect();
      canvas.width = Math.max(320, Math.floor(rect.width));
      canvas.height = Math.max(240, Math.floor(rect.height));
    }

    function appendLog(text, tone, timestampUtc) {
      const li = document.createElement("li");
      const ts = timestampUtc || sim.formatClock(false).time;
      li.textContent = `[${ts}] ${text}`;
      const validTones = new Set(["player", "normal", "noisy", "distressed"]);
      if (tone && validTones.has(tone)) {
        li.classList.add(`log-${tone}`);
      }
      commandLog.prepend(li);
      while (commandLog.children.length > 25) {
        commandLog.removeChild(commandLog.lastChild);
      }
    }

    function renderStrips() {
      const acList = sim.getAircraft();
      const PHASE = root.FlightStrip.AIRCRAFT_PHASE;
      const html = acList
        .map((ac) => {
          const t = ac.traits || {};
          const time = t.plannedTime || "--:--";
          const callsign = t.callsign || String(ac.id);
          const acType = t.acType || "----";
          const icao = t.icao || "----";
          const isDep = String(t.opType || "ARR").toUpperCase() === "DEP";

          const rawFiledProc = t.flightPlan?.sid ?? t.sidStar;
          const filedProc =
            !rawFiledProc ||
            String(rawFiledProc).toUpperCase() === "VECTORS" ||
            String(rawFiledProc).toUpperCase() === "VCR"
              ? "VCR"
              : rawFiledProc;
          const filedFl = String(
            t.flightPlan?.plannedCruiseFl ?? t.filedFl ?? ""
          ).padStart(3, "0");

          const isAirborne =
            t.phase === PHASE.FLYING ||
            t.phase === PHASE.TAKE_OFF ||
            t.phase === PHASE.LANDING;

          let line3 = "&nbsp;";
          if (isAirborne) {
            const assignedAlt = Number.isFinite(t.targetAlt)
              ? Math.round(t.targetAlt / 100)
                  .toString()
                  .padStart(3, "0")
              : "";
            const assignedRouting = t.routing?.name ? ` ${t.routing.name}` : "";
            line3 = `${assignedAlt}${assignedRouting}`.trim() || "&nbsp;";
          }

          const opLabel = isDep ? "DEP" : "ARR";
          const bandClass = isDep ? "dep" : "arr";
          const selectedClass =
            ac.id === radar.selectedEntityId ? " selected" : "";

          return `<div class="strip-card${selectedClass}" data-entity-id="${ac.id}">
            <div class="strip-band ${bandClass}">${opLabel}</div>
            <div class="strip-body">
              <div><strong>${time} ${callsign} ${acType}</strong></div>
              <div>${icao} ${filedProc} ${filedFl}</div>
              <div>${line3}</div>
            </div>
          </div>`;
        })
        .join("");

      if (html !== lastStripsHtml) {
        lastStripsHtml = html;
        stripListEl.innerHTML = html;
      }
    }

    toggleRwyLabels.checked = radar.showRwyLabels;
    toggleRwyLabels.addEventListener("change", () => {
      radar.showRwyLabels = toggleRwyLabels.checked;
    });

    toggleAirportIds.checked = radar.showAirportIds;
    toggleAirportIds.addEventListener("change", () => {
      radar.showAirportIds = toggleAirportIds.checked;
    });

    toggleTrack.checked = radar.showTrack;
    toggleTrack.addEventListener("change", () => {
      radar.showTrack = toggleTrack.checked;
    });

    toggleHistory.checked = radar.showHistory;
    toggleHistory.addEventListener("change", () => {
      radar.showHistory = toggleHistory.checked;
    });

    toggleSids.checked = radar.showSids;
    toggleSids.addEventListener("change", () => {
      radar.showSids = toggleSids.checked;
    });

    toggleStars.checked = radar.showStars;
    toggleStars.addEventListener("change", () => {
      radar.showStars = toggleStars.checked;
    });

    const navaidGroups = [
      {
        id: "FIX_RNAV",
        label: "FIX / RNAV",
        types: [root.ENTITY_TYPE.NAVAID.FIX, root.ENTITY_TYPE.NAVAID.RNAV],
      },
      {
        id: "VOR",
        label: "VOR",
        types: [
          root.ENTITY_TYPE.NAVAID.VOR,
          root.ENTITY_TYPE.NAVAID.VOR_DME,
          root.ENTITY_TYPE.NAVAID.VOR_TAC,
        ],
      },
      {
        id: "NDB",
        label: "NDB",
        types: [root.ENTITY_TYPE.NAVAID.NDB],
      },
      {
        id: "ILS",
        label: "ILS",
        types: [root.ENTITY_TYPE.NAVAID.ILS, root.ENTITY_TYPE.NAVAID.ILS_LOC],
      },
    ];

    navaidTogglesEl.innerHTML = navaidGroups
      .map(
        (grp) =>
          `<label class="opt-row">
            <input type="checkbox" data-navaid-group="${grp.id}" checked />
            ${grp.label}
          </label>`
      )
      .join("");

    navaidTogglesEl.addEventListener("change", (e) => {
      const cb = e.target;
      if (!cb || !cb.dataset.navaidGroup) return;
      const grp = navaidGroups.find((g) => g.id === cb.dataset.navaidGroup);
      if (!grp) return;
      for (const typeCode of grp.types) {
        radar.navaidVisibility[typeCode] = cb.checked;
      }
    });

    pauseBtn.addEventListener("click", () => {
      paused = !paused;
      pauseBtn.textContent = paused ? "Resume" : "Pause";
    });

    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 0.85 : 1.15;
        radar.zoomBy(factor, sx, sy);
      },
      { passive: false }
    );

    let isPanning = false;
    let dragDistance = 0;
    let lastPanX = 0;
    let lastPanY = 0;

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      isPanning = true;
      dragDistance = 0;
      lastPanX = e.clientX;
      lastPanY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      canvas.classList.add("panning");
    });

    canvas.addEventListener("pointermove", (e) => {
      if (radar.vectoringState) {
        const rect = canvas.getBoundingClientRect();
        radar.vectoringState.mouseX = e.clientX - rect.left;
        radar.vectoringState.mouseY = e.clientY - rect.top;
      }
      if (!isPanning) return;
      const dx = e.clientX - lastPanX;
      const dy = e.clientY - lastPanY;
      dragDistance += Math.hypot(dx, dy);
      lastPanX = e.clientX;
      lastPanY = e.clientY;
      radar.panByPixels(dx, dy);
    });

    function endPan(e) {
      if (!isPanning) return;
      isPanning = false;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      canvas.classList.remove("panning");

      if (dragDistance < 5 && e.type === "pointerup") {
        const rect = canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        if (radar.vectoringState) {
          const ac = sim.findAircraft(radar.vectoringState.entityId);
          radar.vectoringState = null;
          if (ac) {
            const hdg = radar.computeMouseVectorHdg(ac.x, ac.y, sx, sy);
            const hdgStr = String(hdg).padStart(3, "0");
            const cs = ac.traits?.callsign || String(ac.id);
            runCommandString(`${cs} HDG ${hdgStr}`);
          }
          return;
        }
        const hitAcId = radar.pickAircraftAtScreenPos(sx, sy);
        if (hitAcId) {
          selectAircraft(hitAcId);
        } else {
          const hitAirportId = radar.pickAirportAtScreenPos(
            sx,
            sy,
            sim.entities
          );
          if (hitAirportId) {
            openAirportWindow(hitAirportId);
          } else {
            selectAircraft(null);
          }
        }
      }
    }

    canvas.addEventListener("pointerup", endPan);
    canvas.addEventListener("pointercancel", endPan);

    stripListEl.addEventListener("click", (e) => {
      const card = e.target.closest(".strip-card");
      if (!card || !card.dataset.entityId) return;
      selectAircraft(card.dataset.entityId);
    });

    snapshotBtn.addEventListener("click", () => {
      lastSnapshot = sim.exportSnapshot();
      commandStatus.textContent = `Snapshot saved (${sim.entities.length} entities)`;
      appendLog(`Snapshot saved (${sim.entities.length} entities)`);
    });

    restoreBtn.addEventListener("click", () => {
      if (!lastSnapshot) {
        commandStatus.textContent = "No snapshot saved yet.";
        return;
      }
      sim.importSnapshot(lastSnapshot);
      commandStatus.textContent = `Snapshot restored (${sim.entities.length} entities)`;
      appendLog(`Snapshot restored (${sim.entities.length} entities)`);
    });

    commandForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const raw = commandInput.value;
      const result = runCommandString(raw);
      if (result.ok) {
        commandInput.value = "";
      }
    });

    setLoadProgress(85, "Starting radar & simulation loop...");
    window.addEventListener("resize", resizeCanvas);
    resizeCanvas();
    radar.fitToRange(sectorJson.range);

    // Test radio-check events in all four chat tones (player, normal, noisy, distressed)
    sim.events.emit("radio_check", { sender: "player", tone: "player", entityId: "AAL123" });
    sim.events.emit("radio_check", { sender: "recipient", tone: "normal", entityId: "AAL123" });
    sim.events.emit("radio_check", { sender: "recipient", tone: "noisy", entityId: "AAL123" });
    sim.events.emit("radio_check", { sender: "recipient", tone: "distressed", entityId: "AAL123" });

    setLoadProgress(100, "Workstation ready.");
    const elapsedMs = Date.now() - loadStartMs;
    const remainingMs = Math.max(0, minLoadMs - elapsedMs);
    if (loadscreen) {
      if (remainingMs > 0) {
        setTimeout(() => {
          loadscreen.classList.add("hidden");
        }, remainingMs);
      } else {
        loadscreen.classList.add("hidden");
      }
    }

    let lastTime = performance.now();
    function frame(now) {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (!paused) {
        sim.step(dt * timeScale);
      }
      radar.render(sim.getScopeFeed(), now);
      renderStrips();
      updateClockDisplay();

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  window.addEventListener("DOMContentLoaded", () => {
    bootstrap().catch((err) => {
      console.error("[APP].bootstrap:", err);
      setLoadProgress(null, `LOAD ERROR: ${err.message || err}`, true);
    });
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
