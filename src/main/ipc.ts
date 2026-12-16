import type Database from 'better-sqlite3'
import { app, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { ActionResult, AppInfo, Profile, ProfileMutationResult } from '../shared/types'
import type { BrowserManager } from './browserManager'
import type { BrowserTools } from './browserTools'
import type { AppPaths } from './paths'
import { createProfile, updateProfile } from './profiles'

/**
 * Registers typed IPC handlers for the main process.
 */
export function registerIpcHandlers(
  db: Database.Database,
  paths: AppPaths,
  browserManager: BrowserManager,
  browserTools: BrowserTools
): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, (): AppInfo => {
    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      dbPath: paths.dbPath,
      dataDir: paths.dataDir
    }
  })

  ipcMain.handle(IPC_CHANNELS.PROFILES_LIST, (): Profile[] => {
    return browserManager.listProfiles()
  })

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_CREATE,
    (_event, name: unknown, accountLabel?: unknown): ProfileMutationResult => {
      return createProfile(db, paths.profilesDir, name, accountLabel)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_UPDATE,
    (_event, id: unknown, name: unknown, accountLabel?: unknown): ProfileMutationResult => {
      if (typeof id === 'string') {
        const status = browserManager.getStatus(id)
        if (status === 'opening' || status === 'closing') {
          return {
            ok: false,
            error: 'Cannot rename a profile while it is opening or closing.'
          }
        }
      }
      const result = updateProfile(db, id, name, accountLabel)
      if (!result.ok) return result
      return {
        ok: true,
        profile: {
          ...result.profile,
          status: browserManager.getStatus(result.profile.id)
        }
      }
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROFILES_DELETE, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.deleteProfile(id)
  })

  ipcMain.handle(IPC_CHANNELS.PROFILES_OPEN, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.openProfile(id)
  })

  ipcMain.handle(IPC_CHANNELS.PROFILES_CLOSE, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.closeProfile(id)
  })

  // Browser tools
  ipcMain.handle(IPC_CHANNELS.BROWSER_SNAPSHOT, (_event, profileId: string) => {
    return browserTools.snapshot(profileId)
  })

  ipcMain.handle(IPC_CHANNELS.BROWSER_GOTO, (_event, profileId: string, url: string) => {
    return browserTools.goto(profileId, url)
  })

  ipcMain.handle(IPC_CHANNELS.BROWSER_CLICK, (_event, profileId: string, ref: string) => {
    return browserTools.click(profileId, ref)
  })

  ipcMain.handle(
    IPC_CHANNELS.BROWSER_TYPE,
    (_event, profileId: string, ref: string, text: string, submit?: boolean) => {
      return browserTools.type(profileId, ref, text, submit)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.BROWSER_SELECT,
    (_event, profileId: string, ref: string, value: string) => {
      return browserTools.select(profileId, ref, value)
    }
  )

  ipcMain.handle(IPC_CHANNELS.BROWSER_PRESS_KEY, (_event, profileId: string, key: string) => {
    return browserTools.pressKey(profileId, key)
  })

  ipcMain.handle(
    IPC_CHANNELS.BROWSER_SCROLL,
    (_event, profileId: string, direction: 'up' | 'down', amount?: 'page' | 'half') => {
      return browserTools.scroll(profileId, direction, amount)
    }
  )

  ipcMain.handle(IPC_CHANNELS.BROWSER_WAIT, (_event, profileId: string, seconds: number) => {
    return browserTools.wait(profileId, seconds)
  })

  ipcMain.handle(
    IPC_CHANNELS.BROWSER_EXTRACT_TEXT,
    (_event, profileId: string, maxChars?: number) => {
      return browserTools.extractText(profileId, maxChars)
    }
  )

  ipcMain.handle(IPC_CHANNELS.BROWSER_SCREENSHOT, (_event, profileId: string) => {
    return browserTools.screenshot(profileId)
  })
}
