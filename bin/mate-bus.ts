#!/usr/bin/env node

// ══════════════════════════════════════════════════════════
// Peer Bus — lightweight message broker for pi agents.
// Unix Domain Socket, JSONL protocol. Zero dependencies.
// ══════════════════════════════════════════════════════════

import { createServer } from "node:net";
import { unlinkSync, writeFileSync, chmodSync } from "node:fs";

const SOCK = "/tmp/pi-mate.sock";
const PID_FILE = "/tmp/pi-mate.pid";

// Limits
const MAX_MSG = 64_000;          // max raw message bytes
const MAX_MSG_PER_SEC = 5;       // rate limit per agent

// ─── Agent Registry ──────────────────────────────────────

interface PeerEntry {
  id: string;
  model: string;
  cwd: string;
  socket: any;
  msgTimes: number[];     // timestamps of last N messages (rate limiter)
}

const peers = new Map<string, PeerEntry>();

const log = (...args: any[]) => {
  const ts = new Date().toLocaleTimeString();
  process.stdout.write(`[${ts}] ${args.join(" ")}\n`);
};

function removePeer(id: string) {
  const entry = peers.get(id);
  if (!entry) return;
  try { entry.socket.destroy(); } catch {}
  peers.delete(id);
  log(`${id} disconnected (${peers.size} online)`);
  broadcast({ type: "peer_leave", agent: id }, id);
}

function broadcast(msg: object, exclude?: string) {
  const raw = JSON.stringify(msg);
  for (const [id, peer] of peers) {
    if (id === exclude) continue;
    try { peer.socket.write(raw + "\n"); } catch { removePeer(id); }
  }
}

function sendOne(to: string, msg: object) {
  const peer = peers.get(to);
  if (!peer) return;
  try { peer.socket.write(JSON.stringify(msg) + "\n"); } catch { removePeer(to); }
}

function listPeers(exclude?: string) {
  const list: Array<{ id: string; model: string; cwd: string }> = [];
  for (const [id, p] of peers) {
    if (id !== exclude) list.push({ id, model: p.model, cwd: p.cwd });
  }
  return list;
}

// ─── Rate limiter ───────────────────────────────────────

function rateExceeded(entry: PeerEntry): boolean {
  const now = Date.now();
  const window = 1000;
  entry.msgTimes = entry.msgTimes.filter((t) => now - t < window);
  if (entry.msgTimes.length >= MAX_MSG_PER_SEC) return true;
  entry.msgTimes.push(now);
  return false;
}

// ─── Bus Server ──────────────────────────────────────────

function startBus() {
  try { unlinkSync(SOCK); } catch {}

  const server = createServer((socket) => {
    socket.setEncoding("utf-8");
    socket.setNoDelay(true);
    let buf = "";
    let agentId = "";

    socket.on("data", (chunk: string) => {
      // Raw size guard
      if (chunk.length > MAX_MSG) {
        try { socket.destroy(); } catch {}
        if (agentId) removePeer(agentId);
        return;
      }

      buf += chunk;

      while (true) {
        const idx = buf.indexOf("\n");
        if (idx === -1) break;

        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;

        // Size cap
        if (line.length > MAX_MSG) continue;

        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }

        // Rate limit (register always allowed)
        if (msg.type !== "register") {
          const entry = peers.get(agentId);
          if (entry && rateExceeded(entry)) {
            socket.write(JSON.stringify({
              type: "error", error: "rate limited",
            }) + "\n");
            continue;
          }
        }

        switch (msg.type) {

          case "register": {
            agentId = msg.agent;
            if (!agentId) { socket.destroy(); return; }

            peers.set(agentId, {
              id: agentId,
              model: msg.model || "unknown",
              cwd: msg.cwd || ".",
              socket,
              msgTimes: [],
            });

            const currentPeers = listPeers(agentId);
            socket.write(JSON.stringify({
              type: "registered",
              agent: agentId,
              peers: currentPeers,
            }) + "\n");

            log(`${agentId} joined (${peers.size} online)  ${msg.model || "?"}  ${msg.cwd || "."}`);
            broadcast({ type: "peer_join", agent: agentId, model: msg.model, cwd: msg.cwd }, agentId);
            break;
          }

          case "discover": {
            socket.write(JSON.stringify({
              type: "peer_list",
              peers: listPeers(agentId),
            }) + "\n");
            break;
          }

          case "send": {
            log(`${msg.from} → ${msg.to}`);
            sendOne(msg.to, {
              type: "message",
              from: msg.from,
              to: msg.to,
              message: String(msg.message || "").slice(0, MAX_MSG),
            });
            socket.write(JSON.stringify({ type: "sent", to: msg.to }) + "\n");
            break;
          }

          case "broadcast": {
            log(`${msg.from} → all`);
            broadcast({
              type: "message",
              from: msg.from,
              broadcast: true,
              message: String(msg.message || "").slice(0, MAX_MSG),
            }, msg.from);
            socket.write(JSON.stringify({ type: "broadcast_sent" }) + "\n");
            break;
          }

          case "disconnect": {
            removePeer(msg.agent);
            socket.destroy();
            break;
          }
        }
      }
    });

    socket.on("error", () => {
      if (agentId) removePeer(agentId);
    });

    socket.on("close", () => {
      if (agentId) removePeer(agentId);
    });
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      try { unlinkSync(SOCK); } catch {}
      server.listen(SOCK);
    }
  });

  server.listen(SOCK, () => {
    try { chmodSync(SOCK, 0o600); } catch {}
    try { writeFileSync(PID_FILE, String(process.pid)); } catch {}
    process.stdout.write(`pi-mate bus running on ${SOCK}\nPID: ${process.pid}\n`);
  });

  const cleanup = () => {
    try { unlinkSync(SOCK); } catch {}
    try { unlinkSync(PID_FILE); } catch {}
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);
}

startBus();
