import type Database from 'better-sqlite3'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import { existsSync, mkdirSync, statSync } from 'fs'
import { resolve } from 'path'
import { chromium, type Browser, type BrowserContext, type Download, type Page } from 'playwright-core'
import { IPC_CHANNELS } from '../shared/ipc'
import type {
  ActionResult,
  AttachActionResult,
  AttachStatus,
  DownloadRecord,
  ManualLoginStartResult,
  Profile,
  ProfileStatus,
  ProfileStatusEvent
} from '../shared/types'
import { insertDownloadRow, uniqueFilePath } from './downloads'
import type { AppPaths } from './paths'
import {
  deleteProfileData,
  getProfileRow,
  listProfileRows,
  resolveProfileFolder,
  toProfile,
  touchProfileLastUsed
} from './profiles'

interface OpenContextEntry {
  context: BrowserContext
  openedAt: string
  activePage: Page | null
  isAttached?: boolean
  ownedTab?: Page
  cdpBrowser?: Browser
}

const DEFAULT_CDP_PORT = 9222

function getCdpUrl(): string {
  const override = process.env.BROWSER_AGENT_CDP_URL
  if (override && override.trim()) return override.trim().replace(/\/+$/, '')
  return `http://127.0.0.1:${DEFAULT_CDP_PORT}`
}

function getCdpPort(): number {
  try {
    const u = new URL(getCdpUrl())
    return Number(u.port) || DEFAULT_CDP_PORT
  } catch {
    return DEFAULT_CDP_PORT
  }
}

export interface CompletedDownloadEvent {
  timestampMs: number
  record?: DownloadRecord
  error?: string
}

export function detectChromeInstallation(): { installed: boolean; path: string | null } {
  const candidates = [
    process.env.PROGRAMFILES && resolve(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    process.env['PROGRAMFILES(X86)'] &&
      resolve(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
    process.env.LOCALAPPDATA &&
      resolve(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')
  ].filter((p): p is string => Boolean(p))

  for (const p of candidates) {
    if (existsSync(p)) {
      return { installed: true, path: p }
    }
  }

  // Fallback: check Windows Registry App Paths for chrome.exe
  if (process.platform === 'win32') {
    const regKeys = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe'
    ]
    for (const key of regKeys) {
      try {
        const out = execFileSync('reg', ['query', key, '/ve'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        })
        const match = out.match(/REG_SZ\s+(.+\.exe)/i)
        const regPath = match?.[1]?.trim().replace(/^"|"$/g, '')
        if (regPath && existsSync(regPath)) {
          return { installed: true, path: regPath }
        }
      } catch {
        // Key not present
      }
    }
  }

  return { installed: false, path: null }
}

function isSystemChromeLockingUserData(userDataDir: string): boolean {
  if (process.platform !== 'win32') return false
  try {
    const normalizedTarget = resolve(userDataDir).toLowerCase()
    const defaultDir = process.env.LOCALAPPDATA
      ? resolve(process.env.LOCALAPPDATA, 'Google/Chrome/User Data').toLowerCase()
      : ''
    const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -notlike '*--type=*' } | Select-Object -ExpandProperty CommandLine`
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const lines = out
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    for (const cmd of lines) {
      // Skip Playwright-controlled Chrome processes
      if (cmd.includes('--remote-debugging-pipe') || cmd.includes('--remote-debugging-port')) {
        continue
      }
      const match = cmd.match(/--user-data-dir=(?:"([^"]+)"|([^\s]+))/i)
      const dir = (match?.[1] ?? match?.[2] ?? '').trim()
      if (!dir && defaultDir && normalizedTarget === defaultDir) {
        return true
      }
      if (dir && resolve(dir).toLowerCase() === normalizedTarget) {
        return true
      }
    }
  } catch {
    // Fallback to lockfile check if WMI query fails
    if (existsSync(resolve(userDataDir, 'lockfile'))) {
      return true
    }
  }
  return false
}

function formatLaunchError(err: unknown, isChromeProfile = false): string {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  if (
    isChromeProfile &&
    (lower.includes('processsingleton') ||
      lower.includes('in use') ||
      lower.includes('lock') ||
      lower.includes('exitcode=21') ||
      lower.includes('target page, context or browser has been closed'))
  ) {
    return 'Close Chrome first, then run the task — the agent needs exclusive access to this profile while it works.'
  }
  if (
    lower.includes("executable doesn't exist") ||
    lower.includes('chromium distribution') ||
    (lower.includes('chrome') &&
      (lower.includes('not found') || lower.includes('enoent') || lower.includes('failed to find')))
  ) {
    return 'Google Chrome was not found on this PC. Install Chrome and try again.'
  }
  return 'Failed to launch Google Chrome for this profile.'
}

export class BrowserManager {
  private readonly openContexts = new Map<string, OpenContextEntry>()
  private readonly manualLoginProcesses = new Map<string, ChildProcess>()
  private readonly statuses = new Map<string, ProfileStatus>()
  private readonly onNavigateCallbacks = new Set<(profileId: string) => void>()
  private readonly activeTaskIdByProfile = new Map<string, string>()
  private readonly pendingDownloadPromises = new Map<string, Set<Promise<void>>>()
  private readonly recentDownloads = new Map<string, CompletedDownloadEvent[]>()

  constructor(
    private readonly db: Database.Database,
    private readonly paths: AppPaths
  ) {}

  isManualLoginOpen(profileId: string): boolean {
    return this.manualLoginProcesses.has(profileId)
  }

  setActiveTaskId(profileId: string, taskId: string | null): void {
    if (taskId) {
      this.activeTaskIdByProfile.set(profileId, taskId)
    } else {
      this.activeTaskIdByProfile.delete(profileId)
    }
  }

  async waitForRecentDownloads(
    profileId: string,
    sinceMs: number,
    maxWaitMs = 2500
  ): Promise<CompletedDownloadEvent[]> {
    const deadline = Date.now() + maxWaitMs
    // Give Playwright a short window for download event to fire
    await new Promise((r) => setTimeout(r, 350))
    while (Date.now() < deadline) {
      const pending = this.pendingDownloadPromises.get(profileId)
      if (pending && pending.size > 0) {
        await Promise.allSettled(Array.from(pending))
        break
      }
      const events = (this.recentDownloads.get(profileId) ?? []).filter(
        (e) => e.timestampMs >= sinceMs
      )
      if (events.length > 0) break
      // No download started within 350ms
      break
    }
    const all = this.recentDownloads.get(profileId) ?? []
    return all.filter((e) => e.timestampMs >= sinceMs)
  }

  onPageNavigated(cb: (profileId: string) => void): () => void {
    this.onNavigateCallbacks.add(cb)
    return () => {
      this.onNavigateCallbacks.delete(cb)
    }
  }

  private notifyPageNavigated(profileId: string): void {
    for (const cb of this.onNavigateCallbacks) {
      cb(profileId)
    }
  }

  getStatus(profileId: string): ProfileStatus {
    return this.statuses.get(profileId) ?? 'closed'
  }

  listProfiles(): Profile[] {
    return listProfileRows(this.db).map((row) => toProfile(row, this.getStatus(row.id)))
  }

  hasOpenProfiles(): boolean {
    return this.openContexts.size > 0
  }

  getActivePage(
    profileId: string
  ): { ok: true; page: Page; profileName: string } | { ok: false; error: string } {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }
    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }
    const entry = this.openContexts.get(profileId)
    if (!entry) {
      return { ok: false, error: 'Profile is not open. Open it first.' }
    }
    if (!entry.activePage || entry.activePage.isClosed()) {
      const fallback = entry.context.pages().find((p) => !p.isClosed()) ?? null
      entry.activePage = fallback
    }
    if (!entry.activePage) {
      return { ok: false, error: 'Profile has no open page.' }
    }
    return { ok: true, page: entry.activePage, profileName: row.name }
  }

  private attachPageListeners(profileId: string, entry: OpenContextEntry, page: Page): void {
    page.on('close', () => {
      if (entry.activePage === page) {
        entry.activePage = entry.context.pages().find((p) => !p.isClosed() && p !== page) ?? null
        this.notifyPageNavigated(profileId)
      }
    })
    page.on('domcontentloaded', () => {
      if (entry.activePage === page) {
        this.notifyPageNavigated(profileId)
      }
    })
    page.on('download', (download: Download) => {
      let pendingSet = this.pendingDownloadPromises.get(profileId)
      if (!pendingSet) {
        pendingSet = new Set()
        this.pendingDownloadPromises.set(profileId, pendingSet)
      }
      const p = this.handleDownload(profileId, download).finally(() => {
        pendingSet?.delete(p)
      })
      pendingSet.add(p)
    })
  }

  private async handleDownload(profileId: string, download: Download): Promise<void> {
    const profileDownloadsDir = resolve(this.paths.downloadsDir, profileId)
    const suggested = download.suggestedFilename() || 'download'
    const { filePath, finalName } = uniqueFilePath(profileDownloadsDir, suggested)
    const sourceUrl = download.url() || null
    const taskId = this.activeTaskIdByProfile.get(profileId) ?? null

    const pushEvent = (ev: CompletedDownloadEvent): void => {
      const list = this.recentDownloads.get(profileId) ?? []
      list.push(ev)
      if (list.length > 20) list.shift()
      this.recentDownloads.set(profileId, list)
    }

    try {
      await download.saveAs(filePath)
      const failure = await download.failure()
      if (failure) {
        pushEvent({ timestampMs: Date.now(), error: `Download failed: ${failure}` })
        return
      }
      const sizeBytes = statSync(filePath).size
      const record = insertDownloadRow(this.db, {
        id: randomUUID(),
        profileId,
        taskId,
        filename: finalName,
        path: filePath,
        sourceUrl,
        sizeBytes,
        createdAt: new Date().toISOString()
      })
      console.log(`[download] Saved "${finalName}" (${sizeBytes} bytes) for profile ${profileId}`)
      pushEvent({ timestampMs: Date.now(), record })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed.'
      pushEvent({ timestampMs: Date.now(), error: msg })
    }
  }

  private setStatus(profileId: string, status: ProfileStatus, lastUsedAt?: string | null): void {
    this.statuses.set(profileId, status)
    const payload: ProfileStatusEvent = { profileId, status, lastUsedAt }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.PROFILES_STATUS_CHANGED, payload)
      }
    }
  }

  async focusProfile(profileId: string): Promise<ActionResult> {
    const active = this.getActivePage(profileId)
    if (!active.ok) {
      return { ok: false, error: active.error }
    }
    try {
      await active.page.bringToFront()
      return { ok: true }
    } catch {
      return { ok: false, error: 'Failed to bring Chrome window to front.' }
    }
  }

  async isCdpReachable(): Promise<boolean> {
    try {
      const res = await fetch(`${getCdpUrl()}/json/version`, {
        signal: AbortSignal.timeout(1500)
      })
      if (!res.ok) return false
      const json = (await res.json()) as { Browser?: string; webSocketDebuggerUrl?: string }
      return Boolean(json?.webSocketDebuggerUrl || json?.Browser)
    } catch {
      return false
    }
  }

  private async isTcpPortListening(port: number): Promise<boolean> {
    const net = await import('net')
    return new Promise((resolvePort) => {
      const socket = net.createConnection({ host: '127.0.0.1', port })
      const done = (listening: boolean): void => {
        socket.destroy()
        resolvePort(listening)
      }
      socket.setTimeout(800)
      socket.on('connect', () => done(true))
      socket.on('timeout', () => done(false))
      socket.on('error', () => done(false))
    })
  }

  async getAttachStatus(): Promise<AttachStatus> {
    const port = getCdpPort()
    const cdpReachable = await this.isCdpReachable()
    const portInUseByOther = !cdpReachable && (await this.isTcpPortListening(port))
    const defaultUserData = process.env.LOCALAPPDATA
      ? resolve(process.env.LOCALAPPDATA, 'Google/Chrome/User Data')
      : ''
    const chromeRunning = defaultUserData ? isSystemChromeLockingUserData(defaultUserData) : false
    return { cdpReachable, port, chromeRunning, portInUseByOther }
  }

  async restartChromeInAttachMode(): Promise<AttachActionResult> {
    const chrome = detectChromeInstallation()
    if (!chrome.installed || !chrome.path) {
      return {
        ok: false,
        error: 'Google Chrome was not found on this PC. Install Chrome and try again.'
      }
    }

    const port = getCdpPort()
    const cdpAlready = await this.isCdpReachable()
    if (cdpAlready) {
      return { ok: true, message: `Chrome is already running in attach mode (127.0.0.1:${port}).` }
    }

    if (await this.isTcpPortListening(port)) {
      return {
        ok: false,
        error: `Port ${port} is already in use by another program. Close that program or restart Chrome manually.`
      }
    }

    // Gracefully close running normal Chrome if open (no force-kill)
    const defaultUserData = process.env.LOCALAPPDATA
      ? resolve(process.env.LOCALAPPDATA, 'Google/Chrome/User Data')
      : ''
    if (defaultUserData && isSystemChromeLockingUserData(defaultUserData)) {
      try {
        const ps = `Get-Process -Name 'chrome' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $null = $_.CloseMainWindow() }`
        execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
          stdio: ['ignore', 'ignore', 'ignore']
        })
      } catch {
        // continue to poll
      }

      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if (!isSystemChromeLockingUserData(defaultUserData)) break
        await new Promise((r) => setTimeout(r, 350))
      }

      if (isSystemChromeLockingUserData(defaultUserData)) {
        let hasVisibleWindow = false
        try {
          const visOut = execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `@(Get-Process -Name 'chrome' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }).Count`
            ],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
          ).trim()
          hasVisibleWindow = Number(visOut) > 0
        } catch {
          hasVisibleWindow = true
        }
        return {
          ok: false,
          error: hasVisibleWindow
            ? 'Chrome did not close on its own (check for unsaved tabs or dialogs). Close Chrome manually, then try again.'
            : 'Chrome is still running in the Windows system tray (background apps). Right-click the Chrome icon in the bottom-right system tray and click Exit, then try again.'
        }
      }
    }

    try {
      const child = spawn(
        chrome.path,
        [
          `--remote-debugging-port=${port}`,
          '--remote-debugging-address=127.0.0.1',
          '--restore-last-session'
        ],
        { detached: true, stdio: 'ignore' }
      )
      child.unref()

      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        if (await this.isCdpReachable()) {
          return {
            ok: true,
            message: `Chrome restarted in attach mode on 127.0.0.1:${port}.`
          }
        }
        await new Promise((r) => setTimeout(r, 350))
      }

      return {
        ok: false,
        error: `Chrome launched, but debug port 127.0.0.1:${port} did not respond. Your Chrome version or policy may disable remote debugging.`
      }
    } catch {
      return { ok: false, error: 'Failed to launch Google Chrome in attach mode.' }
    }
  }

  createAgentReadyDesktopShortcut(): AttachActionResult {
    const chrome = detectChromeInstallation()
    if (!chrome.installed || !chrome.path) {
      return {
        ok: false,
        error: 'Google Chrome was not found on this PC. Install Chrome and try again.'
      }
    }
    const port = getCdpPort()
    const desktopDir = process.env.USERPROFILE ? resolve(process.env.USERPROFILE, 'Desktop') : ''
    if (!desktopDir || !existsSync(desktopDir)) {
      return { ok: false, error: 'Desktop folder could not be found.' }
    }
    const shortcutPath = resolve(desktopDir, 'Chrome (Agent-ready).lnk')
    try {
      const escapedTarget = chrome.path.replace(/'/g, "''")
      const escapedShortcut = shortcutPath.replace(/'/g, "''")
      const args = `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`
      const ps = `$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('${escapedShortcut}'); $s.TargetPath = '${escapedTarget}'; $s.Arguments = '${args}'; $s.Save()`
      execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], {
        stdio: ['ignore', 'ignore', 'ignore']
      })
      return {
        ok: true,
        message: 'Created Desktop shortcut "Chrome (Agent-ready)". Use it when launching Chrome so Browser Agent can attach anytime.'
      }
    } catch {
      return { ok: false, error: 'Failed to create Desktop shortcut.' }
    }
  }

  async openProfile(profileId: string, initialUrl?: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }

    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }

    const existing = this.openContexts.get(profileId)
    if (existing) {
      try {
        if (!existing.activePage || existing.activePage.isClosed()) {
          const pages = existing.context.pages().filter((p) => !p.isClosed())
          existing.activePage =
            pages.length > 0 ? pages[pages.length - 1] : await existing.context.newPage()
        }
        await existing.activePage.bringToFront()
        return { ok: true }
      } catch {
        return { ok: false, error: 'Failed to focus existing browser window.' }
      }
    }

    const currentStatus = this.getStatus(profileId)
    if (currentStatus === 'opening' || currentStatus === 'closing') {
      return { ok: false, error: 'Profile is currently transitioning. Please wait.' }
    }

    const isChromeProfile = row.source_type === 'chrome'
    let launchUserDataDir: string
    const launchArgs = ['--no-first-run', '--no-default-browser-check']

    if (isChromeProfile) {
      const userDataDir = row.chrome_user_data_dir
      const chromeProfileDir = row.chrome_profile_dir
      if (!userDataDir || !chromeProfileDir || !existsSync(resolve(userDataDir, chromeProfileDir))) {
        this.setStatus(profileId, 'error')
        return {
          ok: false,
          error: `Chrome profile folder "${chromeProfileDir ?? ''}" was not found. It may have been removed or renamed in Chrome.`
        }
      }

      // Check if CDP Attach Mode is reachable first
      if (await this.isCdpReachable()) {
        return this.openChromeProfileViaCdp(profileId, userDataDir, chromeProfileDir, initialUrl)
      }

      // Check if another Chrome profile from the same User Data dir is open under Playwright
      for (const [openId] of this.openContexts.entries()) {
        if (openId === profileId) continue
        const other = getProfileRow(this.db, openId)
        if (other?.source_type === 'chrome' && other.chrome_user_data_dir === userDataDir) {
          return {
            ok: false,
            error: `Close "${other.name}" first — only one Chrome profile can be automated at a time.`
          }
        }
      }

      if (isSystemChromeLockingUserData(userDataDir)) {
        return {
          ok: false,
          error:
            'Close Chrome first, then run the task — the agent needs exclusive access to this profile while it works. (Or enable Attach Mode to work while Chrome is open.)'
        }
      }

      launchUserDataDir = userDataDir
      launchArgs.push(`--profile-directory=${chromeProfileDir}`)
    } else {
      const profileFolder = resolveProfileFolder(this.paths.profilesDir, row.folder_name)
      if (!profileFolder) {
        this.setStatus(profileId, 'error')
        return { ok: false, error: 'Invalid profile folder path.' }
      }

      if (!existsSync(profileFolder)) {
        console.warn(
          `[browser] Profile folder missing on disk for ${profileId}; recreating ${profileFolder}`
        )
        mkdirSync(profileFolder, { recursive: true })
      }
      launchUserDataDir = profileFolder
    }

    const downloadsPath = resolve(this.paths.downloadsDir, row.id)
    mkdirSync(downloadsPath, { recursive: true })

    this.setStatus(profileId, 'opening')

    try {
      const context = await chromium.launchPersistentContext(launchUserDataDir, {
        channel: 'chrome',
        headless: false,
        viewport: null,
        acceptDownloads: true,
        downloadsPath,
        chromiumSandbox: true,
        ignoreDefaultArgs: ['--enable-automation', '--no-sandbox'],
        args: launchArgs
      })

      const initialPage = context.pages()[0] ?? (await context.newPage())
      if (initialUrl && /^https?:\/\//i.test(initialUrl.trim())) {
        await initialPage.goto(initialUrl.trim(), { waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {})
      }
      const openedAt = new Date().toISOString()
      const entry: OpenContextEntry = {
        context,
        openedAt,
        activePage: initialPage
      }

      for (const page of context.pages()) {
        this.attachPageListeners(profileId, entry, page)
      }

      context.on('page', (newPage) => {
        entry.activePage = newPage
        this.attachPageListeners(profileId, entry, newPage)
        this.notifyPageNavigated(profileId)
      })

      this.openContexts.set(profileId, entry)
      touchProfileLastUsed(this.db, profileId, openedAt)
      this.setStatus(profileId, 'open', openedAt)

      context.on('close', () => {
        this.openContexts.delete(profileId)
        this.notifyPageNavigated(profileId)
        const closedAt = new Date().toISOString()
        try {
          if (getProfileRow(this.db, profileId)) {
            touchProfileLastUsed(this.db, profileId, closedAt)
          }
        } catch {
          // DB may already be closing during shutdown
        }
        this.setStatus(profileId, 'closed', closedAt)
      })

      return { ok: true }
    } catch (err) {
      this.setStatus(profileId, 'error')
      return { ok: false, error: formatLaunchError(err, isChromeProfile) }
    }
  }

  async startManualLogin(profileId: string, loginUrl?: string): Promise<ManualLoginStartResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }
    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }
    if (this.activeTaskIdByProfile.has(profileId)) {
      return {
        ok: false,
        error: 'A task is currently running on this profile. Stop the task before starting manual login.'
      }
    }
    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }

    let targetUrl = typeof loginUrl === 'string' && loginUrl.trim() ? loginUrl.trim() : 'https://accounts.google.com/'
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(targetUrl)) {
      targetUrl = `https://${targetUrl}`
    }
    let parsed: URL
    try {
      parsed = new URL(targetUrl)
    } catch {
      return { ok: false, error: 'Enter a valid http:// or https:// login URL.' }
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Only http:// and https:// URLs are allowed for manual login.' }
    }

    const chrome = detectChromeInstallation()
    if (!chrome.installed || !chrome.path) {
      return {
        ok: false,
        error: 'Google Chrome (chrome.exe) was not found on this PC. Install Chrome and try again.'
      }
    }

    const isChromeProfile = row.source_type === 'chrome'
    let launchUserDataDir: string
    const spawnArgs: string[] = []
    if (isChromeProfile) {
      if (
        !row.chrome_user_data_dir ||
        !row.chrome_profile_dir ||
        !existsSync(resolve(row.chrome_user_data_dir, row.chrome_profile_dir))
      ) {
        return {
          ok: false,
          error: `Chrome profile folder "${row.chrome_profile_dir ?? ''}" was not found.`
        }
      }
      launchUserDataDir = row.chrome_user_data_dir
      spawnArgs.push(
        `--user-data-dir=${launchUserDataDir}`,
        `--profile-directory=${row.chrome_profile_dir}`,
        '--no-first-run',
        '--no-default-browser-check',
        parsed.toString()
      )
    } else {
      const profileFolder = resolveProfileFolder(this.paths.profilesDir, row.folder_name)
      if (!profileFolder) {
        return { ok: false, error: 'Invalid profile folder path.' }
      }
      if (!existsSync(profileFolder)) {
        mkdirSync(profileFolder, { recursive: true })
      }
      launchUserDataDir = profileFolder
      spawnArgs.push(
        `--user-data-dir=${launchUserDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        parsed.toString()
      )
    }

    let closedAgentBrowserFirst = false
    if (this.openContexts.has(profileId)) {
      const closeRes = await this.closeProfile(profileId)
      if (!closeRes.ok) {
        return {
          ok: false,
          error: `Could not close the open agent Chrome window first: ${closeRes.error}`
        }
      }
      closedAgentBrowserFirst = true
    }

    try {
      // Launch user's normal Chrome without Playwright, remote-debugging, or automation flags
      const child = spawn(chrome.path, spawnArgs, {
        detached: false,
        stdio: 'ignore'
      })

      this.manualLoginProcesses.set(profileId, child)
      const openedAt = new Date().toISOString()
      touchProfileLastUsed(this.db, profileId, openedAt)
      this.setStatus(profileId, 'manual_login', openedAt)

      child.on('error', () => {
        this.manualLoginProcesses.delete(profileId)
        this.setStatus(profileId, 'error')
      })

      child.on('exit', () => {
        this.manualLoginProcesses.delete(profileId)
        const closedAt = new Date().toISOString()
        try {
          if (getProfileRow(this.db, profileId)) {
            touchProfileLastUsed(this.db, profileId, closedAt)
          }
        } catch {
          // DB may already be closing during shutdown
        }
        this.setStatus(profileId, 'closed', closedAt)
      })

      // Also poll lock release in case Windows parent process detached/exited early
      const pollId = setInterval(() => {
        if (!this.manualLoginProcesses.has(profileId)) {
          clearInterval(pollId)
          return
        }
        if (!isSystemChromeLockingUserData(launchUserDataDir)) {
          clearInterval(pollId)
          this.manualLoginProcesses.delete(profileId)
          const closedAt = new Date().toISOString()
          try {
            if (getProfileRow(this.db, profileId)) {
              touchProfileLastUsed(this.db, profileId, closedAt)
            }
          } catch {
            // ignore
          }
          this.setStatus(profileId, 'closed', closedAt)
        }
      }, 2000)

      return {
        ok: true,
        closedAgentBrowserFirst,
        message: closedAgentBrowserFirst
          ? 'Closed the agent Chrome window first (only one Chrome can use a profile folder at a time). Finish signing in, then close that Chrome window.'
          : 'Normal Chrome opened for manual login. Finish signing in, then close that Chrome window.'
      }
    } catch {
      this.manualLoginProcesses.delete(profileId)
      this.setStatus(profileId, 'error')
      return { ok: false, error: 'Failed to launch Google Chrome for manual login.' }
    }
  }

  async finishManualLogin(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }
    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    const folder =
      row.source_type === 'chrome' && row.chrome_user_data_dir
        ? row.chrome_user_data_dir
        : resolveProfileFolder(this.paths.profilesDir, row.folder_name)

    if (folder && isSystemChromeLockingUserData(folder)) {
      // Try graceful close of manual Chrome window
      const proc = this.manualLoginProcesses.get(profileId)
      if (proc && proc.pid) {
        try {
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `$p = Get-Process -Id ${proc.pid} -ErrorAction SilentlyContinue; if ($p -and $p.MainWindowHandle -ne 0) { $null = $p.CloseMainWindow() }`
            ],
            { stdio: ['ignore', 'ignore', 'ignore'] }
          )
        } catch {
          // ignore
        }
      }
      const deadline = Date.now() + 3000
      while (Date.now() < deadline && isSystemChromeLockingUserData(folder)) {
        await new Promise((r) => setTimeout(r, 250))
      }
      if (isSystemChromeLockingUserData(folder)) {
        return {
          ok: false,
          error: 'Close the manual Chrome window first, then click "Done — I signed in".'
        }
      }
    }

    this.manualLoginProcesses.delete(profileId)
    const closedAt = new Date().toISOString()
    touchProfileLastUsed(this.db, profileId, closedAt)
    this.setStatus(profileId, 'closed', closedAt)
    return { ok: true }
  }

  async checkProfileLogin(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }
    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }
    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }
    const profileFolder = resolveProfileFolder(this.paths.profilesDir, row.folder_name)
    if (!profileFolder || !existsSync(profileFolder)) {
      return { ok: false, error: 'Profile folder does not exist on disk.' }
    }
    if (this.openContexts.has(profileId)) {
      const closeRes = await this.closeProfile(profileId)
      if (!closeRes.ok) return closeRes
    }
    const reopenRes = await this.openProfile(profileId)
    if (!reopenRes.ok) return reopenRes
    return { ok: true }
  }

  async closeProfile(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }

    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }

    const entry = this.openContexts.get(profileId)
    if (!entry) {
      this.setStatus(profileId, 'closed')
      return { ok: true }
    }

    if (this.getStatus(profileId) === 'closing') {
      return { ok: false, error: 'Profile is already closing.' }
    }

    this.setStatus(profileId, 'closing')

    try {
      if (entry.isAttached) {
        if (entry.ownedTab && !entry.ownedTab.isClosed()) {
          await entry.ownedTab.close().catch(() => {})
        }
        this.openContexts.delete(profileId)
        this.notifyPageNavigated(profileId)
        this.setStatus(profileId, 'closed', new Date().toISOString())
        return { ok: true }
      }
      await entry.context.close()
      return { ok: true }
    } catch {
      this.openContexts.delete(profileId)
      this.setStatus(profileId, 'error')
      return { ok: false, error: 'Failed to close browser window cleanly.' }
    }
  }

  async deleteProfile(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }

    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
    }

    if (this.manualLoginProcesses.has(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }

    const status = this.getStatus(profileId)
    if (status === 'opening' || status === 'closing' || status === 'manual_login') {
      return {
        ok: false,
        error: 'Cannot delete a profile while it is transitioning or open for manual login.'
      }
    }

    if (this.openContexts.has(profileId)) {
      const closeResult = await this.closeProfile(profileId)
      if (!closeResult.ok) {
        return closeResult
      }
    }

    const result = deleteProfileData(this.db, this.paths.profilesDir, profileId)
    if (result.ok) {
      this.statuses.delete(profileId)
      this.notifyPageNavigated(profileId)
    }
    return result
  }

  async closeAll(): Promise<void> {
    const entries = Array.from(this.openContexts.entries())
    await Promise.allSettled(
      entries.map(async ([profileId, entry]) => {
        this.setStatus(profileId, 'closing')
        if (entry.isAttached) {
          if (entry.ownedTab && !entry.ownedTab.isClosed()) {
            await entry.ownedTab.close().catch(() => {})
          }
        } else {
          await entry.context.close()
        }
      })
    )
    this.openContexts.clear()
  }

  private async openChromeProfileViaCdp(
    profileId: string,
    userDataDir: string,
    chromeProfileDir: string,
    initialUrl?: string
  ): Promise<ActionResult> {
    const chrome = detectChromeInstallation()
    if (!chrome.installed || !chrome.path) {
      return {
        ok: false,
        error: 'Google Chrome was not found on this PC. Install Chrome and try again.'
      }
    }

    this.setStatus(profileId, 'opening')
    try {
      const cdpBrowser = await chromium.connectOverCDP(getCdpUrl())
      const contexts = cdpBrowser.contexts()
      const beforePages = new Set<Page>(contexts.flatMap((c) => c.pages()))

      const targetUrl =
        initialUrl && /^https?:\/\//i.test(initialUrl.trim()) ? initialUrl.trim() : 'about:blank'

      // Open a dedicated new tab inside the target Chrome profile window
      const child = spawn(
        chrome.path,
        [`--user-data-dir=${userDataDir}`, `--profile-directory=${chromeProfileDir}`, targetUrl],
        { detached: true, stdio: 'ignore' }
      )
      child.unref()

      let newPages: Page[] = []
      const deadline = Date.now() + 6000
      while (Date.now() < deadline) {
        const allNow = cdpBrowser.contexts().flatMap((c) => c.pages())
        newPages = allNow.filter((p) => !beforePages.has(p) && !p.isClosed())
        if (newPages.length > 0) break
        await new Promise((r) => setTimeout(r, 200))
      }

      if (newPages.length === 0) {
        this.setStatus(profileId, 'error')
        return {
          ok: false,
          error:
            'AMBIGUOUS_PROFILE: Could not locate the new tab for this Chrome profile. Ensure Chrome is running with attach mode on this User Data folder.'
        }
      }

      if (newPages.length > 1) {
        this.setStatus(profileId, 'error')
        return {
          ok: false,
          error:
            'AMBIGUOUS_PROFILE: Multiple new tabs opened at once, so the target Chrome profile could not be uniquely identified.'
        }
      }

      const ownedTab = newPages[0]
      const context = ownedTab.context()
      const openedAt = new Date().toISOString()
      const entry: OpenContextEntry = {
        context,
        openedAt,
        activePage: ownedTab,
        isAttached: true,
        ownedTab,
        cdpBrowser
      }

      this.attachPageListeners(profileId, entry, ownedTab)
      this.openContexts.set(profileId, entry)
      touchProfileLastUsed(this.db, profileId, openedAt)
      this.setStatus(profileId, 'open', openedAt)

      const cleanup = (): void => {
        if (!this.openContexts.has(profileId)) return
        this.openContexts.delete(profileId)
        this.notifyPageNavigated(profileId)
        const closedAt = new Date().toISOString()
        try {
          if (getProfileRow(this.db, profileId)) {
            touchProfileLastUsed(this.db, profileId, closedAt)
          }
        } catch {
          // ignore
        }
        this.setStatus(profileId, 'closed', closedAt)
      }

      ownedTab.on('close', cleanup)
      cdpBrowser.on('disconnected', cleanup)

      return { ok: true }
    } catch (err) {
      this.setStatus(profileId, 'error')
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: `Failed to attach to running Chrome: ${msg}`
      }
    }
  }
}
