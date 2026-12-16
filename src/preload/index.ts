import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { BrowserAgentApi, ProfileStatusEvent } from '../shared/types'

const api: BrowserAgentApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO),
  profiles: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_LIST),
    create: (name: string, accountLabel?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CREATE, name, accountLabel),
    update: (id: string, name: string, accountLabel?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.PROFILES_UPDATE, id, name, accountLabel),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_DELETE, id),
    open: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_OPEN, id),
    close: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.PROFILES_CLOSE, id),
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
    screenshot: (profileId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.BROWSER_SCREENSHOT, profileId)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
}
