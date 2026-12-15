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
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
}
