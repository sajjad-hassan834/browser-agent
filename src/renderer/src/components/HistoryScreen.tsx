import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, History, RotateCcw } from 'lucide-react'
import type { NavScreen, TaskRecord, TaskStatus, TaskWithSteps, UsageSummary } from '@shared/types'

interface HistoryScreenProps {
  onNavigate: (screen: NavScreen) => void
}

const STATUS_BADGE: Record<TaskStatus, { label: string; className: string }> = {
  running: { label: 'Running', className: 'bg-blue-50 text-blue-700' },
  waiting_approval: { label: 'Waiting approval', className: 'bg-amber-50 text-amber-800' },
  needs_user: { label: 'Needs user', className: 'bg-amber-50 text-amber-800' },
  paused: { label: 'Paused', className: 'bg-slate-100 text-slate-700' },
  completed: { label: 'Completed', className: 'bg-emerald-50 text-emerald-700' },
  stopped: { label: 'Stopped', className: 'bg-slate-100 text-slate-700' },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-700' }
}

function formatDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return '—'
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return '—'
  return `${(ms / 1000).toFixed(1)}s`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

export function HistoryScreen({ onNavigate }: HistoryScreenProps): React.JSX.Element {
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [expandedDetails, setExpandedDetails] = useState<Record<string, TaskWithSteps>>({})
  const [retryError, setRetryError] = useState<string | null>(null)
  const [followUpText, setFollowUpText] = useState('')
  const [followUpBusyId, setFollowUpBusyId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([window.api.tasks.list(), window.api.tasks.usageSummary()])
      .then(([list, sum]) => {
        if (active) {
          setTasks(list)
          setSummary(sum)
          setLoading(false)
        }
      })
      .catch(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function toggleExpand(taskId: string): Promise<void> {
    if (expandedId === taskId) {
      setExpandedId(null)
      return
    }
    setExpandedId(taskId)
    if (!expandedDetails[taskId]) {
      const full = await window.api.tasks.get(taskId)
      if (full) {
        setExpandedDetails((prev) => ({ ...prev, [taskId]: full }))
      }
    }
  }

  async function handleRetry(taskId: string): Promise<void> {
    setRetryError(null)
    const res = await window.api.agent.retryTask(taskId)
    if (!res.ok) {
      setRetryError(res.error)
    } else {
      onNavigate('new-task')
    }
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">History</h1>
          <p className="mt-1 text-sm text-slate-500">
            Review past browser agent runs, steps, and usage totals.
          </p>
        </div>

        {summary && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Tasks (Today / Month)</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">
                {summary.tasksToday} / {summary.tasksMonth}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Completed / Failed</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">
                <span className="text-emerald-700">{summary.completedTotal}</span> /{' '}
                <span className="text-red-700">{summary.failedTotal}</span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Model Cost (Today / Month)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900">
                ${summary.costTodayUsd.toFixed(4)} / ${summary.costMonthUsd.toFixed(4)}
              </div>
            </div>
          </div>
        )}

        {retryError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
            {retryError}
          </div>
        )}

        {loading ? (
          <div className="flex min-h-80 items-center justify-center rounded-xl border border-slate-200 bg-white p-10 text-sm text-slate-400">
            Loading task history…
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <History className="h-5 w-5" />
            </div>
            <p className="mt-4 text-sm font-medium text-slate-600">No tasks yet</p>
          </div>
        ) : (
          <div className="space-y-3">
            {tasks.map((task) => {
              const badge = STATUS_BADGE[task.status]
              const isExpanded = expandedId === task.id
              const detail = expandedDetails[task.id]
              const canRetry =
                task.status === 'completed' || task.status === 'failed' || task.status === 'stopped'

              return (
                <div
                  key={task.id}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs"
                >
                  <div className="flex items-center justify-between gap-4 px-5 py-4">
                    <button
                      type="button"
                      onClick={() => void toggleExpand(task.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-start gap-3 text-left"
                    >
                      {isExpanded ? (
                        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">{task.goal}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                          <span>Profile: {task.profileName ?? 'Deleted profile'}</span>
                          <span>{formatDate(task.createdAt)}</span>
                          <span>Duration: {formatDuration(task.createdAt, task.finishedAt)}</span>
                          <span>
                            Tokens:{' '}
                            {task.promptTokens !== null && task.completionTokens !== null
                              ? (task.promptTokens + task.completionTokens).toLocaleString()
                              : '—'}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="font-mono text-xs text-slate-600">
                        ${task.costUsd.toFixed(4)}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => void handleRetry(task.id)}
                          title={
                            task.hadAttachments
                              ? 'Retry task (attachments are not carried over)'
                              : 'Retry task'
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="space-y-4 border-t border-slate-100 bg-slate-50/50 px-5 py-4 text-xs">
                      {task.hadAttachments && (
                        <p className="text-[11px] text-slate-500">
                          Note: Original task included file attachments (attachments are not carried
                          over on Retry).
                        </p>
                      )}

                      {task.result && (
                        <div>
                          <div className="font-semibold text-slate-700">Result</div>
                          <p className="mt-1 whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 text-slate-800">
                            {task.result}
                          </p>
                        </div>
                      )}

                      {(task.status === 'completed' ||
                        task.status === 'failed' ||
                        task.status === 'stopped') && (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault()
                            if (!followUpText.trim()) return
                            setFollowUpBusyId(task.id)
                            const res = await window.api.agent.continueTask(task.id, followUpText)
                            setFollowUpBusyId(null)
                            if (!res.ok) {
                              setRetryError(res.error)
                            } else {
                              setFollowUpText('')
                              onNavigate('new-task')
                            }
                          }}
                          className="flex gap-2"
                        >
                          <input
                            type="text"
                            value={followUpText}
                            onChange={(e) => setFollowUpText(e.target.value)}
                            placeholder="Continue or ask a follow-up from this task…"
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={followUpBusyId === task.id}
                            className="cursor-pointer rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                          >
                            {followUpBusyId === task.id ? 'Starting…' : 'Continue'}
                          </button>
                        </form>
                      )}

                      <div>
                        <div className="font-semibold text-slate-700">
                          Steps {detail ? `(${detail.steps.length})` : ''}
                        </div>
                        {!detail ? (
                          <p className="mt-1 text-slate-400">Loading steps…</p>
                        ) : detail.steps.length === 0 ? (
                          <p className="mt-1 text-slate-400">No steps recorded.</p>
                        ) : (
                          <div className="mt-2 space-y-1.5">
                            {detail.steps.map((step) => (
                              <div
                                key={step.id}
                                className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2"
                              >
                                <div className="flex min-w-0 items-center gap-2">
                                  <span className="font-mono font-semibold text-slate-400">
                                    #{step.stepIndex}
                                  </span>
                                  <span className="font-mono font-medium text-slate-800">
                                    {step.tool}
                                  </span>
                                  <span className="truncate text-slate-600">{step.detail}</span>
                                </div>
                                <span className="shrink-0 text-[11px] text-slate-400">
                                  {formatDate(step.createdAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
