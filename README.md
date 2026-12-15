# Browser Agent

A personal Windows desktop application that will open separate persistent Chrome profiles and perform browser automation tasks from natural-language commands.

> **Current status:** Step 1 (foundation) — project scaffold, app shell UI, typed IPC bridge, and local SQLite setup.

## Stack

- **Desktop runtime:** Electron
- **Frontend:** React, TypeScript, Vite, Tailwind CSS, `lucide-react`
- **Local database:** SQLite via `better-sqlite3` (rebuilt for Electron with `@electron/rebuild`)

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

## Folder Structure

- `src/main/` — Electron main process (window creation, IPC handlers, SQLite database, app paths)
- `src/preload/` — Preload script exposing a typed `window.api` via `contextBridge`
- `src/renderer/` — React UI
- `src/shared/` — Shared TypeScript types and IPC channel constants

## Local Data

On startup, the main process creates the following under Electron's `userData` directory (e.g. `%APPDATA%\browser-agent` on Windows):

- `app.db` — SQLite database (`profiles`, `tasks`, `task_steps`, `settings`)
- `profiles/` — Persistent Chrome profile directories (used in Step 2+)
- `downloads/` — Downloaded files
- `screenshots/` — Captured task screenshots
- `logs/` — Application and task logs

## Planned Next Steps

- **Step 2:** Profiles + persistent Chrome
- **Step 3:** Page snapshot + browser tools
- **Step 4:** Agent loop + model
