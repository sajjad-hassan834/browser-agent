# Browser Agent

A personal Windows desktop application that opens separate persistent Chrome profiles and performs browser automation tasks from natural-language commands.

> **Current status:** Step 4 — model settings with encrypted API key storage, OpenAI-compatible agent loop, live step timeline, and task history.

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
2. Click **Open** to launch a dedicated Google Chrome window for that profile (or let **Run** auto-open it).
3. **Manual first-login flow:** Sign in to your accounts directly inside that Chrome window, then close it. Cookies, local storage, and logins are saved in that profile's directory so future sessions stay logged in.
4. Deleting a profile closes its Chrome window (if open) and permanently removes its folder and saved logins.

## Model Settings & API Key Security (Step 4)

- **Settings** (stored in SQLite `settings`):
  - Provider base URL (default `https://api.openai.com/v1`)
  - Model name (default `gpt-6-luna`)
  - Limits: max steps (default `25`, clamped `1–100`), max minutes (default `5`, clamped `1–30`), per-task cost cap USD (default `0.20`, clamped `0.01–10`)
  - Pricing: input price per 1M tokens (default `$0.10`), output price per 1M tokens (default `$0.50`)
- **API Key Storage:** Encrypted in the main process using Electron `safeStorage.encryptString` and stored as base64 in SQLite `settings`. If `safeStorage` is unavailable, saving is refused. The renderer never receives the full key (only `hasApiKey` and `apiKeyLast4`).

## Agent Loop, Cost & Stop Conditions

- **Cost calculation:** Accumulated per model call as `(prompt_tokens / 1,000,000) * inputPricePer1M + (completion_tokens / 1,000,000) * outputPricePer1M`. If the provider omits `usage`, tokens are estimated from character counts and flagged as estimated.
- **Stop conditions:**
  - `finish(result)` called → `completed`
  - `ask_user(question)` called → `needs_user` (displays `"Waiting for you: …"`; used for CAPTCHA, OTP, login walls, or payments)
  - User clicks **Stop** → `stopped` (aborts in-flight model call without closing Chrome)
  - Reaches `maxSteps`, `maxMinutes`, `costCapUsd`, or 3 consecutive identical tool failures → `failed`

## Page Snapshot & Browser Tools (Step 3)

- `snapshot(profileId)` tags up to 120 visible interactive elements with `data-ba-ref` (`e1`, `e2`, …), masks password values, and caps `textSummary` at 4,000 chars (2,000 chars in model prompts).
- Refs are invalidated on any new snapshot, navigation, or profile close.
- `goto` permits only `http://`, `https://`, and `about:blank`.

## Folder Structure

- `src/main/` — Electron main process (`index.ts`, `ipc.ts`, `db.ts`, `paths.ts`, `profiles.ts`, `browserManager.ts`, `snapshot.ts`, `browserTools.ts`, `settings.ts`, `tasks.ts`, `modelClient.ts`, `agentLoop.ts`)
- `src/preload/` — Preload script exposing typed `window.api` via `contextBridge`
- `src/renderer/` — React UI
- `src/shared/` — Shared TypeScript types and IPC channel constants

## Local Data

Under Electron's `userData` directory (e.g. `%APPDATA%\browser-agent` on Windows):

- `app.db` — SQLite database (`profiles`, `tasks`, `task_steps`, `settings`)
- `profiles/<id>/` — Persistent Chrome user-data directory for each profile
- `downloads/<id>/` — Per-profile downloads directory
- `screenshots/<id>/` — Captured JPEG screenshots
- `logs/` — Application and task logs
