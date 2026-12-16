# Browser Agent

A personal Windows desktop application that opens separate persistent Chrome profiles and performs browser automation tasks from natural-language commands.

> **Current status:** Step 5 — human control: approval gates before sensitive actions, `ask_user` pause/resume, manual pause, and desktop notifications.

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

## Human Control: Approvals, Pause/Resume & Notifications (Step 5)

### Approval Gates
Before executing a tool call, the main process checks three configurable categories (all **ON** by default in **Settings → Approvals & Notifications**):
- **Submit / Send / Post / Publish** (`submit`)
- **Delete / Remove** (`delete`)
- **Payment / Checkout / Order** (`payment`)

Detection runs in the main process on `click` (keyword match or `isSubmit` button), `type(..., submit=true)` on non-search form fields, and `press_key Enter` when a matching non-search form element is focused. While waiting (`waiting_approval`), the Activity panel displays an approval card with **Approve once**, **Approve for this task** (applies to that category for the current task only), and **Reject** (returns a rejection tool result so the model chooses another path).

### `ask_user` Pause & Resume
When the model calls `ask_user(question)`, the task pauses with status `needs_user` and shows the question, an optional answer input, **Resume**, **Bring Chrome to front**, and **Stop**. After you complete the manual step in Chrome (e.g., CAPTCHA, OTP, login) and click **Resume**, the model receives your note (or a default completion message) plus a fresh snapshot of the page. Answer text is never stored in `task_steps` or logs.

### Manual Pause
Clicking **Pause** during a running task pauses execution at the next step checkpoint (after the current model or tool call finishes) with status `paused`. Waiting/paused time does not count against the `maxMinutes` budget.

### Desktop Notifications
When **Desktop notifications** is enabled in Settings and the app window is not focused, an OS notification is shown once per state entry for `waiting_approval`, `needs_user`, `completed`, and `failed`. Clicking the notification focuses the app window.

## Model Settings & API Key Security (Step 4)

- **Settings** (stored in SQLite `settings`): provider base URL (default `https://api.openai.com/v1`), model name (default `gpt-6-luna`), limits (`maxSteps`, `maxMinutes`, `costCapUsd`), and token pricing (`inputPricePer1M`, `outputPricePer1M`).
- **API Key Storage:** Encrypted in the main process via Electron `safeStorage.encryptString` and stored as base64 in SQLite. The renderer never receives the full key.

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
