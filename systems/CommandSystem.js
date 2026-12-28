(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  const TYPO_ALIASES = {
    CLRD: "CLEARED",
    CLEARD: "CLEARED",
    CLEAR: "CLEARED",
    SQK: "SQUAWK",
    SQUAK: "SQUAWK",
    SQUAW: "SQUAWK",
    RDBK: "READBACK",
    REABACK: "READBACK",
    CORR: "CORRECT",
    CORECT: "CORRECT",
    NEG: "NEGATIVE",
    NEGITIVE: "NEGATIVE",
    HDNG: "HDG",
    ALTT: "ALT",
    SPED: "SPD",
  };

  function normalizeCommandToken(tok) {
    return TYPO_ALIASES[tok] || tok;
  }

  function getDialogue(sim) {
    return sim && sim.dialogue ? sim.dialogue : new FlightStrip.DialogueSystem();
  }

  function getPositionCallsign(sim, target) {
    const apt = sim?.entities?.find((e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER);
    const aptName = apt?.traits?.name || apt?.id || "Jersy";
    const ctrl = target?.traits?.controller || "approach";
    return `${aptName} ${ctrl}`;
  }

  function makeConfusion(sim, target) {
    return {
      ok: false,
      confused: true,
      message: `uh, ${getPositionCallsign(sim, target)}, say again, please?`,
    };
  }

  /**
   * Self-documenting command registry with metadata, execution, and ATC verbalization.
   */
  const COMMAND_DEFS = [
    {
      name: "LT",
      aliases: ["LEFT"],
      syntax: "LT <deg>",
      category: "lateral",
      argType: "degrees",
      hasArg: true,
      description: "Turn left by a relative number of degrees.",
      execute(ctx) {
        const deg = Number(ctx.argStr);
        if (!Number.isFinite(deg) || deg <= 0) {
          return { ok: false, error: `Invalid turn offset for ${ctx.cmd}: ${ctx.argStr}` };
        }
        const nextTarget = (((ctx.target.hdg - deg) % 360) + 360) % 360;
        ctx.target.traits.targetHdg = FlightStrip.UTILS.normalizeHdg(nextTarget);
        ctx.target.traits.turnDir = "L";
        return { ok: true, data: { deg, nextHdg: Math.round(ctx.target.traits.targetHdg) } };
      },
      verbalize(ctx, result) {
        const hdgStr = String(result.data.nextHdg).padStart(3, "0");
        return `turn left ${FlightStrip.speakDigits(result.data.deg)} degrees, heading ${FlightStrip.speakDigits(hdgStr)}`;
      },
    },
    {
      name: "RT",
      aliases: ["RIGHT"],
      syntax: "RT <deg>",
      category: "lateral",
      argType: "degrees",
      hasArg: true,
      description: "Turn right by a relative number of degrees.",
      execute(ctx) {
        const deg = Number(ctx.argStr);
        if (!Number.isFinite(deg) || deg <= 0) {
          return { ok: false, error: `Invalid turn offset for ${ctx.cmd}: ${ctx.argStr}` };
        }
        const nextTarget = (ctx.target.hdg + deg) % 360;
        ctx.target.traits.targetHdg = FlightStrip.UTILS.normalizeHdg(nextTarget);
        ctx.target.traits.turnDir = "R";
        return { ok: true, data: { deg, nextHdg: Math.round(ctx.target.traits.targetHdg) } };
      },
      verbalize(ctx, result) {
        const hdgStr = String(result.data.nextHdg).padStart(3, "0");
        return `turn right ${FlightStrip.speakDigits(result.data.deg)} degrees, heading ${FlightStrip.speakDigits(hdgStr)}`;
      },
    },
    {
      name: "HDG",
      aliases: ["H"],
      syntax: "HDG <deg>",
      category: "lateral",
      argType: "heading",
      hasArg: true,
      description: "Fly an absolute magnetic heading (0–359) via shortest turn.",
      execute(ctx) {
        const deg = Number(ctx.argStr);
        if (!Number.isFinite(deg) || deg < 0) {
          return { ok: false, error: `Invalid heading: ${ctx.argStr}` };
        }
        ctx.target.traits.targetHdg = FlightStrip.UTILS.normalizeHdg(deg);
        ctx.target.traits.turnDir = null;
        return { ok: true, data: { nextHdg: Math.round(ctx.target.traits.targetHdg) } };
      },
      verbalize(ctx, result) {
        const hdgStr = String(result.data.nextHdg).padStart(3, "0");
        return `fly heading ${FlightStrip.speakDigits(hdgStr)}`;
      },
    },
    {
      name: "ALT",
      aliases: ["C", "CLIMB", "D", "DESCEND"],
      syntax: "ALT <fl>",
      category: "vertical",
      argType: "fl",
      hasArg: true,
      description:
        "Climb or descend to Flight Level / hundreds of feet (e.g. 040 = 4000 ft, 350 = FL350).",
      execute(ctx) {
        const fl = Number(ctx.argStr);
        if (!Number.isFinite(fl) || fl < 0) {
          return { ok: false, error: `Invalid flight level: ${ctx.argStr}` };
        }
        const prevAlt = ctx.target.z;
        const altFt = fl * 100;
        ctx.target.traits.targetAlt = altFt;
        return { ok: true, data: { prevAlt, altFt } };
      },
      verbalize(ctx, result) {
        const { prevAlt, altFt } = result.data;
        const spokenAlt = FlightStrip.verbalizeAltitude(altFt, ctx.transitionAltitude);
        if (ctx.cmd === "C" || ctx.cmd === "CLIMB" || altFt > prevAlt) {
          return `climb and maintain ${spokenAlt}`;
        }
        if (ctx.cmd === "D" || ctx.cmd === "DESCEND" || altFt < prevAlt) {
          return `descend and maintain ${spokenAlt}`;
        }
        return `maintain ${spokenAlt}`;
      },
    },
    {
      name: "SPD",
      aliases: ["S"],
      syntax: "SPD <kts>",
      category: "speed",
      argType: "knots",
      hasArg: true,
      description: "Assign indicated airspeed (IAS) in knots, clamped to aircraft limits.",
      execute(ctx) {
        const kts = Number(ctx.argStr);
        if (!Number.isFinite(kts) || kts <= 0) {
          return { ok: false, error: `Invalid speed: ${ctx.argStr}` };
        }
        const clamped = FlightStrip.SIM.clampIasForModel(
          kts,
          ctx.target.traits.acType,
          ctx.target.traits.weightKg
        );
        ctx.target.traits.targetIasKts = clamped;
        return { ok: true, data: { kts: Math.round(clamped) } };
      },
      verbalize(_ctx, result) {
        return `maintain speed ${FlightStrip.speakDigits(result.data.kts)} knots`;
      },
    },
    {
      name: "STAR",
      aliases: [],
      syntax: "STAR <name>",
      category: "routing",
      argType: "procedure",
      hasArg: true,
      description: "Clear arriving aircraft for a Standard Terminal Arrival (STAR).",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: "Missing procedure name for STAR" };
        }
        const waypoints = FlightStrip.SIM.resolveProcedureWaypoints(
          ctx.sim.entities,
          "STAR",
          ctx.argStr
        );
        ctx.target.traits.sidStar = ctx.argStr;
        ctx.target.traits.routing = {
          kind: "STAR",
          name: ctx.argStr,
          waypoints,
          hold: null,
        };
        return { ok: true, data: { name: ctx.argStr } };
      },
      verbalize(_ctx, result) {
        return `cleared ${result.data.name} arrival`;
      },
    },
    {
      name: "SID",
      aliases: [],
      syntax: "SID <name>",
      category: "routing",
      argType: "procedure",
      hasArg: true,
      description: "Clear departing aircraft for a Standard Instrument Departure (SID).",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: "Missing procedure name for SID" };
        }
        const waypoints = FlightStrip.SIM.resolveProcedureWaypoints(
          ctx.sim.entities,
          "SID",
          ctx.argStr
        );
        ctx.target.traits.sidStar = ctx.argStr;
        ctx.target.traits.routing = {
          kind: "SID",
          name: ctx.argStr,
          waypoints,
          hold: null,
        };
        return { ok: true, data: { name: ctx.argStr } };
      },
      verbalize(_ctx, result) {
        return `cleared ${result.data.name} departure`;
      },
    },
    {
      name: "DCT",
      aliases: ["DIRECT"],
      syntax: "DCT <fix>",
      category: "routing",
      argType: "fix",
      hasArg: true,
      description: "Clear aircraft direct to a named navaid fix or airport.",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: `Missing fix for ${ctx.cmd}` };
        }
        const fix = ctx.sim.findNavaidOrAirport(ctx.argStr);
        if (!fix) {
          return { ok: false, error: `Unknown fix: ${ctx.argStr}` };
        }
        const wpId = fix.traits?.label || fix.traits?.code || fix.id;
        ctx.target.traits.routing = {
          kind: "DIRECT",
          name: wpId,
          waypoints: [{ id: wpId, x: fix.x, y: fix.y }],
          hold: null,
        };
        return { ok: true, data: { wpId } };
      },
      verbalize(_ctx, result) {
        return `proceed direct ${result.data.wpId}`;
      },
    },
    {
      name: "HOLD",
      aliases: [],
      syntax: "HOLD <fix>",
      category: "routing",
      argType: "fix",
      hasArg: true,
      description: "Assign a holding pattern at a named fix (scaffolding).",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: "Missing fix for HOLD" };
        }
        const fix = ctx.sim.findNavaidOrAirport(ctx.argStr);
        if (!fix) {
          return { ok: false, error: `Unknown fix: ${ctx.argStr}` };
        }
        const wpId = fix.traits?.label || fix.traits?.code || fix.id;
        ctx.target.traits.routing = {
          kind: "HOLD",
          name: `HOLD ${wpId}`,
          waypoints: [{ id: wpId, x: fix.x, y: fix.y }],
          hold: {
            fixId: wpId,
            inboundHdg: ctx.target.hdg,
            legNm: 4,
            turnDir: "R",
          },
        };
        return { ok: true, data: { wpId } };
      },
      verbalize(_ctx, result) {
        return `hold at ${result.data.wpId} as published`;
      },
    },
    {
      name: "CLR",
      aliases: [],
      syntax: "CLR",
      category: "routing",
      argType: "none",
      hasArg: false,
      description: "Clear active routing and fly present heading.",
      execute(ctx) {
        ctx.target.traits.routing = null;
        return { ok: true, data: {} };
      },
      verbalize() {
        return "cancel routing, fly present heading";
      },
    },
    {
      name: "SOULS",
      aliases: ["FUEL", "FOB", "SOB"],
      syntax: "SOULS",
      category: "status",
      argType: "none",
      hasArg: false,
      description: "Request fuel on board (kg) and souls on board from the flight.",
      execute(ctx) {
        const fuelKg = Math.round(ctx.target.traits?.fuelKg || 0);
        const souls = Math.round(
          ctx.target.traits?.souls ??
            (ctx.target.traits?.pax || 0) + (ctx.target.traits?.crew || 0)
        );
        const isDistressed =
          ctx.target.traits?.emergency ||
          ctx.target.traits?.squawk === "7700" ||
          ctx.sim.pilot.isLowFuel(ctx.target);
        return { ok: true, data: { fuelKg, souls, isDistressed } };
      },
      verbalize() {
        return "say fuel and souls on board";
      },
      pilotReadback(ctx, result) {
        const cs = ctx.target.traits?.callsign || String(ctx.target.id);
        const spokenCs = FlightStrip.verbalizeCallsign(cs);
        const text = `${result.data.fuelKg} kilograms, ${result.data.souls} souls on board, ${spokenCs}.`;
        return {
          text,
          gravity: result.data.isDistressed
            ? FlightStrip.MESSAGE_GRAVITY.RED
            : FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: result.data.isDistressed
            ? FlightStrip.MESSAGE_URGENCY.MAX
            : FlightStrip.MESSAGE_URGENCY.NORMAL,
        };
      },
    },
    {
      name: "APP",
      aliases: ["APPROACH"],
      syntax: "APP <name>",
      category: "routing",
      argType: "procedure",
      hasArg: true,
      description: "Clear aircraft for an instrument approach (e.g. APP ILS27).",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: "Missing approach name" };
        }
        const waypoints = FlightStrip.SIM.resolveProcedureWaypoints(
          ctx.sim.entities,
          "APPROACH",
          ctx.argStr
        );
        ctx.target.traits.routing = {
          kind: "APPROACH",
          name: ctx.argStr,
          waypoints,
          hold: null,
        };
        return { ok: true, data: { name: ctx.argStr } };
      },
      verbalize(_ctx, result) {
        return `cleared ${result.data.name} approach`;
      },
    },
    {
      name: "SQ",
      aliases: ["SQUAWK"],
      syntax: "SQ <code>",
      category: "transponder",
      argType: "squawk",
      hasArg: true,
      description: "Assign 4-digit octal transponder squawk code (7700 = emergency).",
      execute(ctx) {
        if (!FlightStrip.SIM.isValidSquawk(ctx.argStr)) {
          return { ok: false, error: `Invalid squawk code: ${ctx.argStr}` };
        }
        ctx.target.traits.squawk = ctx.argStr;
        ctx.target.traits.emergency = ctx.argStr === "7700";
        if (ctx.target.traits.pendingReadback) {
          ctx.target.traits.pendingReadback.squawk = ctx.argStr;
        }
        return { ok: true, data: { code: ctx.argStr } };
      },
      verbalize(_ctx, result) {
        return `squawk ${FlightStrip.speakDigits(result.data.code)}`;
      },
    },
    {
      name: "CM",
      aliases: ["DM"],
      syntax: "CM <fl> | DM <fl>",
      category: "vertical",
      argType: "fl",
      hasArg: true,
      description:
        "Climb and maintain (CM) or descend and maintain (DM) a flight level; queues initial climb when linked to CLEARED IFR.",
      execute(ctx) {
        const fl = Number(ctx.argStr);
        if (!Number.isFinite(fl) || fl < 0) {
          return { ok: false, error: `Invalid flight level: ${ctx.argStr}` };
        }
        const altFt = fl * 100;
        ctx.target.traits.targetAlt = altFt;
        if (ctx.target.traits.pendingReadback) {
          ctx.target.traits.pendingReadback.altFt = altFt;
        }
        return {
          ok: true,
          data: { verb: ctx.cmd === "DM" ? "descend" : "climb", altFt },
        };
      },
      verbalize(ctx, result) {
        const spokenAlt = FlightStrip.verbalizeAltitude(
          result.data.altFt,
          ctx.transitionAltitude
        );
        return `${result.data.verb} and maintain ${spokenAlt}`;
      },
    },
    {
      name: "EXPECT",
      aliases: [],
      syntax: "EXPECT <ALT|CM|DM> <fl> [IN <min>]",
      category: "clearance",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[2] === "IN" && rest[3] !== undefined) return 4;
        return 2;
      },
      description:
        "Prepare pilots for a future instruction (e.g. EXPECT ALT 350 IN 10) without autonomous execution.",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        const param = rest[0];
        const val = Number(rest[1]);
        if (!param || !Number.isFinite(val)) {
          return {
            ok: false,
            error: "Syntax: EXPECT <ALT|CM|DM> <fl> [IN <min>]",
          };
        }
        let inMin = null;
        if (rest[2] === "IN" && rest[3] !== undefined) {
          inMin = Number(rest[3]);
          if (!Number.isFinite(inMin) || inMin < 0) {
            return { ok: false, error: `Invalid timeframe: ${rest[3]}` };
          }
        }
        if (!Array.isArray(ctx.target.traits.expectedInstructions)) {
          ctx.target.traits.expectedInstructions = [];
        }
        ctx.target.traits.expectedInstructions.push({
          param,
          fl: val,
          inMin,
        });
        if (ctx.target.traits.pendingReadback) {
          ctx.target.traits.pendingReadback.cruiseFl = val;
          ctx.target.traits.pendingReadback.expectMin = inMin;
        }
        return { ok: true, data: { param, fl: val, inMin } };
      },
      verbalize(_ctx, result) {
        const flStr = String(result.data.fl).padStart(3, "0");
        const base = `expect flight level ${FlightStrip.speakDigits(flStr, "-")}`;
        if (Number.isFinite(result.data.inMin)) {
          return `${base} in ${FlightStrip.verbalizeTimeframe(result.data.inMin)}`;
        }
        return base;
      },
    },
    {
      name: "VIA",
      aliases: [],
      syntax: "VIA <SID|STAR|FIX>",
      category: "routing",
      argType: "navaid",
      hasArg: true,
      description:
        "Junction or standalone routing via a named SID, STAR, or fix.",
      execute(ctx) {
        if (!ctx.argStr) {
          return { ok: false, error: "Missing navaid or procedure for VIA" };
        }
        const resolved = FlightStrip.SIM.resolveViaTarget(
          ctx.sim.entities,
          ctx.argStr
        );
        if (!resolved) {
          return { ok: false, error: `Unknown procedure or fix: ${ctx.argStr}` };
        }
        ctx.target.traits.sidStar = resolved.name;
        ctx.target.traits.routing = {
          kind: resolved.kind,
          name: resolved.name,
          waypoints: resolved.waypoints,
          hold: null,
        };
        if (ctx.target.traits.pendingReadback) {
          ctx.target.traits.pendingReadback.sidName = resolved.name;
        }
        return { ok: true, data: resolved };
      },
      verbalize(_ctx, result) {
        if (result.data.kind === "SID") {
          return `via the ${FlightStrip.verbalizeProcedureName(result.data.name)} departure`;
        }
        if (result.data.kind === "STAR") {
          return `via the ${FlightStrip.verbalizeProcedureName(result.data.name)} arrival`;
        }
        return `via ${result.data.name}`;
      },
    },
    {
      name: "HALT",
      aliases: [],
      syntax: "HALT",
      category: "ground",
      argType: "none",
      hasArg: false,
      description: "Hold position on the ground (rejected if airborne).",
      execute(ctx) {
        const PHASE = FlightStrip.AIRCRAFT_PHASE;
        const phase = ctx.target.traits?.phase;
        if (phase === PHASE.FLYING || phase === PHASE.LANDING) {
          return makeConfusion(ctx.sim, ctx.target);
        }
        ctx.target.traits.targetGsKts = 0;
        ctx.target.traits.gsKts = 0;
        ctx.target.traits.speedKts = 0;
        return { ok: true, data: {} };
      },
      verbalize() {
        return "hold position";
      },
    },
    {
      name: "HOVER",
      aliases: [],
      syntax: "HOVER",
      category: "flight",
      argType: "none",
      hasArg: false,
      description: "Hold hover position (rotary-wing aircraft only).",
      execute(ctx) {
        if (ctx.target.type !== root.ENTITY_TYPE.AIRCRAFT.ROTARY) {
          return makeConfusion(ctx.sim, ctx.target);
        }
        ctx.target.traits.targetIasKts = 0;
        return { ok: true, data: {} };
      },
      verbalize() {
        return "hold hover";
      },
    },
    {
      name: "CLEARED",
      aliases: [],
      syntax:
        "CLEARED IFR <ICAO> [VIA <proc>] [CM <fl>] [EXPECT ALT <fl> IN <min>] [SQUAWK <code>] | CLEARED DIR <fix> | CLEARED TAKE OFF <rwy> | CLEARED LAND <rwy>",
      category: "clearance",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "IFR") {
          // If modular verbs follow (CM, EXPECT, VIA, SQUAWK), stop before them so each verb runs modularly
          const modularVerbs = new Set(["CM", "DM", "EXPECT", "VIA", "SQUAWK", "SQ"]);
          let consumed = 2; // IFR <dest>
          // Support legacy inline form: CLEARED IFR <dest> VIA <sid> <initFl> [cruiseFl min] SQUAWK <code>
          const hasLegacyInlineNum =
            rest[2] === "VIA" && /^\d+$/.test(rest[4] || "");
          if (hasLegacyInlineNum) {
            const sqIdx = rest.indexOf("SQUAWK");
            return sqIdx >= 0 ? sqIdx + 2 : rest.length;
          }
          while (consumed < rest.length && !modularVerbs.has(rest[consumed])) {
            consumed++;
          }
          return consumed;
        }
        if (rest[0] === "DIR" || rest[0] === "DIRECT") return 2;
        if (rest[0] === "TAKE" && rest[1] === "OFF") {
          let c = 2;
          if (rest[2] && rest[2] !== "WIND") c++;
          if (rest[c] === "WIND") c++;
          return c;
        }
        if (rest[0] === "LAND") return rest[1] ? 2 : 1;
        return 1;
      },
      description:
        "Modular clearance verb (IFR, DIR, TAKE OFF, LAND) supporting chained VIA, CM, EXPECT, and SQUAWK clauses.",
      execute(ctx) {
        const PHASE = FlightStrip.AIRCRAFT_PHASE;
        const rest = ctx.tokens.slice(ctx.idx + 1);
        const sub = rest[0];

        if (sub === "TAKE" && rest[1] === "OFF") {
          const phase = ctx.target.traits?.phase;
          if (phase === PHASE.FLYING || phase === PHASE.LANDING || phase === PHASE.PARKED) {
            return makeConfusion(ctx.sim, ctx.target);
          }
          let idxRwy = 2;
          let rwy = "27";
          if (rest[idxRwy] && rest[idxRwy] !== "WIND") {
            rwy = rest[idxRwy];
            idxRwy++;
          }
          const includeWind = rest[idxRwy] === "WIND";
          let windData = null;
          if (includeWind && ctx.sim?.weather) {
            windData = ctx.sim.weather.getWind();
            ctx.target.traits.saPoints = (ctx.target.traits.saPoints || 0) + 5;
          }
          ctx.target.x = 1280;
          ctx.target.y = 0;
          ctx.target.hdg = 270;
          ctx.target.traits.targetHdg = 270;
          ctx.sim.handling.setPhase(ctx.target, PHASE.TAKE_OFF);
          return { ok: true, data: { sub: "TAKE_OFF", rwy, windData } };
        }

        if (sub === "LAND") {
          const phase = ctx.target.traits?.phase;
          if (phase === PHASE.PARKED || phase === PHASE.TOWED || phase === PHASE.TAXI) {
            return makeConfusion(ctx.sim, ctx.target);
          }
          const rwy = rest[1] || "27";
          ctx.sim.handling.setPhase(ctx.target, PHASE.LANDING);
          return { ok: true, data: { sub: "LAND", rwy } };
        }

        if (sub === "DIR" || sub === "DIRECT") {
          const fixName = rest[1];
          const resolved = FlightStrip.SIM.resolveViaTarget(ctx.sim.entities, fixName);
          if (!resolved) {
            return { ok: false, error: `Unknown direct target: ${fixName}` };
          }
          ctx.target.traits.routing = {
            kind: "DIRECT",
            name: resolved.name,
            waypoints: resolved.waypoints,
            hold: null,
          };
          return { ok: true, data: { sub: "DIR", name: resolved.name } };
        }

        if (sub === "IFR" && rest[1]) {
          const destIcao = rest[1];
          const destName = FlightStrip.SIM.resolveAirportName(
            ctx.sim.entities,
            destIcao
          );
          ctx.target.traits.flightRules = "IFR";
          ctx.target.traits.icao = destIcao;
          ctx.target.traits.ifrCleared = false;
          ctx.target.traits.pendingReadback = {
            destIcao,
            destName,
            sidName: null,
            altFt: null,
            cruiseFl: null,
            expectMin: null,
            squawk: null,
          };

          // Legacy inline form support (if user typed numbers directly without CM/EXPECT verbs)
          const hasLegacyInlineNum =
            rest[2] === "VIA" && /^\d+$/.test(rest[4] || "");
          if (hasLegacyInlineNum) {
            const sidName = rest[3];
            const nums = [];
            let squawk = null;
            for (let i = 4; i < rest.length; i++) {
              if (rest[i] === "SQUAWK" && rest[i + 1]) {
                squawk = rest[++i];
                break;
              } else if (/^\d+$/.test(rest[i])) {
                nums.push(Number(rest[i]));
              }
            }
            const initFl = nums[0];
            const cruiseFl = nums.length >= 3 ? nums[1] : null;
            const expectMin = nums.length >= 3 ? nums[2] : null;
            if (!Number.isFinite(initFl) || initFl <= 0) {
              return { ok: false, error: "Missing or invalid initial altitude FL" };
            }
            if (
              !squawk ||
              !FlightStrip.SIM.isValidSquawk(squawk) ||
              FlightStrip.SIM.isReservedSquawk(squawk)
            ) {
              return { ok: false, error: `Invalid or reserved squawk: ${squawk}` };
            }
            const via = FlightStrip.SIM.resolveViaTarget(ctx.sim.entities, sidName);
            ctx.target.traits.sidStar = sidName;
            ctx.target.traits.targetAlt = initFl * 100;
            ctx.target.traits.squawk = squawk;
            if (via) {
              ctx.target.traits.routing = {
                kind: via.kind,
                name: via.name,
                waypoints: via.waypoints,
                hold: null,
              };
            }
            Object.assign(ctx.target.traits.pendingReadback, {
              sidName,
              altFt: initFl * 100,
              cruiseFl,
              expectMin,
              squawk,
            });
            return {
              ok: true,
              data: {
                sub: "IFR_LEGACY",
                destIcao,
                destName,
                sidName,
                altFt: initFl * 100,
                cruiseFl,
                expectMin,
                squawk,
              },
            };
          }

          return { ok: true, data: { sub: "IFR", destIcao, destName } };
        }

        return {
          ok: false,
          error:
            "Syntax: CLEARED IFR <ICAO> ... | CLEARED DIR <fix> | CLEARED TAKE OFF <rwy> | CLEARED LAND <rwy>",
        };
      },
      verbalize(ctx, result) {
        const d = result.data;
        if (d.sub === "TAKE_OFF") {
          const windPart = d.windData
            ? `, wind ${FlightStrip.speakDigits(
                String(Math.round(d.windData.dirDeg)).padStart(3, "0"),
                "-"
              )} at ${FlightStrip.speakDigits(
                String(Math.round(d.windData.speedKts)),
                "-"
              )}`
            : "";
          return `runway ${FlightStrip.speakDigits(d.rwy, "-")}${windPart}, cleared for takeoff`;
        }
        if (d.sub === "LAND") {
          return `runway ${FlightStrip.speakDigits(d.rwy, "-")}, cleared to land`;
        }
        if (d.sub === "DIR") {
          return `cleared direct ${d.name}`;
        }
        if (d.sub === "IFR_LEGACY") {
          return getDialogue(ctx.sim)
            .buildIfrClearanceClauses({
              ...d,
              transitionAltitude: ctx.transitionAltitude,
            })
            .join(", ");
        }
        return `cleared to ${d.destName}`;
      },
      pilotReadback(ctx, result) {
        if (result.data.sub !== "IFR_LEGACY") return null;
        const clauses = getDialogue(ctx.sim).buildIfrClearanceClauses({
          ...result.data,
          transitionAltitude: ctx.transitionAltitude,
        });
        return getDialogue(ctx.sim).compose(clauses);
      },
    },
    {
      name: "READBACK",
      aliases: [],
      syntax: "READBACK CORRECT | READBACK NEGATIVE <corrections...>",
      category: "clearance",
      argType: "phrase",
      hasArg: false,
      noAutoReadback: true,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "NEGATIVE") {
          return rest.length;
        }
        return 1;
      },
      description:
        "Confirm aircraft readback (READBACK CORRECT) or issue modular corrections (READBACK NEGATIVE <clauses...>).",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "CORRECT") {
          if (!ctx.target.traits.pendingReadback) {
            return { ok: false, error: "No pending readback to confirm" };
          }
          ctx.target.traits.pendingReadback = null;
          ctx.target.traits.ifrCleared = true;
          ctx.target.traits.lastPilotMessage = null;
          return { ok: true, data: { mode: "correct" } };
        }
        if (rest[0] === "NEGATIVE") {
          const corrTokens = rest.slice(1);
          if (corrTokens.length === 0) {
            return {
              ok: false,
              error: "Syntax: READBACK NEGATIVE <corrections...>",
            };
          }
          const callsign = ctx.target.traits?.callsign || String(ctx.target.id);
          const subRes = ctx.cmdSys.execute(
            `${callsign} ${corrTokens.join(" ")}`,
            { suppressCallsignPrefix: true }
          );
          if (!subRes.ok) {
            return { ok: false, error: subRes.message };
          }
          return {
            ok: true,
            data: { mode: "negative", correctionPhrase: subRes.rawPhrase },
          };
        }
        return {
          ok: false,
          error: "Syntax: READBACK CORRECT | READBACK NEGATIVE <corrections...>",
        };
      },
      verbalize(_ctx, result) {
        if (result.data.mode === "negative") {
          return `negative, ${result.data.correctionPhrase}`;
        }
        return "readback correct";
      },
      pilotReadback(ctx, result) {
        if (result.data.mode !== "negative") return null;
        const rb = ctx.target.traits.pendingReadback;
        if (!rb) return null;
        const clauses = getDialogue(ctx.sim).buildIfrClearanceClauses({
          ...rb,
          transitionAltitude: ctx.transitionAltitude,
        });
        return getDialogue(ctx.sim).compose(clauses);
      },
    },
    {
      name: "IFR",
      aliases: ["CLR_IFR"],
      syntax: "IFR <fl>",
      category: "clearance",
      argType: "fl",
      hasArg: true,
      description: "Issue IFR clearance with initial climb FL, SID, and non-reserved squawk.",
      execute(ctx) {
        const fl = Number(ctx.argStr);
        if (!Number.isFinite(fl) || fl <= 0) {
          return { ok: false, error: `Invalid initial climb FL: ${ctx.argStr}` };
        }
        const squawk = FlightStrip.SIM.assignIfrSquawk(ctx.sim.entities);
        const sidName = ctx.target.traits.sidStar || "MERIT1";
        ctx.target.traits.flightRules = "IFR";
        ctx.target.traits.ifrCleared = true;
        ctx.target.traits.targetAlt = fl * 100;
        ctx.target.traits.squawk = squawk;
        ctx.target.traits.sidStar = sidName;
        ctx.target.traits.routing = {
          kind: "SID",
          name: sidName,
          waypoints: FlightStrip.SIM.resolveProcedureWaypoints(
            ctx.sim.entities,
            "SID",
            sidName
          ),
          hold: null,
        };
        return { ok: true, data: { altFt: fl * 100, sidName, squawk } };
      },
      verbalize(ctx, result) {
        const spokenAlt = FlightStrip.verbalizeAltitude(result.data.altFt, ctx.transitionAltitude);
        return `cleared ${result.data.sidName} departure, climb and maintain ${spokenAlt}, squawk ${FlightStrip.speakDigits(result.data.squawk)}`;
      },
    },
    {
      name: "PUSH",
      aliases: ["PUSHBACK"],
      syntax: "PUSH [FACING <N|NE|E|SE|S|SW|W|NW>]",
      category: "ground",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "FACING" && rest[1]) return 2;
        return 0;
      },
      description:
        "Approve pushback from stand with optional compass facing (N, NE, E, SE, S, SW, W, NW).",
      execute(ctx) {
        const COMPASS = {
          N: 0,
          NE: 45,
          E: 90,
          SE: 135,
          S: 180,
          SW: 225,
          W: 270,
          NW: 315,
        };
        const rest = ctx.tokens.slice(ctx.idx + 1);
        let facing = null;
        if (rest[0] === "FACING" && rest[1]) {
          const dir = rest[1].toUpperCase();
          if (!(dir in COMPASS)) {
            return { ok: false, error: `Invalid facing direction: ${dir}` };
          }
          facing = dir;
          ctx.target.traits.targetHdg = COMPASS[dir];
          ctx.target.hdg = COMPASS[dir];
        }
        ctx.target.traits.pushbackApproved = true;
        ctx.target.traits.lastPilotMessage = null;
        ctx.sim.handling.setPhase(ctx.target, FlightStrip.AIRCRAFT_PHASE.PUSHBACK);
        return { ok: true, data: { facing } };
      },
      verbalize(_ctx, result) {
        if (result.data.facing) {
          return `pushback approved, facing ${result.data.facing}`;
        }
        return "pushback approved";
      },
    },
    {
      name: "LINE",
      aliases: ["LUAW"],
      syntax: "LINE UP AND WAIT <rwy>",
      category: "ground",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "UP" && rest[1] === "AND" && rest[2] === "WAIT") {
          return rest[3] ? 4 : 3;
        }
        return 0;
      },
      description: "Instruct aircraft to line up and wait on the departure runway.",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        const rwy = rest[3] || "27";
        ctx.sim.handling.setPhase(
          ctx.target,
          FlightStrip.AIRCRAFT_PHASE.BEFORE_TAKEOFF
        );
        return { ok: true, data: { rwy } };
      },
      verbalize(_ctx, result) {
        return `runway ${FlightStrip.speakDigits(result.data.rwy, "-")}, line up and wait`;
      },
    },
    {
      name: "CONTINUE",
      aliases: [],
      syntax: "CONTINUE [NUMBER <n>]",
      category: "approach",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (rest[0] === "NUMBER" && rest[1]) return 2;
        return 0;
      },
      description: "Instruct arriving aircraft to continue approach with optional sequence number.",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        const num = rest[0] === "NUMBER" && rest[1] ? Number(rest[1]) : null;
        return { ok: true, data: { num } };
      },
      verbalize(_ctx, result) {
        if (Number.isFinite(result.data.num)) {
          return `continue approach, number ${FlightStrip.verbalizeMinutes(result.data.num)}`;
        }
        return "continue approach";
      },
    },
    {
      name: "GO",
      aliases: ["GO_AROUND"],
      syntax: "GO AROUND",
      category: "approach",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        return rest[0] === "AROUND" ? 1 : 0;
      },
      description: "Instruct landing aircraft to execute a missed approach / go-around.",
      execute(ctx) {
        ctx.target.traits.targetAlt = Math.max(ctx.target.z + 2000, 3000);
        ctx.target.traits.routing = null;
        ctx.sim.handling.setPhase(ctx.target, FlightStrip.AIRCRAFT_PHASE.FLYING);
        return { ok: true, data: {} };
      },
      verbalize() {
        return "go around, climb and maintain three-thousand";
      },
    },
    {
      name: "TAXI",
      aliases: [],
      syntax: "TAXI [RWY <rwy> [intersection] [VIA <t1>...] [HOLD SHORT <rwy>]]",
      category: "ground",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        return ctx.tokens.length - ctx.idx - 1;
      },
      description:
        "Clear aircraft to taxi to a runway (with optional intersection, VIA taxiways, and HOLD SHORT).",
      execute(ctx) {
        const PHASE = FlightStrip.AIRCRAFT_PHASE;
        const phase = ctx.target.traits?.phase;
        if (phase === PHASE.FLYING || phase === PHASE.LANDING) {
          return makeConfusion(ctx.sim, ctx.target);
        }

        const rest = ctx.tokens.slice(ctx.idx + 1);
        let targetRwy = "27";
        let intersection = null;
        const taxiways = [];
        let holdShortRwy = null;

        let mode = "none";
        for (let i = 0; i < rest.length; i++) {
          const tok = rest[i];
          if (tok === "RWY" && rest[i + 1]) {
            targetRwy = rest[++i];
            mode = "rwy";
          } else if (tok === "VIA") {
            mode = "via";
          } else if (tok === "HOLD" && rest[i + 1] === "SHORT") {
            holdShortRwy = rest[i + 2] || targetRwy;
            i += rest[i + 2] ? 2 : 1;
            mode = "done";
          } else if (mode === "rwy" && !intersection) {
            intersection = tok;
          } else if (mode === "via") {
            taxiways.push(tok);
          }
        }

        ctx.target.traits.taxiPlan = {
          targetRwy,
          intersection,
          taxiways,
          holdShortRwy,
          rollCheckPending: Boolean(intersection),
        };
        ctx.sim.handling.setPhase(ctx.target, PHASE.TAXI);
        return {
          ok: true,
          data: { targetRwy, intersection, taxiways, holdShortRwy },
        };
      },
      verbalize(_ctx, result) {
        const d = result.data;
        const parts = [
          `taxi to runway ${FlightStrip.speakDigits(d.targetRwy, "-")}${
            d.intersection ? ` at ${FlightStrip.verbalizeAlphanum(d.intersection)}` : ""
          }`,
        ];
        if (d.taxiways.length > 0) {
          parts.push(
            `via ${d.taxiways.map((t) => FlightStrip.verbalizeAlphanum(t)).join(", ")}`
          );
        }
        if (d.holdShortRwy) {
          parts.push(`hold short runway ${FlightStrip.speakDigits(d.holdShortRwy, "-")}`);
        }
        return parts.join(", ");
      },
    },
    {
      name: "TO",
      aliases: ["TAKEOFF"],
      syntax: "TO",
      category: "ground",
      argType: "none",
      hasArg: false,
      description: "Clear aircraft for takeoff on active runway.",
      execute(ctx) {
        ctx.target.x = 1280;
        ctx.target.y = 0;
        ctx.target.hdg = 270;
        ctx.target.traits.targetHdg = 270;
        ctx.sim.handling.setPhase(ctx.target, FlightStrip.AIRCRAFT_PHASE.TAKE_OFF);
        return { ok: true, data: {} };
      },
      verbalize() {
        return "runway two seven, cleared for takeoff";
      },
    },
    {
      name: "FAIL",
      aliases: [],
      syntax: "FAIL <kind>",
      category: "emergency",
      argType: "kind",
      hasArg: true,
      noAutoReadback: true,
      description: "Trigger an aircraft failure (e.g. FAIL ENGINE, FAIL COMMS).",
      execute(ctx) {
        const msg = ctx.sim.pilot.triggerFailure(ctx.target, ctx.argStr);
        return { ok: true, data: { msg } };
      },
      verbalize(_ctx, result) {
        return result.data.msg;
      },
    },
    {
      name: "CONTACT",
      aliases: ["HANDOFF"],
      syntax: "CONTACT <TOWER|CENTER|APPROACH>",
      category: "comms",
      argType: "position",
      hasArg: true,
      description: "Hand off aircraft to another control position (e.g. CONTACT TOWER).",
      execute(ctx) {
        const pos = String(ctx.argStr || "").toUpperCase();
        const apt = ctx.sim.entities.find(
          (e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER
        );
        if (pos === "TOWER") {
          const res = ctx.sim.atc.handoffToTower(ctx.target, apt, ctx.sim.events);
          if (!res.ok) return { ok: false, error: res.reason };
          return { ok: true, data: { pos: "tower" } };
        }
        if (pos === "CENTER" || pos === "APPROACH") {
          const resolved = FlightStrip.SIM.resolveResponsiblePosition(
            apt,
            pos.toLowerCase()
          );
          ctx.target.traits.controller = resolved.position;
          ctx.target.traits.handed =
            resolved.mode === "active" || resolved.mode === "shared";
          return { ok: true, data: { pos: resolved.position } };
        }
        return { ok: false, error: `Unknown position: ${ctx.argStr}` };
      },
      verbalize(_ctx, result) {
        return `contact ${result.data.pos}`;
      },
    },
    {
      name: "RADIO",
      aliases: ["RCHECK"],
      syntax: "RADIO",
      category: "comms",
      argType: "none",
      hasArg: false,
      description: "Transmit a radio check to the selected aircraft.",
      execute() {
        return { ok: true, data: {} };
      },
      verbalize() {
        return "radio check";
      },
    },
    {
      name: "ADVISORY",
      aliases: ["DELAY"],
      syntax: "ADVISORY DELAY <min>",
      category: "utility",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        return rest[0] === "DELAY" && rest[1] ? 2 : 0;
      },
      description: "Pass expected delay advisory to crew (e.g. ADVISORY DELAY 15).",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        const mins = Number(rest[1] || 10);
        return { ok: true, data: { mins } };
      },
      verbalize(_ctx, result) {
        return `expect delays up to ${FlightStrip.verbalizeTimeframe(result.data.mins)}`;
      },
    },
  ];

  const COMMAND_LOOKUP = new Map();
  for (const def of COMMAND_DEFS) {
    COMMAND_LOOKUP.set(def.name, def);
    for (const alias of def.aliases) {
      COMMAND_LOOKUP.set(alias, def);
    }
  }

  /**
   * Minimal ATC CommandSystem with self-documenting command registry & verbalization.
   * @param {SimulationSystem} sim
   */
  function CommandSystem(sim) {
    this.sim = sim;
    this.selectedId = null;
  }

  CommandSystem.prototype.setSelected = function (entityId) {
    this.selectedId = entityId;
  };

  CommandSystem.prototype.getCommandDefinitions = function () {
    return COMMAND_DEFS.slice();
  };

  CommandSystem.prototype.getIfrDraftPreview = function (entity) {
    if (!entity) return "";
    const t = entity.traits || {};
    const draft = t.ifrDraft || {};
    const dest = t.flightPlan?.destinationIcao || t.icao || "SDJS";
    const route = draft.route || "---";
    const initFl = draft.initFl || "---";
    const cruiseFl = t.flightPlan?.plannedCruiseFl || t.filedFl || 350;
    const expectPart = Number.isFinite(draft.expectMin)
      ? ` EXPECT FL${String(cruiseFl).padStart(3, "0")} IN ${draft.expectMin}m`
      : "";
    const sq = draft.squawk || "----";
    return `CLR IFR ${dest} | RTE: ${route} | INIT: FL${initFl}${expectPart} | SQ: ${sq}`;
  };

  CommandSystem.prototype.isControlledByPlayer = function (entity) {
    if (!entity) return false;
    const t = entity.traits || {};
    if (t.handed === false) return false;
    const apt = this.sim.entities.find(
      (e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER
    );
    if (!apt) return true;
    const role = t.controller || "approach";
    const resolved = FlightStrip.SIM.resolveResponsiblePosition(apt, role);
    return resolved.mode === "active" || resolved.mode === "shared";
  };

  CommandSystem.prototype.getUtilityOptions = function (entity) {
    const t = entity?.traits || {};
    const cs = t.callsign || String(entity.id);
    const list = [
      { label: "Request Fuel & Souls", command: `${cs} SOULS` },
      { label: "Radio Check", command: `${cs} RADIO` },
    ];
    const delayMin = Number(this.sim.sectorDelayMin || 0);
    if (delayMin > 0) {
      list.push({
        label: `Advise Delay (up to ${delayMin} min)`,
        command: `${cs} ADVISORY DELAY ${delayMin}`,
      });
    }
    return list;
  };

  CommandSystem.prototype.getContextualOptions = function (entity, category) {
    if (!entity) return [];
    const t = entity.traits || {};
    const PHASE = FlightStrip.AIRCRAFT_PHASE;
    const phase = t.phase || PHASE.FLYING;
    const cs = t.callsign || String(entity.id);

    // Not controlled by player (with AI STAFF position): no player ATC commands
    if (!this.isControlledByPlayer(entity)) {
      return [];
    }

    if (category === "utility") {
      const utilOpts = this.getUtilityOptions(entity);
      utilOpts.push({ label: "Back", action: "back" });
      return utilOpts;
    }

    const options = [];

    if (t.pendingReadback) {
      options.push({
        label: "Confirm Readback (READBACK CORRECT)",
        command: `${cs} READBACK CORRECT`,
      });
      options.push({
        label: `Correct Squawk (${t.squawk || "2341"})`,
        command: `${cs} READBACK NEGATIVE SQUAWK ${t.squawk || "2341"}`,
      });
    }

    if (
      phase === PHASE.PARKED ||
      phase === PHASE.READYING ||
      phase === PHASE.READY
    ) {
      if (category === "ifr_clearance") {
        if (!t.ifrDraft) t.ifrDraft = {};
        const d = t.ifrDraft;
        const dest = t.flightPlan?.destinationIcao || t.icao || "SDJS";
        const cruiseFl = t.flightPlan?.plannedCruiseFl || t.filedFl || 350;
        const canIssue = Boolean(d.route && d.initFl && d.squawk);
        const expectPart = Number.isFinite(d.expectMin)
          ? ` EXPECT ALT ${String(cruiseFl).padStart(3, "0")} IN ${d.expectMin}`
          : "";
        return [
          {
            label: canIssue
              ? "Give Clearance"
              : "Give Clearance (need Route, Alt, Squawk)",
            disabled: !canIssue,
            command: canIssue
              ? `${cs} CLEARED IFR ${dest} VIA ${d.route} CM ${d.initFl}${expectPart} SQUAWK ${d.squawk}`
              : null,
          },
          {
            label: `Assign Route (${d.route || "unset"})...`,
            action: "category",
            category: "ifr_route",
          },
          {
            label: `Assign Altitude (${d.initFl ? `FL${d.initFl}` : "unset"})...`,
            action: "number_picker",
            pickerKind: "ifr_init_fl",
          },
          {
            label: `Prescribe Filed Alt (${Number.isFinite(d.expectMin) ? `in ${d.expectMin}m` : "optional"})...`,
            action: "number_picker",
            pickerKind: "ifr_expect_min",
          },
          {
            label: `Assign Squawk (${d.squawk || "unset"})...`,
            action: "number_picker",
            pickerKind: "ifr_squawk",
          },
          { label: "Back", action: "back" },
        ];
      }

      if (category === "ifr_route") {
        const list = [];
        const apt = this.sim.entities.find(
          (e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER
        );
        const sids = Object.keys(apt?.traits?.procedures?.sids || {});
        for (const sidName of sids) {
          list.push({
            label: `SID ${sidName}`,
            action: "set_ifr_route",
            route: sidName,
          });
        }
        const fixes = this.sim.entities.filter(
          (e) => e.type === root.ENTITY_TYPE.NAVAID.FIX
        );
        for (const fix of fixes) {
          const fixName = fix.traits?.label || fix.id;
          list.push({
            label: `Direct to ${fixName}`,
            action: "set_ifr_route",
            route: fixName,
          });
        }
        list.push({
          label: "Back",
          action: "category",
          category: "ifr_clearance",
        });
        return list;
      }

      // Gated: only available after pilots request IFR clearance
      if (t.turnaround?.clearanceRequested && !t.ifrCleared && !t.pendingReadback) {
        options.push({
          label: "Issue IFR Clearance...",
          action: "category",
          category: "ifr_clearance",
        });
      }
      // Gated: pushback only available once pilots request it
      if (t.pushbackRequested && !t.pushbackApproved) {
        options.push({
          label: "Approve Pushback (Facing W)",
          command: `${cs} PUSH FACING W`,
        });
        options.push({
          label: "Approve Pushback (Facing E)",
          command: `${cs} PUSH FACING E`,
        });
      }
      const utilOpts = this.getUtilityOptions(entity);
      if (utilOpts.length > 0) {
        options.push({
          label: "Contextual Utility...",
          action: "category",
          category: "utility",
        });
      }
      return options;
    }

    if (phase === PHASE.PUSHBACK) {
      options.push({ label: "Hold Position (HALT)", command: `${cs} HALT` });
      options.push({
        label: "Taxi to Runway 27",
        command: `${cs} TAXI RWY 27 VIA A B D D1 HOLD SHORT 27`,
      });
      return options;
    }

    if (phase === PHASE.TAXI_OUT || phase === PHASE.TAXI_IN) {
      options.push({
        label: "Line Up and Wait RWY 27",
        command: `${cs} LINE UP AND WAIT 27`,
      });
      options.push({
        label: "Cleared for Takeoff RWY 27 (with Wind)",
        command: `${cs} CLEARED TAKE OFF 27 WIND`,
      });
      options.push({ label: "Hold Position (HALT)", command: `${cs} HALT` });
      return options;
    }

    if (phase === PHASE.BEFORE_TAKEOFF) {
      options.push({
        label: "Cleared for Takeoff RWY 27 (with Wind)",
        command: `${cs} CLEARED TAKE OFF 27 WIND`,
      });
      options.push({ label: "Hold Position (HALT)", command: `${cs} HALT` });
      return options;
    }

    if (phase === PHASE.TAKE_OFF) {
      options.push({ label: "Request Fuel & Souls", command: `${cs} SOULS` });
      options.push({ label: "Radio Check", command: `${cs} RADIO` });
      return options;
    }

    if (phase === PHASE.LANDING) {
      options.push({ label: "Go Around", command: `${cs} GO AROUND` });
      options.push({ label: "Speed 140 kts", command: `${cs} SPD 140` });
      options.push({ label: "Request Fuel & Souls", command: `${cs} SOULS` });
      return options;
    }

    // FLYING phase: category-based drill-down
    if (!category) {
      const cats = [
        { label: "Altitude...", action: "category", category: "altitude" },
        { label: "Heading...", action: "category", category: "heading" },
        { label: "Routing / Approach...", action: "category", category: "routing" },
        { label: "Speed...", action: "category", category: "speed" },
      ];
      if (this.getUtilityOptions(entity).length > 0) {
        cats.push({
          label: "Contextual Utility...",
          action: "category",
          category: "utility",
        });
      }
      const apt = this.sim.entities.find(
        (e) => e.type === root.ENTITY_TYPE.AIRPORT.MARKER
      );
      const canTowerHandoff = this.sim.atc.canHandoffToTower(entity, apt);
      const towerCtrl = apt
        ? FlightStrip.SIM.resolveResponsiblePosition(apt, "tower")
        : { position: "tower", mode: "staff" };

      if (canTowerHandoff) {
        if (towerCtrl.mode === "staff" && t.controller !== "tower") {
          cats.push({
            label: "Handoff to Tower",
            command: `${cs} CONTACT TOWER`,
          });
        } else if (towerCtrl.mode === "active" || towerCtrl.mode === "shared") {
          cats.push({
            label: "Continue Approach (No. 1)",
            command: `${cs} CONTINUE NUMBER 1`,
          });
          cats.push({
            label: "Cleared to Land RWY 27",
            command: `${cs} CLEARED LAND 27`,
          });
        }
      }
      if (t.opType === "DEP") {
        cats.push({
          label: "Handoff to Center",
          command: `${cs} CONTACT CENTER`,
        });
      }
      return cats;
    }

    if (category === "altitude") {
      const transitionAlt =
        typeof this.sim.getTransitionAltitude === "function"
          ? this.sim.getTransitionAltitude()
          : 18000;
      const msaFt =
        typeof this.sim.getMsa === "function" ? this.sim.getMsa() : 2500;
      const curAltFt = Math.round(entity.z || 0);

      const fmtAlt = (ft) => {
        if (ft >= transitionAlt) {
          return `FL${String(Math.round(ft / 100)).padStart(3, "0")}`;
        }
        return `${Math.round(ft)} ft`;
      };
      const toFlStr = (ft) =>
        String(Math.max(0, Math.round(ft / 100))).padStart(3, "0");

      const list = [{ label: "Manual ALT Selection...", action: "manual_fl" }];

      // Sector MSA option (climb or descend if not already at MSA)
      if (curAltFt > msaFt + 50) {
        list.push({
          label: `Descend to ${fmtAlt(msaFt)}`,
          command: `${cs} DM ${toFlStr(msaFt)}`,
        });
      } else if (curAltFt < msaFt - 50) {
        list.push({
          label: `Climb to ${fmtAlt(msaFt)}`,
          command: `${cs} CM ${toFlStr(msaFt)}`,
        });
      }

      // Contextual: departing aircraft -> filed cruise altitude
      const cruiseFl = t.flightPlan?.plannedCruiseFl || t.filedFl || 350;
      const cruiseFt = cruiseFl * 100;
      if (t.opType === "DEP" && curAltFt < cruiseFt - 50) {
        list.push({
          label: `Climb to ${fmtAlt(cruiseFt)}`,
          command: `${cs} CM ${toFlStr(cruiseFt)}`,
        });
      }

      // Contextual: arriving aircraft on approach/final -> 2000 ft minima
      if (
        (t.opType === "ARR" &&
          (t.flightSubPhase === "on-final" || t.routing?.kind === "APPROACH")) &&
        curAltFt > 2050
      ) {
        list.push({
          label: `Descend to ${fmtAlt(2000)}`,
          command: `${cs} DM 020`,
        });
      }

      list.push({ label: "Back", action: "back" });
      return list;
    }

    if (category === "heading") {
      return [
        { label: "Mouse Vector Heading...", action: "mouse_vector" },
        { label: "Turn Left 15°", command: `${cs} LT 15` },
        { label: "Turn Right 15°", command: `${cs} RT 15` },
        { label: "Fly Heading 270°", command: `${cs} HDG 270` },
        { label: "Fly Heading 090°", command: `${cs} HDG 090` },
        { label: "Back", action: "back" },
      ];
    }

    if (category === "routing") {
      return [
        { label: "Direct MERIT", command: `${cs} CLEARED DIR MERIT` },
        { label: "Direct FINAL", command: `${cs} CLEARED DIR FINAL` },
        { label: "Cleared ILS 27", command: `${cs} APP ILS27` },
        { label: "Hold at MERIT", command: `${cs} HOLD MERIT` },
        { label: "Cancel Routing (CLR)", command: `${cs} CLR` },
        { label: "Back", action: "back" },
      ];
    }

    if (category === "speed") {
      return [
        { label: "Speed 250 kts", command: `${cs} SPD 250` },
        { label: "Speed 210 kts", command: `${cs} SPD 210` },
        { label: "Speed 180 kts", command: `${cs} SPD 180` },
        { label: "Speed 150 kts", command: `${cs} SPD 150` },
        { label: "Back", action: "back" },
      ];
    }

    if (category === "comms") {
      return [
        { label: "Request Fuel & Souls", command: `${cs} SOULS` },
        { label: "Radio Check", command: `${cs} RADIO` },
        { label: "Squawk 7700 (Emergency)", command: `${cs} SQ 7700` },
        { label: "Back", action: "back" },
      ];
    }

    return options;
  };

  CommandSystem.prototype.execute = function (rawInput, options) {
    const input = String(rawInput || "").trim();
    if (!input) {
      return { ok: false, message: "Empty command." };
    }

    const tokens = input
      .toUpperCase()
      .split(/\s+/)
      .map(normalizeCommandToken);
    let idx = 0;

    let target = null;
    const maybeAc = this.sim.findAircraft(tokens[0]);
    if (maybeAc) {
      target = maybeAc;
      this.selectedId = maybeAc.id;
      idx = 1;
    } else if (this.selectedId) {
      target = this.sim.findAircraft(this.selectedId);
    }

    if (!target) {
      const allAc = this.sim.getAircraft();
      target = allAc[0] || null;
      if (target) this.selectedId = target.id;
    }

    if (!target) {
      return { ok: false, message: "No aircraft available." };
    }

    const callsign = target.traits?.callsign || String(target.id);
    const spokenCallsign = FlightStrip.verbalizeCallsign(callsign);

    if (idx >= tokens.length) {
      return { ok: true, message: `${spokenCallsign}, standing by.` };
    }

    const transitionAltitude =
      typeof this.sim.getTransitionAltitude === "function"
        ? this.sim.getTransitionAltitude()
        : 18000;

    const phrases = [];
    const pilotReadbacks = [];
    let isModularIfrClearance = false;
    let suppressAutoReadback = Boolean(options?.suppressCallsignPrefix);
    let primaryMeta = null;

    while (idx < tokens.length) {
      const cmd = tokens[idx];
      const def = COMMAND_LOOKUP.get(cmd);
      if (!def) {
        return { ok: false, message: `Unknown command: ${cmd}` };
      }
      if (def.noAutoReadback) suppressAutoReadback = true;
      const meta =
        FlightStrip.EventCatalog &&
        FlightStrip.EventCatalog.getInstructionMeta(def.name);
      if (meta && (!primaryMeta || meta.urgency > primaryMeta.urgency)) {
        primaryMeta = meta;
      }

      const argStr = def.hasArg ? tokens[idx + 1] : undefined;
      const ctx = {
        cmd,
        argStr,
        tokens,
        idx,
        target,
        sim: this.sim,
        cmdSys: this,
        transitionAltitude,
      };
      const result = def.execute(ctx);
      if (!result.ok) {
        if (result.confused && typeof this.sim.recordPilotMessage === "function") {
          this.sim.recordPilotMessage(target, result.message, "noisy");
        }
        return {
          ok: false,
          confused: Boolean(result.confused),
          message: result.confused ? result.message : result.error,
        };
      }
      if (cmd === "CLEARED" && result.data?.sub === "IFR") {
        isModularIfrClearance = true;
      }
      phrases.push(def.verbalize(ctx, result));
      if (typeof def.pilotReadback === "function") {
        const rb = def.pilotReadback(ctx, result);
        if (rb) pilotReadbacks.push(rb);
      }
      const extra =
        typeof def.consumesTokens === "function" ? def.consumesTokens(ctx) : 0;
      idx += (def.hasArg ? 2 : 1) + extra;
    }

    const rawPhrase = phrases.join(", ");
    const playerMessage = options?.suppressCallsignPrefix
      ? rawPhrase
      : `${spokenCallsign}, ${rawPhrase}.`;

    let readbackObj = null;
    if (pilotReadbacks.length > 0) {
      const first = pilotReadbacks[0];
      if (typeof first === "string") {
        readbackObj = {
          text: pilotReadbacks.join(" "),
          gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: FlightStrip.MESSAGE_URGENCY.NORMAL,
        };
      } else {
        readbackObj = {
          text: pilotReadbacks.map((r) => (typeof r === "string" ? r : r.text)).join(" "),
          gravity: first.gravity || FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: first.urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
        };
      }
    }
    if (isModularIfrClearance && target.traits.pendingReadback) {
      const rbClauses = getDialogue(this.sim).buildIfrClearanceClauses({
        ...target.traits.pendingReadback,
        transitionAltitude,
      });
      readbackObj = {
        text: getDialogue(this.sim).compose(rbClauses),
        gravity: FlightStrip.MESSAGE_GRAVITY.GREEN,
        urgency: FlightStrip.MESSAGE_URGENCY.LOW,
      };
    }

    if (!readbackObj && !suppressAutoReadback && rawPhrase) {
      const schema = primaryMeta?.replySchema || "readback";
      if (schema === "acknowledge") {
        const ackWord = rawPhrase.includes("radio check")
          ? "Five by five"
          : "Roger";
        readbackObj = {
          text: `${ackWord}, ${spokenCallsign}.`,
          gravity: primaryMeta?.gravity || FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: primaryMeta?.urgency || FlightStrip.MESSAGE_URGENCY.LOW,
          replySchema: "acknowledge",
        };
      } else if (schema !== "none") {
        const cap = rawPhrase.charAt(0).toUpperCase() + rawPhrase.slice(1);
        readbackObj = {
          text: `${cap}, ${spokenCallsign}.`,
          gravity: primaryMeta?.gravity || FlightStrip.MESSAGE_GRAVITY.GREEN,
          urgency: primaryMeta?.urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
          replySchema: "readback",
        };
      }
    }

    const workload =
      this.sim?.pilot && typeof this.sim.pilot.getWorkload === "function"
        ? this.sim.pilot.getWorkload(target)
        : "normal";
    const timing =
      FlightStrip.EventCatalog && primaryMeta
        ? FlightStrip.EventCatalog.computeTimingForUrgency(
            primaryMeta.urgency,
            workload
          )
        : { replyFirst: true, replyDelaySec: 0.5, effectDelaySec: 1.0 };

    if (readbackObj) {
      readbackObj.text = `[${callsign}] ${readbackObj.text}`;
      readbackObj.timing = timing;
      if (typeof this.sim.recordPilotMessage === "function") {
        this.sim.recordPilotMessage(target, readbackObj.text, readbackObj.gravity);
      }
    }

    return {
      ok: true,
      rawPhrase,
      message: playerMessage,
      readback: readbackObj ? readbackObj.text : null,
      readbackMeta: readbackObj,
      eventMeta: {
        category: FlightStrip.EVENT_CATEGORY?.INSTRUCTION || "instruction",
        gravity: primaryMeta?.gravity || FlightStrip.MESSAGE_GRAVITY.GREEN,
        urgency: primaryMeta?.urgency || FlightStrip.MESSAGE_URGENCY.NORMAL,
        replySchema: primaryMeta?.replySchema || "readback",
        timing,
      },
    };
  };

  FlightStrip.COMMAND_DEFS = COMMAND_DEFS;
  FlightStrip.TYPO_ALIASES = TYPO_ALIASES;
  FlightStrip.CommandSystem = CommandSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
