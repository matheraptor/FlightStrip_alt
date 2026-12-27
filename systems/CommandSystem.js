(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;

  const DIGIT_WORDS = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "niner",
  ];

  const AIRLINE_TELEPHONY = {
    AAL: "American",
    DAL: "Delta",
    UAL: "United",
    SWA: "Southwest",
    JBU: "JetBlue",
    ASA: "Alaska",
    BAW: "Speedbird",
    DLH: "Lufthansa",
    AFR: "Air France",
    KLM: "KLM",
    ACA: "Air Canada",
  };

  function speakDigits(str, joiner) {
    const sep = joiner !== undefined ? joiner : " ";
    return String(str)
      .split("")
      .map((ch) => (ch >= "0" && ch <= "9" ? DIGIT_WORDS[Number(ch)] : ch))
      .join(sep);
  }

  function verbalizeCallsign(callsign) {
    const raw = String(callsign || "").trim().toUpperCase();
    const match = /^([A-Z]{3})([0-9A-Z]+)$/.exec(raw);
    if (match && AIRLINE_TELEPHONY[match[1]]) {
      return `${AIRLINE_TELEPHONY[match[1]]} ${speakDigits(match[2], "-")}`;
    }
    return speakDigits(raw, "-");
  }

  function verbalizeAltitude(altFt, transitionAlt) {
    const rounded = Math.round(altFt);
    if (rounded >= transitionAlt) {
      const flStr = Math.round(rounded / 100)
        .toString()
        .padStart(3, "0");
      return `flight level ${speakDigits(flStr, " ")}`;
    }

    const thousands = Math.floor(rounded / 1000);
    const hundreds = Math.round((rounded % 1000) / 100);
    const parts = [];

    if (thousands > 0) {
      parts.push(`${speakDigits(String(thousands), " ")} thousand`);
    }
    if (hundreds > 0) {
      parts.push(`${DIGIT_WORDS[hundreds]} hundred`);
    }
    if (parts.length === 0) {
      return "zero";
    }
    return parts.join(" ");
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
        return `turn left ${speakDigits(result.data.deg)} degrees, heading ${speakDigits(hdgStr)}`;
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
        return `turn right ${speakDigits(result.data.deg)} degrees, heading ${speakDigits(hdgStr)}`;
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
        return `fly heading ${speakDigits(hdgStr)}`;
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
        const spokenAlt = verbalizeAltitude(altFt, ctx.transitionAltitude);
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
        return `maintain speed ${speakDigits(result.data.kts)} knots`;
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
        return { ok: true, data: { fuelKg, souls } };
      },
      verbalize(_ctx, result) {
        return `fuel on board ${result.data.fuelKg} kilograms, ${result.data.souls} souls on board`;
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
        return { ok: true, data: { code: ctx.argStr } };
      },
      verbalize(_ctx, result) {
        return `squawk ${speakDigits(result.data.code)}`;
      },
    },
    {
      name: "CLEARED",
      aliases: [],
      syntax: "CLEARED IFR <ICAO_dest> VIA <SID> <initialFl> SQUAWK <code>",
      category: "clearance",
      argType: "phrase",
      hasArg: false,
      consumesTokens(ctx) {
        // Expects: IFR <dest> VIA <sid> <fl> SQUAWK <code_>
        return 7;
      },
      description:
        "Issue full IFR clearance; aircraft reads back destination, SID, initial altitude, and squawk.",
      execute(ctx) {
        const rest = ctx.tokens.slice(ctx.idx + 1);
        if (
          rest.length < 7 ||
          rest[0] !== "IFR" ||
          rest[2] !== "VIA" ||
          rest[5] !== "SQUAWK"
        ) {
          return {
            ok: false,
            error:
              "Syntax: CLEARED IFR <ICAO_dest> VIA <SID> <initialFl> SQUAWK <code>",
          };
        }
        const destIcao = rest[1];
        const sidName = rest[3];
        const fl = Number(rest[4]);
        const squawk = rest[6];

        if (!Number.isFinite(fl) || fl <= 0) {
          return { ok: false, error: `Invalid initial altitude FL: ${rest[4]}` };
        }
        if (
          !FlightStrip.SIM.isValidSquawk(squawk) ||
          FlightStrip.SIM.isReservedSquawk(squawk)
        ) {
          return { ok: false, error: `Invalid or reserved squawk: ${squawk}` };
        }

        ctx.target.traits.flightRules = "IFR";
        ctx.target.traits.icao = destIcao;
        ctx.target.traits.sidStar = sidName;
        ctx.target.traits.targetAlt = fl * 100;
        ctx.target.traits.squawk = squawk;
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
        ctx.target.traits.pendingReadback = {
          destIcao,
          sidName,
          altFt: fl * 100,
          squawk,
        };
        ctx.target.traits.ifrCleared = false;

        return {
          ok: true,
          data: { destIcao, sidName, altFt: fl * 100, squawk },
        };
      },
      verbalize(ctx, result) {
        const spokenAlt = verbalizeAltitude(
          result.data.altFt,
          ctx.transitionAltitude
        );
        return `readback: cleared to ${result.data.destIcao} via ${result.data.sidName} departure, climb and maintain ${spokenAlt}, squawk ${speakDigits(result.data.squawk)}`;
      },
    },
    {
      name: "READBACK",
      aliases: [],
      syntax: "READBACK CORRECT",
      category: "clearance",
      argType: "phrase",
      hasArg: false,
      consumesTokens() {
        return 1;
      },
      description: "Confirm aircraft IFR clearance readback is correct.",
      execute(ctx) {
        const next = ctx.tokens[ctx.idx + 1];
        if (next !== "CORRECT") {
          return { ok: false, error: "Syntax: READBACK CORRECT" };
        }
        if (!ctx.target.traits.pendingReadback) {
          return { ok: false, error: "No pending readback to confirm" };
        }
        ctx.target.traits.pendingReadback = null;
        ctx.target.traits.ifrCleared = true;
        return { ok: true, data: {} };
      },
      verbalize() {
        return "readback correct, call ready for pushback";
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
        const spokenAlt = verbalizeAltitude(result.data.altFt, ctx.transitionAltitude);
        return `cleared ${result.data.sidName} departure, climb and maintain ${spokenAlt}, squawk ${speakDigits(result.data.squawk)}`;
      },
    },
    {
      name: "PUSH",
      aliases: ["PUSHBACK"],
      syntax: "PUSH",
      category: "ground",
      argType: "none",
      hasArg: false,
      description: "Approve pushback from stand (transitions parked -> towed).",
      execute(ctx) {
        ctx.sim.handling.setPhase(ctx.target, FlightStrip.AIRCRAFT_PHASE.TOWED);
        return { ok: true, data: {} };
      },
      verbalize() {
        return "pushback approved";
      },
    },
    {
      name: "TAXI",
      aliases: [],
      syntax: "TAXI",
      category: "ground",
      argType: "none",
      hasArg: false,
      description: "Clear aircraft to taxi to active runway.",
      execute(ctx) {
        ctx.sim.handling.setPhase(ctx.target, FlightStrip.AIRCRAFT_PHASE.TAXI);
        return { ok: true, data: {} };
      },
      verbalize() {
        return "taxi to holding point runway two seven";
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
      description: "Trigger an aircraft failure (e.g. FAIL ENGINE, FAIL COMMS).",
      execute(ctx) {
        const msg = ctx.sim.pilot.triggerFailure(ctx.target, ctx.argStr);
        return { ok: true, data: { msg } };
      },
      verbalize(_ctx, result) {
        return result.data.msg;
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

  CommandSystem.prototype.execute = function (rawInput) {
    const input = String(rawInput || "").trim();
    if (!input) {
      return { ok: false, message: "Empty command." };
    }

    const tokens = input.toUpperCase().split(/\s+/);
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
    const spokenCallsign = verbalizeCallsign(callsign);

    if (idx >= tokens.length) {
      return { ok: true, message: `${spokenCallsign}, standing by.` };
    }

    const transitionAltitude =
      typeof this.sim.getTransitionAltitude === "function"
        ? this.sim.getTransitionAltitude()
        : 18000;

    const phrases = [];
    while (idx < tokens.length) {
      const cmd = tokens[idx];
      const def = COMMAND_LOOKUP.get(cmd);
      if (!def) {
        return { ok: false, message: `Unknown command: ${cmd}` };
      }

      const argStr = def.hasArg ? tokens[idx + 1] : undefined;
      const ctx = {
        cmd,
        argStr,
        tokens,
        idx,
        target,
        sim: this.sim,
        transitionAltitude,
      };
      const result = def.execute(ctx);
      if (!result.ok) {
        return { ok: false, message: result.error };
      }
      phrases.push(def.verbalize(ctx, result));
      const extra =
        typeof def.consumesTokens === "function" ? def.consumesTokens(ctx) : 0;
      idx += (def.hasArg ? 2 : 1) + extra;
    }

    return {
      ok: true,
      message: `${spokenCallsign}, ${phrases.join(", ")}`,
    };
  };

  FlightStrip.COMMAND_DEFS = COMMAND_DEFS;
  FlightStrip.verbalizeAltitude = verbalizeAltitude;
  FlightStrip.verbalizeCallsign = verbalizeCallsign;
  FlightStrip.CommandSystem = CommandSystem;
})(typeof globalThis !== "undefined" ? globalThis : window);
