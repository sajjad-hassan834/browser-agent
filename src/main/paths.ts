import { app } from 'electron'
import { mkdirSync } from 'fs'
import { join } from 'path'

export interface AppPaths {
  dataDir: string
  dbPath: string
  profilesDir: string
  downloadsDir: string
  screenshotsDir: string
  logsDir: string
}

/**
 * Ensures the application data directory and required subdirectories exist under userData.
 */
export function ensureAppPaths(): AppPaths {
  const dataDir = app.getPath('userData')
  const profilesDir = join(dataDir, 'profiles')
  const downloadsDir = join(dataDir, 'downloads')
  const screenshotsDir = join(dataDir, 'screenshots')
  const logsDir = join(dataDir, 'logs')

  for (const dir of [dataDir, profilesDir, downloadsDir, screenshotsDir, logsDir]) {
    mkdirSync(dir, { recursive: true })
  }

  return {
    dataDir,
    dbPath: join(dataDir, 'app.db'),
    profilesDir,
    downloadsDir,
    screenshotsDir,
    logsDir
  }
}
