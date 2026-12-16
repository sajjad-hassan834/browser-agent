import { useState } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Camera,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  FileText,
  Globe,
  ScanSearch,
  Table2
} from 'lucide-react'
import type { ExtractTableResult, PageSnapshot, Profile, SnapshotElement } from '@shared/types'

interface ManualBrowserTestPanelProps {
  profile: Profile | undefined
  onOpenProfile: (profileId: string) => Promise<void>
}

interface ActionLogEntry {
  action: string
  ok: boolean
  url?: string
  title?: string
  durationMs: number
  detail?: string
}

function isTextInputElement(el: SnapshotElement): boolean {
  if (el.tag === 'textarea') return true
  if (el.tag === 'input') {
    return (
      el.type !== 'checkbox' &&
      el.type !== 'radio' &&
      el.type !== 'submit' &&
      el.type !== 'button' &&
      el.type !== 'reset'
    )
  }
  return el.role === 'textbox'
}

export function ManualBrowserTestPanel({
  profile,
  onOpenProfile
}: ManualBrowserTestPanelProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(true)
  const [urlInput, setUrlInput] = useState('https://example.com')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastLog, setLastLog] = useState<ActionLogEntry | null>(null)
  const [snapshot, setSnapshot] = useState<PageSnapshot | null>(null)
  const [extractedText, setExtractedText] = useState<{
    text: string
    truncated: boolean
  } | null>(null)
  const [screenshot, setScreenshot] = useState<{
    filePath: string
    previewDataUrl: string
  } | null>(null)
  const [tableResult, setTableResult] = useState<Extract<ExtractTableResult, { ok: true }> | null>(
    null
  )
  const [typeValues, setTypeValues] = useState<Record<string, string>>({})
  const [submitFlags, setSubmitFlags] = useState<Record<string, boolean>>({})

  async function runTool<T extends { ok: boolean; durationMs: number }>(
    actionName: string,
    fn: () => Promise<T>,
    onSuccess?: (res: Extract<T, { ok: true }>) => void
  ): Promise<void> {
    if (!profile) {
      setError('Select a profile first.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fn()
      if (!res.ok) {
        const fail = res as unknown as { error: string; durationMs: number }
        setError(fail.error)
        setLastLog({
          action: actionName,
          ok: false,
          durationMs: fail.durationMs,
          detail: fail.error
        })
      } else {
        const okRes = res as Extract<T, { ok: true }> & { url?: string; title?: string }
        setLastLog({
          action: actionName,
          ok: true,
          url: okRes.url,
          title: okRes.title,
          durationMs: okRes.durationMs
        })
        onSuccess?.(okRes)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected tool error.'
      setError(message)
      setLastLog({ action: actionName, ok: false, durationMs: 0, detail: message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between px-5 py-3.5 text-left"
      >
        <div className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-500" />
          )}
          <span className="text-sm font-semibold text-slate-900">Manual browser test</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
            Step 3 tools
          </span>
        </div>

        {profile ? (
          <span className="text-xs text-slate-500">
            {profile.name}:{' '}
            <span
              className={
                profile.status === 'open' ? 'font-medium text-emerald-600' : 'text-slate-600'
              }
            >
              {profile.status}
            </span>
          </span>
        ) : (
          <span className="text-xs text-slate-400">No profile selected</span>
        )}
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-slate-200 p-5">
          {profile && profile.status !== 'open' && (
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
              <span>Profile &ldquo;{profile.name}&rdquo; is {profile.status}.</span>
              <button
                type="button"
                disabled={busy || profile.status === 'opening'}
                onClick={() => void onOpenProfile(profile.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open profile
              </button>
            </div>
          )}

          {/* URL Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!profile) return
              void runTool(`goto ${urlInput}`, () => window.api.browser.goto(profile.id, urlInput))
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Globe className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
              <input
                type="text"
                aria-label="Test URL"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com"
                className="w-full rounded-lg border border-slate-300 py-1.5 pr-3 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>
            <button
              type="submit"
              disabled={busy || !profile}
              className="cursor-pointer rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Go
            </button>
          </form>

          {/* Action toolbar */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'snapshot',
                  () => window.api.browser.snapshot(profile.id),
                  (res) => setSnapshot(res.snapshot)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ScanSearch className="h-3.5 w-3.5" />
              Snapshot
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractText',
                  () => window.api.browser.extractText(profile.id),
                  (res) => setExtractedText({ text: res.text, truncated: res.truncated })
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Extract text
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'screenshot',
                  () => window.api.browser.screenshot(profile.id),
                  (res) =>
                    setScreenshot({ filePath: res.filePath, previewDataUrl: res.previewDataUrl })
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Camera className="h-3.5 w-3.5" />
              Screenshot
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool('scroll up', () => window.api.browser.scroll(profile.id, 'up', 'page'))
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              Scroll up
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool('scroll down', () =>
                  window.api.browser.scroll(profile.id, 'down', 'page')
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Scroll down
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool(
                  'extractTable',
                  () => window.api.browser.extractTable(profile.id),
                  (res) => setTableResult(res)
                )
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Table2 className="h-3.5 w-3.5" />
              Extract table
            </button>

            <button
              type="button"
              disabled={busy || !profile}
              onClick={() =>
                profile &&
                void runTool('pressKey Enter', () => window.api.browser.pressKey(profile.id, 'Enter'))
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CornerDownLeft className="h-3.5 w-3.5" />
              Press Enter
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {lastLog && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-800">
                  Last action: <span className="font-mono">{lastLog.action}</span>
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 font-medium ${
                      lastLog.ok
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-red-100 text-red-700'
                    }`}
                  >
                    {lastLog.ok ? 'ok' : 'error'}
                  </span>
                  <span className="text-slate-500">{lastLog.durationMs} ms</span>
                </div>
              </div>
              {lastLog.url && (
                <div className="mt-1 truncate text-slate-600">
                  URL: <span className="font-mono">{lastLog.url}</span>
                </div>
              )}
              {lastLog.title && (
                <div className="truncate text-slate-600">Title: {lastLog.title}</div>
              )}
            </div>
          )}

          {snapshot && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold text-slate-800">
                  Snapshot Elements ({snapshot.elements.length})
                </span>
                <span className="font-mono text-slate-500">
                  {snapshot.snapshotChars.toLocaleString()} chars
                </span>
              </div>

              <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {snapshot.elements.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-400">
                    No visible interactive elements found.
                  </div>
                ) : (
                  snapshot.elements.map((el) => {
                    const isInput = isTextInputElement(el)
                    return (
                      <div key={el.ref} className="flex flex-col gap-2 px-3 py-2 text-xs">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy || !profile}
                            onClick={() =>
                              profile &&
                              void runTool(`click ${el.ref}`, () =>
                                window.api.browser.click(profile.id, el.ref)
                              )
                            }
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left hover:text-blue-600 disabled:cursor-not-allowed"
                          >
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              {el.ref}
                            </span>
                            <span className="shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700">
                              {el.type ? `${el.role} · ${el.type}` : el.role}
                            </span>
                            <span className="truncate text-slate-800">
                              {el.name || el.placeholder || '(unnamed)'}
                            </span>
                            {el.value !== undefined && (
                              <span className="truncate font-mono text-[11px] text-slate-400">
                                = {el.value}
                              </span>
                            )}
                          </button>
                        </div>

                        {isInput && (
                          <div className="flex items-center gap-2 pl-7">
                            <input
                              type={el.type === 'password' ? 'password' : 'text'}
                              value={typeValues[el.ref] ?? ''}
                              onChange={(e) =>
                                setTypeValues((prev) => ({ ...prev, [el.ref]: e.target.value }))
                              }
                              placeholder={el.type === 'password' ? 'Password…' : 'Text to type…'}
                              className="flex-1 rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                            <label className="flex items-center gap-1 text-[11px] text-slate-600">
                              <input
                                type="checkbox"
                                checked={Boolean(submitFlags[el.ref])}
                                onChange={(e) =>
                                  setSubmitFlags((prev) => ({
                                    ...prev,
                                    [el.ref]: e.target.checked
                                  }))
                                }
                              />
                              Submit
                            </label>
                            <button
                              type="button"
                              disabled={busy || !profile}
                              onClick={() =>
                                profile &&
                                void runTool(`type ${el.ref}`, () =>
                                  window.api.browser.type(
                                    profile.id,
                                    el.ref,
                                    typeValues[el.ref] ?? '',
                                    Boolean(submitFlags[el.ref])
                                  )
                                )
                              }
                              className="cursor-pointer rounded bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Type
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {extractedText && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">Extracted Text</span>
                {extractedText.truncated && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">
                    Truncated
                  </span>
                )}
              </div>
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-700">
                {extractedText.text || '(empty)'}
              </pre>
            </div>
          )}

          {tableResult && (
            <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <div className="font-semibold text-slate-800">
                Extracted Table ({tableResult.rowCount} rows × {tableResult.columnCount} cols)
              </div>
              <div className="font-mono text-[11px] text-slate-600">
                Saved: {tableResult.filename}
              </div>
            </div>
          )}

          {screenshot && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-800">Screenshot Preview</div>
              <div className="truncate font-mono text-[11px] text-slate-500">
                {screenshot.filePath}
              </div>
              <img
                src={screenshot.previewDataUrl}
                alt="Captured page screenshot"
                className="max-h-64 w-full rounded-lg border border-slate-200 object-contain bg-slate-100"
              />
            </div>
          )}
        </div>
      )}
    </section>
  )
}
