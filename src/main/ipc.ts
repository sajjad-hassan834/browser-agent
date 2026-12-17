import type Database from 'better-sqlite3'
import { app, BrowserWindow, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type {
  ActionResult,
  ActiveTaskState,
  AppInfo,
  AppSettings,
  DownloadRecord,
  PickedAttachment,
  Profile,
  ProfileMutationResult,
  RunTaskResult,
  SettingsMutationResult,
  SettingsUpdateInput,
  SetupStatus,
  TaskRecord,
  TaskWithSteps,
  TestConnectionResult,
  UsageSummary
} from '../shared/types'
import type { AgentLoop } from './agentLoop'
import { detectChromeInstallation, type BrowserManager } from './browserManager'
import type { BrowserTools } from './browserTools'
import {
  listDownloads,
  openDownloadFile,
  openDownloadFolder,
  pickAttachmentsDialog
} from './downloads'
import type { AppPaths } from './paths'
import {
  addChromeProfile,
  createProfile,
  discoverChromeProfiles,
  setProfileAllowlist,
  updateProfile
} from './profiles'
import { cloneChromeProfile, refreshClonedProfile } from './profileClone'
import {
  clearApiKey,
  getSettings,
  isSetupNeeded,
  markSetupComplete,
  setApiKey,
  testModelConnection,
  updateSettings
} from './settings'
import { getTaskWithSteps, getUsageSummary, listTasks } from './tasks'

/**
 * Registers typed IPC handlers for the main process.
 */
export function registerIpcHandlers(
  db: Database.Database,
  paths: AppPaths,
  browserManager: BrowserManager,
  browserTools: BrowserTools,
  agentLoop: AgentLoop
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

  ipcMain.handle(IPC_CHANNELS.APP_GET_SETUP_STATUS, (): SetupStatus => {
    const chrome = detectChromeInstallation()
    return {
      needsWizard: isSetupNeeded(db),
      chromeInstalled: chrome.installed,
      chromePath: chrome.path
    }
  })

  ipcMain.handle(IPC_CHANNELS.APP_COMPLETE_SETUP, (): ActionResult => {
    markSetupComplete(db)
    return { ok: true }
  })

  // Profiles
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

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_OPEN,
    (_event, id: unknown, initialUrl?: unknown): Promise<ActionResult> => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.openProfile(
        id,
        typeof initialUrl === 'string' ? initialUrl : undefined
      )
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROFILES_DISCOVER_CHROME, () => {
    const chrome = detectChromeInstallation()
    return discoverChromeProfiles(db, chrome.installed)
  })

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_ADD_CHROME,
    (_event, chromeProfileDir: unknown, displayName?: unknown): ProfileMutationResult => {
      const chrome = detectChromeInstallation()
      const result = addChromeProfile(db, chrome.installed, chromeProfileDir, displayName)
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
    IPC_CHANNELS.PROFILES_CLONE_CHROME,
    (_event, chromeProfileDir: unknown, displayName?: unknown) => {
      const chrome = detectChromeInstallation()
      return cloneChromeProfile(
        db,
        paths.profilesDir,
        chrome.installed,
        chromeProfileDir,
        displayName
      )
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROFILES_REFRESH_CLONE, (_event, id: unknown) => {
    const isClosed = typeof id === 'string' && browserManager.getStatus(id) === 'closed'
    return refreshClonedProfile(db, paths.profilesDir, id, isClosed)
  })

  ipcMain.handle(IPC_CHANNELS.PROFILES_CHECK_LOGIN, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.checkProfileLogin(id)
  })

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_START_MANUAL_LOGIN,
    (_event, id: unknown, loginUrl?: unknown) => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.startManualLogin(
        id,
        typeof loginUrl === 'string' ? loginUrl : undefined
      )
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_FINISH_MANUAL_LOGIN,
    (_event, id: unknown): Promise<ActionResult> => {
      if (typeof id !== 'string') {
        return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
      }
      return browserManager.finishManualLogin(id)
    }
  )

  ipcMain.handle(IPC_CHANNELS.PROFILES_CLOSE, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.closeProfile(id)
  })

  ipcMain.handle(IPC_CHANNELS.PROFILES_FOCUS, (_event, id: unknown): Promise<ActionResult> => {
    if (typeof id !== 'string') {
      return Promise.resolve({ ok: false, error: 'Profile ID is required.' })
    }
    return browserManager.focusProfile(id)
  })

  ipcMain.handle(
    IPC_CHANNELS.PROFILES_SET_ALLOWLIST,
    (_event, id: unknown, domains: unknown): ProfileMutationResult => {
      const result = setProfileAllowlist(db, id, domains)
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

  ipcMain.handle(
    IPC_CHANNELS.BROWSER_EXTRACT_TABLE,
    (_event, profileId: string, ref?: string, maxRows?: number) => {
      return browserTools.extractTable(profileId, ref, maxRows)
    }
  )

  ipcMain.handle(IPC_CHANNELS.BROWSER_SCREENSHOT, (_event, profileId: string) => {
    return browserTools.screenshot(profileId)
  })

  // Settings
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, (): AppSettings => {
    return getSettings(db)
  })

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_UPDATE,
    (_event, input: SettingsUpdateInput): SettingsMutationResult => {
      return updateSettings(db, input)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.SETTINGS_SET_API_KEY,
    (_event, apiKey: unknown): SettingsMutationResult => {
      return setApiKey(db, apiKey)
    }
  )

  ipcMain.handle(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY, (): SettingsMutationResult => {
    return clearApiKey(db)
  })

  ipcMain.handle(IPC_CHANNELS.SETTINGS_TEST_CONNECTION, (): Promise<TestConnectionResult> => {
    return testModelConnection(db)
  })

  // Agent & Tasks
  ipcMain.handle(
    IPC_CHANNELS.AGENT_RUN_TASK,
    (
      _event,
      profileId: unknown,
      goal: unknown,
      attachmentTokens?: unknown,
      costMode?: unknown
    ): RunTaskResult => {
      return agentLoop.runTask(profileId, goal, attachmentTokens, costMode)
    }
  )

  ipcMain.handle(IPC_CHANNELS.AGENT_RETRY_TASK, (_event, taskId: unknown): RunTaskResult => {
    return agentLoop.retryTask(taskId)
  })

  ipcMain.handle(
    IPC_CHANNELS.AGENT_CONTINUE_TASK,
    (_event, taskId: unknown, followUp: unknown): RunTaskResult => {
      return agentLoop.continueTask(taskId, followUp)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.AGENT_STEER_TASK,
    (_event, taskId: unknown, guidance: unknown): ActionResult => {
      return agentLoop.steerTask(taskId, guidance)
    }
  )

  ipcMain.handle(IPC_CHANNELS.AGENT_STOP_TASK, (_event, taskId: unknown): ActionResult => {
    return agentLoop.stopTask(taskId)
  })

  ipcMain.handle(IPC_CHANNELS.AGENT_PAUSE_TASK, (_event, taskId: unknown): ActionResult => {
    return agentLoop.pauseTask(taskId)
  })

  ipcMain.handle(IPC_CHANNELS.AGENT_RESUME_TASK, (_event, taskId: unknown): ActionResult => {
    return agentLoop.resumeTask(taskId)
  })

  ipcMain.handle(
    IPC_CHANNELS.AGENT_RESOLVE_APPROVAL,
    (_event, taskId: unknown, decision: unknown): ActionResult => {
      return agentLoop.resolveApproval(taskId, decision)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.AGENT_ANSWER_USER,
    (_event, taskId: unknown, answer?: unknown): ActionResult => {
      return agentLoop.answerUser(taskId, answer)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.AGENT_GET_ACTIVE_STATE,
    (_event, taskId?: string): ActiveTaskState | null => {
      return agentLoop.getActiveState(taskId)
    }
  )

  ipcMain.handle(IPC_CHANNELS.TASKS_LIST, (): TaskRecord[] => {
    return listTasks(db)
  })

  ipcMain.handle(IPC_CHANNELS.TASKS_GET, (_event, taskId: string): TaskWithSteps | null => {
    return getTaskWithSteps(db, taskId)
  })

  ipcMain.handle(IPC_CHANNELS.TASKS_USAGE_SUMMARY, (): UsageSummary => {
    return getUsageSummary(db)
  })

  // Downloads & Attachments
  ipcMain.handle(IPC_CHANNELS.DOWNLOADS_LIST, (_event, profileId?: string): DownloadRecord[] => {
    return listDownloads(db, profileId)
  })

  ipcMain.handle(
    IPC_CHANNELS.DOWNLOADS_OPEN_FILE,
    (_event, downloadId: unknown): Promise<ActionResult> => {
      return openDownloadFile(db, paths.downloadsDir, downloadId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.DOWNLOADS_OPEN_FOLDER,
    (_event, downloadId: unknown): Promise<ActionResult> => {
      return openDownloadFolder(db, paths.downloadsDir, downloadId)
    }
  )

  ipcMain.handle(
    IPC_CHANNELS.FILES_PICK_ATTACHMENTS,
    (event): Promise<PickedAttachment[]> => {
      const win = BrowserWindow.fromWebContents(event.sender) ?? undefined
      return pickAttachmentsDialog(win)
    }
  )

  // Attach mode (CDP)
  ipcMain.handle(IPC_CHANNELS.ATTACH_GET_STATUS, () => {
    return browserManager.getAttachStatus()
  })

  ipcMain.handle(IPC_CHANNELS.ATTACH_RESTART_CHROME, () => {
    return browserManager.restartChromeInAttachMode()
  })

  ipcMain.handle(IPC_CHANNELS.ATTACH_CREATE_SHORTCUT, () => {
    return browserManager.createAgentReadyDesktopShortcut()
  })
}
