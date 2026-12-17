import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { resolve, sep } from 'path'
import type {
  ActionResult,
  ChromeDiscoveredProfile,
  DiscoverChromeProfilesResult,
  Profile,
  ProfileMutationResult,
  ProfileStatus
} from '../shared/types'

export interface ProfileRow {
  id: string
  name: string
  account_label: string | null
  folder_name: string
  created_at: string
  last_used_at: string | null
  allowed_domains: string
  source_type: string
  chrome_user_data_dir: string | null
  chrome_profile_dir: string | null
  cloned_at: string | null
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
  const sourceType =
    row.source_type === 'chrome' ? 'chrome' : row.source_type === 'clone' ? 'clone' : 'app'
  return {
    id: row.id,
    name: row.name,
    accountLabel: row.account_label,
    allowedDomains: parseAllowedDomains(row.allowed_domains),
    sourceType,
    chromeProfileDir: sourceType === 'app' ? null : row.chrome_profile_dir,
    clonedAt: sourceType === 'clone' ? row.cloned_at : null,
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

const PROFILE_SELECT_COLS =
  'id, name, account_label, folder_name, created_at, last_used_at, allowed_domains, source_type, chrome_user_data_dir, chrome_profile_dir, cloned_at'

export function listProfileRows(db: Database.Database): ProfileRow[] {
  return db
    .prepare(`SELECT ${PROFILE_SELECT_COLS} FROM profiles ORDER BY created_at ASC`)
    .all() as ProfileRow[]
}

export function getProfileRow(db: Database.Database, id: string): ProfileRow | undefined {
  if (typeof id !== 'string' || !id) return undefined
  return db
    .prepare(`SELECT ${PROFILE_SELECT_COLS} FROM profiles WHERE id = ?`)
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
      sourceType: 'app',
      chromeProfileDir: null,
      clonedAt: null,
      status: 'closed',
      createdAt,
      lastUsedAt: null
    }
  }
}

export function getChromeUserDataDir(): string | null {
  const override = process.env.BROWSER_AGENT_CHROME_USER_DATA
  if (override && override.trim()) {
    return resolve(override.trim())
  }
  if (process.env.LOCALAPPDATA) {
    return resolve(process.env.LOCALAPPDATA, 'Google/Chrome/User Data')
  }
  return null
}

function intToHexColor(val: unknown): string | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null
  const rgb = (val >>> 0) & 0xffffff
  return `#${rgb.toString(16).padStart(6, '0')}`
}

export function discoverChromeProfiles(
  db: Database.Database,
  chromeInstalled: boolean
): DiscoverChromeProfilesResult {
  const userDataDir = getChromeUserDataDir()
  if (!chromeInstalled && !process.env.BROWSER_AGENT_CHROME_USER_DATA) {
    return {
      ok: false,
      error: 'Google Chrome was not found on this PC. Install Chrome and try again.'
    }
  }
  if (!userDataDir || !existsSync(userDataDir)) {
    return {
      ok: false,
      error: 'No Chrome User Data folder was found on this PC.'
    }
  }

  const localStatePath = resolve(userDataDir, 'Local State')
  if (!existsSync(localStatePath)) {
    return {
      ok: false,
      error: 'Chrome Local State file was not found. Open Chrome once first, then try again.'
    }
  }

  let parsed: { profile?: { info_cache?: Record<string, Record<string, unknown>> } }
  try {
    parsed = JSON.parse(readFileSync(localStatePath, 'utf8'))
  } catch {
    return { ok: false, error: 'Could not read Chrome Local State file.' }
  }

  const infoCache = parsed?.profile?.info_cache
  if (!infoCache || typeof infoCache !== 'object') {
    return { ok: false, error: 'No Chrome profiles were found in Local State.' }
  }

  const addedRows = db
    .prepare("SELECT chrome_profile_dir FROM profiles WHERE source_type = 'chrome'")
    .all() as Array<{ chrome_profile_dir: string | null }>
  const addedSet = new Set(addedRows.map((r) => r.chrome_profile_dir).filter(Boolean))

  const profiles: ChromeDiscoveredProfile[] = []
  for (const [folder, meta] of Object.entries(infoCache)) {
    if (!folder || folder.includes('..') || folder.includes('/') || folder.includes('\\')) continue
    const folderPath = resolve(userDataDir, folder)
    if (!existsSync(folderPath)) continue
    const rawName = typeof meta?.name === 'string' && meta.name.trim() ? meta.name.trim() : folder
    const rawUser =
      typeof meta?.user_name === 'string' && meta.user_name.trim()
        ? meta.user_name.trim()
        : typeof meta?.gaia_name === 'string' && meta.gaia_name.trim()
          ? meta.gaia_name.trim()
          : null
    const avatarColor =
      intToHexColor(meta?.profile_highlight_color) ?? intToHexColor(meta?.default_avatar_fill_color)

    profiles.push({
      folder,
      name: rawName,
      userName: rawUser,
      avatarColor,
      alreadyAdded: addedSet.has(folder)
    })
  }

  if (profiles.length === 0) {
    return { ok: false, error: 'No existing Chrome profile folders were found.' }
  }

  return { ok: true, userDataDir, profiles }
}

export function addChromeProfile(
  db: Database.Database,
  chromeInstalled: boolean,
  rawChromeProfileDir: unknown,
  rawDisplayName?: unknown
): ProfileMutationResult {
  if (typeof rawChromeProfileDir !== 'string' || !rawChromeProfileDir.trim()) {
    return { ok: false, error: 'Select a Chrome profile first.' }
  }
  const chromeProfileDir = rawChromeProfileDir.trim()

  const discovered = discoverChromeProfiles(db, chromeInstalled)
  if (!discovered.ok) return discovered

  const match = discovered.profiles.find((p) => p.folder === chromeProfileDir)
  if (!match) {
    return {
      ok: false,
      error: `Chrome profile folder "${chromeProfileDir}" was not found or may have been renamed.`
    }
  }
  if (match.alreadyAdded) {
    return { ok: false, error: `Chrome profile "${match.name}" (${chromeProfileDir}) is already added.` }
  }

  const desiredName =
    typeof rawDisplayName === 'string' && rawDisplayName.trim() ? rawDisplayName.trim() : match.name
  const parsed = validateProfileInput(desiredName, match.userName ?? undefined)
  if (!parsed.ok) return parsed

  const duplicateName = db
    .prepare('SELECT id FROM profiles WHERE LOWER(name) = LOWER(?)')
    .get(parsed.name) as { id: string } | undefined
  if (duplicateName) {
    return {
      ok: false,
      error: `A profile named "${parsed.name}" already exists. Choose a different display name.`
    }
  }

  const id = randomUUID()
  const createdAt = new Date().toISOString()

  try {
    db.prepare(
      "INSERT INTO profiles (id, name, account_label, folder_name, created_at, last_used_at, allowed_domains, source_type, chrome_user_data_dir, chrome_profile_dir) VALUES (?, ?, ?, ?, ?, NULL, '[]', 'chrome', ?, ?)"
    ).run(id, parsed.name, parsed.accountLabel, chromeProfileDir, createdAt, discovered.userDataDir, chromeProfileDir)
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Failed to add Chrome profile: ${err.message}` : 'Failed to add Chrome profile.'
    }
  }

  return {
    ok: true,
    profile: {
      id,
      name: parsed.name,
      accountLabel: parsed.accountLabel,
      allowedDomains: [],
      sourceType: 'chrome',
      chromeProfileDir,
      clonedAt: null,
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

  // Existing Chrome profiles: remove only from app DB — never touch Chrome's User Data folder
  if (existing.source_type === 'chrome') {
    db.prepare('DELETE FROM profiles WHERE id = ?').run(id)
    return { ok: true }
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
