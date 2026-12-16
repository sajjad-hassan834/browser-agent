import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { Page } from 'playwright-core'
import type {
  ExtractTextResult,
  NavigationToolResult,
  ScreenshotResult,
  ScrollToolResult,
  SnapshotResult
} from '../shared/types'
import type { BrowserManager } from './browserManager'
import type { AppPaths } from './paths'
import { collectPageSnapshot, invalidateSnapshotRefs, resolveSnapshotRef } from './snapshot'

const ALLOWED_KEYS = new Set([
  'Enter',
  'Tab',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Backspace',
  'Delete',
  'Space'
])

function formatError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const firstLine = err.message.split('\n')[0]?.trim()
    return firstLine || fallback
  }
  return fallback
}

async function getPageMeta(page: Page): Promise<{ url: string; title: string }> {
  try {
    const url = page.url()
    const title = await page.title().catch(() => '')
    return { url, title }
  } catch {
    return { url: '', title: '' }
  }
}

function logTool(
  tool: string,
  profileName: string,
  ok: boolean,
  durationMs: number,
  error?: string
): void {
  const suffix = error ? ` error="${error}"` : ''
  console.log(`[tool] ${tool} profile="${profileName}" ok=${ok} duration=${durationMs}ms${suffix}`)
}

function validateAndNormalizeUrl(
  rawUrl: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof rawUrl !== 'string') {
    return { ok: false, error: 'URL must be a non-empty string.' }
  }
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return { ok: false, error: 'URL is required.' }
  }
  if (trimmed === 'about:blank') {
    return { ok: true, url: 'about:blank' }
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
  const candidate = hasScheme ? trimmed : `https://${trimmed}`

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { ok: false, error: 'Invalid URL format.' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: `URL protocol "${parsed.protocol}" is blocked. Only http://, https://, and about:blank are allowed.`
    }
  }

  return { ok: true, url: parsed.toString() }
}

export class BrowserTools {
  constructor(
    private readonly browserManager: BrowserManager,
    private readonly paths: AppPaths
  ) {
    this.browserManager.onPageNavigated((profileId) => {
      invalidateSnapshotRefs(profileId)
    })
  }

  async snapshot(profileId: string): Promise<SnapshotResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('snapshot', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    try {
      const snap = await collectPageSnapshot(profileId, active.page)
      const durationMs = Date.now() - start
      logTool('snapshot', active.profileName, true, durationMs)
      return { ok: true, url: snap.url, title: snap.title, durationMs, snapshot: snap }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to capture page snapshot.')
      logTool('snapshot', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async goto(profileId: string, rawUrl: string): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('goto', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    const parsed = validateAndNormalizeUrl(rawUrl)
    if (!parsed.ok) {
      const durationMs = Date.now() - start
      logTool('goto', active.profileName, false, durationMs, parsed.error)
      return { ok: false, error: parsed.error, durationMs }
    }

    try {
      await active.page.goto(parsed.url, { waitUntil: 'domcontentloaded', timeout: 30000 })
      invalidateSnapshotRefs(profileId)
      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('goto', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Navigation failed.')
      logTool('goto', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async click(profileId: string, ref: string): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('click', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    const locator = resolveSnapshotRef(profileId, active.page, ref)
    if (!locator) {
      const durationMs = Date.now() - start
      const error = 'Element ref is stale — take a new snapshot.'
      logTool('click', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    try {
      const count = await locator.count()
      if (count === 0) {
        const durationMs = Date.now() - start
        const error = 'Element ref is stale — take a new snapshot.'
        logTool('click', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const prevUrl = active.page.url()
      const target = locator.first()
      await target.scrollIntoViewIfNeeded({ timeout: 5000 })
      await target.click({ timeout: 10000 })
      await active.page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {})
      if (active.page.url() !== prevUrl) {
        invalidateSnapshotRefs(profileId)
      }

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('click', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to click element.')
      logTool('click', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async type(
    profileId: string,
    ref: string,
    text: string,
    submit = false
  ): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('type', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    if (typeof text !== 'string') {
      const durationMs = Date.now() - start
      const error = 'Text must be a string.'
      logTool('type', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    const locator = resolveSnapshotRef(profileId, active.page, ref)
    if (!locator) {
      const durationMs = Date.now() - start
      const error = 'Element ref is stale — take a new snapshot.'
      logTool('type', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    try {
      const count = await locator.count()
      if (count === 0) {
        const durationMs = Date.now() - start
        const error = 'Element ref is stale — take a new snapshot.'
        logTool('type', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const target = locator.first()
      await target.scrollIntoViewIfNeeded({ timeout: 5000 })
      await target.fill(text, { timeout: 10000 })
      if (submit) {
        const prevUrl = active.page.url()
        await active.page.keyboard.press('Enter')
        await active.page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {})
        if (active.page.url() !== prevUrl) {
          invalidateSnapshotRefs(profileId)
        }
      }

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('type', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to type into element.')
      logTool('type', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async select(profileId: string, ref: string, value: string): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('select', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    if (typeof value !== 'string') {
      const durationMs = Date.now() - start
      const error = 'Selection value must be a string.'
      logTool('select', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    const locator = resolveSnapshotRef(profileId, active.page, ref)
    if (!locator) {
      const durationMs = Date.now() - start
      const error = 'Element ref is stale — take a new snapshot.'
      logTool('select', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    try {
      const target = locator.first()
      if ((await locator.count()) === 0) {
        const durationMs = Date.now() - start
        const error = 'Element ref is stale — take a new snapshot.'
        logTool('select', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const tag = await target.evaluate((el) => el.tagName.toLowerCase())
      if (tag !== 'select') {
        const durationMs = Date.now() - start
        const error = 'Target element is not a <select> dropdown.'
        logTool('select', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      let matched = false
      try {
        const byLabel = await target.selectOption({ label: value }, { timeout: 2500 })
        matched = byLabel.length > 0
      } catch {
        matched = false
      }

      if (!matched) {
        try {
          const byValue = await target.selectOption({ value }, { timeout: 2500 })
          matched = byValue.length > 0
        } catch {
          matched = false
        }
      }

      if (!matched) {
        const durationMs = Date.now() - start
        const error = `Option "${value}" did not match any label or value in dropdown.`
        logTool('select', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('select', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to select option.')
      logTool('select', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async pressKey(profileId: string, key: string): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('pressKey', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    if (typeof key !== 'string' || (!ALLOWED_KEYS.has(key) && key.length !== 1)) {
      const durationMs = Date.now() - start
      const error = 'Key is not in the allowed key whitelist.'
      logTool('pressKey', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    try {
      const prevUrl = active.page.url()
      await active.page.keyboard.press(key === 'Space' ? ' ' : key)
      await active.page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {})
      if (active.page.url() !== prevUrl) {
        invalidateSnapshotRefs(profileId)
      }

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('pressKey', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to press key.')
      logTool('pressKey', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async scroll(
    profileId: string,
    direction: 'up' | 'down',
    amount: 'page' | 'half' = 'page'
  ): Promise<ScrollToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('scroll', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    if (direction !== 'up' && direction !== 'down') {
      const durationMs = Date.now() - start
      const error = 'Scroll direction must be "up" or "down".'
      logTool('scroll', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    const factor = amount === 'half' ? 0.5 : 0.9
    const sign = direction === 'down' ? 1 : -1

    try {
      const pos = await active.page.evaluate(
        ({ s, f }) => {
          const delta = Math.round(window.innerHeight * f) * s
          window.scrollBy(0, delta)
          return {
            scrollY: Math.round(window.scrollY),
            scrollHeight: Math.round(document.documentElement.scrollHeight)
          }
        },
        { s: sign, f: factor }
      )

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('scroll', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs, ...pos }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to scroll page.')
      logTool('scroll', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async wait(profileId: string, seconds: number): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('wait', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    const clamped = Math.max(0, Math.min(10, Number.isFinite(seconds) ? seconds : 0))

    try {
      await active.page.waitForTimeout(Math.round(clamped * 1000))
      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('wait', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Wait interrupted.')
      logTool('wait', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async extractText(profileId: string, maxChars = 8000): Promise<ExtractTextResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('extractText', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    const cap = Math.max(100, Math.min(50000, Number.isFinite(maxChars) ? maxChars : 8000))

    try {
      const raw = await active.page.evaluate(() => {
        return (document.body?.innerText ?? '')
          .replace(/[ \t]+/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim()
      })

      const truncated = raw.length > cap
      const text = truncated ? raw.slice(0, cap) : raw
      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('extractText', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs, text, truncated }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to extract page text.')
      logTool('extractText', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async screenshot(profileId: string): Promise<ScreenshotResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('screenshot', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    try {
      const dir = join(this.paths.screenshotsDir, profileId)
      mkdirSync(dir, { recursive: true })
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const filePath = join(dir, `${timestamp}.jpg`)

      const fullBuffer = await active.page.screenshot({ type: 'jpeg', quality: 70 })
      writeFileSync(filePath, fullBuffer)

      // Keep IPC preview payload compact
      const previewBuffer =
        fullBuffer.byteLength > 200_000
          ? await active.page.screenshot({ type: 'jpeg', quality: 35 })
          : fullBuffer
      const previewDataUrl = `data:image/jpeg;base64,${previewBuffer.toString('base64')}`

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('screenshot', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs, filePath, previewDataUrl }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to capture screenshot.')
      logTool('screenshot', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }
}
