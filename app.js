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

  async function bootstrap() {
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
    const navaidTogglesEl = document.getElementById("navaid-toggles");
    const commandHelpBtn = document.getElementById("command-help-btn");
    const commandHelpWindow = document.getElementById("command-help-window");
    const commandHelpClose = document.getElementById("command-help-close");
    const commandHelpList = document.getElementById("command-help-list");
    const airportInfoWindow = document.getElementById("airport-info-window");
    const airportWindowTitle = document.getElementById("airport-window-title");
    const airportWindowBody = document.getElementById("airport-window-body");
    const airportWindowClose = document.getElementById("airport-window-close");
    const pauseBtn = document.getElementById("pause-btn");
    const snapshotBtn = document.getElementById("snapshot-btn");
    const restoreBtn = document.getElementById("restore-btn");

    const [sectorJson, aircraftJson, rulesJson] = await Promise.all([
      loadJson("data/sector.json"),
      loadJson("data/aircraft.json"),
      loadJson("data/rules.json"),
    ]);
    FlightStrip.SIM.loadAircraftCatalog(aircraftJson);
    FlightStrip.SIM.loadRules(rulesJson);
    const sectorEntities = FlightStrip.SIM.loadSector(sectorJson);

    const sim = new FlightStrip.SimulationSystem(sectorEntities);
    const testAc = sim.spawnTestAircraft({
      id: "AAL123",
      callsign: "AAL123",
      acType: "B738",
      opType: "DEP",
      phase: root.FlightStrip.AIRCRAFT_PHASE.PARKED,
      operatorType: root.FlightStrip.OPERATOR_TYPE.AIRLINE,
      icao: "TEST",
      sidStar: "MERIT1",
      filedFl: 350,
      plannedBlockOutMs: Date.now() + 12 * 60000,
      x: 200,
      y: 150,
      z: 120,
      hdg: 270,
    });

    sim.events.on("ifr_clearance_requested", ({ message }) => {
      commandStatus.textContent = message;
      appendLog(message);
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
    let lastStripsHtml = "";

    function selectAircraft(entityId) {
      radar.selectedEntityId = entityId || null;
      cmdSys.setSelected(entityId || null);

      if (entityId) {
        const ac = sim.findAircraft(entityId);
        if (ac) {
          const cs = ac.traits?.callsign || String(ac.id);
          commandInput.value = `${cs} `;
          commandInput.focus();
          commandStatus.textContent = `Selected ${cs}`;
        }
      } else {
        commandInput.value = "";
        commandStatus.textContent = "Selection cleared";
      }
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

      airportWindowBody.innerHTML = `
        <div class="airport-meta-row"><span>ICAO / IATA</span><strong>${icaoIata}</strong></div>
        <div class="airport-meta-row"><span>Name</span><strong>${t.name || ""}</strong></div>
        <div class="airport-meta-row"><span>Elevation ASL</span><strong>${airportEntity.z} ft</strong></div>
        <div>
          <div class="panel-heading">Control Positions (OFF / STAFF / SHARED)</div>
          <div class="pos-grid">${positionsHtml}</div>
        </div>
        <div>
          <div class="panel-heading">Latest METAR</div>
          <div class="airport-metar">${t.metar || "UNAVAILABLE"}</div>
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

    function appendLog(text) {
      const li = document.createElement("li");
      li.textContent = text;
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
      const result = cmdSys.execute(raw);
      commandStatus.textContent = result.message;
      appendLog(`${raw} -> ${result.message}`);
      if (result.ok) {
        commandInput.value = "";
      }
    });

    window.addEventListener("resize", resizeCanvas);
    resizeCanvas();
    radar.fitToRange(sectorJson.range);

    let lastTime = performance.now();
    function frame(now) {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (!paused) {
        sim.step(dt);
      }
      radar.render(sim.getScopeFeed(), now);
      renderStrips();

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  window.addEventListener("DOMContentLoaded", () => {
    bootstrap().catch((err) => {
      console.error("[APP].bootstrap:", err);
    });
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
