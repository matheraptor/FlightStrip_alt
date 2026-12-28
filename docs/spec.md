# Flight Strip — Development Specification

> Living specification for **Flight Strip** (NW.js / Vanilla JS / HTML5 Canvas). Maintained alongside the codebase.

---

## 1. Architecture & Runtime

- **Stack**: Vanilla JavaScript, HTML5 Canvas, NW.js (zero-build, no bundler or framework).
- **Loading Strategy**: Explicit `<script>` tags in `index.html` in dependency order:
  1. `main.js` (`FlightStrip`, `ENTITY_TYPE`, `FlightStrip.UTILS`)
  2. `entities/Entity.js` (`Entity`, `FlightStrip.Entity`)
  3. `sim.js` (`FlightStrip.SIM.loadSector`)
  4. `systems/RadarRenderSystem.js` (`FlightStrip.RadarRenderSystem`, `FlightStrip.RADAR_CONFIG`)
  5. `systems/WeatherSystem.js` (`FlightStrip.WeatherSystem`)
  6. `systems/AircraftHandlingSystem.js` (`FlightStrip.AircraftHandlingSystem`)
  7. `systems/PhysicsSystem.js` (`FlightStrip.PhysicsSystem`)
  8. `systems/PilotBehaviorSystem.js` (`FlightStrip.PilotBehaviorSystem`)
  9. `systems/ATCLogicSystem.js` (`FlightStrip.ATCLogicSystem`)
  10. `systems/EventSystem.js` (`FlightStrip.EventSystem`)
  11. `systems/EventCatalog.js` (`FlightStrip.EVENT_CATEGORY`, `REPLY_SCHEMA`, `REPLY_KIND`, `INSTRUCTION_CONFIG`, `EventCatalog`)
  12. `systems/DialogueSystem.js` (`FlightStrip.DialogueSystem` — modular phrase composition, NATO/aviation verbalization, speech idiosyncrasies)
  12. `systems/OperatorSystem.js` (`FlightStrip.OperatorSystem`, `FlightStrip.OPERATOR_TYPE`)
  13. `systems/SimulationSystem.js` (`FlightStrip.SimulationSystem` orchestrator)
  11. `systems/CommandSystem.js` (`FlightStrip.CommandSystem`)
  12. `app.js` (bootstrap, UI bindings, animation loop)
- **Core Pattern**: Modular, data-driven separation between logic (`.js` systems/classes) and configuration (`.json` sector data).
- **Global Namespace**: `FlightStrip` (with sub-namespaces `FlightStrip.UTILS`, `FlightStrip.SIM`, and system constructors).
- **Styling**: Theme-switching via CSS variables in `styles.css` (retro ATC radar aesthetic: Phosphor Green, Amber, Cyan Night).
- **Persistence**: Manual JSON snapshots via `Entity.prototype.toJSON()` / `Entity.fromJSON(json)` and `SimulationSystem.prototype.exportSnapshot()` / `importSnapshot()` (no NeDB for now).

---

## 2. Units & Domain Rules

- **Positions & Dimensions** (`x`, `y`, `length`, `width`, `protectedArea`, `holdArea`, `displacedThreshold`): **Meters** (default everywhere unless explicitly noted).
  - World coordinate convention: `+x` = East, `+y` = North.
- **Altitude / Elevation** (`z`): **Feet** (explicit exception).
- **Speed** (`speedKts`): **Knots** (converted internally to m/s via `0.514444` during kinematics).
- **Headings** (`hdg`): **Degrees strictly in `[0, 360)`** (`0°` = North, clockwise positive).
  - Negative headings are invalid/out-of-domain and must **NOT** be silently wrapped to positive values.
  - Relative turn offsets belong in the command domain (e.g., `LT 10`, `RT 10`) or as temporary internal calculations inside `SimulationSystem`—never stored in `Entity.hdg`.

---

## 3. Core Globals & Utilities (`main.js`)

### `FlightStrip.UTILS.normalizeHdg(hdg)`
- Validates that `hdg` is numeric, finite, and `>= 0` (rejects `null`, `undefined`, booleans, blank strings, negative numbers, `NaN`, `Infinity`).
- Returns `value % 360`.
- On invalid input, logs an error with prefix `"[UTIL].normalizeHdg: "` and returns `0` (safe fallback for hydration).

### `ENTITY_TYPE` Enum
- `META: 0`, `TAG: 1`, `LABEL: 100`, `GEO: 200`, `CONSTRUCT: 300`
- `AIRPORT`: `MARKER: 400`, `RUNWAY: 401`, `TAXIWAY: 402`, `LANE: 403`, `ROAD: 404`, `PAVEMENT: 405`, `APRON: 406`, `STAND: 407`, `TOWER: 411`, `HANGAR: 412`, `FIRE_STATION: 413`, `FBO: 414`, `TERMINAL: 415`, `CARGO: 416`, `MILITARY: 417`
- `NAVAID`: `FIX: 501`, `RNAV: 502`, `NDB: 503`, `VOR: 504`, `VOR_DME: 505`, `VOR_TAC: 506`, `ILS: 507`, `ILS_LOC: 508`
- `VEHICLE`: `GENERIC: 600`
- `AIRCRAFT`: `GENERIC: 700`, `PROP: 701`, `ROTARY: 702`, `TURBOPROP: 703`, `JET: 704`

---

## 4. Entity Model (`entities/Entity.js`)

- **Style**: Prototype-based constructor function `Entity(data)` calling `this.initialize(data)`.
- **Fields**:
  - `id`: String or finite Number (fallback `Date.now()`).
  - `type`: Number mapped from `ENTITY_TYPE` (uses `Number.isFinite` so `0` / `META` is preserved cleanly).
  - `x`: Number (meters, default `0`).
  - `y`: Number (meters, default `0`).
  - `z`: Number (feet, default `0`).
  - `hdg`: Number normalized via `FlightStrip.UTILS.normalizeHdg(...)` (defaults to `0` when omitted).
  - `traits`: Object (kind-specific attribute bag, deep-cloned via `structuredClone`, default `{}`).
- **Serialization**:
  - `Entity.prototype.toJSON()` returns `{ id, type, x, y, z, hdg, traits: structuredClone(this.traits) }`.
  - `Entity.fromJSON(json)` returns `new Entity(json)`.

---

## 5. Sector Data & Hydration (`data/sector.json`, `sim.js`)

### Sector Schema (`data/sector.json`)
- `mode`: `"approach"`
- `range`: Sector radar range in **nautical miles (`nm`)** (e.g., `15`).
- `transitionAltitude`: Transition altitude in **feet** (e.g., `18000`); altitudes below are verbalized in feet and at/above in flight levels.
- `airports`: Array containing `TEST` at `(0, 0, 120 ft)` with:
  - `rwys`: Runway `"27"` (`hdg: 270`, `length: 2560` m, `width: 45` m, `protectedArea: 60` m, `holdArea: 75` m, `displacedThreshold: 0` m, markings, lighting, ILS approach metadata).
  - `fixes`: Meter-scaled fixes `MERIT` `(-18000, 8000)` and `FINAL` `(12000, 0)`.

### Sector Hydration & Aircraft Catalog (`sim.js`, `data/aircraft.json`)
- `FlightStrip.SIM.loadSector(sectorJson)` hydrates `AIRPORT.MARKER` (`traits: { code, mode, range, transitionAltitude, rwyIds }`), `AIRPORT.RUNWAY`, and `NAVAID.FIX` into `Entity[]`.
- `FlightStrip.SIM.loadAircraftCatalog(aircraftJson)` loads `categories` (`jet`, `prop`, `turboprop`, `rotary`) and `models` (`B738`, `B744`, `A320`, `DH8D`, `C172`, `EC35`) with `engines`, `wakeCategory`, `maxPax`, `maxRangeNm`, `weightsKg`, `fuelCapacityKg`, `speeds` (`v1Kts`, `vrKts`, `v2Kts`, `minIasKts`, `approachIasKts`, `climbIasKts`, `maxIasKts`, `maxCruiseKts`), and `runwayRequiredM`.
- Performance helpers: `computeVSpeeds(model, weightKg)`, `iasToTasKts(iasKts, altitudeFt)`, `tasToGsKts(tasKts, hdgDeg, windDirDeg, windSpeedKts)`, and `clampIasForModel(iasKts, model, weightKg)`.
- `SimulationSystem` computes internal IAS/TAS/GS physics and feeds GS-only data to `RadarRenderSystem` via `sim.getScopeFeed()`.

---

## 6. Systems (Playtest #1 Implemented)

### Rules & Control Positions (`data/rules.json`, `sim.js`)
- `FlightStrip.SIM.loadRules(rulesJson)` loads configurable operating procedures:
  - `controlHierarchy`: `center` (fallback for uncontrolled airports), `tower` (visual pattern, takeoff/landing), `ground` (includes `delivery` unless staffed), `delivery`, `approach` (SIDs/STARs), and `departure` (splits departures from `approach` when staffed).
  - `handoffRules`: `towerLiftoffHandoff` (base delay, busy traffic random delay, poor weather pull-forward factor, routing first-turn check).
  - `runwayRules`: Opposite ends are mutually exclusive; single-runway airports stay on `both`; multi-runway airports rotate `both` -> `arr` -> `dep` -> `both`; runway config changes apply only to newly created strips (`toggleRunwayEnd`, `selectRunwayForNewStrip`).

### `RadarRenderSystem` (`systems/RadarRenderSystem.js`)
- Tuning constants are defined in `FlightStrip.RADAR_CONFIG` (`BLIP_REFRESH_MS: 1000`, `TRACK_LEADER_PX: 22`, `HISTORY_MAX_POINTS: 8`, `HISTORY_DOT_RADIUS_PX: 2`, `DEFAULT_SHOW_TRACK: true`, `DEFAULT_SHOW_HISTORY: true`).
- Single `metersPerPixel` projection centered at `(centerX, centerY)`, auto-scaled to `sector.range` (`nm`) via `fitToRange()`, with `worldToScreen`, `screenToWorld`, cursor-anchored `zoomBy`, and `panByPixels` for mousewheel zoom and click-drag panning.
- Draws range rings in **nautical miles (`nm`)**: preset rings up to `sector.range` use `defaultRing`, and the `sector.range` ring (whether matching a preset ring or added as its own ring) uses the bolder `maxRangeRing` style.
- Draws crosshairs, airport marker (code only when `showAirportIds` is ON), Runway 27 geometry + protected area + threshold-aligned active runway ID label (when `showRwyLabels` is ON) + ILS localizer feather (when the active end is `both`/`arr`, has `approach.ils`, and the `ILS` toggle is ON), navaid fixes (`MERIT`, `FINAL`) grouped by `FIX/RNAV`, `VOR`, `NDB`, `ILS`, and 1 Hz-refreshed aircraft blips with toggleable heading track (`showTrack`) and blip history trail (`showHistory`), plus 2-line data blocks (`[callsign] [acType]` / `[alt (with ↑/↓ + commanded alt)] [spd in tens of kt]`).

### `SimulationSystem` (`systems/SimulationSystem.js`)
- Owns `entities` array, `spawnTestAircraft()`, `step(dtSeconds)`, and `exportSnapshot()` / `importSnapshot()`.
- Computes shortest-turn and explicit directional (`L` / `R`) deltas internally in `step(dtSeconds)` and wraps temporary next headings into `[0, 360)` before assigning via `FlightStrip.UTILS.normalizeHdg`, ensuring negative values never enter `Entity.hdg`.
- Updates aircraft altitude (`z` in feet) toward `targetAlt` and position (`x`, `y` in meters) along `hdg`.

### `CommandSystem` (`systems/CommandSystem.js`)
- Self-documenting command registry (`FlightStrip.COMMAND_DEFS` / `getCommandDefinitions()`) where each command defines `name`, `aliases`, `syntax`, `category`, `argType`, `description`, `execute(ctx)`, and `verbalize(ctx, result)` (used both for the toggleable `"Command help"` window and future logical AI).
  - Includes full IFR clearance & readback flow: `CLEARED IFR <ICAO_dest> VIA <SID> <initialFl> SQUAWK <code>` (pilot reads back) and `READBACK CORRECT` (confirms clearance).
- ATC verbalization maps callsigns and commands into phraseology, using `transitionAltitude` to format altitudes below it in feet (e.g., `"American one-two-three, climb and maintain four thousand"`) and at/above it in flight levels (e.g., `"flight level three five zero"`).
  - `LT <deg>` / `LEFT <deg>`: Explicit left turn offset.
  - `RT <deg>` / `RIGHT <deg>`: Explicit right turn offset.
  - `HDG <deg>` / `H <deg>`: Absolute heading `[0, 360)` using shortest turn.
  - `ALT <fl>` / `C <fl>` / `CLIMB <fl>` / `D <fl>` / `DESCEND <fl>`: Target altitude in Flight Level / hundreds of feet (e.g., `040` = `4000` ft, `350` = `35000` ft).
  - `SPD <kts>` / `S <kts>`: Target airspeed in knots.
  - `SID <name>` / `STAR <name>`, `DCT <fix>` / `DIRECT <fix>`, `HOLD <fix>`, `CLR`: Routing scaffolding commands that populate or clear `entity.traits.routing` (`{ kind, name, waypoints, hold }`).

---

## 7. Verification & Roadmap

- **Automated Tests**: `npm test` runs `tests/run.js`, covering `normalizeHdg`, `Entity` serialization, `loadSector`, turn/altitude kinematics, and snapshot round-trips.
- **Next Planned Milestones**:
  - Pan/drag radar viewport and click-to-select aircraft on Canvas.
  - Multi-aircraft traffic spawning, approach clearance / ILS localizer capture, and conflict alerts.
  - Persistent flight strip ordering/editing and richer airport ground layout (taxiways, stands, tower).
