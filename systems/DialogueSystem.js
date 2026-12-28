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

  const NATO_PHONETIC = {
    A: "Alpha",
    B: "Bravo",
    C: "Charlie",
    D: "Delta",
    E: "Echo",
    F: "Foxtrot",
    G: "Golf",
    H: "Hotel",
    I: "India",
    J: "Juliett",
    K: "Kilo",
    L: "Lima",
    M: "Mike",
    N: "November",
    O: "Oscar",
    P: "Papa",
    Q: "Quebec",
    R: "Romeo",
    S: "Sierra",
    T: "Tango",
    U: "Uniform",
    V: "Victor",
    W: "Whiskey",
    X: "X-ray",
    Y: "Yankee",
    Z: "Zulu",
  };

  const NUMBER_WORDS = {
    1: "one",
    2: "two",
    3: "three",
    4: "four",
    5: "five",
    6: "six",
    7: "seven",
    8: "eight",
    9: "nine",
    10: "ten",
    15: "fifteen",
    20: "twenty",
    30: "thirty",
  };

  const DISFLUENCIES = ["uhh", "er", "*cough*"];

  function speakDigits(str, joiner) {
    const sep = joiner !== undefined ? joiner : "-";
    return String(str)
      .split("")
      .map((ch) => (ch >= "0" && ch <= "9" ? DIGIT_WORDS[Number(ch)] : ch))
      .join(sep);
  }

  function verbalizeAlphanum(code) {
    return String(code || "")
      .trim()
      .toUpperCase()
      .split("")
      .map((ch) => {
        if (ch >= "0" && ch <= "9") return DIGIT_WORDS[Number(ch)];
        if (NATO_PHONETIC[ch]) return NATO_PHONETIC[ch];
        return ch;
      })
      .join("-");
  }

  function verbalizeProcedureName(procName) {
    const raw = String(procName || "").trim().toUpperCase();
    const m = /^([A-Z]+?)([0-9]+)$/.exec(raw);
    if (!m) return raw;
    const word = m[1].charAt(0) + m[1].slice(1).toLowerCase();
    return `${word}-${speakDigits(m[2], "-")}`;
  }

  function verbalizeMinutes(mins) {
    const n = Math.round(Number(mins) || 0);
    return NUMBER_WORDS[n] || speakDigits(String(n), "-");
  }

  function verbalizeTimeframe(mins) {
    const total = Math.max(0, Math.round(Number(mins) || 0));
    const hours = Math.floor(total / 60);
    const rem = total % 60;
    const parts = [];
    if (hours > 0) {
      parts.push(`${verbalizeMinutes(hours)} ${hours === 1 ? "hour" : "hours"}`);
    }
    if (rem > 0 || hours === 0) {
      parts.push(`${verbalizeMinutes(rem)} ${rem === 1 ? "minute" : "minutes"}`);
    }
    return parts.join(", ");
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
      return `flight level ${speakDigits(flStr, "-")}`;
    }

    const thousands = Math.floor(rounded / 1000);
    const hundreds = Math.round((rounded % 1000) / 100);
    const parts = [];

    if (thousands > 0) {
      parts.push(`${speakDigits(String(thousands), "-")}-thousand`);
    }
    if (hundreds > 0) {
      parts.push(`${DIGIT_WORDS[hundreds]}-hundred`);
    }
    if (parts.length === 0) {
      return "zero";
    }
    return parts.join(" ");
  }

  /**
   * Modular dialogue composer: assembles non-empty phrase fragments and
   * optionally injects speech idiosyncrasies (e.g., "uhh", "er", "*cough*")
   * based on disfluencyRate / workload.
   */
  function DialogueSystem(options) {
    const opts = options || {};
    this.disfluencyRate = Number.isFinite(opts.disfluencyRate)
      ? opts.disfluencyRate
      : 0;
  }

  DialogueSystem.prototype.compose = function (fragments, options) {
    const opts = options || {};
    const rate = Number.isFinite(opts.disfluencyRate)
      ? opts.disfluencyRate
      : this.disfluencyRate;
    const parts = [];

    for (const frag of fragments) {
      if (!frag) continue;
      const text = String(frag).trim();
      if (!text) continue;
      if (parts.length > 0 && rate > 0 && Math.random() < rate) {
        const filler =
          DISFLUENCIES[Math.floor(Math.random() * DISFLUENCIES.length)];
        parts.push(`${filler}, ${text}`);
      } else {
        parts.push(text);
      }
    }

    if (parts.length === 0) return "";
    const joined = parts.join(", ");
    return joined.charAt(0).toUpperCase() + joined.slice(1) + ".";
  };

  DialogueSystem.prototype.buildClearanceRequest = function (ctx, options) {
    const sidClause = ctx.sid
      ? `via ${verbalizeProcedureName(ctx.sid)} departure`
      : null;
    const cruiseClause = Number.isFinite(Number(ctx.cruiseFl))
      ? `flight level ${speakDigits(String(ctx.cruiseFl).padStart(3, "0"), "-")}`
      : null;
    const destClause = ctx.destName
      ? `requesting IFR clearance to ${ctx.destName}`
      : "requesting IFR clearance";

    const requestAndRoute = [destClause, sidClause, cruiseClause]
      .filter(Boolean)
      .join(", ");

    return this.compose(
      [
        `${ctx.aptName} ${ctx.position}`,
        verbalizeCallsign(ctx.callsign),
        ctx.standId ? `parked at ${verbalizeAlphanum(ctx.standId)}` : null,
        requestAndRoute,
        "ready to copy",
      ],
      options
    );
  };

  DialogueSystem.prototype.buildIfrClearanceClauses = function (ctx) {
    const clauses = [];
    clauses.push(`cleared to ${ctx.destName}`);

    if (ctx.sidName) {
      clauses.push(
        `via the ${verbalizeProcedureName(ctx.sidName)} departure`
      );
    }

    if (Number.isFinite(ctx.altFt)) {
      clauses.push(
        `climb and maintain ${verbalizeAltitude(
          ctx.altFt,
          ctx.transitionAltitude
        )}`
      );
    }

    if (Number.isFinite(ctx.cruiseFl)) {
      const flStr = String(ctx.cruiseFl).padStart(3, "0");
      const timePart = Number.isFinite(ctx.expectMin)
        ? ` in ${verbalizeTimeframe(ctx.expectMin)}`
        : "";
      clauses.push(`expect flight level ${speakDigits(flStr, "-")}${timePart}`);
    }

    if (ctx.squawk) {
      clauses.push(`squawk ${speakDigits(ctx.squawk, "-")}`);
    }

    return clauses;
  };

  FlightStrip.DialogueSystem = DialogueSystem;
  FlightStrip.speakDigits = speakDigits;
  FlightStrip.verbalizeAltitude = verbalizeAltitude;
  FlightStrip.verbalizeCallsign = verbalizeCallsign;
  FlightStrip.verbalizeAlphanum = verbalizeAlphanum;
  FlightStrip.verbalizeProcedureName = verbalizeProcedureName;
  FlightStrip.verbalizeMinutes = verbalizeMinutes;
  FlightStrip.verbalizeTimeframe = verbalizeTimeframe;
})(typeof globalThis !== "undefined" ? globalThis : window);
