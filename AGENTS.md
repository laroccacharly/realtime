# Agent notes

`realtime` is a Bun + Effect local server, browser UI, and CLI (`src/cli/index.ts`, linked as `realtime` with `bun link`) for OpenRouter's Realtime (alpha) WebSocket API.

- Shared protocol, schemas, HTTP API (`RealtimeApi`), and typed client (`RealtimeClient`) live in `shared/` and are imported through `#shared`.
- The server (`src/server/`, `src/realtime/`, `src/db/`, `src/tools/`) owns the OpenRouter WebSocket connection, keeps `OPENROUTER_API_KEY` server-side, executes built-in demo tools, persists sessions to `~/.realtime/data/realtime.db` (override with `REALTIME_HOME`), Bun-builds the Effect UI (`ui/`) on startup, and registers on 127.0.0.1 via `effect-lib/portless`.
- Plumbing comes from `effect-lib`: `credentials` (`OPENROUTER_API_KEY`, `realtime login`), `portless`, `systemd` (`realtime-server`), and `logger`.
- Models come live from `GET /api/alpha/realtime/models`, kept when an endpoint's `event_schema` is `openai_realtime`. Per-provider quirks (voices, unsupported fields, configure-once) live in `src/realtime/model-rules.ts`.
- CLI commands (`models`, `talk`, `say`, `sessions`, `open`) talk to the running server through `RealtimeClient` discovered via `portless` (`REALTIME_SERVER_URL` overrides).

## After every change

1. `bun run typecheck` and `bun run lint` must print zero errors or warnings.
2. `bun run test` and `bun run test:e2e` must pass (uses a fake OpenRouter server, under 20 s).
   For changes to the OpenRouter protocol or model rules, also run `bun run test:live` (real API, costs a few cents).
3. After any server or UI change (`src/`, `shared/`, `ui/`, `migrations/`), run `realtime service reinstall` to rebuild and restart `realtime-server`.

# Learning more about Effect

Before writing any Effect code, read `node_modules/effect/AGENTS.md` completely. Build UI controls from `effect/ui/kit` (documented at the top of each file in `node_modules/effect/src/ui/kit/`).
