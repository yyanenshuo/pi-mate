// ══════════════════════════════════════════════════════════
// pi-mate Extension — pi agents talk as peers via a shared bus.
// Tools: peer_discover, peer_send, peer_broadcast
// Commands: /pimate join, /pimate leave, /pimate list
// ══════════════════════════════════════════════════════════

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createConnection, type Socket } from "node:net";
import { existsSync } from "node:fs";

const SOCK = "/tmp/pi-mate.sock";

// ─── State ────────────────────────────────────────────────

interface MateInfo {
  id: string;
  model: string;
  cwd: string;
}

let socket: Socket | null = null;
let agentId = "";
let mateList: MateInfo[] = [];
let lineBuf = "";

function agentName() {
  return process.env.PI_MATE_NAME || `agent-${process.pid}`;
}

// ─── Bus connection ──────────────────────────────────────

function connectBus(pi: ExtensionAPI) {
  if (socket && !socket.destroyed) return;

  if (!existsSync(SOCK)) {
    pi.sendMessage({
      customType: "mate",
      content: "pi-mate bus not running. Start with: mate-bus &",
      display: true,
    });
    return;
  }

  socket = createConnection(SOCK, () => {
    socket!.write(JSON.stringify({
      type: "register",
      agent: agentName(),
      model: pi.model?.id ?? "unknown",
      cwd: process.cwd(),
    }) + "\n");
  });

  socket.on("data", (chunk: Buffer) => {
    lineBuf += chunk.toString("utf-8");

    while (true) {
      const idx = lineBuf.indexOf("\n");
      if (idx === -1) break;

      const line = lineBuf.slice(0, idx).trim();
      lineBuf = lineBuf.slice(idx + 1);
      if (!line) continue;

      try { handleBusMessage(JSON.parse(line), pi); }
      catch { /* skip */ }
    }
  });

  socket.on("error", () => {
    pi.sendMessage({
      customType: "mate",
      content: "pi-mate bus connection lost.",
      display: true,
    });
  });

  socket.on("close", () => {
    socket = null;
    mateList = [];
    pi.sendMessage({
      customType: "mate",
      content: "Disconnected from pi-mate bus.",
      display: true,
    });
  });
}

function disconnectBus() {
  if (socket) {
    try {
      socket.write(JSON.stringify({
        type: "disconnect",
        agent: agentId || agentName(),
      }) + "\n");
    } catch {}
    socket.destroy();
    socket = null;
  }
  mateList = [];
}

// ─── Incoming message routing ───────────────────────────

function handleBusMessage(msg: any, pi: ExtensionAPI) {
  switch (msg.type) {

    case "registered": {
      agentId = msg.agent;
      mateList = msg.peers || [];
      pi.sendMessage({
        customType: "mate",
        content: `Connected to pi-mate as ${agentId}. ${mateList.length} mate(s) online.`,
        display: true,
      });
      break;
    }

    case "peer_join": {
      const exists = mateList.find((p) => p.id === msg.agent);
      if (!exists) {
        mateList.push({ id: msg.agent, model: msg.model, cwd: msg.cwd });
      }
      pi.sendMessage({
        customType: "mate",
        content: `${msg.agent} joined (${msg.model}, ${msg.cwd})`,
        display: true,
      });
      break;
    }

    case "peer_leave": {
      mateList = mateList.filter((p) => p.id !== msg.agent);
      pi.sendMessage({
        customType: "mate",
        content: `${msg.agent} left.`,
        display: true,
      });
      break;
    }

    case "peer_list": {
      mateList = msg.peers || [];
      break;
    }

    case "error": {
      pi.sendMessage({
        customType: "mate",
        content: `Bus error: ${msg.error}`,
        display: true,
      });
      break;
    }

    case "message": {
      const from = msg.from;
      const text = msg.message;
      const prefix = msg.broadcast ? `Broadcast from ${from}` : `From ${from}`;

      // Format with visual box so the message is impossible to miss
      const maxW = 60;
      const top    = "\u250c" + "\u2500".repeat(maxW - 2) + "\u2510";
      const header = "\u2502" + (" " + prefix).padEnd(maxW - 1) + "\u2502";
      const divider= "\u251c" + "\u2500".repeat(maxW - 2) + "\u2524";
      const body   = text.split("\n").map((l) => {
        const line = l.slice(0, maxW - 3);
        return "\u2502 " + line.padEnd(maxW - 3) + "\u2502";
      }).join("\n");
      const bottom = "\u2514" + "\u2500".repeat(maxW - 2) + "\u2518";

      const formatted = [top, header, divider, body, bottom].join("\n");

      pi.sendMessage({
        customType: "mate",
        content: formatted,
        display: true,
        details: { from, broadcast: !!msg.broadcast },
      }, { triggerTurn: true });

      break;
    }
  }
}

// ─── Extension entry ─────────────────────────────────────

export default function (pi: ExtensionAPI) {
  agentId = agentName();

  // ── Tools ──

  pi.registerTool({
    name: "peer_discover",
    label: "Discover Mates",
    description: "List all mate agents currently connected to the bus.",
    promptSnippet: "Discover other AI agents on the mate bus",
    promptGuidelines: [
      "Use peer_discover to see which mate agents are available for collaboration.",
    ],
    parameters: Type.Object({}),
    async execute() {
      return {
        content: [{
          type: "text",
          text: mateList.length === 0
            ? "No mates online."
            : mateList.map((p) =>
                `${p.id} | ${p.model} | ${p.cwd}`
              ).join("\n"),
        }],
        details: { mates: mateList },
      };
    },
  });

  pi.registerTool({
    name: "peer_send",
    label: "Send to Mate",
    description: "Send a message to a specific mate agent. The mate will receive it and process it automatically.",
    promptSnippet: "Send a message to a mate agent",
    promptGuidelines: [
      "Use peer_send to collaborate with another agent. Be specific. Include file paths and context.",
      "The receiving agent will process your message and may send a response back.",
    ],
    parameters: Type.Object({
      to: Type.String({ description: "Mate agent ID (use peer_discover to find)" }),
      message: Type.String({ description: "Message to send. Be specific and provide context." }),
    }),
    async execute(_id, params) {
      if (!socket || socket.destroyed) {
        return {
          content: [{ type: "text", text: "Not connected. Run /pimate join first." }],
          isError: true,
          details: {},
        };
      }

      socket.write(JSON.stringify({
        type: "send",
        from: agentId,
        to: params.to,
        message: params.message,
      }) + "\n");

      return {
        content: [{ type: "text", text: `Sent to ${params.to}.` }],
        details: { to: params.to },
      };
    },
  });

  pi.registerTool({
    name: "peer_broadcast",
    label: "Broadcast to Mates",
    description: "Send a message to ALL mate agents simultaneously.",
    promptSnippet: "Broadcast a message to all mate agents",
    promptGuidelines: [
      "Use peer_broadcast to share information with all mates at once.",
    ],
    parameters: Type.Object({
      message: Type.String({ description: "Message to broadcast to all mates." }),
    }),
    async execute(_id, params) {
      if (!socket || socket.destroyed) {
        return {
          content: [{ type: "text", text: "Not connected. Run /pimate join first." }],
          isError: true,
          details: {},
        };
      }

      socket.write(JSON.stringify({
        type: "broadcast",
        from: agentId,
        message: params.message,
      }) + "\n");

      return {
        content: [{ type: "text", text: "Broadcast sent." }],
        details: {},
      };
    },
  });

  // ── Command ──

  pi.registerCommand("pimate", {
    description: "Manage pi-mate connections. Usage: /pimate join|leave|list",
    async handler(args: string, ctx) {
      const sub = args.trim().split(/\s+/)[0] || "";

      if (sub === "join") {
        connectBus(pi);
        ctx.ui.notify("Connecting to pi-mate bus...", "info");
      } else if (sub === "leave") {
        disconnectBus();
        ctx.ui.notify("Disconnected from pi-mate.", "info");
      } else if (sub === "list") {
        connectBus(pi);
        if (mateList.length === 0) {
          ctx.ui.notify("No mates online.", "info");
        } else {
          ctx.ui.notify(
            mateList.map((p) => `${p.id} | ${p.model}`).join(", "),
            "info"
          );
        }
      } else {
        ctx.ui.notify("Usage: /pimate join|leave|list", "info");
      }
    },
  });

  // ── Auto-connect on start ──
  pi.on("session_start", () => {
    if (existsSync(SOCK)) {
      connectBus(pi);
    }
  });

  // ── Cleanup ──
  pi.on("session_shutdown", async () => {
    disconnectBus();
  });
}
