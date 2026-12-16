import type Database from 'better-sqlite3'
import { BrowserWindow } from 'electron'
import { existsSync, mkdirSync } from 'fs'
import { resolve } from 'path'
import { chromium, type BrowserContext, type Page } from 'playwright-core'
import { IPC_CHANNELS } from '../shared/ipc'
import type { ActionResult, Profile, ProfileStatus, ProfileStatusEvent } from '../shared/types'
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
}

function formatLaunchError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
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
  private readonly statuses = new Map<string, ProfileStatus>()
  private readonly onNavigateCallbacks = new Set<(profileId: string) => void>()

  constructor(
    private readonly db: Database.Database,
    private readonly paths: AppPaths
  ) {}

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

  async openProfile(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }

    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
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

    const downloadsPath = resolve(this.paths.downloadsDir, row.id)
    mkdirSync(downloadsPath, { recursive: true })

    this.setStatus(profileId, 'opening')

    try {
      const context = await chromium.launchPersistentContext(profileFolder, {
        channel: 'chrome',
        headless: false,
        viewport: null,
        acceptDownloads: true,
        downloadsPath,
        args: ['--no-first-run', '--no-default-browser-check']
      })

      const initialPage = context.pages()[0] ?? (await context.newPage())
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
      return { ok: false, error: formatLaunchError(err) }
    }
  }

  async closeProfile(profileId: string): Promise<ActionResult> {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Profile ID is required.' }
    }

    const row = getProfileRow(this.db, profileId)
    if (!row) {
      return { ok: false, error: 'Profile not found.' }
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

    const status = this.getStatus(profileId)
    if (status === 'opening' || status === 'closing') {
      return { ok: false, error: 'Cannot delete a profile while it is opening or closing.' }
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
        await entry.context.close()
      })
    )
    this.openContexts.clear()
  }
}
