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
        const waypoints = ["FINAL", "TEST"]
          .map((n) => ctx.sim.findNavaidOrAirport(n))
          .filter(Boolean)
          .map((e) => ({
            id: e.traits?.label || e.traits?.code || e.id,
            x: e.x,
            y: e.y,
          }));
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
        const waypoints = ["MERIT"]
          .map((n) => ctx.sim.findNavaidOrAirport(n))
          .filter(Boolean)
          .map((e) => ({
            id: e.traits?.label || e.traits?.code || e.id,
            x: e.x,
            y: e.y,
          }));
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
        target,
        sim: this.sim,
        transitionAltitude,
      };
      const result = def.execute(ctx);
      if (!result.ok) {
        return { ok: false, message: result.error };
      }
      phrases.push(def.verbalize(ctx, result));
      idx += def.hasArg ? 2 : 1;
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
