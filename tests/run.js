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
require(path.join(rootDir, "systems", "EventCatalog.js"));
require(path.join(rootDir, "systems", "DialogueSystem.js"));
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

assert.strictEqual(airport.traits.code, "SDJS");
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
assert.strictEqual(vClimb.message, "American one-two-three, climb and maintain four-thousand.");

const vFl = cmd.execute("AAL123 ALT 350");
assert.strictEqual(vFl.message, "American one-two-three, climb and maintain flight level three-five-zero.");

ac.z = 4000;
const vDesc = cmd.execute("AAL123 ALT 030");
assert.strictEqual(vDesc.message, "American one-two-three, descend and maintain three-thousand.");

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
assert.strictEqual(radar.pickAirportAtScreenPos(aptScreen.x, aptScreen.y, hydrated), "SDJS");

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
assert.strictEqual(airport.traits.icao, "SDJS");
assert.strictEqual(airport.traits.name, "Jersy");
assert.strictEqual(airport.traits.positionConfig.delivery, "off");
assert.strictEqual(FlightStrip.SIM.resolveResponsiblePosition(airport, "delivery").position, "tower");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "staff");
assert.strictEqual(FlightStrip.SIM.resolveResponsiblePosition(airport, "delivery").position, "delivery");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "shared");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "active");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "delivery"), "off");
// Restore approach to active after testing delivery promotion
FlightStrip.SIM.toggleAirportPosition(airport, "approach");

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
assert.ok(soulsRes.message.includes("say fuel and souls on board"));
assert.ok(soulsRes.readback && soulsRes.readback.includes("4000 kilograms") && soulsRes.readback.includes("10 souls on board"));
assert.strictEqual(soulsRes.readbackMeta.gravity, FlightStrip.MESSAGE_GRAVITY.GREEN);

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
assert.strictEqual(
  clearanceEventMsg,
  "[AAL123] Jersy tower, American one-two-three, parked at Bravo-one-four, requesting IFR clearance to KJFK, via Merit-two departure, flight level three-six-zero, ready to copy."
);

// Modular IFR clearance WITHOUT cruiseFl/min must NOT fabricate "expect flight level ..."
const parkedCmd = new FlightStrip.CommandSystem(parkedOnlySim);
const shortClr = parkedCmd.execute(
  "AAL123 CLEARED IFR SDJS VIA MERIT1 100 SQUAWK 3357"
);
assert.strictEqual(shortClr.ok, true);
assert.strictEqual(
  shortClr.message,
  "American one-two-three, cleared to Jersy, via the Merit-one departure, climb and maintain one-zero-thousand, squawk three-three-five-seven."
);
assert.ok(!shortClr.message.includes("expect flight level"));

// Flexible clause order + typo tolerance (CLRD, SQK, modular CM + VIA)
const typoClr = parkedCmd.execute(
  "AAL123 CLRD IFR SDJS CM 100 VIA MERIT1 SQK 3357"
);
assert.strictEqual(typoClr.ok, true);
assert.strictEqual(
  typoClr.message,
  "American one-two-three, cleared to Jersy, climb and maintain one-zero-thousand, via the Merit-one departure, squawk three-three-five-seven."
);

// Disfluency / idiosyncrasy composition
const disfluent = new FlightStrip.DialogueSystem({ disfluencyRate: 1 }).compose([
  "Jersy tower",
  "American one-two-three",
]);
assert.ok(
  disfluent.includes("uhh,") ||
    disfluent.includes("er,") ||
    disfluent.includes("*cough*,")
);
const fullClrRes = parkedCmd.execute(
  "AAL123 CLEARED IFR SDJS VIA MERIT1 100 350 10 SQUAWK 3357"
);
assert.strictEqual(fullClrRes.ok, true);
assert.strictEqual(
  fullClrRes.message,
  "American one-two-three, cleared to Jersy, via the Merit-one departure, climb and maintain one-zero-thousand, expect flight level three-five-zero in ten minutes, squawk three-three-five-seven."
);
assert.strictEqual(
  fullClrRes.readback,
  "[AAL123] Cleared to Jersy, via the Merit-one departure, climb and maintain one-zero-thousand, expect flight level three-five-zero in ten minutes, squawk three-three-five-seven."
);
assert.strictEqual(parkedAal.traits.ifrCleared, false);
assert.ok(parkedAal.traits.pendingReadback);

const negSqRes = parkedCmd.execute("AAL123 READBACK NEGATIVE SQUAWK 3357");
assert.strictEqual(negSqRes.ok, true);
assert.strictEqual(
  negSqRes.message,
  "American one-two-three, negative, squawk three-three-five-seven."
);
assert.ok(negSqRes.readback && negSqRes.readback.includes("squawk three-three-five-seven."));

const rbRes = parkedCmd.execute("AAL123 READBACK CORRECT");
assert.strictEqual(rbRes.ok, true);
assert.strictEqual(rbRes.message, "American one-two-three, readback correct.");
assert.strictEqual(parkedAal.traits.ifrCleared, true);
assert.strictEqual(parkedAal.traits.pendingReadback, null);

// 16. SID/STAR toggles & reconfigurable keybindings
assert.strictEqual(radar.showSids, true);
assert.strictEqual(radar.showStars, true);
assert.strictEqual(FlightStrip.KEYBINDINGS.TIME_1X, "F1");
assert.strictEqual(FlightStrip.KEYBINDINGS.TIME_2X, "F2");
assert.strictEqual(FlightStrip.KEYBINDINGS.TIME_4X, "F3");
FlightStrip.setKeybinding("TIME_4X", "F4");
assert.strictEqual(FlightStrip.KEYBINDINGS.TIME_4X, "F4");
FlightStrip.setKeybinding("TIME_4X", "F3");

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

// 17. Radio-check events across all four chat modes (player, normal, noisy, distressed)
const radioLog = [];
parkedOnlySim.events.on("radio_message", (msg) => radioLog.push(msg));
parkedOnlySim.events.emit("radio_check", { sender: "player", tone: "player", entityId: "AAL123" });
parkedOnlySim.events.emit("radio_check", { sender: "recipient", tone: "normal", entityId: "AAL123" });
parkedOnlySim.events.emit("radio_check", { sender: "recipient", tone: "noisy", entityId: "AAL123" });
parkedOnlySim.events.emit("radio_check", { sender: "recipient", tone: "distressed", entityId: "AAL123" });

assert.strictEqual(radioLog.length, 4);
assert.strictEqual(radioLog[0].message, "American one-two-three, radio check.");
assert.strictEqual(radioLog[0].tone, "player");
assert.strictEqual(radioLog[0].sender, "player");
assert.strictEqual(radioLog[1].message, "[AAL123] Jersy approach, radio check.");
assert.strictEqual(radioLog[1].tone, "normal");
assert.strictEqual(radioLog[1].sender, "recipient");
assert.strictEqual(radioLog[2].tone, "noisy");
assert.strictEqual(radioLog[3].tone, "distressed");

// 18. Modular CALLSIGN VERB [ARG] [JUNCTION] grammar, confusion, EXPECT IN, TAXI VIA, READBACK NEGATIVE
const modClr = parkedCmd.execute(
  "AAL123 CLEARED IFR SDJS VIA MERIT1 CM 100 EXPECT ALT 350 IN 10 SQUAWK 3357"
);
assert.strictEqual(modClr.ok, true);
assert.strictEqual(
  modClr.message,
  "American one-two-three, cleared to Jersy, via the Merit-one departure, climb and maintain one-zero-thousand, expect flight level three-five-zero in ten minutes, squawk three-three-five-seven."
);
assert.strictEqual(
  modClr.readback,
  "[AAL123] Cleared to Jersy, via the Merit-one departure, climb and maintain one-zero-thousand, expect flight level three-five-zero in ten minutes, squawk three-three-five-seven."
);

// Timeframe verbalization: 60 -> one hour, 75 -> one hour, fifteen minutes
assert.strictEqual(FlightStrip.verbalizeTimeframe(60), "one hour");
assert.strictEqual(FlightStrip.verbalizeTimeframe(75), "one hour, fifteen minutes");

// READBACK NEGATIVE with arbitrary modular correction clauses (not just squawk)
const negMod = parkedCmd.execute("AAL123 READBACK NEGATIVE VIA MERIT1 CM 100 SQUAWK 7311");
assert.strictEqual(negMod.ok, true);
assert.ok(negMod.message.includes("negative, via the Merit-one departure, climb and maintain one-zero-thousand, squawk seven-three-one-one."));
assert.ok(negMod.readback && negMod.readback.includes("squawk seven-three-one-one."));

// TAXI with RWY, intersection, VIA taxiways, and HOLD SHORT
const taxiMod = parkedCmd.execute("AAL123 TAXI RWY 27 D2 VIA A B D D2 HOLD SHORT 27");
assert.strictEqual(taxiMod.ok, true);
assert.strictEqual(
  taxiMod.message,
  "American one-two-three, taxi to runway two-seven at Delta-two, via Alpha, Bravo, Delta, Delta-two, hold short runway two-seven."
);
assert.strictEqual(parkedAal.traits.taxiPlan.intersection, "D2");
assert.strictEqual(parkedAal.traits.taxiPlan.rollCheckPending, true);

// Nonsensical command for current situation -> pilot confusion response
const flyingAc = lifecycleSim.findAircraft("AAL123"); // FLYING
const confusedTo = lcCmd.execute("AAL123 CLEARED TAKE OFF 27");
assert.strictEqual(confusedTo.ok, false);
assert.strictEqual(confusedTo.confused, true);
assert.ok(confusedTo.message.includes("say again, please?"));

const confusedHalt = lcCmd.execute("AAL123 HALT");
assert.strictEqual(confusedHalt.ok, false);
assert.strictEqual(confusedHalt.confused, true);

// 19. Sim UTC clock, sector timezone parsing, and UTC/Local toggle formatting
assert.strictEqual(FlightStrip.SIM.parseTimezoneOffsetHours("UTC+1"), 1);
assert.strictEqual(FlightStrip.SIM.parseTimezoneOffsetHours("UTC-5"), -5);
assert.strictEqual(FlightStrip.SIM.parseTimezoneOffsetHours("UTC"), 0);

const clkSim = new FlightStrip.SimulationSystem(hydrated, {
  startTimeMs: Date.UTC(2026, 11, 28, 12, 0, 0),
});
assert.deepStrictEqual(clkSim.formatClock(false), { time: "12:00:00", label: "UTC" });
assert.deepStrictEqual(clkSim.formatClock(true), { time: "13:00:00", label: "UTC+1" });
clkSim.step(5);
assert.deepStrictEqual(clkSim.formatClock(false), { time: "12:00:05", label: "UTC" });

// 20. Contextual command menu categories, unhanded blips, mouse vectoring, & new verbs
const parkedOpts = parkedCmd.getContextualOptions(parkedAal);
assert.ok(parkedOpts.length >= 1 && parkedOpts.length <= 8);
const flyingCats = lcCmd.getContextualOptions(flyingAc);
assert.strictEqual(flyingCats[0].action, "category");
assert.strictEqual(flyingCats[0].category, "altitude");

const altOpts = lcCmd.getContextualOptions(flyingAc, "altitude");
assert.strictEqual(altOpts[0].action, "manual_fl");

const hdgOpts = lcCmd.getContextualOptions(flyingAc, "heading");
assert.strictEqual(hdgOpts[0].action, "mouse_vector");

// Mouse vector up-left (45 deg) from blip -> heading 315; snaps to nearest 5 deg
const blipScreen = radar.worldToScreen(flyingAc.x, flyingAc.y);
assert.strictEqual(
  radar.computeMouseVectorHdg(flyingAc.x, flyingAc.y, blipScreen.x - 50, blipScreen.y - 50),
  315
);
const r91 = (91 * Math.PI) / 180;
assert.strictEqual(
  radar.computeMouseVectorHdg(
    flyingAc.x,
    flyingAc.y,
    blipScreen.x + Math.sin(r91) * 100,
    blipScreen.y - Math.cos(r91) * 100
  ),
  90
);
const r94 = (94 * Math.PI) / 180;
assert.strictEqual(
  radar.computeMouseVectorHdg(
    flyingAc.x,
    flyingAc.y,
    blipScreen.x + Math.sin(r94) * 100,
    blipScreen.y - Math.cos(r94) * 100
  ),
  95
);

// Unhanded blip (with AI STAFF) has no player ATC options
flyingAc.traits.handed = false;
const unhandedOpts = lcCmd.getContextualOptions(flyingAc);
assert.strictEqual(unhandedOpts.length, 0);
flyingAc.traits.handed = true;

// PUSH FACING NW, LINE UP AND WAIT, CLEARED TAKE OFF WIND, CONTINUE NUMBER
const pushRes = parkedCmd.execute("AAL123 PUSH FACING NW");
assert.strictEqual(pushRes.ok, true);
assert.strictEqual(parkedAal.hdg, 315);
assert.strictEqual(parkedAal.traits.phase, FlightStrip.AIRCRAFT_PHASE.PUSHBACK);

const luawRes = parkedCmd.execute("AAL123 LINE UP AND WAIT 27");
assert.strictEqual(luawRes.ok, true);
assert.strictEqual(parkedAal.traits.phase, FlightStrip.AIRCRAFT_PHASE.BEFORE_TAKEOFF);

const toWindRes = parkedCmd.execute("AAL123 CLEARED TAKE OFF 27 WIND");
assert.strictEqual(toWindRes.ok, true);
assert.ok(toWindRes.message.includes("wind"));
assert.ok(parkedAal.traits.saPoints >= 5);

const contRes = lcCmd.execute("AAL123 CONTINUE NUMBER 2");
assert.strictEqual(contRes.ok, true);
assert.strictEqual(contRes.message, "American one-two-three, continue approach, number two.");

// Position ACTIVE/SHARED/STAFF/OFF promotion
assert.strictEqual(airport.traits.positionConfig.approach, "active");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "center"), "shared");
assert.strictEqual(FlightStrip.SIM.toggleAirportPosition(airport, "center"), "active");
assert.strictEqual(airport.traits.positionConfig.approach, "shared");

// 21. Gated compound IFR clearance menu & latest pilot message tracking
const gateSim = new FlightStrip.SimulationSystem(hydrated);
const gateCmd = new FlightStrip.CommandSystem(gateSim);
const gateAc = gateSim.spawnTestAircraft({
  id: "AAL999",
  callsign: "AAL999",
  controller: "tower",
  handed: true,
  phase: PHASE.PARKED,
});
// Make delivery/tower "active" on gateSim so player controls gateAc
const gateApt = gateSim.entities.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
gateApt.traits.positionConfig.tower = "active";
gateSim.step(1);
assert.strictEqual(
  gateCmd.getContextualOptions(gateAc).some((o) => o.category === "ifr_clearance"),
  false,
  "Issue IFR Clearance must not appear before pilots request it"
);

gateSim.events.emit("need_ifr_clearance", { entityId: "AAL999" });
assert.strictEqual(
  gateCmd.getContextualOptions(gateAc).some((o) => o.category === "ifr_clearance"),
  true
);
assert.ok(gateAc.traits.lastPilotMessage.text.includes("requesting IFR clearance"));

const draftOptsBefore = gateCmd.getContextualOptions(gateAc, "ifr_clearance");
assert.strictEqual(draftOptsBefore[0].disabled, true);

gateAc.traits.ifrDraft = { route: "MERIT1", initFl: "100", expectMin: 10, squawk: "3357" };
const draftOptsAfter = gateCmd.getContextualOptions(gateAc, "ifr_clearance");
assert.strictEqual(draftOptsAfter[0].disabled, false);
assert.ok(gateCmd.getIfrDraftPreview(gateAc).includes("RTE: MERIT1"));

gateCmd.execute(draftOptsAfter[0].command);
assert.ok(
  gateAc.traits.lastPilotMessage.text.includes("Cleared to"),
  "Latest pilot message should update to readback"
);

// 23. AI-staffed Delivery/Tower handles IFR clearance organically when mode is "staff"
const aiSim = new FlightStrip.SimulationSystem(
  FlightStrip.SIM.loadSector(sectorJson)
);
const aiAc = aiSim.spawnTestAircraft({
  id: "AAL777",
  callsign: "AAL777",
  phase: PHASE.PARKED,
});
const aiMsgs = [];
aiSim.events.on("radio_message", (m) => aiMsgs.push(m));
aiSim.step(1);
aiSim.events.emit("need_ifr_clearance", { entityId: "AAL777" });
assert.ok(!aiAc.traits.ifrCleared);
aiSim.step(1); // Tower issues clearance -> pendingReadback is set until pilot reads back
assert.ok(aiAc.traits.pendingReadback);
for (let i = 0; i < 4; i++) aiSim.step(1);
assert.strictEqual(aiAc.traits.ifrCleared, true);
assert.ok(aiMsgs.some((m) => m.sender === "ai" && m.message.includes("SDJS_TWR")));
assert.ok(aiMsgs.some((m) => m.sender === "pilot" && m.message.includes("[AAL777] Cleared to")));
assert.ok(aiMsgs.some((m) => m.sender === "ai" && m.message.includes("readback correct")));
assert.ok(/^\d{2}:\d{2}:\d{2}$/.test(aiMsgs[0].timestampUtc), "Event must include HH:MM:SS UTC timestamp");
assert.strictEqual(aiAc.traits.lastPilotMessage, null, "Resolved readback should clear pending pilot message");

// 24. Operators embedded in sector.json, median delay, event durations, & cascade
const aalOp = FlightStrip.SIM.getOperator("AAL");
assert.strictEqual(aalOp.icaoPrefix, "AAL");
assert.strictEqual(aalOp.scheduled, true);

assert.strictEqual(FlightStrip.SIM.computeMedianDelayMinutes([5, 10, 120]), 10);
const dursVmc = FlightStrip.SIM.computeEventDurations(
  aiAc,
  hydrated[0],
  new FlightStrip.WeatherSystem({ visibilitySm: 10, ceilingFt: 4000 }),
  15,
  45
);
const dursImc = FlightStrip.SIM.computeEventDurations(
  aiAc,
  hydrated[0],
  new FlightStrip.WeatherSystem({ visibilitySm: 1, ceilingFt: 400 }),
  15,
  45
);
assert.ok(dursImc.crewBriefingSec > dursVmc.crewBriefingSec, "IMC should increase briefing duration");

const dests = FlightStrip.SIM.getSectorDestinations(hydrated);
assert.ok(dests.some((d) => d.icao === "KJFK" && d.bearingDeg === 290));

const evSim = new FlightStrip.SimulationSystem(FlightStrip.SIM.loadSector(sectorJson), {
  weather: { visibilitySm: 2, ceilingFt: 600 }, // IMC -> triggers extra fuel signal
});
const dispAc = evSim.spawnTestAircraft({
  id: "AAL555",
  callsign: "AAL555",
  phase: PHASE.PARKED,
  fuelKg: 5000,
});
const initialFuel = dispAc.traits.fuelKg;
evSim.operators.dispatchFlight(dispAc, evSim.entities[0], evSim.weather, evSim.events, {
  crewBriefingSec: 3,
  fuellingSec: 5,
  cateringSec: 4,
  boardingSec: 3,
});
assert.strictEqual(dispAc.traits.phase, PHASE.READYING);
for (let i = 0; i < 65; i++) evSim.step(1);
assert.strictEqual(dispAc.traits.phase, PHASE.READY);
assert.strictEqual(dispAc.traits.weatherBriefed, true);
assert.strictEqual(dispAc.traits.fuelServiced, true);
assert.strictEqual(dispAc.traits.paxBoarded, true);
assert.ok(dispAc.traits.fuelKg > initialFuel, "IMC briefing should cascade extra fuel");

// Signal -> PIREP radio message event
let pirepMsg = null;
evSim.events.on("radio_message", (m) => {
  if (m.message.includes("PIREP")) pirepMsg = m;
});
evSim.events.emitSignal("birds_spotted", { entityId: "AAL555" });
evSim.step(2);
assert.ok(pirepMsg && pirepMsg.message.includes("birds spotted near runway"));
assert.strictEqual(pirepMsg.gravity, FlightStrip.MESSAGE_GRAVITY.YELLOW);

// Sector escape -> OUTBOUND
const outAc = evSim.spawnTestAircraft({
  id: "OUT1",
  opType: "DEP",
  icao: "KJFK",
  phase: PHASE.FLYING,
  x: -35000,
  y: 10000,
  hdg: 290,
});
evSim.step(1);
assert.strictEqual(outAc.traits.phase, PHASE.OUTBOUND);
assert.strictEqual(evSim.getScopeFeed().some((e) => e.id === "OUT1"), false);

// 25. DAL321 arrival -> TAXI_IN -> SHUTDOWN -> PARKED via AI Tower/Ground
const arrSim = new FlightStrip.SimulationSystem(
  FlightStrip.SIM.loadSector(sectorJson)
);
const dalArr = arrSim.spawnTestAircraft({
  id: "DAL321",
  callsign: "DAL321",
  opType: "ARR",
  icao: "KLAX",
  phase: PHASE.TAXI_IN,
});
for (let i = 0; i < 1000; i++) arrSim.step(1);
assert.strictEqual(dalArr.traits.phase, PHASE.PARKED);
assert.strictEqual(dalArr.traits.enginesRunning, 0);
assert.strictEqual(dalArr.traits.paxBoarded, false);

// 22. App bootstrap() smoke test (catches initialization-order / DOM crashes)
(async () => {
  function makeMockEl(id) {
    const classes = new Set();
    const children = [];
    const el = {
      id,
      value: "",
      textContent: "",
      innerHTML: "",
      checked: false,
      style: {},
      dataset: {},
      children,
      parentElement: {
        getBoundingClientRect: () => ({ width: 800, height: 600 }),
      },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (x, force) =>
          force === undefined
            ? classes.has(x)
              ? classes.delete(x)
              : classes.add(x)
            : force
            ? classes.add(x)
            : classes.delete(x),
        contains: (x) => classes.has(x),
      },
      addEventListener: () => {},
      appendChild: (c) => children.push(c),
      prepend: (c) => children.unshift(c),
      removeChild: (c) => {
        const i = children.indexOf(c);
        if (i >= 0) children.splice(i, 1);
      },
      get lastChild() {
        return children[children.length - 1];
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
      getContext: () => ({
        save: () => {},
        restore: () => {},
        fillRect: () => {},
        strokeRect: () => {},
        beginPath: () => {},
        arc: () => {},
        ellipse: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        stroke: () => {},
        fill: () => {},
        fillText: () => {},
        translate: () => {},
        rotate: () => {},
        setLineDash: () => {},
      }),
    };
    return el;
  }

  const els = new Map();
  const getEl = (id) => {
    if (!els.has(id)) els.set(id, makeMockEl(id));
    return els.get(id);
  };
  const winListeners = new Map();

  globalThis.document = {
    getElementById: getEl,
    querySelectorAll: () => [],
    createElement: (tag) => makeMockEl(tag),
    documentElement: makeMockEl("html"),
    activeElement: null,
  };
  globalThis.window = globalThis;
  globalThis.addEventListener = (evt, fn) => {
    if (!winListeners.has(evt)) winListeners.set(evt, []);
    winListeners.get(evt).push(fn);
  };
  let rafCount = 0;
  globalThis.requestAnimationFrame = (fn) => {
    if (rafCount++ < 1) fn(16);
  };

  FlightStrip.LOADSCREEN_MIN_MS = 0;
  require(path.join(rootDir, "app.js"));
  const domReady = winListeners.get("DOMContentLoaded") || [];
  assert.ok(domReady.length > 0, "app.js must register DOMContentLoaded");

  await domReady[0]();
  // Allow bootstrap async promise microtasks to flush
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(getEl("loadscreen").classList.contains("hidden"), "Loadscreen should hide after bootstrap");
  assert.strictEqual(getEl("loadscreen-pct").textContent, "100%");
  assert.ok(getEl("strip-list").innerHTML.includes("AAL123"), "AAL123 strip should render");
  assert.ok(getEl("sim-clock-btn").textContent.includes("UTC"), "Clock should render");
  assert.ok(getEl("command-log").children.length >= 4, "Radio check logs should populate");

  // 26. Tower handoff rules (0-20 nm & on-final, including helicopters on helipad)
  const hoSim = new FlightStrip.SimulationSystem(
    FlightStrip.SIM.loadSector(sectorJson)
  );
  const hoCmd = new FlightStrip.CommandSystem(hoSim);
  const hoApt = hoSim.entities.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);

  const farAc = hoSim.spawnTestAircraft({
    id: "DAL800",
    opType: "ARR",
    phase: PHASE.FLYING,
    x: 40000, // > 20 nm
    y: 0,
    routing: { kind: "APPROACH", name: "ILS27", waypoints: [] },
  });
  assert.strictEqual(hoSim.atc.canHandoffToTower(farAc, hoApt), false);

  const nearFinalAc = hoSim.spawnTestAircraft({
    id: "DAL801",
    opType: "ARR",
    phase: PHASE.FLYING,
    x: 18520, // 10 nm
    y: 0,
    flightSubPhase: "on-final",
  });
  assert.strictEqual(hoSim.atc.canHandoffToTower(nearFinalAc, hoApt), true);
  const hoRes = hoCmd.execute("DAL801 CONTACT TOWER");
  assert.strictEqual(hoRes.ok, true);
  assert.strictEqual(nearFinalAc.traits.controller, "tower");
  assert.strictEqual(nearFinalAc.traits.handed, false, "AI Tower handoff marks blip unhanded");

  // Helicopter lined up with helipad within 20 nm counts as on-final
  const heli = hoSim.spawnTestAircraft({
    id: "EC35H",
    acType: "EC35",
    opType: "ARR",
    phase: PHASE.FLYING,
    x: 5000,
    y: 0,
    routing: { kind: "HELIPAD", name: "H1", waypoints: [] },
  });
  hoSim.handling.stepPhaseTransitions(heli, 120);
  assert.strictEqual(heli.traits.flightSubPhase, "on-final");
  assert.strictEqual(hoSim.atc.canHandoffToTower(heli, hoApt), true);

  assert.strictEqual(FlightStrip.SIM.formatPositionTag(hoApt, "tower"), "SDJS_TWR");
  assert.strictEqual(FlightStrip.SIM.formatPositionTag(hoApt, "ground"), "SDJS_GND");
  assert.strictEqual(FlightStrip.SIM.formatPositionTag(hoApt, "approach"), "SDJS_APP");

  // 27. WeatherSystem single source of truth (METAR, TAF, & WIND command match)
  const wxSim = new FlightStrip.SimulationSystem(
    FlightStrip.SIM.loadSector(sectorJson),
    { weather: { windDirDeg: 270, windSpeedKts: 14, visibilitySm: 10, ceilingFt: 4000 } }
  );
  const wxApt = wxSim.entities.find((e) => e.type === ENTITY_TYPE.AIRPORT.MARKER);
  const wxReport = wxSim.weather.emitWeatherReport(wxApt, wxSim.events, wxSim.simClockMs);
  assert.ok(wxReport.metar.includes("27014KT"), "METAR must reflect live WeatherSystem wind");
  assert.ok(wxReport.taf.startsWith("TAF SDJS"), "TAF must reflect airport ICAO");
  const wxAc = wxSim.spawnTestAircraft({ id: "WX1", phase: PHASE.BEFORE_TAKEOFF });
  const wxCmd = new FlightStrip.CommandSystem(wxSim);
  const wxTo = wxCmd.execute("WX1 CLEARED TAKE OFF 27 WIND");
  assert.ok(wxTo.message.includes("two-seven-zero at one-four"), "WIND command must match METAR wind");

  // Extra standard event timing candidates
  const dursFull = FlightStrip.SIM.computeEventDurations(wxAc, wxApt, wxSim.weather, 0, 0);
  assert.ok(dursFull.cargoSec >= 10 && dursFull.tugChocksSec > 0 && dursFull.rwyVacateSec > 0);

  // 28. DAL321 Center -> Approach handoff, check-in, & landing-request intent
  const arrHandoffSim = new FlightStrip.SimulationSystem(
    FlightStrip.SIM.loadSector(sectorJson)
  );
  const arrMsgs = [];
  arrHandoffSim.events.on("radio_message", (m) => arrMsgs.push(m));
  const dalEdge = arrHandoffSim.spawnTestAircraft({
    id: "DAL321",
    callsign: "DAL321",
    opType: "ARR",
    phase: PHASE.FLYING,
    flightSubPhase: "descending",
    controller: "center",
    handed: false,
    x: -25500,
    y: -9300,
    z: 6000,
    targetAlt: 4000,
    hdg: 70,
  });
  for (let i = 0; i < 12; i++) arrHandoffSim.step(1);
  assert.strictEqual(dalEdge.traits.controller, "approach");
  assert.strictEqual(dalEdge.traits.handed, true);
  assert.ok(arrMsgs.some((m) => m.message.includes("[SDJS_CTR]")));
  assert.ok(arrMsgs.some((m) => m.message.includes("[DAL321] Jersy approach, Delta three-two-one, with you")));
  assert.ok(arrMsgs.some((m) => m.message.includes("[DAL321]") && m.message.includes("requesting vectors or approach clearance")));

  // 29. Sector MSA, transition-altitude menu formatting, & automatic pilot readback for HDG
  assert.strictEqual(arrHandoffSim.getMsa(), 2500);
  const altMenuOpts = new FlightStrip.CommandSystem(arrHandoffSim).getContextualOptions(dalEdge, "altitude");
  assert.strictEqual(altMenuOpts[0].label, "Manual ALT Selection...");
  assert.strictEqual(altMenuOpts[1].label, "Descend to 2500 ft");

  const hdgCmdRes = new FlightStrip.CommandSystem(arrHandoffSim).execute("DAL321 HDG 270");
  assert.strictEqual(hdgCmdRes.ok, true);
  assert.strictEqual(hdgCmdRes.message, "Delta three-two-one, fly heading two-seven-zero.");
  assert.strictEqual(hdgCmdRes.readback, "[DAL321] Fly heading two-seven-zero, Delta three-two-one.");
  assert.strictEqual(dalEdge.traits.lastPilotMessage.text, "[DAL321] Fly heading two-seven-zero, Delta three-two-one.");

  // 30. EventCatalog: acknowledge vs readback, urgency timing inversion, intent lookup, & bidirectional replies
  assert.strictEqual(FlightStrip.EVENT_CATEGORY.OPERATION, "operation");
  assert.strictEqual(FlightStrip.EVENT_CATEGORY.WEATHER, "weather");
  assert.strictEqual(FlightStrip.EVENT_CATEGORY.ENVIRONMENT, "environment");
  assert.strictEqual(FlightStrip.EVENT_CATEGORY.SHIFT, "shift");
  assert.strictEqual(FlightStrip.EVENT_CATEGORY.META, "meta");

  const radioRes = new FlightStrip.CommandSystem(arrHandoffSim).execute("DAL321 RADIO");
  assert.strictEqual(radioRes.eventMeta.replySchema, "acknowledge");
  assert.strictEqual(radioRes.readback, "[DAL321] Five by five, Delta three-two-one.");

  const contAck = new FlightStrip.CommandSystem(arrHandoffSim).execute("DAL321 CONTINUE NUMBER 1");
  assert.strictEqual(contAck.eventMeta.replySchema, "acknowledge");
  assert.strictEqual(contAck.readback, "[DAL321] Roger, Delta three-two-one.");

  const lowTiming = FlightStrip.EventCatalog.computeTimingForUrgency(FlightStrip.MESSAGE_URGENCY.LOW, "normal");
  const maxTiming = FlightStrip.EventCatalog.computeTimingForUrgency(FlightStrip.MESSAGE_URGENCY.MAX, "normal");
  assert.strictEqual(lowTiming.replyFirst, true, "Low urgency prioritizes reply first");
  assert.strictEqual(maxTiming.replyFirst, false, "Max urgency prioritizes aircraft effect first");
  assert.strictEqual(maxTiming.effectDelaySec, 0);

  const ilsOptions = FlightStrip.EventCatalog.findInstructionsForIntent("align_with_ils");
  assert.ok(ilsOptions.some((o) => o.verb === "HDG") && ilsOptions.some((o) => o.verb === "APP"));

  const posReply = FlightStrip.EventCatalog.createReplyEvent({
    senderTag: "SDJS_TWR",
    recipientText: "American one-two-three",
    kind: FlightStrip.REPLY_KIND.ACCEPT,
    text: "roger",
    compoundInstruction: "cleared to land runway two-seven",
  });
  assert.strictEqual(posReply.category, "reply");
  assert.strictEqual(
    posReply.message,
    "[SDJS_TWR] American one-two-three, roger, cleared to land runway two-seven."
  );

  console.log("All Flight Strip Playtest #1 tests passed!");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
