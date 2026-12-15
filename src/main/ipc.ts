import { app, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { AppInfo } from '../shared/types'
import type { AppPaths } from './paths'

/**
 * Registers typed IPC handlers for the main process.
 */
export function registerIpcHandlers(paths: AppPaths): void {
  ipcMain.handle(IPC_CHANNELS.APP_GET_INFO, (): AppInfo => {
    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron,
      platform: process.platform,
      dbPath: paths.dbPath,
      dataDir: paths.dataDir
    }
  })
}
