import type Database from 'better-sqlite3'
import { app, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { ActionResult, AppInfo, Profile, ProfileMutationResult } from '../shared/types'
import type { BrowserManager } from './browserManager'
import type { AppPaths } from './paths'
import { createProfile, updateProfile } from './profiles'

/**
 * Registers typed IPC handlers for the main process.
 */
export function registerIpcHandlers(
  db: Database.Database,
  paths: AppPaths,
  browserManager: BrowserManager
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

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_DELETE,
    (_event, id: unknown): Promise<ActionResult> => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.deleteProfile(id)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_OPEN,
    (_event, id: unknown): Promise<ActionResult> => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.openProfile(id)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_CLOSE,
    (_event, id: unknown): Promise<ActionResult> => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.closeProfile(id)
    }
  )
}
