import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { mkdirSync, rmSync } from 'fs'
import { resolve, sep } from 'path'
import type { ActionResult, Profile, ProfileMutationResult, ProfileStatus } from '../shared/types'

export interface ProfileRow {
  id: string
  name: string
  account_label: string | null
  folder_name: string
  created_at: string
  last_used_at: string | null
  allowed_domains: string
}

const MAX_NAME_LENGTH = 60
const MAX_LABEL_LENGTH = 80
const DOMAIN_RE =
  /^(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/

function parseAllowedDomains(raw: string | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === 'string') : []
  } catch {
    return []
  }
}

export function isDomainAllowed(
  url: string,
  allowedDomains: string[]
): { allowed: boolean; host: string } {
  if (allowedDomains.length === 0) return { allowed: true, host: '' }
  if (url === 'about:blank') return { allowed: true, host: 'about:blank' }
  try {
    const host = new URL(url).hostname.toLowerCase()
    const allowed = allowedDomains.some(
      (domain) => host === domain || host.endsWith(`.${domain}`)
    )
    return { allowed, host }
  } catch {
    return { allowed: false, host: url }
  }
}

export function toProfile(row: ProfileRow, status: ProfileStatus = 'closed'): Profile {
  return {
    id: row.id,
    name: row.name,
    accountLabel: row.account_label,
    allowedDomains: parseAllowedDomains(row.allowed_domains),
    status,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at
  }
}

function validateProfileInput(
  rawName: unknown,
  rawLabel: unknown
): { ok: true; name: string; accountLabel: string | null } | { ok: false; error: string } {
  if (typeof rawName !== 'string') {
    return { ok: false, error: 'Profile name is required.' }
  }
  const name = rawName.trim()
  if (name.length === 0) {
    return { ok: false, error: 'Profile name is required.' }
  }
  if (name.length > MAX_NAME_LENGTH) {
    return { ok: false, error: `Profile name must be at most ${MAX_NAME_LENGTH} characters.` }
  }

  let accountLabel: string | null = null
  if (rawLabel !== undefined && rawLabel !== null) {
    if (typeof rawLabel !== 'string') {
      return { ok: false, error: 'Account label must be text.' }
    }
    const trimmed = rawLabel.trim()
    if (trimmed.length > MAX_LABEL_LENGTH) {
      return {
        ok: false,
        error: `Account label must be at most ${MAX_LABEL_LENGTH} characters.`
      }
    }
    accountLabel = trimmed.length > 0 ? trimmed : null
  }

  return { ok: true, name, accountLabel }
}

/**
 * Verifies targetPath is strictly inside rootDir to prevent path traversal before destructive ops.
 */
export function resolveProfileFolder(profilesDir: string, folderName: string): string | null {
  if (!folderName || folderName.includes('..') || folderName.includes('/') || folderName.includes('\\')) {
    return null
  }
  const root = resolve(profilesDir)
  const target = resolve(root, folderName)
  if (!target.startsWith(root + sep)) {
    return null
  }
  return target
}

export function listProfileRows(db: Database.Database): ProfileRow[] {
  return db
    .prepare(
      'SELECT id, name, account_label, folder_name, created_at, last_used_at, allowed_domains FROM profiles ORDER BY created_at ASC'
    )
    .all() as ProfileRow[]
}

export function getProfileRow(db: Database.Database, id: string): ProfileRow | undefined {
  if (typeof id !== 'string' || !id) return undefined
  return db
    .prepare(
      'SELECT id, name, account_label, folder_name, created_at, last_used_at, allowed_domains FROM profiles WHERE id = ?'
    )
    .get(id) as ProfileRow | undefined
}

export function createProfile(
  db: Database.Database,
  profilesDir: string,
  rawName: unknown,
  rawLabel?: unknown
): ProfileMutationResult {
  const parsed = validateProfileInput(rawName, rawLabel)
  if (!parsed.ok) return parsed

  const duplicate = db
    .prepare('SELECT id FROM profiles WHERE LOWER(name) = LOWER(?)')
    .get(parsed.name) as { id: string } | undefined
  if (duplicate) {
    return { ok: false, error: `A profile named "${parsed.name}" already exists.` }
  }

  const id = randomUUID()
  const folderName = id
  const profileFolder = resolveProfileFolder(profilesDir, folderName)
  if (!profileFolder) {
    return { ok: false, error: 'Invalid profile folder path.' }
  }

  const createdAt = new Date().toISOString()

  try {
    mkdirSync(profileFolder, { recursive: true })
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Failed to create profile folder: ${err.message}` : 'Failed to create profile folder.'
    }
  }

  try {
    db.prepare(
      "INSERT INTO profiles (id, name, account_label, folder_name, created_at, last_used_at, allowed_domains) VALUES (?, ?, ?, ?, ?, NULL, '[]')"
    ).run(id, parsed.name, parsed.accountLabel, folderName, createdAt)
  } catch (err) {
    try {
      rmSync(profileFolder, { recursive: true, force: true })
    } catch {
      // best-effort rollback
    }
    return {
      ok: false,
      error: err instanceof Error ? `Failed to save profile: ${err.message}` : 'Failed to save profile.'
    }
  }

  return {
    ok: true,
    profile: {
      id,
      name: parsed.name,
      accountLabel: parsed.accountLabel,
      allowedDomains: [],
      status: 'closed',
      createdAt,
      lastUsedAt: null
    }
  }
}

export function updateProfile(
  db: Database.Database,
  id: unknown,
  rawName: unknown,
  rawLabel?: unknown
): ProfileMutationResult {
  if (typeof id !== 'string' || !id) {
    return { ok: false, error: 'Profile ID is required.' }
  }
  const existing = getProfileRow(db, id)
  if (!existing) {
    return { ok: false, error: 'Profile not found.' }
  }

  const parsed = validateProfileInput(rawName, rawLabel)
  if (!parsed.ok) return parsed

  const duplicate = db
    .prepare('SELECT id FROM profiles WHERE LOWER(name) = LOWER(?) AND id != ?')
    .get(parsed.name, id) as { id: string } | undefined
  if (duplicate) {
    return { ok: false, error: `A profile named "${parsed.name}" already exists.` }
  }

  db.prepare('UPDATE profiles SET name = ?, account_label = ? WHERE id = ?').run(
    parsed.name,
    parsed.accountLabel,
    id
  )

  return {
    ok: true,
    profile: toProfile({
      ...existing,
      name: parsed.name,
      account_label: parsed.accountLabel
    })
  }
}

export function setProfileAllowlist(
  db: Database.Database,
  id: unknown,
  rawDomains: unknown
): ProfileMutationResult {
  if (typeof id !== 'string' || !id) {
    return { ok: false, error: 'Profile ID is required.' }
  }
  const existing = getProfileRow(db, id)
  if (!existing) {
    return { ok: false, error: 'Profile not found.' }
  }
  if (!Array.isArray(rawDomains)) {
    return { ok: false, error: 'Allowed domains must be an array.' }
  }

  const normalized: string[] = []
  const seen = new Set<string>()
  for (const item of rawDomains) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'Each domain must be a string.' }
    }
    const d = item.trim().toLowerCase()
    if (!d) continue
    if (d.includes('://') || d.includes('/') || d.includes('?') || d.includes('#') || d.includes(':')) {
      return {
        ok: false,
        error: `Invalid domain "${item}": enter bare domains only (no http://, ports, or paths).`
      }
    }
    if (!DOMAIN_RE.test(d)) {
      return { ok: false, error: `Invalid domain format: "${item}".` }
    }
    if (!seen.has(d)) {
      seen.add(d)
      normalized.push(d)
    }
  }

  db.prepare('UPDATE profiles SET allowed_domains = ? WHERE id = ?').run(
    JSON.stringify(normalized),
    id
  )

  return {
    ok: true,
    profile: toProfile({
      ...existing,
      allowed_domains: JSON.stringify(normalized)
    })
  }
}

export function touchProfileLastUsed(db: Database.Database, id: string, timestamp: string): void {
  db.prepare('UPDATE profiles SET last_used_at = ? WHERE id = ?').run(timestamp, id)
}

export function deleteProfileData(
  db: Database.Database,
  profilesDir: string,
  id: string
): ActionResult {
  const existing = getProfileRow(db, id)
  if (!existing) {
    return { ok: false, error: 'Profile not found.' }
  }

  const profileFolder = resolveProfileFolder(profilesDir, existing.folder_name)
  if (!profileFolder) {
    return { ok: false, error: 'Refused to delete: profile path failed safety check.' }
  }

  try {
    rmSync(profileFolder, { recursive: true, force: true })
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Failed to delete profile folder: ${err.message}` : 'Failed to delete profile folder.'
    }
  }

  db.prepare('DELETE FROM profiles WHERE id = ?').run(id)
  return { ok: true }
}
