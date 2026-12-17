export interface AppInfo {
  appVersion: string
  electronVersion: string
  platform: NodeJS.Platform
  dbPath: string
  dataDir: string
}

export interface SetupStatus {
  needsWizard: boolean
  chromeInstalled: boolean
  chromePath: string | null
}

export type ProfileStatus = 'closed' | 'opening' | 'open' | 'closing' | 'manual_login' | 'error'

export type ProfileSourceType = 'app' | 'chrome' | 'clone'

export interface ChromeDiscoveredProfile {
  folder: string
  name: string
  userName: string | null
  avatarColor: string | null
  alreadyAdded: boolean
}

export type DiscoverChromeProfilesResult =
  | { ok: true; userDataDir: string; profiles: ChromeDiscoveredProfile[] }
  | { ok: false; error: string }

export type ManualLoginStartResult =
  | { ok: true; closedAgentBrowserFirst?: boolean; message: string }
  | { ok: false; error: string }

export interface AttachStatus {
  cdpReachable: boolean
  port: number
  chromeRunning: boolean
  portInUseByOther: boolean
}

export interface CloneProgressEvent {
  phase: string
  copiedFiles: number
  copiedBytes: number
  skippedFiles: number
}

export type CloneProfileResult =
  | {
      ok: true
      profile: Profile
      copiedFiles: number
      skippedFiles: number
      copiedBytes: number
    }
  | { ok: false; error: string; criticalLocked?: boolean }

export type AttachActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string }

export interface Profile {
  id: string
  name: string
  accountLabel: string | null
  allowedDomains: string[]
  sourceType: ProfileSourceType
  chromeProfileDir: string | null
  clonedAt: string | null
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
  href?: string
  placeholder?: string
  value?: string
  checked?: boolean
  disabled?: boolean
  isSubmit?: boolean
  focused?: boolean
  inViewport: boolean
}

export interface PageSnapshot {
  url: string
  title: string
  headings: string[]
  elements: SnapshotElement[]
  textSummary: string
  snapshotChars: number
  hiddenElementsCount?: number
  authSignal?: {
    signedOut: boolean
    reason?: string
  }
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

export type ExtractTableResult =
  | (ToolSuccessBase & {
      filename: string
      filePath: string
      rowCount: number
      columnCount: number
      headers: string[]
      previewRows: string[][]
    })
  | ToolFailure

export type ScreenshotResult =
  | (ToolSuccessBase & { filePath: string; previewDataUrl: string })
  | ToolFailure

export interface AppSettings {
  providerBaseUrl: string
  modelName: string
  strongerModelName: string
  maxSteps: number
  maxMinutes: number
  costCapUsd: number
  inputPricePer1M: number
  outputPricePer1M: number
  approveSubmit: boolean
  approveDelete: boolean
  approvePayment: boolean
  approveUpload: boolean
  enableNotifications: boolean
  developerMode: boolean
  hasApiKey: boolean
  apiKeyLast4: string | null
}

export interface SettingsUpdateInput {
  providerBaseUrl: string
  modelName: string
  strongerModelName?: string
  maxSteps: number
  maxMinutes: number
  costCapUsd: number
  inputPricePer1M: number
  outputPricePer1M: number
  approveSubmit?: boolean
  approveDelete?: boolean
  approvePayment?: boolean
  approveUpload?: boolean
  enableNotifications?: boolean
  developerMode?: boolean
}

export type SettingsMutationResult =
  | { ok: true; settings: AppSettings }
  | { ok: false; error: string }

export type TestConnectionResult =
  | { ok: true; modelFound: boolean | null; message: string }
  | { ok: false; error: string }

export type TaskStatus =
  | 'running'
  | 'waiting_approval'
  | 'needs_user'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped'

export type ApprovalCategory = 'submit' | 'delete' | 'payment' | 'upload' | 'domain'
export type ApprovalDecision = 'approve_once' | 'approve_task' | 'reject'

export interface ApprovalRequest {
  category: ApprovalCategory
  categoryLabel: string
  summary: string
  elementName: string
  url: string
  toolName: string
  screenshotPreviewDataUrl?: string
}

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
  promptTokens: number | null
  completionTokens: number | null
  hadAttachments: boolean
  createdAt: string
  finishedAt: string | null
}

export type TaskWithSteps = TaskRecord & { steps: TaskStepRecord[] }

export interface UsageSummary {
  tasksToday: number
  tasksMonth: number
  completedTotal: number
  failedTotal: number
  costTodayUsd: number
  costMonthUsd: number
}

export interface DownloadRecord {
  id: string
  profileId: string
  taskId: string | null
  filename: string
  path: string
  sourceUrl: string | null
  sizeBytes: number
  createdAt: string
}

export interface PickedAttachment {
  token: string
  name: string
  size: number
}

export interface ActiveTaskState {
  taskId: string
  profileId: string
  profileName: string
  goal: string
  status: TaskStatus
  steps: Array<{
    stepIndex: number
    tool: string
    detail: string
    say?: string
    ok: boolean
    durationMs: number
    tokens?: number
  }>
  promptTokens: number
  completionTokens: number
  costUsd: number
  costEstimated: boolean
  currentUrl?: string
  currentTitle?: string
  latestScreenshotUrl?: string
  progressText?: string
  progressStartedAt?: number
  canContinue?: boolean
  pendingApproval?: ApprovalRequest
  pendingQuestion?: string
  pendingOptions?: string[]
  result?: string
  durationMs?: number
}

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
      say?: string
      ok: boolean
      durationMs: number
      promptTokens: number
      completionTokens: number
      stepPromptTokens?: number
      stepCompletionTokens?: number
      costUsd: number
      costEstimated: boolean
      url?: string
      title?: string
      screenshotPreviewDataUrl?: string
      createdAt: string
    }
  | {
      type: 'waiting_approval'
      taskId: string
      approval: ApprovalRequest
    }
  | {
      type: 'needs_user'
      taskId: string
      question: string
      options?: string[]
    }
  | {
      type: 'progress'
      taskId: string
      text: string
      startedAt: number
    }
  | {
      type: 'paused'
      taskId: string
    }
  | {
      type: 'resumed'
      taskId: string
    }
  | {
      type: 'decision'
      taskId: string
      decision: string
      detail: string
    }
  | {
      type: 'finished'
      taskId: string
      status: 'completed' | 'failed' | 'stopped'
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
  getSetupStatus: () => Promise<SetupStatus>
  completeSetup: () => Promise<ActionResult>
  profiles: {
    list: () => Promise<Profile[]>
    create: (name: string, accountLabel?: string) => Promise<ProfileMutationResult>
    update: (id: string, name: string, accountLabel?: string) => Promise<ProfileMutationResult>
    setAllowlist: (id: string, domains: string[]) => Promise<ProfileMutationResult>
    delete: (id: string) => Promise<ActionResult>
    open: (id: string, initialUrl?: string) => Promise<ActionResult>
    close: (id: string) => Promise<ActionResult>
    focus: (id: string) => Promise<ActionResult>
    checkLogin: (id: string) => Promise<ActionResult>
    startManualLogin: (id: string, loginUrl?: string) => Promise<ManualLoginStartResult>
    finishManualLogin: (id: string) => Promise<ActionResult>
    discoverChrome: () => Promise<DiscoverChromeProfilesResult>
    addChrome: (chromeProfileDir: string, displayName?: string) => Promise<ProfileMutationResult>
    cloneChrome: (chromeProfileDir: string, displayName?: string) => Promise<CloneProfileResult>
    refreshClone: (id: string) => Promise<CloneProfileResult>
    onCloneProgress: (callback: (event: CloneProgressEvent) => void) => () => void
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
    extractTable: (profileId: string, ref?: string, maxRows?: number) => Promise<ExtractTableResult>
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
    runTask: (
      profileId: string,
      goal: string,
      attachmentTokens?: string[],
      costMode?: CostMode
    ) => Promise<RunTaskResult>
    retryTask: (taskId: string) => Promise<RunTaskResult>
    continueTask: (taskId: string, followUp: string) => Promise<RunTaskResult>
    steerTask: (taskId: string, guidance: string) => Promise<ActionResult>
    stopTask: (taskId: string) => Promise<ActionResult>
    pauseTask: (taskId: string) => Promise<ActionResult>
    resumeTask: (taskId: string) => Promise<ActionResult>
    resolveApproval: (taskId: string, decision: ApprovalDecision) => Promise<ActionResult>
    answerUser: (taskId: string, answer?: string) => Promise<ActionResult>
    getActiveState: (taskId?: string) => Promise<ActiveTaskState | null>
    onTaskEvent: (callback: (event: TaskEvent) => void) => () => void
  }
  tasks: {
    list: () => Promise<TaskRecord[]>
    get: (taskId: string) => Promise<TaskWithSteps | null>
    usageSummary: () => Promise<UsageSummary>
  }
  downloads: {
    list: (profileId?: string) => Promise<DownloadRecord[]>
    openFile: (downloadId: string) => Promise<ActionResult>
    openFolder: (downloadId: string) => Promise<ActionResult>
  }
  files: {
    pickAttachments: () => Promise<PickedAttachment[]>
  }
  attach: {
    getStatus: () => Promise<AttachStatus>
    restartChrome: () => Promise<AttachActionResult>
    createShortcut: () => Promise<AttachActionResult>
  }
}

export type CostMode = 'economy' | 'balanced' | 'best'

export type NavScreen = 'new-task' | 'profiles' | 'history' | 'settings' | 'help'
