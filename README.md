# Browser Agent

A personal Windows desktop application that opens separate persistent Chrome profiles and performs browser automation tasks from natural-language commands.

> **Current status:** Step 8 — Token compaction, manual login flow, `ask_user` options, live browser view, rate-limit handling, stronger-model escalation, planner pass, and developer-mode toggle.

## Stack

- **Desktop runtime:** Electron
- **Browser engine:** `playwright-core` (system-installed Google Chrome via `channel: 'chrome'`; no bundled Chromium)
- **Frontend:** React, TypeScript, Vite, Tailwind CSS, `lucide-react`
- **Local database:** SQLite via `better-sqlite3`

## Requirements

- **Google Chrome** must be installed on your PC (the app launches your installed Chrome rather than downloading a separate browser).
- **Node.js LTS** and **npm**.
- *(Optional)* Visual Studio C++ Build Tools are only needed if you run `npm run rebuild:native` when no prebuilt `better-sqlite3` binary matches your Electron version.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

- `npm run dev` — Start the app in development mode with HMR
- `npm run typecheck` — Run TypeScript typechecking for main, preload, shared, and renderer
- `npm run build` — Typecheck and build production bundles to `out/`
- `npm run preview` — Preview the built Electron app
- `npm run rebuild:native` — Optional native rebuild of `better-sqlite3` via `@electron/rebuild`
- `npm run package` — Build and package Windows NSIS installer + portable `.exe` to `dist/`
- `npm run package:installer` — Build and package NSIS installer only
- `npm run package:portable` — Build and package portable `.exe` only

## Real-Use Improvements (Step 8)

- **Token Reduction:** Conversation history compaction keeps only the latest snapshot/tool output in full and replaces older snapshots with one-line summaries. Snapshot pruning caps elements (80), headings (12), and text (1,500 chars), deduplicates repeated links, and caps model output (`max_tokens: 450`, `reasoning_effort: 'low'` with automatic fallback).
- **Cost Modes:** **Economy**, **Balanced**, and **Best** control snapshot character budgets, step/output limits, and stronger-model escalation.
- **Manual Login & Profile Matching:** Profiles have a **Log in manually** flow (opens Chrome to a target URL, then **Done — check login** verifies persistence across close/reopen). Naming a different profile in a command prompts with one-tap options before running.
- **Ask with Options & Live Browser View:** `ask_user` supports 2–4 clickable option buttons alongside free-text input. The Activity panel displays live URL, page title, screenshot preview, and per-step token counts.
- **Rate Limits, Escalation & Developer Mode:** HTTP `429` stops immediately with reset-time info and a **Retry later** button; repeated failures/loops trigger automatic escalation to the configured **Stronger Escalation Model**; complex tasks run a short planner pass; the **Manual browser test** panel is hidden behind **Settings → Developer mode** (off by default).

## Packaging, Updates & SmartScreen (Step 7)

- **Targets:** Windows NSIS per-user installer (`Browser-Agent-0.1.0-Setup.exe`, no admin required) and portable executable (`Browser-Agent-0.1.0-Portable.exe`) in `dist/`.
- **SmartScreen:** Builds are currently unsigned (no code-signing certificate configured). Windows SmartScreen may show a warning on first run (*"More info → Run anyway"*).
- **Updates:** Updates are manual installs for now (no auto-update server). User data in `%APPDATA%\browser-agent` survives uninstalls, reinstalls, and upgrades.
- **Client Guide:** See [QUICKSTART.md](QUICKSTART.md) (and the in-app **Quick Start** screen).

## Files, Data & Domain Controls (Step 6)

### Downloads
- Playwright `download` events on every profile are saved to `<userData>/downloads/<profileId>/` with sanitized, de-duplicated filenames and recorded in the `downloads` SQLite table.
- The agent receives download confirmations in tool results and can call `list_downloads` (metadata only).
- **Profiles → Downloads** lists downloaded files with **Open file** and **Open folder** buttons (path-validated to stay inside `<userData>/downloads`).

### Task Attachments & File Uploads
- On **New Task**, click **Attach files** to attach files (up to 50 MB each) for that task run.
- The model can only reference attached files by index via `upload_file(ref, attachmentIndex)` (never raw filesystem paths).
- Uploads require approval by default (**Settings → Require approval for file uploads**).

### Extract Table to CSV
- `extract_table(ref?, maxRows?)` extracts the largest visible HTML table (or the table containing `ref`), caps at 500 rows × 30 columns (500 chars/cell), writes an Excel-friendly UTF-8 BOM CSV to `<userData>/downloads/<profileId>/extracts/`, records it in `downloads`, and returns headers + a 5-row preview to the model.
- Also available via the **Extract table** button in the **Manual browser test** panel.

### Per-Profile Domain Allowlist
- In **Profiles**, click the globe icon on any profile card to set comma-separated bare domains (e.g. `example.com, github.com`). Subdomains of listed domains are allowed; an empty list allows all domains.
- Navigating (`goto`) or clicking a link outside the allowlist triggers the Step 5 approval card; unexpected redirects outside the allowlist pause with `ask_user`.

### Usage Summary & Retry
- **History** displays Today / Month task counts, Completed / Failed totals, and Today / Month model cost computed from SQLite.
- Finished tasks have a **Retry** button that re-runs the same goal on the same profile (attachments are not carried over).

## Folder Structure

- `src/main/` — Electron main process (`index.ts`, `ipc.ts`, `db.ts`, `paths.ts`, `profiles.ts`, `browserManager.ts`, `snapshot.ts`, `browserTools.ts`, `downloads.ts`, `settings.ts`, `tasks.ts`, `modelClient.ts`, `agentLoop.ts`)
- `src/preload/` — Preload script exposing typed `window.api` via `contextBridge`
- `src/renderer/` — React UI
- `src/shared/` — Shared TypeScript types and IPC channel constants

## Local Data

Under Electron's `userData` directory (e.g. `%APPDATA%\browser-agent` on Windows):

- `app.db` — SQLite database (`profiles`, `tasks`, `task_steps`, `settings`, `downloads`)
- `profiles/<id>/` — Persistent Chrome user-data directory for each profile
- `downloads/<id>/` — Per-profile downloads and `extracts/` CSVs
- `screenshots/<id>/` — Captured JPEG screenshots
- `logs/` — Application and task logs
