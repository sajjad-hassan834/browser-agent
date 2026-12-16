import { app, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { ensureAppPaths } from './paths'
import { initDatabase, closeDatabase } from './db'
import { BrowserManager } from './browserManager'
import { BrowserTools } from './browserTools'
import { AgentLoop } from './agentLoop'
import { registerIpcHandlers } from './ipc'

let browserManager: BrowserManager | null = null
let isQuitting = false

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: 'Browser Agent',
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.browseragent.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  const paths = ensureAppPaths()
  const db = initDatabase(paths.dbPath)
  browserManager = new BrowserManager(db, paths)
  const browserTools = new BrowserTools(db, browserManager, paths)
  const agentLoop = new AgentLoop(db, browserManager, browserTools)
  registerIpcHandlers(db, paths, browserManager, browserTools, agentLoop)

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (isQuitting || !browserManager?.hasOpenProfiles()) {
    return
  }
  event.preventDefault()
  isQuitting = true
  browserManager
    .closeAll()
    .catch((err) => {
      console.error('[browser] Error closing profiles on quit:', err)
    })
    .finally(() => {
      app.quit()
    })
})

app.on('will-quit', () => {
  closeDatabase()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
