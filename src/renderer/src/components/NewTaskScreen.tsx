import { useEffect, useState } from 'react'
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Globe,
  HelpCircle,
  Paperclip,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  X,
  XCircle
} from 'lucide-react'
import type {
  ActiveTaskState,
  ApprovalDecision,
  CostMode,
  PickedAttachment,
  Profile,
  TaskStatus
} from '@shared/types'
import { ManualBrowserTestPanel } from './ManualBrowserTestPanel'

const COST_MODES: Array<{ id: CostMode; label: string; description: string }> = [
  { id: 'economy', label: 'Economy', description: 'Compact snapshot, max 15 steps' },
  { id: 'balanced', label: 'Balanced', description: 'Standard snapshot & configured model' },
  { id: 'best', label: 'Best', description: 'Larger snapshot & stronger model' }
]

const EXAMPLE_COMMANDS = [
  'Open Gmail, find the latest invoice from AWS, and download the PDF.',
  'Go to Wikipedia, search for Lahore, and tell me the population figure mentioned on the page.',
  'Open GitHub notifications and list pull requests waiting for my review.'
]

const STATUS_BADGE: Record<TaskStatus, { label: string; className: string }> = {
  running: { label: 'Running', className: 'bg-blue-50 text-blue-700' },
  waiting_approval: { label: 'Approval needed', className: 'bg-amber-50 text-amber-800' },
  needs_user: { label: 'Waiting for you', className: 'bg-amber-50 text-amber-800' },
  paused: { label: 'Paused', className: 'bg-slate-100 text-slate-700' },
  completed: { label: 'Completed', className: 'bg-emerald-50 text-emerald-700' },
  stopped: { label: 'Stopped', className: 'bg-slate-100 text-slate-700' },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-700' }
}

export function NewTaskScreen(): React.JSX.Element {
  const [command, setCommand] = useState('')
  const [costMode, setCostMode] = useState<CostMode>('balanced')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [selectedProfileId, setSelectedProfileId] = useState('')
  const [hasApiKey, setHasApiKey] = useState(false)
  const [costCapUsd, setCostCapUsd] = useState(0.2)
  const [developerMode, setDeveloperMode] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [timeline, setTimeline] = useState<ActiveTaskState | null>(null)
  const [decisionBusy, setDecisionBusy] = useState(false)
  const [liveTick, setLiveTick] = useState(0)
  const [attachBusy, setAttachBusy] = useState(false)
  const [attachFeedback, setAttachFeedback] = useState<string | null>(null)
  const [userAnswer, setUserAnswer] = useState('')
  const [attachments, setAttachments] = useState<PickedAttachment[]>([])
  const [steerInput, setSteerInput] = useState('')
  const [steerFeedback, setSteerFeedback] = useState<string | null>(null)
  const [followUpInput, setFollowUpInput] = useState('')
  const [followUpError, setFollowUpError] = useState<string | null>(null)
  const [copiedResult, setCopiedResult] = useState(false)
  const [showStepDetails, setShowStepDetails] = useState(false)

  useEffect(() => {
    let active = true
    window.api.profiles
      .list()
      .then((list) => {
        if (!active) return
        setProfiles(list)
        if (list.length > 0) {
          setSelectedProfileId((prev) =>
            prev && list.some((p) => p.id === prev) ? prev : list[0].id
          )
        }
      })
      .catch(() => {})

    window.api.settings
      .get()
      .then((s) => {
        if (active) {
          setHasApiKey(s.hasApiKey)
          setCostCapUsd(s.costCapUsd)
          setDeveloperMode(s.developerMode)
        }
      })
      .catch(() => {})

    window.api.agent
      .getActiveState()
      .then((state) => {
        if (active && state) {
          setTimeline(state)
        }
      })
      .catch(() => {})

    const unsubProfile = window.api.profiles.onStatusChanged((event) => {
      setProfiles((prev) =>
        prev.map((p) =>
          p.id === event.profileId
            ? {
                ...p,
                status: event.status,
                lastUsedAt: event.lastUsedAt !== undefined ? event.lastUsedAt : p.lastUsedAt
              }
            : p
        )
      )
    })

    const unsubTask = window.api.agent.onTaskEvent((event) => {
      if (event.type === 'started') {
        setDecisionBusy(false)
        setUserAnswer('')
        setTimeline({
          taskId: event.taskId,
          profileId: event.profileId,
          profileName: event.profileName,
          goal: event.goal,
          status: 'running',
          steps: [],
          promptTokens: 0,
          completionTokens: 0,
          costUsd: 0,
          costEstimated: false
        })
      } else if (event.type === 'step') {
        setTimeline((prev) => {
          if (!prev || prev.taskId !== event.taskId) return prev
          const stepTokens =
            event.stepPromptTokens !== undefined && event.stepCompletionTokens !== undefined
              ? event.stepPromptTokens + event.stepCompletionTokens
              : undefined
          return {
            ...prev,
            steps: [
              ...prev.steps,
              {
                stepIndex: event.stepIndex,
                tool: event.tool,
                detail: event.detail,
                say: event.say,
                ok: event.ok,
                durationMs: event.durationMs,
                tokens: stepTokens
              }
            ],
            promptTokens: event.promptTokens,
            completionTokens: event.completionTokens,
            costUsd: event.costUsd,
            costEstimated: event.costEstimated,
            currentUrl: event.url ?? prev.currentUrl,
            currentTitle: event.title ?? prev.currentTitle,
            latestScreenshotUrl: event.screenshotPreviewDataUrl ?? prev.latestScreenshotUrl
          }
        })
      } else if (event.type === 'waiting_approval') {
        setDecisionBusy(false)
        setTimeline((prev) =>
          prev && prev.taskId === event.taskId
            ? { ...prev, status: 'waiting_approval', pendingApproval: event.approval }
            : prev
        )
      } else if (event.type === 'needs_user') {
        setDecisionBusy(false)
        setUserAnswer('')
        setTimeline((prev) =>
          prev && prev.taskId === event.taskId
            ? {
                ...prev,
                status: 'needs_user',
                pendingQuestion: event.question,
                pendingOptions: event.options
              }
            : prev
        )
      } else if (event.type === 'paused') {
        setDecisionBusy(false)
        setTimeline((prev) =>
          prev && prev.taskId === event.taskId ? { ...prev, status: 'paused' } : prev
        )
      } else if (event.type === 'resumed') {
        setDecisionBusy(false)
        setTimeline((prev) =>
          prev && prev.taskId === event.taskId
            ? {
                ...prev,
                status: 'running',
                pendingApproval: undefined,
                pendingQuestion: undefined,
                pendingOptions: undefined
              }
            : prev
        )
      } else if (event.type === 'progress') {
        setTimeline((prev) =>
          prev && prev.taskId === event.taskId
            ? { ...prev, progressText: event.text, progressStartedAt: event.startedAt }
            : prev
        )
      } else if (event.type === 'finished') {
        setDecisionBusy(false)
        setTimeline((prev) => {
          if (!prev || prev.taskId !== event.taskId) return prev
          return {
            ...prev,
            status: event.status,
            result: event.result,
            costUsd: event.costUsd,
            costEstimated: event.costEstimated,
            promptTokens: event.promptTokens,
            completionTokens: event.completionTokens,
            durationMs: event.durationMs,
            canContinue: true,
            pendingApproval: undefined,
            pendingQuestion: undefined,
            pendingOptions: undefined
          }
        })
      }
    })

    return () => {
      active = false
      unsubProfile()
      unsubTask()
    }
  }, [])

  const selectedProfile = profiles.find((p) => p.id === selectedProfileId)
  const isActiveTask =
    timeline?.status === 'running' ||
    timeline?.status === 'waiting_approval' ||
    timeline?.status === 'needs_user' ||
    timeline?.status === 'paused'

  useEffect(() => {
    if (timeline?.status !== 'running') return
    const id = setInterval(() => setLiveTick((t) => t + 1), 1000)
    return () => clearInterval(id)
  }, [timeline?.status])

  let disabledHint: string | null = null
  if (!selectedProfile) disabledHint = 'Create and select a profile first.'
  else if (selectedProfile.status === 'manual_login') {
    disabledHint = 'Manual login open — finish signing in, then close that Chrome window.'
  } else if (!hasApiKey) disabledHint = 'Add your model API key in Settings first.'
  else if (!command.trim()) disabledHint = 'Describe a task to run.'
  else if (isActiveTask) disabledHint = 'A task is currently active.'

  const canRun = disabledHint === null
  const lowCostCapWarning = costCapUsd <= 0.05

  async function handleRun(): Promise<void> {
    if (!canRun || !selectedProfile) return
    setRunError(null)
    const tokens = attachments.map((a) => a.token)
    const res = await window.api.agent.runTask(selectedProfile.id, command, tokens, costMode)
    if (!res.ok) {
      setRunError(res.error)
    } else {
      setAttachments([])
    }
  }

  async function handleAttachFiles(): Promise<void> {
    const picked = await window.api.files.pickAttachments()
    if (picked.length > 0) {
      setAttachments((prev) => [...prev, ...picked])
    }
  }

  async function handleStop(): Promise<void> {
    if (!timeline || decisionBusy) return
    setDecisionBusy(true)
    await window.api.agent.stopTask(timeline.taskId)
    setDecisionBusy(false)
  }

  async function handlePause(): Promise<void> {
    if (!timeline || decisionBusy) return
    setDecisionBusy(true)
    await window.api.agent.pauseTask(timeline.taskId)
    setDecisionBusy(false)
  }

  async function handleResumePause(): Promise<void> {
    if (!timeline || decisionBusy) return
    setDecisionBusy(true)
    await window.api.agent.resumeTask(timeline.taskId)
    setDecisionBusy(false)
  }

  async function handleApproval(decision: ApprovalDecision): Promise<void> {
    if (!timeline || decisionBusy) return
    setDecisionBusy(true)
    await window.api.agent.resolveApproval(timeline.taskId, decision)
  }

  async function handleAnswerUser(chosenOption?: string): Promise<void> {
    if (!timeline || decisionBusy) return
    setDecisionBusy(true)
    await window.api.agent.answerUser(timeline.taskId, chosenOption ?? userAnswer)
  }

  async function handleRetryTask(): Promise<void> {
    if (!timeline || isActiveTask) return
    await window.api.agent.retryTask(timeline.taskId)
  }

  async function handleBringChromeToFront(): Promise<void> {
    const pid = timeline?.profileId ?? selectedProfile?.id
    if (!pid) return
    await window.api.profiles.focus(pid)
  }

  async function handleOpenProfile(profileId: string): Promise<void> {
    await window.api.profiles.open(profileId)
  }

  return (
    <div className="flex h-full flex-col md:flex-row">
      <div className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-2xl space-y-6">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">New Task</h1>
            <p className="mt-1 text-sm text-slate-500">
              Choose a Chrome profile, describe what you want done, and click Run.
            </p>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="profile-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  Browser Profile
                </label>
                <select
                  id="profile-select"
                  disabled={profiles.length === 0}
                  value={profiles.length === 0 ? '' : selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm ${
                    profiles.length === 0
                      ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500'
                      : 'border-slate-300 bg-white text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15'
                  }`}
                >
                  {profiles.length === 0 ? (
                    <option value="">No profiles yet</option>
                  ) : (
                    profiles.map((profile) => (
                      <option key={profile.id} value={profile.id}>
                        {profile.name}
                        {profile.accountLabel ? ` (${profile.accountLabel})` : ''} ·{' '}
                        {profile.sourceType === 'clone'
                          ? 'Agent copy'
                          : profile.sourceType === 'chrome'
                            ? 'Chrome profile'
                            : 'App profile'}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="block text-xs font-medium text-slate-700">Cost Mode</span>
                  <span className="text-[11px] text-slate-400">
                    {COST_MODES.find((m) => m.id === costMode)?.description}
                  </span>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Cost Mode"
                  className="mt-1.5 grid grid-cols-3 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                >
                  {COST_MODES.map((mode) => {
                    const selected = costMode === mode.id
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        title={mode.description}
                        onClick={() => setCostMode(mode.id)}
                        className={`cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          selected
                            ? 'bg-white text-blue-600 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {mode.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="task-command" className="block text-xs font-medium text-slate-700">
                What should the agent do?
              </label>
              <textarea
                id="task-command"
                rows={5}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Describe the task in plain English…"
                className="mt-1.5 w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleAttachFiles()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  Attach files
                </button>
                {attachments.map((att) => (
                  <span
                    key={att.token}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs text-slate-700"
                  >
                    <span className="max-w-44 truncate font-medium">{att.name}</span>
                    <span className="text-[11px] text-slate-500">
                      ({Math.max(1, Math.round(att.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() =>
                        setAttachments((prev) => prev.filter((a) => a.token !== att.token))
                      }
                      className="cursor-pointer rounded-full p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            {lowCostCapWarning && (
              <p className="text-xs text-amber-700">
                Note: Cost cap is set low (${costCapUsd.toFixed(2)}) — multi-step tasks may stop
                early.
              </p>
            )}

            {runError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{runError}</span>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs text-slate-400">
                {disabledHint ?? 'Ready to run.'}
              </span>
              <div className="flex items-center gap-2">
                {isActiveTask && (
                  <>
                    {timeline?.status === 'running' && (
                      <button
                        type="button"
                        disabled={decisionBusy}
                        onClick={() => void handlePause()}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={decisionBusy}
                      onClick={() => void handleStop()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-red-700"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Stop
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={!canRun}
                  onClick={() => void handleRun()}
                  className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors ${
                    canRun
                      ? 'cursor-pointer bg-blue-600 hover:bg-blue-700'
                      : 'cursor-not-allowed bg-blue-600/40 opacity-70'
                  }`}
                >
                  <Play className="h-4 w-4" />
                  Run
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Try an Example
            </div>
            <div className="flex flex-wrap gap-2">
              {EXAMPLE_COMMANDS.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setCommand(example)}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-600 transition-colors hover:border-blue-300 hover:bg-blue-50/40 hover:text-slate-900"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>

          {developerMode && (
            <ManualBrowserTestPanel profile={selectedProfile} onOpenProfile={handleOpenProfile} />
          )}
        </div>
      </div>

      {/* Live Browser View + Activity Timeline */}
      <aside className="flex w-full flex-col border-t border-slate-200 bg-white md:w-80 md:border-t-0 md:border-l lg:w-96">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">Activity</h2>
          </div>

          {timeline && (
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[timeline.status].className}`}
              >
                {STATUS_BADGE[timeline.status].label}
              </span>
              {timeline.status === 'running' && (
                <button
                  type="button"
                  disabled={decisionBusy}
                  onClick={() => void handlePause()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Pause className="h-3 w-3" />
                  Pause
                </button>
              )}
              {isActiveTask && (
                <button
                  type="button"
                  disabled={decisionBusy}
                  onClick={() => void handleStop()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Square className="h-3 w-3" />
                  Stop
                </button>
              )}
            </div>
          )}
        </div>

        {!timeline ? (
          <div className="flex flex-1 items-center justify-center p-6 text-center">
            <p className="max-w-xs text-sm text-slate-400">
              Live browser preview and steps will appear here while a task runs
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>
                Tokens:{' '}
                <span className="font-mono font-medium text-slate-900">
                  {(timeline.promptTokens + timeline.completionTokens).toLocaleString()}
                </span>
              </span>
              <span>
                Cost:{' '}
                <span className="font-mono font-medium text-slate-900">
                  ${timeline.costUsd.toFixed(4)}
                  {timeline.costEstimated ? ' (est.)' : ''}
                </span>
              </span>
            </div>

            {/* Live Browser View */}
            {(timeline.latestScreenshotUrl || timeline.currentUrl) && (
              <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                {timeline.currentUrl && (
                  <div className="border-b border-slate-200 bg-white px-2.5 py-1.5 text-[11px]">
                    {timeline.currentTitle && (
                      <div className="truncate font-medium text-slate-800">
                        {timeline.currentTitle}
                      </div>
                    )}
                    <div className="flex items-center gap-1 truncate font-mono text-slate-500">
                      <Globe className="h-3 w-3 shrink-0" />
                      <span className="truncate">{timeline.currentUrl}</span>
                    </div>
                  </div>
                )}
                {timeline.latestScreenshotUrl && (
                  <img
                    src={timeline.latestScreenshotUrl}
                    alt="Live browser preview"
                    className="max-h-44 w-full bg-slate-100 object-contain"
                  />
                )}
              </div>
            )}

            {/* Approval Card */}
            {timeline.status === 'waiting_approval' && timeline.pendingApproval && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-4 w-4 text-amber-700" />
                    <span>Approval required</span>
                  </div>
                  <span className="rounded bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                    {timeline.pendingApproval.categoryLabel}
                  </span>
                </div>

                <p className="text-sm font-medium text-slate-900">
                  {timeline.pendingApproval.summary}
                </p>

                <div className="space-y-0.5 text-[11px] text-amber-900/80">
                  <div>Element: {timeline.pendingApproval.elementName}</div>
                  <div className="truncate font-mono">{timeline.pendingApproval.url}</div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void handleApproval('approve_once')}
                    className="cursor-pointer rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Approve once
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void handleApproval('approve_task')}
                    className="cursor-pointer rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Approve for this task
                  </button>
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void handleApproval('reject')}
                    className="cursor-pointer rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </div>
            )}

            {/* ask_user Card with Options + Free Text */}
            {timeline.status === 'needs_user' && timeline.pendingQuestion && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-semibold">
                  <HelpCircle className="h-4 w-4 text-amber-700" />
                  <span>Waiting for you:</span>
                </div>
                <p className="text-sm text-slate-900">{timeline.pendingQuestion}</p>

                {timeline.pendingOptions && timeline.pendingOptions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {timeline.pendingOptions.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        disabled={decisionBusy}
                        onClick={() => void handleAnswerUser(opt)}
                        className="cursor-pointer rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <input
                    type="text"
                    value={userAnswer}
                    onChange={(e) => setUserAnswer(e.target.value)}
                    placeholder="Optional note or answer…"
                    className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-amber-900">
                    Do not type passwords or OTP codes here — enter them directly in Chrome.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void handleAnswerUser()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBringChromeToFront()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Bring Chrome to front
                  </button>
                </div>
              </div>
            )}

            {/* Manual Pause Card */}
            {timeline.status === 'paused' && (
              <div className="space-y-3 rounded-xl border border-slate-300 bg-slate-100 p-4 text-xs text-slate-800">
                <div className="font-semibold">Task paused</div>
                <p className="text-slate-600">
                  No model calls or browser actions will run until you resume.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={decisionBusy}
                    onClick={() => void handleResumePause()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Resume
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBringChromeToFront()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Bring Chrome to front
                  </button>
                </div>
              </div>
            )}

            {/* User Task Bubble */}
            <div className="flex justify-end">
              <div className="max-w-[90%] rounded-xl bg-blue-600 px-3.5 py-2 text-xs text-white shadow-xs">
                <div className="text-[10px] font-medium text-blue-100">{timeline.profileName}</div>
                <p className="mt-0.5 whitespace-pre-wrap">{timeline.goal}</p>
              </div>
            </div>

            <div className="space-y-2">
              {timeline.status === 'running' && timeline.progressText && (
                <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
                  <span className="font-medium">{timeline.progressText}</span>
                  {timeline.progressStartedAt !== undefined && (
                    <span className="font-mono text-[11px] text-blue-700" data-tick={liveTick}>
                      ({Math.max(0, Math.floor((Date.now() - timeline.progressStartedAt) / 1000))}s)
                    </span>
                  )}
                </div>
              )}

              {timeline.steps.length > 0 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowStepDetails((v) => !v)}
                    className="cursor-pointer text-[11px] text-slate-400 hover:text-slate-600"
                  >
                    {showStepDetails ? 'Hide technical details' : 'Show technical details'}
                  </button>
                </div>
              )}

              {timeline.steps.map((step) => (
                <div
                  key={step.stepIndex}
                  className="flex items-start gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs"
                >
                  <span className="mt-0.5 font-mono text-[11px] font-semibold text-slate-400">
                    #{step.stepIndex}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium text-slate-800">
                      {step.say || step.detail}
                    </p>
                    {showStepDetails && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                        <span>{step.tool}</span>
                        <span>·</span>
                        <span className="truncate">{step.detail}</span>
                        {step.tokens !== undefined && <span>· {step.tokens.toLocaleString()} tok</span>}
                        <span>· {step.durationMs}ms</span>
                      </div>
                    )}
                  </div>
                  {step.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                  )}
                </div>
              ))}
            </div>

            {/* Mid-task steering box while running */}
            {timeline.status === 'running' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!steerInput.trim()) return
                  const res = await window.api.agent.steerTask(timeline.taskId, steerInput)
                  if (res.ok) {
                    setSteerInput('')
                    setSteerFeedback('Guidance queued for next turn.')
                    setTimeout(() => setSteerFeedback(null), 2500)
                  }
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  value={steerInput}
                  onChange={(e) => setSteerInput(e.target.value)}
                  placeholder="Steer agent (queued for next turn)…"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="submit"
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Send
                </button>
              </form>
            )}
            {steerFeedback && (
              <p className="text-[11px] text-blue-700">{steerFeedback}</p>
            )}

            {!isActiveTask && timeline.result !== undefined && (
              <div
                className={`rounded-xl border p-4 text-xs ${
                  timeline.status === 'completed'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                    : timeline.status === 'stopped'
                      ? 'border-slate-200 bg-slate-100 text-slate-800'
                      : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{STATUS_BADGE[timeline.status].label}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(timeline.result ?? '')
                        setCopiedResult(true)
                        setTimeout(() => setCopiedResult(false), 1800)
                      }}
                      className="cursor-pointer rounded border border-black/10 bg-white/80 px-2 py-0.5 text-[11px] font-medium hover:bg-white"
                    >
                      {copiedResult ? 'Copied' : 'Copy result'}
                    </button>
                    {timeline.status === 'failed' && timeline.result.includes('Rate limit') && (
                      <button
                        type="button"
                        onClick={() => void handleRetryTask()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Retry later
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">
                  {timeline.result.split(/(https?:\/\/[^\s)]+)/g).map((part, i) =>
                    /^https?:\/\//.test(part) ? (
                      <a
                        key={i}
                        href={part}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-blue-500/60 hover:text-blue-700"
                      >
                        {part}
                      </a>
                    ) : (
                      <span key={i}>{part}</span>
                    )
                  )}
                </div>
                {timeline.status === 'failed' &&
                  timeline.result.includes('Close Chrome first') && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={attachBusy}
                        onClick={async () => {
                          setAttachBusy(true)
                          setAttachFeedback(null)
                          try {
                            const res = await window.api.attach.restartChrome()
                            setAttachFeedback(res.ok ? res.message : res.error)
                          } finally {
                            setAttachBusy(false)
                          }
                        }}
                        className="cursor-pointer rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {attachBusy ? 'Restarting Chrome…' : 'Enable attach mode (restart Chrome)'}
                      </button>
                      {attachFeedback && (
                        <span className="text-[11px] text-slate-700">{attachFeedback}</span>
                      )}
                    </div>
                  )}
                <div className="mt-3 flex items-center justify-between border-t border-black/10 pt-2 text-[11px] opacity-75">
                  <span>
                    {(timeline.promptTokens + timeline.completionTokens).toLocaleString()} tokens · $
                    {timeline.costUsd.toFixed(4)}
                    {timeline.costEstimated ? ' (est.)' : ''}
                  </span>
                  {timeline.durationMs !== undefined && (
                    <span>{(timeline.durationMs / 1000).toFixed(1)}s</span>
                  )}
                </div>

                {/* Continue / Ask follow-up */}
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!followUpInput.trim()) return
                    setFollowUpError(null)
                    const res = await window.api.agent.continueTask(timeline.taskId, followUpInput)
                    if (!res.ok) {
                      setFollowUpError(res.error)
                    } else {
                      setFollowUpInput('')
                    }
                  }}
                  className="mt-3 flex gap-1.5 border-t border-black/10 pt-3"
                >
                  <input
                    type="text"
                    value={followUpInput}
                    onChange={(e) => setFollowUpInput(e.target.value)}
                    placeholder="Continue or ask a follow-up…"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="cursor-pointer rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    Continue
                  </button>
                </form>
                {followUpError && (
                  <p className="mt-1 text-[11px] text-red-700">{followUpError}</p>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  )
}
