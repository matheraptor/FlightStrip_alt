(function (root) {
  "use strict";

  const FlightStrip = root.FlightStrip;
  const GRAVITY = FlightStrip.MESSAGE_GRAVITY;
  const URGENCY = FlightStrip.MESSAGE_URGENCY;

  const EVENT_CATEGORY = Object.freeze({
    INTENT: "intent",
    INSTRUCTION: "instruction",
    REPLY: "reply",
    OBSERVATION: "observation",
    OPERATION: "operation",
    WEATHER: "weather",
    ENVIRONMENT: "environment",
    SHIFT: "shift",
    META: "meta",
  });

  const REPLY_SCHEMA = Object.freeze({
    READBACK: "readback",
    ACKNOWLEDGE: "acknowledge",
    STATUS: "status",
    NONE: "none",
  });

  const REPLY_KIND = Object.freeze({
    ACCEPT: "accept",
    REJECT: "reject",
    QUESTION: "question",
  });

  /**
   * Configurable per-instruction event metadata:
   * - replySchema: "readback" | "acknowledge" | "status" | "none"
   * - gravity: GREEN | YELLOW | RED
   * - urgency: LOW | NORMAL | HIGH | MAX
   * - satisfiesIntents: intent IDs this instruction can fulfill for AI resolvers
   */
  const INSTRUCTION_CONFIG = {
    LT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["vector_heading"] },
    RT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["vector_heading"] },
    HDG: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["vector_heading", "align_with_ils"] },
    ALT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["change_altitude"] },
    CM: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["climb_to_cruise", "change_altitude"] },
    DM: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["descend_for_approach", "change_altitude"] },
    SPD: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["adjust_speed"] },
    STAR: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["route_arrival"] },
    SID: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["route_departure"] },
    DCT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["direct_routing"] },
    VIA: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["route_departure", "route_arrival"] },
    HOLD: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["hold_position_air"] },
    CLR: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["cancel_routing"] },
    APP: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["align_with_ils", "clear_approach"] },
    SQ: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["assign_squawk"] },
    CLEARED: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["issue_clearance"] },
    IFR: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["issue_ifr_clearance"] },
    PUSH: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["approve_pushback"] },
    TAXI: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["clear_taxi"] },
    LINE: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["line_up_and_wait"] },
    TO: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.HIGH, satisfiesIntents: ["clear_takeoff"] },
    HALT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.YELLOW, urgency: URGENCY.HIGH, satisfiesIntents: ["stop_ground"] },
    HOVER: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["hold_hover"] },
    EXPECT: { replySchema: REPLY_SCHEMA.ACKNOWLEDGE, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["prepare_future"] },
    CONTINUE: { replySchema: REPLY_SCHEMA.ACKNOWLEDGE, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["continue_approach"] },
    GO: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.RED, urgency: URGENCY.MAX, satisfiesIntents: ["abort_landing"] },
    RADIO: { replySchema: REPLY_SCHEMA.ACKNOWLEDGE, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["radio_check"] },
    ADVISORY: { replySchema: REPLY_SCHEMA.ACKNOWLEDGE, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: ["advise_delay"] },
    SOULS: { replySchema: REPLY_SCHEMA.STATUS, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["query_status"] },
    CONTACT: { replySchema: REPLY_SCHEMA.READBACK, gravity: GRAVITY.GREEN, urgency: URGENCY.NORMAL, satisfiesIntents: ["handoff"] },
    READBACK: { replySchema: REPLY_SCHEMA.NONE, gravity: GRAVITY.GREEN, urgency: URGENCY.LOW, satisfiesIntents: [] },
    FAIL: { replySchema: REPLY_SCHEMA.NONE, gravity: GRAVITY.RED, urgency: URGENCY.MAX, satisfiesIntents: [] },
  };

  function getInstructionMeta(cmdName) {
    const key = String(cmdName || "").toUpperCase();
    return (
      INSTRUCTION_CONFIG[key] || {
        replySchema: REPLY_SCHEMA.READBACK,
        gravity: GRAVITY.GREEN,
        urgency: URGENCY.NORMAL,
        satisfiesIntents: [],
      }
    );
  }

  /**
   * Compute reply delay vs. aircraft effect delay based on event urgency and workload.
   * - Lower urgency (LOW/NORMAL): prioritize reply first, effect slightly delayed by workload.
   * - Higher urgency (HIGH/MAX): prioritize immediate/quick aircraft effect, reply delayed by workload.
   */
  function computeTimingForUrgency(urgency, workload) {
    const u = Number(urgency) || URGENCY.NORMAL;
    const wlFactor = workload === "high" ? 2 : workload === "normal" ? 1 : 0.5;

    if (u >= URGENCY.HIGH) {
      return {
        replyFirst: false,
        effectDelaySec: u >= URGENCY.MAX ? 0 : 0.5,
        replyDelaySec: Number((1.5 * wlFactor).toFixed(2)),
      };
    }

    return {
      replyFirst: true,
      replyDelaySec: Number((0.5 * wlFactor).toFixed(2)),
      effectDelaySec: Number((1.2 * wlFactor).toFixed(2)),
    };
  }

  /**
   * Resolve eligible instruction verbs that satisfy a given intent.
   */
  function findInstructionsForIntent(intentId) {
    const results = [];
    for (const [verb, meta] of Object.entries(INSTRUCTION_CONFIG)) {
      if (meta.satisfiesIntents && meta.satisfiesIntents.includes(intentId)) {
        results.push({ verb, ...meta });
      }
    }
    return results;
  }

  /**
   * Build a bidirectional reply event (from either a crew or an ATC position).
   * Optionally compound an instruction phrase into a position reply.
   */
  function createReplyEvent(spec) {
    const s = spec || {};
    const kind = s.kind || REPLY_KIND.ACCEPT;
    const senderTag = s.senderTag || "";
    const recipientText = s.recipientText || "";
    const baseText =
      kind === REPLY_KIND.REJECT
        ? s.reason || "Unable"
        : kind === REPLY_KIND.QUESTION
        ? s.question || "say again, please?"
        : s.text || "Roger";
    const compound = s.compoundInstruction ? `, ${s.compoundInstruction}` : "";
    const message = senderTag
      ? `[${senderTag}] ${recipientText ? `${recipientText}, ` : ""}${baseText}${compound}.`
      : `${baseText}${compound}.`;

    return {
      category: EVENT_CATEGORY.REPLY,
      kind,
      gravity: s.gravity || GRAVITY.GREEN,
      urgency: s.urgency || URGENCY.NORMAL,
      message,
    };
  }

  FlightStrip.EVENT_CATEGORY = EVENT_CATEGORY;
  FlightStrip.REPLY_SCHEMA = REPLY_SCHEMA;
  FlightStrip.REPLY_KIND = REPLY_KIND;
  FlightStrip.INSTRUCTION_CONFIG = INSTRUCTION_CONFIG;
  FlightStrip.EventCatalog = {
    getInstructionMeta,
    computeTimingForUrgency,
    findInstructionsForIntent,
    createReplyEvent,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
