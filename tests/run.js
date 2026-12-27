"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");

// Load scripts in exact dependency order
require(path.join(rootDir, "main.js"));
require(path.join(rootDir, "entities", "Entity.js"));
require(path.join(rootDir, "sim.js"));
require(path.join(rootDir, "systems", "RadarRenderSystem.js"));
require(path.join(rootDir, "systems", "WeatherSystem.js"));
require(path.join(rootDir, "systems", "AircraftHandlingSystem.js"));
require(path.join(rootDir, "systems", "PhysicsSystem.js"));
require(path.join(rootDir, "systems", "PilotBehaviorSystem.js"));
require(path.join(rootDir, "systems", "ATCLogicSystem.js"));
require(path.join(rootDir, "systems", "EventSystem.js"));
require(path.join(rootDir, "systems", "OperatorSystem.js"));
require(path.join(rootDir, "systems", "SimulationSystem.js"));
require(path.join(rootDir, "systems", "CommandSystem.js"));

const { FlightStrip, ENTITY_TYPE, Entity } = globalThis;

// 1. normalizeHdg tests
assert.strictEqual(FlightStrip.UTILS.normalizeHdg(0), 0);
assert.strictEqual(FlightStrip.UTILS.normalizeHdg(270), 270);
assert.strictEqual(FlightStrip.UTILS.normalizeHdg(360), 0);
assert.strictEqual(FlightStrip.UTILS.normalizeHdg(725), 5);

const errors = [];
const origConsoleError = console.error;
console.error = (...args) => errors.push(args.join(" "));
try {
  assert.strictEqual(FlightStrip.UTILS.normalizeHdg(-10), 0);
  assert.strictEqual(FlightStrip.UTILS.normalizeHdg(NaN), 0);
  assert.strictEqual(FlightStrip.UTILS.normalizeHdg(Infinity), 0);
  assert.strictEqual(FlightStrip.UTILS.normalizeHdg(null), 0);
  assert.strictEqual(FlightStrip.UTILS.normalizeHdg(""), 0);
} finally {
  console.error = origConsoleError;
}
assert.strictEqual(errors.length, 5);
assert.ok(errors.every((msg) => msg.startsWith("[UTIL].normalizeHdg: ")));

// 2. Entity & JSON snapshot tests
const metaEntity = new Entity({ id: 1, type: ENTITY_TYPE.META, hdg: 90, traits: { a: 1 } });
assert.strictEqual(metaEntity.type, 0);
const json = metaEntity.toJSON();
json.traits.a = 999;
assert.strictEqual(metaEntity.traits.a, 1, "toJSON must clone traits");

const restored = Entity.fromJSON(metaEntity.toJSON());
assert.strictEqual(restored.id, 1);
assert.strictEqual(restored.type, 0);
assert.strictEqual(restored.hdg, 90);

// 3. Sector & Aircraft Catalog hydration tests
const sectorJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, "data", "sector.json"), "utf8")
);
const aircraftJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, "data", "aircraft.json"), "utf8")
);
FlightStrip.SIM.loadAircraftCatalog(aircraftJson);
const hydrated = FlightStrip.SIM.loadSector(sectorJson);
assert.strictEqual(hydrated.length, 4); // 1 airport + 1 runway + 2 fixes

const airport = hydrated.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
const runway = hydrated.find((e) => e.type === ENTITY_TYPE.AIRPORT.RUNWAY);
const fixes = hydrated.filter((e) => e.type === ENTITY_TYPE.NAVAID.FIX);

assert.strictEqual(airport.traits.code, "TEST");
assert.strictEqual(airport.traits.range, 15);
assert.strictEqual(runway.traits.rwyId, "27");
assert.strictEqual(runway.traits.length, 2560);
assert.strictEqual(runway.hdg, 270);
assert.deepStrictEqual(
  fixes.map((f) => f.traits.label).sort(),
  ["FINAL", "MERIT"]
);

// 4. SimulationSystem & CommandSystem tests
const sim = new FlightStrip.SimulationSystem(hydrated);
const ac = sim.spawnTestAircraft({ id: "AAL123", hdg: 10, x: 10000, y: 0, z: 4000 });
const cmd = new FlightStrip.CommandSystem(sim);
cmd.setSelected("AAL123");

const res1 = cmd.execute("LT 30 ALT 030");
assert.strictEqual(res1.ok, true);
assert.strictEqual(ac.traits.targetHdg, 340);
assert.strictEqual(ac.traits.targetAlt, 3000);

const flRes = cmd.execute("ALT 350");
assert.strictEqual(flRes.ok, true);
assert.strictEqual(ac.traits.targetAlt, 35000);
cmd.execute("ALT 030");

// Step 15 seconds at 3 deg/sec -> should reach 340 without ever going negative
for (let i = 0; i < 15; i++) {
  sim.step(1);
  assert.ok(ac.hdg >= 0 && ac.hdg < 360, `hdg out of [0, 360): ${ac.hdg}`);
}
assert.strictEqual(Math.round(ac.hdg), 340);
assert.ok(ac.z < 4000 && ac.z >= 3000);

// Shortest turn test (from 340 to 020 is +40 deg right)
const res2 = cmd.execute("HDG 20");
assert.strictEqual(res2.ok, true);
for (let i = 0; i < 20; i++) {
  sim.step(1);
}
assert.strictEqual(Math.round(ac.hdg), 20);

// Snapshot round-trip
const snap = sim.exportSnapshot();
const sim2 = new FlightStrip.SimulationSystem();
sim2.importSnapshot(snap);
assert.strictEqual(sim2.entities.length, sim.entities.length);

// 5. RadarRenderSystem zoomBy & panByPixels tests
const mockCanvas = { width: 800, height: 600, getContext: () => null };
const radar = new FlightStrip.RadarRenderSystem(mockCanvas, { metersPerPixel: 50 });
const cursorWorldBefore = radar.screenToWorld(600, 200);
radar.zoomBy(0.5, 600, 200);
const cursorWorldAfter = radar.screenToWorld(600, 200);
assert.ok(Math.abs(cursorWorldBefore.x - cursorWorldAfter.x) < 1e-6);
assert.ok(Math.abs(cursorWorldBefore.y - cursorWorldAfter.y) < 1e-6);

const cxBefore = radar.centerX;
const cyBefore = radar.centerY;
radar.panByPixels(20, -10);
assert.strictEqual(radar.centerX, cxBefore - 20 * radar.metersPerPixel);
assert.strictEqual(radar.centerY, cyBefore + -10 * radar.metersPerPixel);

// 6. Range rings in nm (defaultRing vs maxRangeRing) & scope scaling
assert.deepStrictEqual(radar.getRingPlan(15), [
  { nm: 5, styleName: "defaultRing" },
  { nm: 10, styleName: "defaultRing" },
  { nm: 15, styleName: "maxRangeRing" },
]);
assert.deepStrictEqual(radar.getRingPlan(18), [
  { nm: 5, styleName: "defaultRing" },
  { nm: 10, styleName: "defaultRing" },
  { nm: 15, styleName: "defaultRing" },
  { nm: 18, styleName: "maxRangeRing" },
]);

radar.fitToRange(15);
const mpp15 = radar.metersPerPixel;
radar.fitToRange(30);
assert.strictEqual(radar.metersPerPixel, mpp15 * 2);

// 7. RADAR_CONFIG enum & 1 Hz blip refresh/history tests
assert.strictEqual(FlightStrip.RADAR_CONFIG.BLIP_REFRESH_MS, 1000);
assert.strictEqual(radar.showTrack, true);
assert.strictEqual(radar.showHistory, true);

assert.strictEqual(radar.refreshBlips([ac], 0), true);
ac.x += 500;
assert.strictEqual(radar.refreshBlips([ac], 500), false, "Should not refresh before 1000ms");
assert.strictEqual(radar.refreshBlips([ac], 1000), true, "Should refresh at 1000ms");
assert.strictEqual(radar._blipHistory.get(ac.id).length, 1);

// 8. Blip picking & routing scaffolding tests
const acScreen = radar.worldToScreen(ac.x, ac.y);
assert.strictEqual(radar.pickAircraftAtScreenPos(acScreen.x + 3, acScreen.y - 2), ac.id);
assert.strictEqual(radar.pickAircraftAtScreenPos(acScreen.x + 100, acScreen.y + 100), null);

assert.strictEqual(ac.traits.routing, null);
const starRes = cmd.execute("STAR MERIT2");
assert.strictEqual(starRes.ok, true);
assert.strictEqual(ac.traits.routing.kind, "STAR");
assert.strictEqual(ac.traits.routing.name, "MERIT2");
assert.ok(ac.traits.routing.waypoints.length >= 1);

const holdRes = cmd.execute("HOLD MERIT");
assert.strictEqual(holdRes.ok, true);
assert.strictEqual(ac.traits.routing.kind, "HOLD");
assert.strictEqual(ac.traits.routing.hold.fixId, "MERIT");

const clrRes = cmd.execute("CLR");
assert.strictEqual(clrRes.ok, true);
assert.strictEqual(ac.traits.routing, null);

// 9. Command registry, transition altitude & ATC verbalization tests
assert.strictEqual(sim.getTransitionAltitude(), 18000);
assert.ok(cmd.getCommandDefinitions().length >= 9);
assert.ok(cmd.getCommandDefinitions().every((d) => d.description && d.category && d.argType));

ac.z = 2000;
const vClimb = cmd.execute("AAL123 ALT 040");
assert.strictEqual(vClimb.message, "American one-two-three, climb and maintain four thousand");

const vFl = cmd.execute("AAL123 ALT 350");
assert.strictEqual(vFl.message, "American one-two-three, climb and maintain flight level three five zero");

ac.z = 4000;
const vDesc = cmd.execute("AAL123 ALT 030");
assert.strictEqual(vDesc.message, "American one-two-three, descend and maintain three thousand");

// 10. Aircraft catalog, IAS->TAS->GS physics, and scope feed separation tests
const b738 = FlightStrip.SIM.getAircraftModel("B738");
const b744 = FlightStrip.SIM.getAircraftModel("B744");
const c172 = FlightStrip.SIM.getAircraftModel("C172");
assert.strictEqual(b738.engines, 2);
assert.strictEqual(b738.wakeCategory, "M");
assert.strictEqual(b744.engines, 4);
assert.strictEqual(b744.wakeCategory, "H");
assert.strictEqual(FlightStrip.SIM.getEntityTypeForModel("C172"), ENTITY_TYPE.AIRCRAFT.PROP);
assert.strictEqual(FlightStrip.SIM.getEntityTypeForModel("DH8D"), ENTITY_TYPE.AIRCRAFT.TURBOPROP);
assert.strictEqual(FlightStrip.SIM.getEntityTypeForModel("EC35"), ENTITY_TYPE.AIRCRAFT.ROTARY);

const lightV = FlightStrip.SIM.computeVSpeeds("B738", b738.weightsKg.mlw);
const heavyV = FlightStrip.SIM.computeVSpeeds("B738", b738.weightsKg.mtow);
assert.ok(heavyV.v1Kts > lightV.v1Kts, "Heavier weight should yield higher V1");

// Same IAS at higher altitude -> higher TAS/GS
const tasLow = FlightStrip.SIM.iasToTasKts(250, 2000);
const tasHigh = FlightStrip.SIM.iasToTasKts(250, 30000);
assert.ok(tasHigh > tasLow, "TAS must increase with altitude for constant IAS");

// Fast aircraft outruns slow aircraft
const raceSim = new FlightStrip.SimulationSystem();
const fastJet = raceSim.spawnTestAircraft({ id: "FAST", acType: "B744", x: 0, y: 0, z: 10000, hdg: 90, iasKts: 320 });
const slowProp = raceSim.spawnTestAircraft({ id: "SLOW", acType: "C172", x: 0, y: 0, z: 10000, hdg: 90, iasKts: 110 });
for (let i = 0; i < 10; i++) raceSim.step(1);
assert.ok(fastJet.x > slowProp.x * 2, "Fast jet should outrun slow prop");

// Scope feed exposes GS without leaking internal weight/fuel/IAS
const feed = raceSim.getScopeFeed();
const fastFeed = feed.find((e) => e.id === "FAST");
assert.strictEqual(fastFeed.traits.gsKts, fastJet.traits.gsKts);
assert.strictEqual(fastFeed.traits.weightKg, undefined);
assert.strictEqual(fastFeed.traits.iasKts, undefined);

// 11. Rules, airport selection, and single/multi-runway toggle tests
const rulesJson = JSON.parse(
  fs.readFileSync(path.join(rootDir, "data", "rules.json"), "utf8")
);
FlightStrip.SIM.loadRules(rulesJson);
assert.strictEqual(FlightStrip.SIM.rules.runwayRules.allowOppositeEnds, false);
assert.strictEqual(radar.showRwyLabels, false);
assert.strictEqual(radar.showAirportIds, true);

const aptScreen = radar.worldToScreen(airport.x, airport.y);
assert.strictEqual(radar.pickAirportAtScreenPos(aptScreen.x, aptScreen.y, hydrated), "TEST");

// Single runway: 27 starts both, 09 off; toggling 09 turns 27 off & 09 both; repeat click stays both
assert.deepStrictEqual(airport.traits.runwayConfig[0].ends, { "27": "both", "09": "off" });
FlightStrip.SIM.toggleRunwayEnd(airport, "09");
assert.deepStrictEqual(airport.traits.runwayConfig[0].ends, { "27": "off", "09": "both" });
FlightStrip.SIM.toggleRunwayEnd(airport, "09");
assert.deepStrictEqual(airport.traits.runwayConfig[0].ends, { "27": "off", "09": "both" });

// Multi-runway: 09L/27R & 09R/27L -> repeat click rotates both -> arr -> dep -> both
const multiApt = new Entity({
  id: "MULTI",
  type: ENTITY_TYPE.AIRPORT.MARKER,
  traits: {
    runwayConfig: [
      { rwyId: "27R", oppositeId: "09L", ends: { "27R": "both", "09L": "off" } },
      { rwyId: "27L", oppositeId: "09R", ends: { "27L": "both", "09R": "off" } },
    ],
  },
});
FlightStrip.SIM.toggleRunwayEnd(multiApt, "09L");
assert.deepStrictEqual(multiApt.traits.runwayConfig[0].ends, { "27R": "off", "09L": "both" });
FlightStrip.SIM.toggleRunwayEnd(multiApt, "09L");
assert.deepStrictEqual(multiApt.traits.runwayConfig[0].ends, { "27R": "off", "09L": "arr" });
FlightStrip.SIM.toggleRunwayEnd(multiApt, "09L");
assert.deepStrictEqual(multiApt.traits.runwayConfig[0].ends, { "27R": "off", "09L": "dep" });
assert.strictEqual(FlightStrip.SIM.selectRunwayForNewStrip(multiApt, "DEP"), "09L");
assert.strictEqual(FlightStrip.SIM.selectRunwayForNewStrip(multiApt, "ARR"), "27L");

// 12. Airport ICAO, position OFF/STAFF/SHARED toggles, phases, and modular systems
assert.strictEqual(airport.traits.icao, "TEST");
assert.strictEqual(airport.traits.positionConfig.delivery, "off");
assert.strictEqual(FlightStrip.SIM.resolveResponsiblePosition(airport, "delivery").position, "tower");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "staff");
assert.strictEqual(FlightStrip.SIM.resolveResponsiblePosition(airport, "delivery").position, "delivery");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "shared");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "off");

const PHASE = FlightStrip.AIRCRAFT_PHASE;
const phaseSim = new FlightStrip.SimulationSystem([airport]);
const parkedAc = phaseSim.spawnTestAircraft({ id: "PK1", phase: PHASE.PARKED, acType: "B738" });
assert.strictEqual(parkedAc.traits.enginesRunning, 0);
assert.strictEqual(parkedAc.traits.lights.beacon, false);
assert.strictEqual(parkedAc.traits.inSafety, true);

phaseSim.handling.setPhase(parkedAc, PHASE.TAXI);
assert.strictEqual(parkedAc.traits.lights.beacon, true);
assert.strictEqual(parkedAc.traits.lights.taxi, true);
assert.strictEqual(parkedAc.traits.inSafety, false);
assert.ok(phaseSim.handling.canTaxi(parkedAc));

const landingAc = phaseSim.spawnTestAircraft({ id: "LD1", phase: PHASE.LANDING, acType: "B738" });
assert.strictEqual(phaseSim.pilot.getWorkload(landingAc), "high");
assert.strictEqual(phaseSim.pilot.evaluateCommand(landingAc, "STAR").accepted, false);

// Fuel efficiency improves at higher altitude
const lowAc = phaseSim.spawnTestAircraft({ id: "LOW", z: 2000, iasKts: 250 });
const highAc = phaseSim.spawnTestAircraft({ id: "HIGH", z: 32000, iasKts: 250 });
phaseSim.step(1);
assert.ok(highAc.traits.fuelFlowKgPerHr < lowAc.traits.fuelFlowKgPerHr);
assert.ok(highAc.traits.projectedTrack && Number.isFinite(highAc.traits.projectedTrack.x));

// 13. OperatorSystem, live fuel/souls query, and weather-driven dispatch tests
const opCmd = new FlightStrip.CommandSystem(phaseSim);
const fboAc = phaseSim.spawnTestAircraft({
  id: "N100FB",
  callsign: "N100FB",
  acType: "B738",
  phase: PHASE.PARKED,
  operatorType: FlightStrip.OPERATOR_TYPE.FBO,
  pax: 8,
  crew: 2,
  fuelKg: 4000,
});
const soulsRes = opCmd.execute("N100FB SOULS");
assert.strictEqual(soulsRes.ok, true);
assert.ok(soulsRes.message.includes("4000 kilograms") && soulsRes.message.includes("10 souls on board"));

// Step parked turnaround to completion at TEST (which has terminal, fbo, ga)
for (let i = 0; i < 15; i++) phaseSim.step(1);
assert.strictEqual(fboAc.traits.turnaround.dispatchStatus, "ready");
assert.strictEqual(fboAc.traits.turnaround.fuelServiced, true);
assert.strictEqual(fboAc.traits.turnaround.flightPlanFiled, true);

// Airport without FBO rejects FBO operator, accepts airline
const noFboApt = new Entity({
  id: "NOFBO",
  type: ENTITY_TYPE.AIRPORT.MARKER,
  traits: { facilities: ["terminal", "ga"] },
});
assert.strictEqual(phaseSim.operators.canOperateAtAirport(FlightStrip.OPERATOR_TYPE.FBO, noFboApt), false);
assert.strictEqual(phaseSim.operators.canOperateAtAirport(FlightStrip.OPERATOR_TYPE.AIRLINE, noFboApt), true);

// IMC weather cancels flight school VFR dispatch & low fuel raises workload
const imcWeather = new FlightStrip.WeatherSystem({ visibilitySm: 1, ceilingFt: 400 });
const gaSchool = phaseSim.spawnTestAircraft({
  id: "SCH1",
  acType: "C172",
  phase: PHASE.PARKED,
  operatorType: FlightStrip.OPERATOR_TYPE.FLIGHT_SCHOOL,
});
assert.strictEqual(phaseSim.operators.evaluateDispatch(gaSchool, airport, imcWeather, 1).status, "cancelled");

lowAc.traits.fuelKg = 100;
assert.strictEqual(phaseSim.pilot.isLowFuel(lowAc), true);
assert.strictEqual(phaseSim.pilot.getWorkload(lowAc), "high");

// 14. Squawk codes, IFR clearance, emergency 7700, and organic AAL123 lifecycle
const vfrGa = phaseSim.spawnTestAircraft({
  id: "N172GA",
  acType: "C172",
  flightRules: "VFR",
});
assert.strictEqual(vfrGa.traits.squawk, "1200");

const ifrSq = FlightStrip.SIM.assignIfrSquawk(phaseSim.entities);
assert.strictEqual(FlightStrip.SIM.isValidSquawk(ifrSq), true);
assert.strictEqual(FlightStrip.SIM.isReservedSquawk(ifrSq), false);

const lifecycleSim = new FlightStrip.SimulationSystem(hydrated);
const aal = lifecycleSim.spawnTestAircraft({
  id: "AAL123",
  callsign: "AAL123",
  acType: "B738",
  opType: "DEP",
  phase: PHASE.PARKED,
  x: 200,
  y: 150,
  z: 120,
  hdg: 270,
});
const lcCmd = new FlightStrip.CommandSystem(lifecycleSim);
assert.strictEqual(lcCmd.execute("AAL123 IFR 060").ok, true);
assert.strictEqual(FlightStrip.SIM.isReservedSquawk(aal.traits.squawk), false);
assert.strictEqual(aal.traits.targetAlt, 6000);
assert.strictEqual(lcCmd.execute("AAL123 PUSH").ok, true);
assert.strictEqual(aal.traits.phase, PHASE.TOWED);
assert.strictEqual(lcCmd.execute("AAL123 TAXI").ok, true);
assert.strictEqual(aal.traits.phase, PHASE.TAXI);
assert.strictEqual(lcCmd.execute("AAL123 TO").ok, true);
assert.strictEqual(aal.traits.phase, PHASE.TAKE_OFF);

// Step until liftoff transitions to FLYING
for (let i = 0; i < 60; i++) lifecycleSim.step(1);
assert.strictEqual(aal.traits.phase, PHASE.FLYING);

// Trigger failure -> PAN PAN PAN, squawk 7700, emergency mode, return to ARR
const failRes = lcCmd.execute("AAL123 FAIL ENGINE");
assert.strictEqual(failRes.ok, true);
assert.ok(failRes.message.includes("PAN PAN PAN"));
assert.strictEqual(aal.traits.squawk, "7700");
assert.strictEqual(aal.traits.emergency, true);
assert.strictEqual(aal.traits.opType, "ARR");

// Clear for approach ILS27
const appRes = lcCmd.execute("AAL123 APP ILS27");
assert.strictEqual(appRes.ok, true);
assert.strictEqual(aal.traits.routing.kind, "APPROACH");
assert.strictEqual(aal.traits.routing.waypoints.length, 2);

// 15. Scope feed phase filtering, IFR clearance window, reverse cancel wind-down, & EventSystem
assert.strictEqual(
  lifecycleSim.getScopeFeed().some((e) => e.id === "AAL123"),
  true,
  "FLYING AAL123 should appear in scope feed"
);

const parkedOnlySim = new FlightStrip.SimulationSystem(hydrated);
const parkedAal = parkedOnlySim.spawnTestAircraft({
  id: "AAL123",
  callsign: "AAL123",
  phase: PHASE.PARKED,
});
assert.strictEqual(
  parkedOnlySim.getScopeFeed().some((e) => e.id === "AAL123"),
  false,
  "PARKED AAL123 must not appear as a radar blip"
);
assert.strictEqual(parkedOnlySim.getAircraft().length, 1, "Flight strip still exists while parked");

let clearanceEventMsg = null;
parkedOnlySim.events.on("ifr_clearance_requested", ({ message }) => {
  clearanceEventMsg = message;
});
parkedOnlySim.step(1);
parkedOnlySim.events.emit("need_ifr_clearance", { entityId: "AAL123" });
assert.ok(
  clearanceEventMsg &&
    clearanceEventMsg.includes("parked at B14") &&
    clearanceEventMsg.includes("requesting IFR clearance to KJFK") &&
    clearanceEventMsg.includes("flight level 360") &&
    clearanceEventMsg.includes("via MERIT2")
);

// Full IFR clearance readback + READBACK CORRECT confirmation
const parkedCmd = new FlightStrip.CommandSystem(parkedOnlySim);
const fullClrRes = parkedCmd.execute(
  "AAL123 CLEARED IFR KJFK VIA MERIT1 060 SQUAWK 2341"
);
assert.strictEqual(fullClrRes.ok, true);
assert.ok(fullClrRes.message.includes("readback: cleared to KJFK via MERIT1"));
assert.strictEqual(parkedAal.traits.ifrCleared, false);
assert.ok(parkedAal.traits.pendingReadback);

const rbRes = parkedCmd.execute("AAL123 READBACK CORRECT");
assert.strictEqual(rbRes.ok, true);
assert.strictEqual(parkedAal.traits.ifrCleared, true);
assert.strictEqual(parkedAal.traits.pendingReadback, null);

const ratesOptimal = parkedOnlySim.operators.computeIfrDispatchRates(15);
const ratesEarly = parkedOnlySim.operators.computeIfrDispatchRates(35);
const ratesLate = parkedOnlySim.operators.computeIfrDispatchRates(-15);
assert.ok(ratesOptimal.clearanceRate > ratesEarly.clearanceRate);
assert.strictEqual(ratesOptimal.delayRate, 0);
assert.ok(ratesLate.delayRate > 0 && ratesLate.cancelRate > 0);

// Reverse wind-down to 0% cancelled
parkedAal.traits.turnaround.progressSec = 2;
parkedAal.traits.turnaround.dispatchStatus = "cancelling";
for (let i = 0; i < 3; i++) parkedOnlySim.step(1);
assert.strictEqual(parkedAal.traits.turnaround.dispatchStatus, "cancelled");
assert.strictEqual(parkedAal.traits.turnaround.progressSec, 0);
assert.strictEqual(parkedAal.traits.turnaround.fuelServiced, false);

console.log("All Flight Strip Playtest #1 tests passed!");
