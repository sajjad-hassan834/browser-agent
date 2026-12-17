import { randomUUID } from 'crypto'
import { mkdirSync, statSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import type { Page } from 'playwright-core'
import type {
  ExtractTableResult,
  ExtractTextResult,
  NavigationToolResult,
  ScreenshotResult,
  ScrollToolResult,
  SnapshotResult
} from '../shared/types'
import type { BrowserManager } from './browserManager'
import { insertDownloadRow, MAX_ATTACHMENT_BYTES, uniqueFilePath } from './downloads'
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
    private readonly db: import('better-sqlite3').Database,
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

      const options = await target.evaluate((el) =>
        Array.from((el as HTMLSelectElement).options).map((opt, idx) => ({
          idx,
          value: opt.value,
          label: (opt.textContent ?? '').trim()
        }))
      )

      const trimmed = value.trim()
      const lower = trimmed.toLowerCase()
      const byExactLabel = options.find((o) => o.label === trimmed)
      const byCiLabel = options.find((o) => o.label.toLowerCase() === lower)
      const byValue = options.find((o) => o.value === trimmed || o.value.toLowerCase() === lower)
      const asInt = /^\d+$/.test(trimmed) ? Number(trimmed) : -1
      const byIndex = asInt >= 0 && asInt < options.length ? options[asInt] : undefined

      const chosen = byExactLabel ?? byCiLabel ?? byValue ?? byIndex
      if (!chosen) {
        const durationMs = Date.now() - start
        const error = `Option "${value}" did not match any label, value, or index in dropdown.`
        logTool('select', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      await target.selectOption({ index: chosen.idx }, { timeout: 5000 })

      const actual = await target.evaluate((el) => {
        const sel = el as HTMLSelectElement
        return {
          selectedIndex: sel.selectedIndex,
          value: sel.value,
          label: sel.selectedOptions?.[0]?.textContent?.trim() ?? ''
        }
      })

      if (actual.selectedIndex !== chosen.idx) {
        const durationMs = Date.now() - start
        const error = `Dropdown selection did not change to "${chosen.label || chosen.value}".`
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

  async uploadFile(
    profileId: string,
    ref: string,
    filePath: string
  ): Promise<NavigationToolResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('uploadFile', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    try {
      const st = statSync(filePath)
      if (!st.isFile()) {
        const durationMs = Date.now() - start
        const error = 'Attachment is not a regular file.'
        logTool('uploadFile', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }
      if (st.size > MAX_ATTACHMENT_BYTES) {
        const durationMs = Date.now() - start
        const error = 'Attachment exceeds the 50 MB size limit.'
        logTool('uploadFile', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }
    } catch {
      const durationMs = Date.now() - start
      const error = 'Attached file could not be read on disk.'
      logTool('uploadFile', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    const locator = resolveSnapshotRef(profileId, active.page, ref)
    if (!locator) {
      const durationMs = Date.now() - start
      const error = 'Element ref is stale — take a new snapshot.'
      logTool('uploadFile', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }

    try {
      if ((await locator.count()) === 0) {
        const durationMs = Date.now() - start
        const error = 'Element ref is stale — take a new snapshot.'
        logTool('uploadFile', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const target = locator.first()
      const isFileInput = await target.evaluate(
        (el) =>
          el.tagName.toLowerCase() === 'input' &&
          (el as HTMLInputElement).type.toLowerCase() === 'file'
      )

      if (isFileInput) {
        await target.setInputFiles(filePath, { timeout: 10000 })
      } else {
        const [chooser] = await Promise.all([
          active.page.waitForEvent('filechooser', { timeout: 5000 }),
          target.click({ timeout: 5000 })
        ])
        await chooser.setFiles(filePath)
      }

      const meta = await getPageMeta(active.page)
      const durationMs = Date.now() - start
      logTool('uploadFile', active.profileName, true, durationMs)
      return { ok: true, ...meta, durationMs }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to upload file to element.')
      logTool('uploadFile', active.profileName, false, durationMs, error)
      return { ok: false, error, durationMs }
    }
  }

  async extractTable(
    profileId: string,
    ref?: string,
    maxRows = 500,
    taskId: string | null = null
  ): Promise<ExtractTableResult> {
    const start = Date.now()
    const active = this.browserManager.getActivePage(profileId)
    if (!active.ok) {
      const durationMs = Date.now() - start
      logTool('extractTable', profileId, false, durationMs, active.error)
      return { ok: false, error: active.error, durationMs }
    }

    const rowCap = Math.max(1, Math.min(500, Number.isFinite(maxRows) ? maxRows : 500))

    try {
      const extracted = await active.page.evaluate(
        ({ targetRef, capRows }) => {
          const MAX_COLS = 30
          const MAX_CELL = 500

          let chosen: HTMLTableElement | null = null
          if (targetRef) {
            const el = document.querySelector(`[data-ba-ref="${targetRef}"]`)
            if (el) {
              chosen = el.closest('table')
            }
          }

          if (!chosen) {
            let bestScore = 0
            for (const table of document.querySelectorAll('table')) {
              const style = window.getComputedStyle(table)
              if (style.display === 'none' || style.visibility === 'hidden') continue
              const rect = table.getBoundingClientRect()
              if (rect.width === 0 || rect.height === 0) continue
              const cellCount = table.querySelectorAll('th, td').length
              if (cellCount > bestScore) {
                bestScore = cellCount
                chosen = table as HTMLTableElement
              }
            }
          }

          if (!chosen) return null

          const cleanCell = (el: Element): string =>
            (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CELL)

          const allTrs = Array.from(chosen.querySelectorAll('tr'))
          if (allTrs.length === 0) return null

          let headers: string[] = []
          let bodyStartIdx = 0

          const theadRow = chosen.querySelector('thead tr')
          if (theadRow) {
            headers = Array.from(theadRow.querySelectorAll('th, td'))
              .slice(0, MAX_COLS)
              .map(cleanCell)
            const firstBodyIdx = allTrs.findIndex((tr) => !tr.closest('thead'))
            bodyStartIdx = firstBodyIdx >= 0 ? firstBodyIdx : allTrs.length
          } else {
            const firstCells = Array.from(allTrs[0].querySelectorAll('th, td'))
            const hasTh = firstCells.some((c) => c.tagName.toLowerCase() === 'th')
            if (hasTh) {
              headers = firstCells.slice(0, MAX_COLS).map(cleanCell)
              bodyStartIdx = 1
            } else {
              const colCount = Math.min(MAX_COLS, firstCells.length)
              headers = Array.from({ length: colCount }, (_, i) => `Column ${i + 1}`)
              bodyStartIdx = 0
            }
          }

          const rows: string[][] = []
          for (let i = bodyStartIdx; i < allTrs.length && rows.length < capRows; i++) {
            const tr = allTrs[i]
            if (tr.closest('thead')) continue
            const cells = Array.from(tr.querySelectorAll('th, td'))
              .slice(0, MAX_COLS)
              .map(cleanCell)
            if (cells.length > 0) {
              rows.push(cells)
            }
          }

          const columnCount = Math.max(
            headers.length,
            rows.reduce((m, r) => Math.max(m, r.length), 0)
          )

          return { headers, rows, columnCount }
        },
        { targetRef: ref ?? null, capRows: rowCap }
      )

      if (!extracted) {
        const durationMs = Date.now() - start
        const error = 'No table found on this page.'
        logTool('extractTable', active.profileName, false, durationMs, error)
        return { ok: false, error, durationMs }
      }

      const csvEscape = (cell: string): string => {
        if (/[",\r\n]/.test(cell)) {
          return `"${cell.replace(/"/g, '""')}"`
        }
        return cell
      }

      const csvLines: string[] = []
      if (extracted.headers.length > 0) {
        csvLines.push(extracted.headers.map(csvEscape).join(','))
      }
      for (const row of extracted.rows) {
        csvLines.push(row.map(csvEscape).join(','))
      }
      const csvContent = '\uFEFF' + csvLines.join('\r\n')

      const extractsDir = resolve(this.paths.downloadsDir, profileId, 'extracts')
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const { filePath, finalName } = uniqueFilePath(extractsDir, `${timestamp}-table.csv`)
      writeFileSync(filePath, csvContent, 'utf8')
      const sizeBytes = statSync(filePath).size

      const meta = await getPageMeta(active.page)
      insertDownloadRow(this.db, {
        id: randomUUID(),
        profileId,
        taskId,
        filename: finalName,
        path: filePath,
        sourceUrl: meta.url || null,
        sizeBytes,
        createdAt: new Date().toISOString()
      })

      const durationMs = Date.now() - start
      logTool('extractTable', active.profileName, true, durationMs)
      return {
        ok: true,
        ...meta,
        durationMs,
        filename: finalName,
        filePath,
        rowCount: extracted.rows.length,
        columnCount: extracted.columnCount,
        headers: extracted.headers,
        previewRows: extracted.rows.slice(0, 5)
      }
    } catch (err) {
      const durationMs = Date.now() - start
      const error = formatError(err, 'Failed to extract table.')
      logTool('extractTable', active.profileName, false, durationMs, error)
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
