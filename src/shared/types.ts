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

export interface SnapshotElement {
  ref: string
  role: string
  tag: string
  type?: string
  name: string
  placeholder?: string
  value?: string
  checked?: boolean
  disabled?: boolean
  inViewport: boolean
}

export interface PageSnapshot {
  url: string
  title: string
  headings: string[]
  elements: SnapshotElement[]
  textSummary: string
  snapshotChars: number
}

export interface ToolFailure {
  ok: false
  error: string
  durationMs: number
}

export interface ToolSuccessBase {
  ok: true
  url: string
  title: string
  durationMs: number
}

export type NavigationToolResult = ToolSuccessBase | ToolFailure

export type SnapshotResult = (ToolSuccessBase & { snapshot: PageSnapshot }) | ToolFailure

export type ScrollToolResult =
  | (ToolSuccessBase & { scrollY: number; scrollHeight: number })
  | ToolFailure

export type ExtractTextResult =
  | (ToolSuccessBase & { text: string; truncated: boolean })
  | ToolFailure

export type ScreenshotResult =
  | (ToolSuccessBase & { filePath: string; previewDataUrl: string })
  | ToolFailure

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
  browser: {
    snapshot: (profileId: string) => Promise<SnapshotResult>
    goto: (profileId: string, url: string) => Promise<NavigationToolResult>
    click: (profileId: string, ref: string) => Promise<NavigationToolResult>
    type: (
      profileId: string,
      ref: string,
      text: string,
      submit?: boolean
    ) => Promise<NavigationToolResult>
    select: (profileId: string, ref: string, value: string) => Promise<NavigationToolResult>
    pressKey: (profileId: string, key: string) => Promise<NavigationToolResult>
    scroll: (
      profileId: string,
      direction: 'up' | 'down',
      amount?: 'page' | 'half'
    ) => Promise<ScrollToolResult>
    wait: (profileId: string, seconds: number) => Promise<NavigationToolResult>
    extractText: (profileId: string, maxChars?: number) => Promise<ExtractTextResult>
    screenshot: (profileId: string) => Promise<ScreenshotResult>
  }
}

export type CostMode = 'economy' | 'balanced' | 'best'

export type NavScreen = 'new-task' | 'profiles' | 'history' | 'settings'
