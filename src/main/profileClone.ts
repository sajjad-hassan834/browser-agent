import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync,
  writeSync
} from 'fs'
import { basename, relative, resolve } from 'path'
import { IPC_CHANNELS } from '../shared/ipc'
import type { CloneProfileResult, CloneProgressEvent } from '../shared/types'
import {
  discoverChromeProfiles,
  getProfileRow,
  resolveProfileFolder,
  toProfile
} from './profiles'

const EXCLUDED_DIRS = new Set([
  'cache',
  'code cache',
  'gpucache',
  'dawncache',
  'grshadercache',
  'shadercache',
  'cachestorage',
  'crashpad',
  'browsermetrics',
  'optimizationguidepredictionmodels',
  'componentupdate',
  'pnacl',
  'widevinecdm'
])

const EXCLUDED_FILES = new Set([
  'singletonlock',
  'singletoncookie',
  'singletonsocket',
  'lockfile',
  'lock'
])

function isExcludedEntry(name: string, isDir: boolean): boolean {
  const lower = name.toLowerCase()
  if (isDir) return EXCLUDED_DIRS.has(lower)
  if (EXCLUDED_FILES.has(lower)) return true
  if (lower.endsWith('.tmp')) return true
  if (lower.startsWith('browsermetrics') && lower.endsWith('.pma')) return true
  return false
}

function isCriticalRelativePath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').toLowerCase()
  return norm === 'local state' || norm === 'preferences'
}

function emitProgress(event: CloneProgressEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.PROFILES_CLONE_PROGRESS, event)
    }
  }
}

function estimateCloneBytes(sourceProfileDir: string, localStatePath: string): number {
  let total = existsSync(localStatePath) ? statSync(localStatePath).size : 0
  const stack = [sourceProfileDir]
  while (stack.length > 0) {
    const dir = stack.pop()!
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (isExcludedEntry(entry.name, entry.isDirectory())) continue
      const full = resolve(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile()) {
        try {
          total += statSync(full).size
        } catch {
          // ignore unreadable stat
        }
      }
    }
  }
  return total
}

function copyFileSharedRead(srcPath: string, destPath: string): number {
  const buf = Buffer.allocUnsafe(65536)
  const inFd = openSync(srcPath, 'r')
  let totalWritten = 0
  try {
    const outFd = openSync(destPath, 'w', 0o600)
    try {
      while (true) {
        const bytesRead = readSync(inFd, buf, 0, buf.length, null)
        if (bytesRead <= 0) break
        let offset = 0
        while (offset < bytesRead) {
          offset += writeSync(outFd, buf, offset, bytesRead - offset)
        }
        totalWritten += bytesRead
      }
    } finally {
      closeSync(outFd)
    }
  } finally {
    closeSync(inFd)
  }
  return totalWritten
}

function copyWithFallback(srcPath: string, destPath: string): number {
  try {
    return copyFileSharedRead(srcPath, destPath)
  } catch {
    copyFileSync(srcPath, destPath)
    return statSync(destPath).size
  }
}

function runCloneCopy(
  userDataDir: string,
  chromeProfileDir: string,
  targetCloneDir: string,
  profilesDir: string
):
  | { ok: true; copiedFiles: number; skippedFiles: number; copiedBytes: number }
  | { ok: false; error: string; criticalLocked?: boolean } {
  const sourceProfileDir = resolve(userDataDir, chromeProfileDir)
  const localStatePath = resolve(userDataDir, 'Local State')

  if (!existsSync(sourceProfileDir) || !existsSync(localStatePath)) {
    return {
      ok: false,
      error: `Source Chrome profile "${chromeProfileDir}" or Local State was not found.`
    }
  }

  // Disk-space check before copy
  const estimatedBytes = estimateCloneBytes(sourceProfileDir, localStatePath)
  try {
    const stats = statfsSync(profilesDir)
    const freeBytes = Number(stats.bavail) * Number(stats.bsize)
    const requiredBytes = estimatedBytes + 50 * 1024 * 1024
    if (freeBytes < requiredBytes) {
      const needMb = Math.ceil(requiredBytes / (1024 * 1024))
      const freeMb = Math.floor(freeBytes / (1024 * 1024))
      return {
        ok: false,
        error: `Not enough free disk space to clone this profile (need ~${needMb} MB, only ${freeMb} MB free).`
      }
    }
  } catch {
    // statfsSync best-effort
  }

  const targetDefaultDir = resolve(targetCloneDir, 'Default')
  mkdirSync(targetDefaultDir, { recursive: true, mode: 0o700 })

  let copiedFiles = 0
  let skippedFiles = 0
  let copiedBytes = 0
  let lastEmitMs = 0

  emitProgress({ phase: 'Copying Local State…', copiedFiles: 0, copiedBytes: 0, skippedFiles: 0 })

  // 1. Copy Local State (critical)
  try {
    copiedBytes += copyWithFallback(localStatePath, resolve(targetCloneDir, 'Local State'))
    copiedFiles += 1
  } catch {
    return {
      ok: false,
      criticalLocked: true,
      error:
        'Could not read "Local State" while Chrome was writing to it. Wait a moment and retry cloning.'
    }
  }

  // 2. Walk and copy sourceProfileDir -> targetCloneDir/Default
  const stack: string[] = [sourceProfileDir]
  while (stack.length > 0) {
    const currentSrcDir = stack.pop()!
    const relDir = relative(sourceProfileDir, currentSrcDir)
    const currentDestDir = relDir ? resolve(targetDefaultDir, relDir) : targetDefaultDir
    mkdirSync(currentDestDir, { recursive: true, mode: 0o700 })

    let entries
    try {
      entries = readdirSync(currentSrcDir, { withFileTypes: true })
    } catch {
      skippedFiles += 1
      continue
    }

    for (const entry of entries) {
      if (isExcludedEntry(entry.name, entry.isDirectory())) continue
      const srcFile = resolve(currentSrcDir, entry.name)
      const destFile = resolve(currentDestDir, entry.name)

      if (entry.isDirectory()) {
        stack.push(srcFile)
        continue
      }
      if (!entry.isFile()) continue

      const relFile = relative(sourceProfileDir, srcFile)
      const critical = isCriticalRelativePath(relFile)
      try {
        copiedBytes += critical
          ? copyWithFallback(srcFile, destFile)
          : copyFileSharedRead(srcFile, destFile)
        copiedFiles += 1
      } catch {
        if (critical) {
          return {
            ok: false,
            criticalLocked: true,
            error: `Could not read "${basename(srcFile)}" while Chrome was writing to it. Wait a moment and retry cloning.`
          }
        }
        skippedFiles += 1
      }

      const now = Date.now()
      if (now - lastEmitMs >= 150) {
        lastEmitMs = now
        emitProgress({
          phase: 'Copying profile data…',
          copiedFiles,
          copiedBytes,
          skippedFiles
        })
      }
    }
  }

  // Clean Chrome-sync / profile-level Google account metadata from cloned Preferences
  const clonedPrefsPath = resolve(targetDefaultDir, 'Preferences')
  if (existsSync(clonedPrefsPath)) {
    try {
      const prefs = JSON.parse(readFileSync(clonedPrefsPath, 'utf8')) as Record<string, unknown>
      delete prefs.account_info
      delete prefs.signin
      delete prefs.sync
      if (prefs.google && typeof prefs.google === 'object') {
        delete (prefs.google as Record<string, unknown>).services
      }
      writeFileSync(clonedPrefsPath, JSON.stringify(prefs), { mode: 0o600 })
    } catch {
      // keep copied Preferences as-is if non-JSON
    }
  }

  emitProgress({
    phase: 'Clone complete',
    copiedFiles,
    copiedBytes,
    skippedFiles
  })

  return { ok: true, copiedFiles, skippedFiles, copiedBytes }
}

export function cloneChromeProfile(
  db: Database.Database,
  profilesDir: string,
  chromeInstalled: boolean,
  rawChromeProfileDir: unknown,
  rawDisplayName?: unknown
): CloneProfileResult {
  if (typeof rawChromeProfileDir !== 'string' || !rawChromeProfileDir.trim()) {
    return { ok: false, error: 'Select a Chrome profile to clone.' }
  }
  const chromeProfileDir = rawChromeProfileDir.trim()

  const discovered = discoverChromeProfiles(db, chromeInstalled)
  if (!discovered.ok) return discovered

  const match = discovered.profiles.find((p) => p.folder === chromeProfileDir)
  if (!match) {
    return {
      ok: false,
      error: `Chrome profile folder "${chromeProfileDir}" was not found.`
    }
  }

  const defaultName = `${match.name} (Agent)`.slice(0, 60)
  const name =
    typeof rawDisplayName === 'string' && rawDisplayName.trim()
      ? rawDisplayName.trim().slice(0, 60)
      : defaultName

  const dup = db.prepare('SELECT id FROM profiles WHERE LOWER(name) = LOWER(?)').get(name) as
    | { id: string }
    | undefined
  if (dup) {
    return { ok: false, error: `A profile named "${name}" already exists. Choose another name.` }
  }

  const id = randomUUID()
  const cloneDir = resolveProfileFolder(profilesDir, id)
  if (!cloneDir) {
    return { ok: false, error: 'Invalid clone folder path.' }
  }

  const copyRes = runCloneCopy(discovered.userDataDir, chromeProfileDir, cloneDir, profilesDir)
  if (!copyRes.ok) {
    try {
      rmSync(cloneDir, { recursive: true, force: true })
    } catch {
      // ignore rollback failure
    }
    return copyRes
  }

  const now = new Date().toISOString()
  try {
    db.prepare(
      "INSERT INTO profiles (id, name, account_label, folder_name, created_at, last_used_at, allowed_domains, source_type, chrome_user_data_dir, chrome_profile_dir, cloned_at) VALUES (?, ?, ?, ?, ?, NULL, '[]', 'clone', ?, ?, ?)"
    ).run(
      id,
      name,
      match.userName,
      id,
      now,
      discovered.userDataDir,
      chromeProfileDir,
      now
    )
  } catch (err) {
    try {
      rmSync(cloneDir, { recursive: true, force: true })
    } catch {
      // ignore rollback
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save cloned profile.'
    }
  }

  return {
    ok: true,
    profile: {
      id,
      name,
      accountLabel: match.userName,
      allowedDomains: [],
      sourceType: 'clone',
      chromeProfileDir,
      clonedAt: now,
      status: 'closed',
      createdAt: now,
      lastUsedAt: null
    },
    copiedFiles: copyRes.copiedFiles,
    skippedFiles: copyRes.skippedFiles,
    copiedBytes: copyRes.copiedBytes
  }
}

export function refreshClonedProfile(
  db: Database.Database,
  profilesDir: string,
  profileId: unknown,
  isProfileClosed: boolean
): CloneProfileResult {
  if (typeof profileId !== 'string' || !profileId) {
    return { ok: false, error: 'Profile ID is required.' }
  }
  const row = getProfileRow(db, profileId)
  if (!row || row.source_type !== 'clone') {
    return { ok: false, error: 'Cloned profile not found.' }
  }
  if (!isProfileClosed) {
    return { ok: false, error: 'Close this agent profile before refreshing its clone.' }
  }
  if (!row.chrome_user_data_dir || !row.chrome_profile_dir) {
    return { ok: false, error: 'Source Chrome profile reference is missing.' }
  }

  const cloneDir = resolveProfileFolder(profilesDir, row.folder_name)
  const stagingDir = resolveProfileFolder(profilesDir, `.tmp-refresh-${row.id}`)
  if (!cloneDir || !stagingDir) {
    return { ok: false, error: 'Invalid clone folder path.' }
  }

  try {
    rmSync(stagingDir, { recursive: true, force: true })
  } catch {
    // ignore
  }

  const copyRes = runCloneCopy(
    row.chrome_user_data_dir,
    row.chrome_profile_dir,
    stagingDir,
    profilesDir
  )
  if (!copyRes.ok) {
    try {
      rmSync(stagingDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
    return copyRes
  }

  try {
    rmSync(cloneDir, { recursive: true, force: true })
    renameSync(stagingDir, cloneDir)
  } catch (err) {
    try {
      rmSync(stagingDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
    return {
      ok: false,
      error: err instanceof Error ? `Failed to swap refreshed clone: ${err.message}` : 'Failed to swap refreshed clone.'
    }
  }

  const now = new Date().toISOString()
  db.prepare('UPDATE profiles SET cloned_at = ? WHERE id = ?').run(now, row.id)

  return {
    ok: true,
    profile: toProfile({ ...row, cloned_at: now }, 'closed'),
    copiedFiles: copyRes.copiedFiles,
    skippedFiles: copyRes.skippedFiles,
    copiedBytes: copyRes.copiedBytes
  }
}
