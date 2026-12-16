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

export interface AppSettings {
  providerBaseUrl: string
  modelName: string
  maxSteps: number
  maxMinutes: number
  costCapUsd: number
  inputPricePer1M: number
  outputPricePer1M: number
  hasApiKey: boolean
  apiKeyLast4: string | null
}

export interface SettingsUpdateInput {
  providerBaseUrl: string
  modelName: string
  maxSteps: number
  maxMinutes: number
  costCapUsd: number
  inputPricePer1M: number
  outputPricePer1M: number
}

export type SettingsMutationResult =
  | { ok: true; settings: AppSettings }
  | { ok: false; error: string }

export type TestConnectionResult =
  | { ok: true; modelFound: boolean | null; message: string }
  | { ok: false; error: string }

export type TaskStatus = 'running' | 'completed' | 'needs_user' | 'stopped' | 'failed'

export interface TaskStepRecord {
  id: string
  taskId: string
  stepIndex: number
  tool: string
  detail: string
  screenshotPath: string | null
  createdAt: string
}

export interface TaskRecord {
  id: string
  profileId: string | null
  profileName: string | null
  goal: string
  status: TaskStatus
  result: string | null
  costUsd: number
  createdAt: string
  finishedAt: string | null
}

export type TaskWithSteps = TaskRecord & { steps: TaskStepRecord[] }

export type TaskEvent =
  | {
      type: 'started'
      taskId: string
      profileId: string
      profileName: string
      goal: string
      createdAt: string
    }
  | {
      type: 'step'
      taskId: string
      stepIndex: number
      tool: string
      detail: string
      ok: boolean
      durationMs: number
      promptTokens: number
      completionTokens: number
      costUsd: number
      costEstimated: boolean
      screenshotPreviewDataUrl?: string
      createdAt: string
    }
  | {
      type: 'finished'
      taskId: string
      status: Exclude<TaskStatus, 'running'>
      result: string
      costUsd: number
      costEstimated: boolean
      promptTokens: number
      completionTokens: number
      durationMs: number
      finishedAt: string
    }

export type RunTaskResult = { ok: true; taskId: string } | { ok: false; error: string }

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
  settings: {
    get: () => Promise<AppSettings>
    update: (input: SettingsUpdateInput) => Promise<SettingsMutationResult>
    setApiKey: (apiKey: string) => Promise<SettingsMutationResult>
    clearApiKey: () => Promise<SettingsMutationResult>
    testConnection: () => Promise<TestConnectionResult>
  }
  agent: {
    runTask: (profileId: string, goal: string) => Promise<RunTaskResult>
    stopTask: (taskId: string) => Promise<ActionResult>
    onTaskEvent: (callback: (event: TaskEvent) => void) => () => void
  }
  tasks: {
    list: () => Promise<TaskRecord[]>
    get: (taskId: string) => Promise<TaskWithSteps | null>
  }
}

export type CostMode = 'economy' | 'balanced' | 'best'

export type NavScreen = 'new-task' | 'profiles' | 'history' | 'settings'
