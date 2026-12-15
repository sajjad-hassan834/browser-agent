export interface AppInfo {
  appVersion: string
  electronVersion: string
  platform: NodeJS.Platform
  dbPath: string
  dataDir: string
}

export type ProfileStatus = 'closed' | 'opening' | 'open' | 'closing' | 'error'

export interface Profile {
  id: string
  name: string
  accountLabel: string | null
  status: ProfileStatus
  createdAt: string
  lastUsedAt: string | null
}

export interface ProfileStatusEvent {
  profileId: string
  status: ProfileStatus
  lastUsedAt?: string | null
}

export type ActionResult = { ok: true } | { ok: false; error: string }

export type ProfileMutationResult =
  | { ok: true; profile: Profile }
  | { ok: false; error: string }

export interface BrowserAgentApi {
  getAppInfo: () => Promise<AppInfo>
  profiles: {
    list: () => Promise<Profile[]>
    create: (name: string, accountLabel?: string) => Promise<ProfileMutationResult>
    update: (id: string, name: string, accountLabel?: string) => Promise<ProfileMutationResult>
    delete: (id: string) => Promise<ActionResult>
    open: (id: string) => Promise<ActionResult>
    close: (id: string) => Promise<ActionResult>
    onStatusChanged: (callback: (event: ProfileStatusEvent) => void) => () => void
  }
}

export type CostMode = 'economy' | 'balanced' | 'best'

export type NavScreen = 'new-task' | 'profiles' | 'history' | 'settings'
