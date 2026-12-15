export interface AppInfo {
  appVersion: string
  electronVersion: string
  platform: NodeJS.Platform
  dbPath: string
  dataDir: string
}

export interface BrowserAgentApi {
  getAppInfo: () => Promise<AppInfo>
}

export type CostMode = 'economy' | 'balanced' | 'best'

export type NavScreen = 'new-task' | 'profiles' | 'history' | 'settings'
