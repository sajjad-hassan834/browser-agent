# Browser Agent

A personal Windows desktop application that opens separate persistent Chrome profiles and performs browser automation tasks from natural-language commands.

> **Current status:** Step 2 — browser profiles with persistent Google Chrome sessions.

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

## How Profiles Work

1. Go to **Profiles** and click **New profile** to create an isolated profile (name + optional account label).
2. Click **Open** to launch a dedicated Google Chrome window for that profile.
3. **Manual first-login flow:** Sign in to your accounts (Gmail, GitHub, portals, etc.) directly inside that Chrome window, then close it. Cookies, local storage, and logins are saved in that profile's directory so future sessions stay logged in.
4. Deleting a profile closes its Chrome window (if open) and permanently removes its folder and saved logins.

## Folder Structure

- `src/main/` — Electron main process (window creation, IPC handlers, SQLite database, profile store, `BrowserManager`, app paths)
- `src/preload/` — Preload script exposing a typed `window.api` via `contextBridge`
- `src/renderer/` — React UI
- `src/shared/` — Shared TypeScript types and IPC channel constants

## Local Data

On startup, the main process creates the following under Electron's `userData` directory (e.g. `%APPDATA%\browser-agent` on Windows):

- `app.db` — SQLite database (`profiles`, `tasks`, `task_steps`, `settings`)
- `profiles/<id>/` — Persistent Chrome user-data directory for each profile
- `downloads/<id>/` — Per-profile downloads directory
- `screenshots/` — Captured task screenshots
- `logs/` — Application and task logs

## Planned Next Steps

- **Step 3:** Page snapshot + browser tools
- **Step 4:** Agent loop + model
