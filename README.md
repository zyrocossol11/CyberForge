# CyberForge: Zero-to-Root

A 12-stage browser-based cybersecurity terminal simulator teaching offensive and defensive security inside a completely isolated virtual world (`10.13.37.0/24`). Runs with or without a Gemini API key.

## Setup

```bash
npm install
npm run dev      # starts Express + Vite middleware on port 3000
npm run build    # builds React production bundle to dist/
npm start        # runs server.ts directly on Node 22+
npm run reset    # wipes and re-seeds both SQLite databases
npm test         # runs automated 12-stage & security isolation test suite
```

## Deployment (GitHub & Vercel)

- **GitHub**: Runtime artifacts (`data/`, `*.sqlite*`, `.vercel/`, `.playwright-cli/`, `dist/`, `.env`) are ignored by `.gitignore`. Push the repo cleanly and set environment variables in your host instead of committing `.env`.
- **Vercel**: Configured via `vercel.json` and `api/index.ts` (Express serverless function using `server/app.ts`).
  - **Node runtime**: Set to `22.x` in `package.json` (`engines.node`) so built-in `node:sqlite` is available.
  - **Build & output**: `npm run build` compiles the Vite SPA into `dist/`; `/api/*` routes rewrite to `/api/index`, and all other routes fall back to `index.html`.
  - **Optional environment variable**: `GEMINI_API_KEY` (leave unset to run in full offline fallback mode).
  - **Optional data directory override**: `CYBERFORGE_DATA_DIR` (defaults to `data/` locally or `<os.tmpdir()>/cyberforge` when `VERCEL` is set).
  - **Serverless persistence caveat**: Vercel's `/var/task` filesystem is read-only and `/tmp` is ephemeral per warm instance. Progress works during a session and across warm requests, but may reset after cold starts or redeployments. For durable multi-session progress in production, host `npm start` on a container/VM with a persistent disk mounted at `CYBERFORGE_DATA_DIR`.

## Architecture & Assumptions

- **Frontend**: Built with React 19, Vite, Tailwind CSS v4, and TypeScript (per project request).
- **Database**: Uses Node 22 built-in `node:sqlite` (`DatabaseSync`) with foreign keys and WAL mode instead of `better-sqlite3`, eliminating native C++ addon builds while keeping real SQLite persistence and parameterized queries across all 16+ tables (`player_state`, `stages`, `resources`, `tool_manuals`, `stage_missions`, `mission_progress`, `command_history`, `unlocked_tools`, `worlds`, `nodes`, `ports`, `virtual_files`, `server_logs`, `player_rules`, `cloud_assets`, `malware_samples`, plus `bonus_drills`, `wireless_aps`, `wireless_clients`, `replayed_packets`, `soc_alerts`).
- **Binding address**: Defaults to `HOST=0.0.0.0` so hosted preview containers can route port 3000. For strict local-only binding, run `HOST=127.0.0.1 npm start`.
- **Optional Gemini**: Uses `@google/genai` with `gemini-helium` (`thinking_level: "minimal"`, server-side only via `GEMINI_API_KEY`) for `mentor`, `sandbox new`, and adaptive SOC alerts when trace crosses 75. Every feature falls back cleanly to seeded offline hints, template worlds, and canned alerts when no key is set or a request times out.
- **Safety boundaries**:
  - Terminal is a pure JavaScript parser — never invokes `child_process`, `eval`, `Function`, or the real filesystem.
  - Stage 5 SQLi lab runs in a physically separate read-only SQLite file (`sqli_sandbox.sqlite`) inside a `worker_threads` sandbox with a 500ms timeout, 100-row cap, single-statement enforcement, and blocked `ATTACH`/`PRAGMA`/`sqlite_master`/write statements.
  - XSS lab executes inside a sandboxed `<iframe sandbox="allow-scripts">` without `allow-same-origin`.
  - Malware samples are inert text records only. `169.254.169.254` is simulated text only.
- **Study resources**: Only Gerald Auger's GitHub URL (provided in the brief) is linked directly. All remaining stage references are listed by name and explicitly marked **UNVERIFIED** without guessing URLs.

## Adding a Stage

1. Add the stage entry to `STAGES_SEED` and its 5 step definitions (`Drill 1`–`Drill 3`, `Boss Lab`, `Blue-Team`) to `MISSIONS_SEED` in `server/seedData.ts`.
2. Add tool manuals to `MANUALS` in `server/engine/manuals.ts`.
3. Add command handlers calling `collect('<check_target>')` in `server/engine/commands.ts`.
4. Run `npm run reset && npm test` to verify clean seeding and outcome checks.
