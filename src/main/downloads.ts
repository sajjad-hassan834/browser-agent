import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { dialog, shell, type BrowserWindow } from 'electron'
import { existsSync, mkdirSync, statSync } from 'fs'
import { basename, dirname, join, parse, resolve, sep } from 'path'
import type { ActionResult, DownloadRecord, PickedAttachment } from '../shared/types'

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024 // 50 MB

export interface StoredAttachment {
  name: string
  path: string
  size: number
}

interface DownloadRow {
  id: string
  profile_id: string
  task_id: string | null
  filename: string
  path: string
  source_url: string | null
  size_bytes: number
  created_at: string
}

function toDownloadRecord(row: DownloadRow): DownloadRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    taskId: row.task_id,
    filename: row.filename,
    path: row.path,
    sourceUrl: row.source_url,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at
  }
}

/**
 * Strips path separators and illegal Windows filename characters.
 */
export function sanitizeFilename(rawName: string): string {
  const base = basename(rawName || 'download')
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  return cleaned || 'download'
}

/**
 * Ensures a unique file path in `dir` by appending ` (1)`, ` (2)`, etc.
 */
export function uniqueFilePath(dir: string, filename: string): { filePath: string; finalName: string } {
  mkdirSync(dir, { recursive: true })
  const safe = sanitizeFilename(filename)
  const { name, ext } = parse(safe)
  let candidate = safe
  let full = join(dir, candidate)
  let counter = 1
  while (existsSync(full)) {
    candidate = `${name} (${counter})${ext}`
    full = join(dir, candidate)
    counter += 1
  }
  return { filePath: full, finalName: candidate }
}

export function insertDownloadRow(
  db: Database.Database,
  params: {
    id: string
    profileId: string
    taskId: string | null
    filename: string
    path: string
    sourceUrl: string | null
    sizeBytes: number
    createdAt: string
  }
): DownloadRecord {
  db.prepare(
    'INSERT INTO downloads (id, profile_id, task_id, filename, path, source_url, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    params.id,
    params.profileId,
    params.taskId,
    params.filename,
    params.path,
    params.sourceUrl,
    params.sizeBytes,
    params.createdAt
  )
  return {
    id: params.id,
    profileId: params.profileId,
    taskId: params.taskId,
    filename: params.filename,
    path: params.path,
    sourceUrl: params.sourceUrl,
    sizeBytes: params.sizeBytes,
    createdAt: params.createdAt
  }
}

export function listDownloads(db: Database.Database, profileId?: string): DownloadRecord[] {
  const rows = profileId
    ? (db
        .prepare(
          'SELECT id, profile_id, task_id, filename, path, source_url, size_bytes, created_at FROM downloads WHERE profile_id = ? ORDER BY created_at DESC'
        )
        .all(profileId) as DownloadRow[])
    : (db
        .prepare(
          'SELECT id, profile_id, task_id, filename, path, source_url, size_bytes, created_at FROM downloads ORDER BY created_at DESC'
        )
        .all() as DownloadRow[])
  return rows.map(toDownloadRecord)
}

function getDownloadRow(db: Database.Database, id: string): DownloadRow | undefined {
  if (typeof id !== 'string' || !id) return undefined
  return db
    .prepare(
      'SELECT id, profile_id, task_id, filename, path, source_url, size_bytes, created_at FROM downloads WHERE id = ?'
    )
    .get(id) as DownloadRow | undefined
}

function resolveInsideDownloadsRoot(downloadsRoot: string, filePath: string): string | null {
  const root = resolve(downloadsRoot)
  const target = resolve(filePath)
  if (!target.startsWith(root + sep)) return null
  return target
}

export async function openDownloadFile(
  db: Database.Database,
  downloadsRoot: string,
  downloadId: unknown
): Promise<ActionResult> {
  if (typeof downloadId !== 'string' || !downloadId) {
    return { ok: false, error: 'Download ID is required.' }
  }
  const row = getDownloadRow(db, downloadId)
  if (!row) {
    return { ok: false, error: 'Download record not found.' }
  }
  const safePath = resolveInsideDownloadsRoot(downloadsRoot, row.path)
  if (!safePath) {
    return { ok: false, error: 'Refused to open file outside the downloads directory.' }
  }
  if (!existsSync(safePath)) {
    return { ok: false, error: 'File no longer exists on disk.' }
  }
  const err = await shell.openPath(safePath)
  if (err) {
    return { ok: false, error: err }
  }
  return { ok: true }
}

export async function openDownloadFolder(
  db: Database.Database,
  downloadsRoot: string,
  downloadId: unknown
): Promise<ActionResult> {
  if (typeof downloadId !== 'string' || !downloadId) {
    return { ok: false, error: 'Download ID is required.' }
  }
  const row = getDownloadRow(db, downloadId)
  if (!row) {
    return { ok: false, error: 'Download record not found.' }
  }
  const safePath = resolveInsideDownloadsRoot(downloadsRoot, row.path)
  if (!safePath) {
    return { ok: false, error: 'Refused to open folder outside the downloads directory.' }
  }
  if (existsSync(safePath)) {
    shell.showItemInFolder(safePath)
    return { ok: true }
  }
  const parentDir = dirname(safePath)
  if (existsSync(parentDir)) {
    const err = await shell.openPath(parentDir)
    return err ? { ok: false, error: err } : { ok: true }
  }
  return { ok: false, error: 'Download folder does not exist on disk.' }
}

const pickedAttachmentStore = new Map<string, StoredAttachment>()

export async function pickAttachmentsDialog(win: BrowserWindow | undefined): Promise<PickedAttachment[]> {
  const result = win
    ? await dialog.showOpenDialog(win, {
        title: 'Attach files to task',
        properties: ['openFile', 'multiSelections']
      })
    : await dialog.showOpenDialog({
        title: 'Attach files to task',
        properties: ['openFile', 'multiSelections']
      })

  if (result.canceled || result.filePaths.length === 0) {
    return []
  }

  const picked: PickedAttachment[] = []
  for (const filePath of result.filePaths) {
    try {
      const st = statSync(filePath)
      if (!st.isFile() || st.size > MAX_ATTACHMENT_BYTES) continue
      const token = randomUUID()
      const name = basename(filePath)
      pickedAttachmentStore.set(token, { name, path: filePath, size: st.size })
      picked.push({ token, name, size: st.size })
    } catch {
      // Skip unreadable file
    }
  }
  return picked
}

export function resolveAttachmentTokens(
  tokens: unknown
): { ok: true; attachments: StoredAttachment[] } | { ok: false; error: string } {
  if (tokens === undefined || tokens === null) {
    return { ok: true, attachments: [] }
  }
  if (!Array.isArray(tokens)) {
    return { ok: false, error: 'Attachments must be an array of attachment tokens.' }
  }
  const attachments: StoredAttachment[] = []
  for (const token of tokens) {
    if (typeof token !== 'string' || !token) {
      return { ok: false, error: 'Invalid attachment token.' }
    }
    const stored = pickedAttachmentStore.get(token)
    if (!stored) {
      return { ok: false, error: 'Attached file reference expired or was not found.' }
    }
    try {
      const st = statSync(stored.path)
      if (!st.isFile()) {
        return { ok: false, error: `Attachment "${stored.name}" is not a regular file.` }
      }
      if (st.size > MAX_ATTACHMENT_BYTES) {
        return { ok: false, error: `Attachment "${stored.name}" exceeds the 50 MB limit.` }
      }
      attachments.push({ name: stored.name, path: stored.path, size: st.size })
    } catch {
      return { ok: false, error: `Attachment "${stored.name}" is no longer readable.` }
    }
  }
  return { ok: true, attachments }
}
