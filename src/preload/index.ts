import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '../shared/ipc'
import type { BrowserAgentApi } from '../shared/types'

const api: BrowserAgentApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
}
