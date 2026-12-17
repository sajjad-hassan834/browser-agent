import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type {
  ApprovalDecision,
  BrowserAgentApi,
  CloneProgressEvent,
  ProfileStatusEvent,
  SettingsUpdateInput,
  TaskEvent
} from '../shared/types'

const api: BrowserAgentApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
  getSetupStatus: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_SETUP_STATUS),
  completeSetup: () => ipcRenderer.invoke(IPC_CHANNELS.APP_COMPLETE_SETUP),
  profiles: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_LIST),
    create: (name: string, accountLabel?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CREATE, name, accountLabel),
    update: (id: string, name: string, accountLabel?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_UPDATE, id, name, accountLabel),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_DELETE, id),
    open: (id: string, initialUrl?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_OPEN, id, initialUrl),
    close: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CLOSE, id),
    focus: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_FOCUS, id),
    checkLogin: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CHECK_LOGIN, id),
    startManualLogin: (id: string, loginUrl?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_START_MANUAL_LOGIN, id, loginUrl),
    finishManualLogin: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_FINISH_MANUAL_LOGIN, id),
    discoverChrome: () => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_DISCOVER_CHROME),
    addChrome: (chromeProfileDir: string, displayName?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_ADD_CHROME, chromeProfileDir, displayName),
    cloneChrome: (chromeProfileDir: string, displayName?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CLONE_CHROME, chromeProfileDir, displayName),
    refreshClone: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_REFRESH_CLONE, id),
    onCloneProgress: (callback: (event: CloneProgressEvent) => void) => {
      const listener = (_ipcEvent: IpcRendererEvent, payload: CloneProgressEvent): void => {
        callback(payload)
      }
      ipcRenderer.on(IPC_CHANNELS.PROFILES_CLONE_PROGRESS, listener)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.PROFILES_CLONE_PROGRESS, listener)
      }
    },
    setAllowlist: (id: string, domains: string[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_SET_ALLOWLIST, id, domains),
    onStatusChanged: (callback: (event: ProfileStatusEvent) => void) => {
      const listener = (_ipcEvent: IpcRendererEvent, payload: ProfileStatusEvent): void => {
        callback(payload)
      }
      ipcRenderer.on(IPC_CHANNELS.PROFILES_STATUS_CHANGED, listener)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.PROFILES_STATUS_CHANGED, listener)
      }
    }
  },
  browser: {
    snapshot: (profileId: string) => ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SNAPSHOT, profileId),
    goto: (profileId: string, url: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_GOTO, profileId, url),
    click: (profileId: string, ref: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_CLICK, profileId, ref),
    type: (profileId: string, ref: string, text: string, submit?: boolean) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_TYPE, profileId, ref, text, submit),
    select: (profileId: string, ref: string, value: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SELECT, profileId, ref, value),
    pressKey: (profileId: string, key: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_PRESS_KEY, profileId, key),
    scroll: (profileId: string, direction: 'up' | 'down', amount?: 'page' | 'half') =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SCROLL, profileId, direction, amount),
    wait: (profileId: string, seconds: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_WAIT, profileId, seconds),
    extractText: (profileId: string, maxChars?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_EXTRACT_TEXT, profileId, maxChars),
    extractTable: (profileId: string, ref?: string, maxRows?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_EXTRACT_TABLE, profileId, ref, maxRows),
    screenshot: (profileId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SCREENSHOT, profileId)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (input: SettingsUpdateInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, input),
    setApiKey: (apiKey: string) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SET_API_KEY, apiKey),
    clearApiKey: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY),
    testConnection: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_TEST_CONNECTION)
  },
  agent: {
    runTask: (
      profileId: string,
      goal: string,
      attachmentTokens?: string[],
      costMode?: import('../shared/types').CostMode
    ) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_RUN_TASK, profileId, goal, attachmentTokens, costMode),
    retryTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_RETRY_TASK, taskId),
    continueTask: (taskId: string, followUp: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AGENT_CONTINUE_TASK, taskId, followUp),
    steerTask: (taskId: string, guidance: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AGENT_STEER_TASK, taskId, guidance),
    stopTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_STOP_TASK, taskId),
    pauseTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_PAUSE_TASK, taskId),
    resumeTask: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.AGENT_RESUME_TASK, taskId),
    resolveApproval: (taskId: string, decision: ApprovalDecision) =>
      ipcRenderer.invoke(IPC_CHANNELS.AGENT_RESOLVE_APPROVAL, taskId, decision),
    answerUser: (taskId: string, answer?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AGENT_ANSWER_USER, taskId, answer),
    getActiveState: (taskId?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AGENT_GET_ACTIVE_STATE, taskId),
    onTaskEvent: (callback: (event: TaskEvent) => void) => {
      const listener = (_ipcEvent: IpcRendererEvent, payload: TaskEvent): void => {
        callback(payload)
      }
      ipcRenderer.on(IPC_CHANNELS.AGENT_TASK_EVENT, listener)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.AGENT_TASK_EVENT, listener)
      }
    }
  },
  tasks: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_LIST),
    get: (taskId: string) => ipcRenderer.invoke(IPC_CHANNELS.TASKS_GET, taskId),
    usageSummary: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS_USAGE_SUMMARY)
  },
  downloads: {
    list: (profileId?: string) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_LIST, profileId),
    openFile: (downloadId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_OPEN_FILE, downloadId),
    openFolder: (downloadId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_OPEN_FOLDER, downloadId)
  },
  files: {
    pickAttachments: () => ipcRenderer.invoke(IPC_CHANNELS.FILES_PICK_ATTACHMENTS)
  },
  attach: {
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.ATTACH_GET_STATUS),
    restartChrome: () => ipcRenderer.invoke(IPC_CHANNELS.ATTACH_RESTART_CHROME),
    createShortcut: () => ipcRenderer.invoke(IPC_CHANNELS.ATTACH_CREATE_SHORTCUT)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
}
