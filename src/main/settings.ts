import type Database from 'better-sqlite3'
import { safeStorage } from 'electron'
import type {
  AppSettings,
  SettingsMutationResult,
  SettingsUpdateInput,
  TestConnectionResult
} from '../shared/types'

export const DEFAULT_SETTINGS: Omit<AppSettings, 'hasApiKey' | 'apiKeyLast4'> = {
  providerBaseUrl: 'https://api.openai.com/v1',
  modelName: 'gpt-6-luna',
  strongerModelName: '',
  maxSteps: 25,
  maxMinutes: 5,
  costCapUsd: 0.2,
  inputPricePer1M: 0.1,
  outputPricePer1M: 0.5,
  approveSubmit: true,
  approveDelete: true,
  approvePayment: true,
  approveUpload: true,
  enableNotifications: true,
  developerMode: false
}

const KEY_BASE_URL = 'providerBaseUrl'
const KEY_MODEL_NAME = 'modelName'
const KEY_STRONGER_MODEL = 'strongerModelName'
const KEY_MAX_STEPS = 'maxSteps'
const KEY_MAX_MINUTES = 'maxMinutes'
const KEY_COST_CAP = 'costCapUsd'
const KEY_INPUT_PRICE = 'inputPricePer1M'
const KEY_OUTPUT_PRICE = 'outputPricePer1M'
const KEY_APPROVE_SUBMIT = 'approveSubmit'
const KEY_APPROVE_DELETE = 'approveDelete'
const KEY_APPROVE_PAYMENT = 'approvePayment'
const KEY_APPROVE_UPLOAD = 'approveUpload'
const KEY_ENABLE_NOTIFICATIONS = 'enableNotifications'
const KEY_DEVELOPER_MODE = 'developerMode'
const KEY_SETUP_COMPLETE = 'setupComplete'
const KEY_API_KEY_ENC = 'apiKeyEncrypted'
const KEY_API_KEY_LAST4 = 'apiKeyLast4'

function readAllSettingsRows(db: Database.Database): Map<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string
    value: string
  }>
  const map = new Map<string, string>()
  for (const row of rows) {
    map.set(row.key, row.value)
  }
  return map
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(min, Math.min(max, num))
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback))
}

export function getSettings(db: Database.Database): AppSettings {
  const map = readAllSettingsRows(db)
  const encKey = map.get(KEY_API_KEY_ENC)
  const last4 = map.get(KEY_API_KEY_LAST4) ?? null

  return {
    providerBaseUrl: map.get(KEY_BASE_URL) || DEFAULT_SETTINGS.providerBaseUrl,
    modelName: map.get(KEY_MODEL_NAME) || DEFAULT_SETTINGS.modelName,
    strongerModelName: map.get(KEY_STRONGER_MODEL) ?? DEFAULT_SETTINGS.strongerModelName,
    maxSteps: clampInt(map.get(KEY_MAX_STEPS), 1, 100, DEFAULT_SETTINGS.maxSteps),
    maxMinutes: clampInt(map.get(KEY_MAX_MINUTES), 1, 30, DEFAULT_SETTINGS.maxMinutes),
    costCapUsd: clampNumber(map.get(KEY_COST_CAP), 0.01, 10, DEFAULT_SETTINGS.costCapUsd),
    inputPricePer1M: clampNumber(
      map.get(KEY_INPUT_PRICE),
      0,
      1000,
      DEFAULT_SETTINGS.inputPricePer1M
    ),
    outputPricePer1M: clampNumber(
      map.get(KEY_OUTPUT_PRICE),
      0,
      1000,
      DEFAULT_SETTINGS.outputPricePer1M
    ),
    approveSubmit: map.get(KEY_APPROVE_SUBMIT) !== 'false',
    approveDelete: map.get(KEY_APPROVE_DELETE) !== 'false',
    approvePayment: map.get(KEY_APPROVE_PAYMENT) !== 'false',
    approveUpload: map.get(KEY_APPROVE_UPLOAD) !== 'false',
    enableNotifications: map.get(KEY_ENABLE_NOTIFICATIONS) !== 'false',
    developerMode: map.get(KEY_DEVELOPER_MODE) === 'true',
    hasApiKey: Boolean(encKey),
    apiKeyLast4: encKey ? last4 : null
  }
}

export function updateSettings(
  db: Database.Database,
  input: SettingsUpdateInput
): SettingsMutationResult {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Invalid settings payload.' }
  }

  const rawUrl = typeof input.providerBaseUrl === 'string' ? input.providerBaseUrl.trim() : ''
  if (!rawUrl) {
    return { ok: false, error: 'Provider base URL is required.' }
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(rawUrl)
  } catch {
    return { ok: false, error: 'Provider base URL must be a valid http:// or https:// URL.' }
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'Provider base URL must start with http:// or https://.' }
  }
  const normalizedUrl = rawUrl.replace(/\/+$/, '')

  const modelName = typeof input.modelName === 'string' ? input.modelName.trim() : ''
  if (!modelName) {
    return { ok: false, error: 'Model name is required.' }
  }
  if (modelName.length > 120) {
    return { ok: false, error: 'Model name must be at most 120 characters.' }
  }

  const maxSteps = clampInt(input.maxSteps, 1, 100, DEFAULT_SETTINGS.maxSteps)
  const maxMinutes = clampInt(input.maxMinutes, 1, 30, DEFAULT_SETTINGS.maxMinutes)
  const costCapUsd = Number(clampNumber(input.costCapUsd, 0.01, 10, DEFAULT_SETTINGS.costCapUsd).toFixed(4))
  const inputPricePer1M = Number(
    clampNumber(input.inputPricePer1M, 0, 1000, DEFAULT_SETTINGS.inputPricePer1M).toFixed(4)
  )
  const outputPricePer1M = Number(
    clampNumber(input.outputPricePer1M, 0, 1000, DEFAULT_SETTINGS.outputPricePer1M).toFixed(4)
  )

  const current = getSettings(db)
  const approveSubmit =
    typeof input.approveSubmit === 'boolean' ? input.approveSubmit : current.approveSubmit
  const approveDelete =
    typeof input.approveDelete === 'boolean' ? input.approveDelete : current.approveDelete
  const approvePayment =
    typeof input.approvePayment === 'boolean' ? input.approvePayment : current.approvePayment
  const approveUpload =
    typeof input.approveUpload === 'boolean' ? input.approveUpload : current.approveUpload
  const enableNotifications =
    typeof input.enableNotifications === 'boolean'
      ? input.enableNotifications
      : current.enableNotifications

  const strongerModelName =
    typeof input.strongerModelName === 'string'
      ? input.strongerModelName.trim().slice(0, 120)
      : current.strongerModelName
  const developerMode =
    typeof input.developerMode === 'boolean' ? input.developerMode : current.developerMode

  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  const tx = db.transaction(() => {
    upsert.run(KEY_BASE_URL, normalizedUrl)
    upsert.run(KEY_MODEL_NAME, modelName)
    upsert.run(KEY_STRONGER_MODEL, strongerModelName)
    upsert.run(KEY_MAX_STEPS, String(maxSteps))
    upsert.run(KEY_MAX_MINUTES, String(maxMinutes))
    upsert.run(KEY_COST_CAP, String(costCapUsd))
    upsert.run(KEY_INPUT_PRICE, String(inputPricePer1M))
    upsert.run(KEY_OUTPUT_PRICE, String(outputPricePer1M))
    upsert.run(KEY_APPROVE_SUBMIT, String(approveSubmit))
    upsert.run(KEY_APPROVE_DELETE, String(approveDelete))
    upsert.run(KEY_APPROVE_PAYMENT, String(approvePayment))
    upsert.run(KEY_APPROVE_UPLOAD, String(approveUpload))
    upsert.run(KEY_ENABLE_NOTIFICATIONS, String(enableNotifications))
    upsert.run(KEY_DEVELOPER_MODE, String(developerMode))
  })
  tx()

  return { ok: true, settings: getSettings(db) }
}

export function setApiKey(db: Database.Database, rawKey: unknown): SettingsMutationResult {
  if (typeof rawKey !== 'string' || !rawKey.trim()) {
    return { ok: false, error: 'API key cannot be empty.' }
  }
  const trimmed = rawKey.trim()

  if (!safeStorage.isEncryptionAvailable()) {
    return {
      ok: false,
      error:
        'OS credential encryption (safeStorage) is unavailable on this machine. API key was not saved.'
    }
  }

  const encryptedBase64 = safeStorage.encryptString(trimmed).toString('base64')
  const last4 = trimmed.slice(-4)

  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  const tx = db.transaction(() => {
    upsert.run(KEY_API_KEY_ENC, encryptedBase64)
    upsert.run(KEY_API_KEY_LAST4, last4)
  })
  tx()

  return { ok: true, settings: getSettings(db) }
}

export function clearApiKey(db: Database.Database): SettingsMutationResult {
  const del = db.prepare('DELETE FROM settings WHERE key = ?')
  const tx = db.transaction(() => {
    del.run(KEY_API_KEY_ENC)
    del.run(KEY_API_KEY_LAST4)
  })
  tx()

  return { ok: true, settings: getSettings(db) }
}

export function isSetupNeeded(db: Database.Database): boolean {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get(KEY_SETUP_COMPLETE) as { value: string } | undefined
  if (row?.value === 'true') {
    return false
  }
  const hasKey = Boolean(
    db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY_API_KEY_ENC)
  )
  const profileCount = (
    db.prepare('SELECT COUNT(*) AS cnt FROM profiles').get() as { cnt: number }
  ).cnt
  return !(hasKey && profileCount > 0)
}

export function markSetupComplete(db: Database.Database): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(KEY_SETUP_COMPLETE, 'true')
}

/**
 * Main-process-only helper to decrypt the stored API key. Never expose via IPC.
 */
export function getDecryptedApiKey(db: Database.Database): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(KEY_API_KEY_ENC) as
    | { value: string }
    | undefined
  if (!row?.value) return null
  if (!safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(row.value, 'base64'))
  } catch {
    return null
  }
}

export async function testModelConnection(db: Database.Database): Promise<TestConnectionResult> {
  const settings = getSettings(db)
  const apiKey = getDecryptedApiKey(db)
  if (!apiKey) {
    return { ok: false, error: 'No API key is saved. Save an API key first.' }
  }

  const url = `${settings.providerBaseUrl}/models`
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`
      },
      signal: AbortSignal.timeout(15000)
    })

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error: `Authentication failed at ${settings.providerBaseUrl} (HTTP ${res.status}): invalid API key.`
      }
    }
    if (!res.ok) {
      return {
        ok: false,
        error: `Provider at ${settings.providerBaseUrl} returned HTTP ${res.status}.`
      }
    }

    let modelFound: boolean | null = null
    try {
      const json = (await res.json()) as { data?: Array<{ id?: string }> }
      if (Array.isArray(json?.data)) {
        modelFound = json.data.some((m) => m.id === settings.modelName)
      }
    } catch {
      modelFound = null
    }

    const message =
      modelFound === true
        ? `Connected to ${settings.providerBaseUrl}. Model "${settings.modelName}" is available.`
        : modelFound === false
          ? `Connected to ${settings.providerBaseUrl}, but "${settings.modelName}" was not found in /models.`
          : `Connected to ${settings.providerBaseUrl}.`

    return { ok: true, modelFound, message }
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      return { ok: false, error: `Connection to ${settings.providerBaseUrl} timed out after 15s.` }
    }
    const rawMsg = err instanceof Error ? err.message : 'Network error.'
    const sanitized = rawMsg.split(apiKey).join('[REDACTED]')
    return { ok: false, error: `${settings.providerBaseUrl}: ${sanitized}` }
  }
}
