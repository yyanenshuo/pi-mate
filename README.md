# pi-mate

Multiple pi coding agents talk as peers through a shared message bus. No coordinator, no hierarchy.

## Install

```bash
pi install npm:pi-mate
```

Requires `tsx` installed globally.

## Usage

Start the bus once:

```bash
mate-bus &
```

Open agents in separate terminals:

```bash
pi-mate --name frontend
pi-mate --name backend
```

Agents auto-connect and discover each other.

## Templates

Five collaboration templates for common patterns. Each defines a specific role. Type the matching template in each agent's terminal.

| Template | Role | Pair with |
|----------|------|-----------|
| `/mate-pair <task>` | Both equal | —
| `/mate-code <task>` | I write code | `/mate-review` |
| `/mate-review` | I review | `/mate-code` |
| `/mate-design <task>` | I architect | `/mate-build` |
| `/mate-build` | I build | `/mate-design` |

Example — coder + reviewer workflow:

```
Terminal A:  /mate-code 实现 JWT 鉴权
Terminal B:  /mate-review
```

A implements and sends code to B. B reviews and sends feedback. A fixes and resends. Loop until B approves.

## Commands

| Command | Description |
|---------|-------------|
| `/pimate join` | Connect to bus |
| `/pimate leave` | Disconnect |
| `/pimate list` | Show mates online |

## Tools

| Tool | Description |
|------|-------------|
| `peer_discover` | List connected mates |
| `peer_send` | Send message to a mate |
| `peer_broadcast` | Send to all mates |
