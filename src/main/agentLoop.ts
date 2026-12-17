import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { BrowserWindow, Notification } from 'electron'
import type {
  ActionResult,
  ActiveTaskState,
  AppSettings,
  ApprovalCategory,
  ApprovalDecision,
  ApprovalRequest,
  CostMode,
  PageSnapshot,
  RunTaskResult,
  SnapshotElement,
  TaskEvent,
  TaskStatus
} from '../shared/types'
import { IPC_CHANNELS } from '../shared/ipc'
import type { BrowserManager } from './browserManager'
import type { BrowserTools } from './browserTools'
import {
  listDownloads,
  resolveAttachmentTokens,
  type StoredAttachment
} from './downloads'
import { callChatCompletions, type ChatMessage, type ToolDefinition } from './modelClient'
import { getProfileRow, isDomainAllowed, listProfileRows, toProfile } from './profiles'
import { getDecryptedApiKey, getSettings } from './settings'
import {
  createTaskRow,
  finishTaskRow,
  getTaskWithSteps,
  insertTaskStepRow,
  updateTaskStatus
} from './tasks'

const ACTION_TOOLS = new Set(['goto', 'click', 'type', 'select', 'press_key', 'scroll', 'upload_file'])

const PAYMENT_RE =
  /\b(pay|payment|checkout|place\s+order|confirm\s+order|transfer|buy\s+now|purchase|complete\s+order)\b/i
const DELETE_RE = /\b(delete|remove|erase|destroy|deactivate)\b/i
const SUBMIT_RE = /\b(submit|send|post|publish|share|reply|compose)\b/i
const SEARCH_RE = /\b(search|find|query|filter|lookup)\b/i

const CATEGORY_LABELS: Record<ApprovalCategory, string> = {
  submit: 'Submit / Send / Post',
  delete: 'Delete / Remove',
  payment: 'Payment / Checkout',
  upload: 'File Upload',
  domain: 'Outside Allowed Domains'
}

const SYSTEM_PROMPT = `You are Browser Agent, an autonomous assistant controlling a real Google Chrome browser through tools.

Rules:
1. Call one tool at a time.
2. Element refs (e1, e2, ...) are only valid from the latest snapshot.
3. After navigation or action tools (goto, click, type, select, press_key, scroll), you automatically receive a fresh compact snapshot.
4. Never invent or guess page content. Call finish(result) only with evidence you actually observed.
5. "my X" (my channel, my inbox, my orders, my analytics, etc.) means the account in THIS profile. Check signed-in state first before searching the public web.
6. If the page is signed out (Auth: SIGNED_OUT or Sign in button/login wall) and the task needs the user's account, call ask_user with options ["I'll sign in now", "Cancel"] telling the user to sign in once in this browser. NEVER ask for a channel URL, handle, or account name as a substitute for signing in.
7. NEVER ask the user to type passwords or OTP codes in the answer box — always tell them to enter them directly in Chrome.
8. Before creating accounts, submitting forms, or taking irreversible actions, call ask_user with 2-4 options instead of guessing.
9. If a site blocks automated sign-in (e.g. "This browser or app may not be secure"), stop retrying login and tell the user to use "Log in manually" on the profile.
10. If the user attached files, reference them by attachmentIndex in upload_file; never invent paths.
11. Be economical with steps.`

const AGENT_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'goto',
      description: 'Navigate the active browser tab to an http/https URL.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Destination URL (http://, https://, or domain).' }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'click',
      description: 'Click an interactive element by its ref from the latest snapshot.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref such as e1.' }
        },
        required: ['ref']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'type',
      description: 'Type text into an input, textarea, or contenteditable element by ref.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref such as e3.' },
          text: { type: 'string', description: 'Text to fill into the element.' },
          submit: { type: 'boolean', description: 'Press Enter after typing (default false).' }
        },
        required: ['ref', 'text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'select',
      description: 'Select an option in a <select> dropdown by visible label, value, or 0-based index.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref of the <select>.' },
          value: { type: 'string', description: 'Option label, value, or index.' }
        },
        required: ['ref', 'value']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'press_key',
      description: 'Press a keyboard key (Enter, Tab, Escape, ArrowUp/Down/Left/Right, etc.).',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key name or single character.' }
        },
        required: ['key']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'scroll',
      description: 'Scroll the active page up or down.',
      parameters: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['up', 'down'] },
          amount: { type: 'string', enum: ['page', 'half'] }
        },
        required: ['direction']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'wait',
      description: 'Wait 0 to 10 seconds.',
      parameters: {
        type: 'object',
        properties: {
          seconds: { type: 'number', description: 'Seconds to wait (0-10).' }
        },
        required: ['seconds']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'extract_text',
      description: 'Extract visible text from the current page (capped).',
      parameters: {
        type: 'object',
        properties: {
          max_chars: { type: 'number', description: 'Optional max character cap (default 2500).' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'extract_table',
      description: 'Extract the largest HTML table to CSV and return headers + 5-row preview.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Optional element ref inside the target table.' },
          max_rows: { type: 'number', description: 'Optional row cap (default 500).' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_downloads',
      description: 'List recent downloaded files for this profile (metadata only).',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'upload_file',
      description: 'Upload one of the user-attached files by attachmentIndex to a file input ref.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref of the file input or upload button.' },
          attachmentIndex: { type: 'number', description: '0-based index of the attached file.' }
        },
        required: ['ref', 'attachmentIndex']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'screenshot',
      description: 'Save a local screenshot of the current page.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'snapshot',
      description: 'Take a fresh snapshot of interactive elements on the current page.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'ask_user',
      description:
        'Pause and ask the user to handle CAPTCHA/OTP/login in Chrome or choose between 2-4 options.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Clear instruction or question for the user.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional 2-4 quick-choice buttons for the user.'
          }
        },
        required: ['question']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Complete the task with the final observed answer or outcome.',
      parameters: {
        type: 'object',
        properties: {
          result: { type: 'string', description: 'Final answer grounded in observed page content.' }
        },
        required: ['result']
      }
    }
  }
]

function formatElementLine(el: SnapshotElement): string {
  const parts = [`[${el.ref}]`, el.role]
  if (el.name) parts.push(`"${el.name}"`)
  if (el.type) parts.push(`type=${el.type}`)
  if (el.isSubmit) parts.push('submit')
  if (el.placeholder && el.placeholder !== el.name) parts.push(`placeholder="${el.placeholder}"`)
  if (el.value !== undefined) parts.push(`value="${el.value}"`)
  if (el.checked !== undefined) parts.push(`checked=${el.checked}`)
  if (el.disabled) parts.push('disabled')
  return parts.join(' ')
}

function formatCompactSnapshot(snap: PageSnapshot, maxChars = 6000): string {
  const lines = [`URL: ${snap.url}`, `Title: ${snap.title}`]
  if (snap.authSignal?.signedOut) {
    lines.push(`Auth: SIGNED_OUT (${snap.authSignal.reason ?? 'Sign in required'})`)
  }
  if (snap.headings.length > 0) {
    lines.push(`Headings: ${snap.headings.join(' | ')}`)
  }
  lines.push('Elements:')
  if (snap.elements.length === 0) {
    lines.push('(none)')
  } else {
    for (const el of snap.elements) {
      lines.push(formatElementLine(el))
    }
  }
  if (snap.textSummary) {
    lines.push(`Text Summary:\n${snap.textSummary.slice(0, 1000)}`)
  }
  const full = lines.join('\n')
  if (full.length <= maxChars) return full
  return `${full.slice(0, maxChars - 20)}\n[...snapshot truncated]`
}

/**
 * Replaces older tool snapshots/large text in message history with 1-line summaries
 * so only the latest snapshot is sent in full.
 */
function compactConversationHistory(messages: ChatMessage[]): ChatMessage[] {
  let latestToolIdx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'tool') {
      latestToolIdx = i
      break
    }
  }

  return messages.map((msg, idx) => {
    if (idx === 1 && msg.role === 'user' && latestToolIdx > 1 && msg.content) {
      const snapIdx = msg.content.indexOf('\n\nInitial Page Snapshot:\n')
      if (snapIdx >= 0) {
        return {
          ...msg,
          content: `${msg.content.slice(0, snapIdx)}\n[Initial snapshot omitted — see latest tool result]`
        }
      }
    }
    if (msg.role === 'tool' && idx !== latestToolIdx && msg.content) {
      try {
        const parsed = JSON.parse(msg.content) as Record<string, unknown>
        if (parsed.snapshot || (typeof parsed.text === 'string' && parsed.text.length > 300)) {
          return {
            ...msg,
            content: JSON.stringify({
              ok: parsed.ok,
              url: parsed.url,
              title: parsed.title,
              note: '[Earlier snapshot/text omitted]'
            })
          }
        }
      } catch {
        // leave non-JSON as-is
      }
    }
    return msg
  })
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname || url
  } catch {
    return url
  }
}

function matchCategory(text: string): ApprovalCategory | null {
  if (PAYMENT_RE.test(text)) return 'payment'
  if (DELETE_RE.test(text)) return 'delete'
  if (SUBMIT_RE.test(text)) return 'submit'
  return null
}

function isCategoryEnabled(category: ApprovalCategory, settings: AppSettings): boolean {
  if (category === 'payment') return settings.approvePayment
  if (category === 'delete') return settings.approveDelete
  if (category === 'upload') return settings.approveUpload
  if (category === 'domain') return true
  return settings.approveSubmit
}

function detectApproval(params: {
  toolName: string
  args: Record<string, unknown>
  elementsMap: Map<string, SnapshotElement>
  currentUrl: string
  allowedDomains: string[]
  attachments: StoredAttachment[]
  settings: AppSettings
  approvedCategories: Set<ApprovalCategory>
  latestScreenshotUrl?: string
}): ApprovalRequest | null {
  const {
    toolName,
    args,
    elementsMap,
    currentUrl,
    allowedDomains,
    attachments,
    settings,
    approvedCategories,
    latestScreenshotUrl
  } = params
  const host = safeHostname(currentUrl)

  if (toolName === 'goto' && typeof args.url === 'string' && allowedDomains.length > 0) {
    const raw = args.url.trim()
    const normalized = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(raw) ? raw : `https://${raw}`
    const check = isDomainAllowed(normalized, allowedDomains)
    if (!check.allowed && !approvedCategories.has('domain')) {
      return {
        category: 'domain',
        categoryLabel: CATEGORY_LABELS.domain,
        summary: `Agent wants to go to ${check.host}, which is outside this profile's allowed domains`,
        elementName: check.host,
        url: normalized,
        toolName,
        screenshotPreviewDataUrl: latestScreenshotUrl
      }
    }
  }

  if (toolName === 'upload_file') {
    const idx = typeof args.attachmentIndex === 'number' ? args.attachmentIndex : -1
    const att =
      Number.isInteger(idx) && idx >= 0 && idx < attachments.length ? attachments[idx] : null
    if (att && settings.approveUpload && !approvedCategories.has('upload')) {
      return {
        category: 'upload',
        categoryLabel: CATEGORY_LABELS.upload,
        summary: `Upload ${att.name} to ${host}`,
        elementName: att.name,
        url: currentUrl,
        toolName,
        screenshotPreviewDataUrl: latestScreenshotUrl
      }
    }
    return null
  }

  if (toolName === 'click' && typeof args.ref === 'string') {
    const el = elementsMap.get(args.ref.trim())
    if (!el) return null
    if (el.href && allowedDomains.length > 0) {
      const check = isDomainAllowed(el.href, allowedDomains)
      if (!check.allowed && !approvedCategories.has('domain')) {
        return {
          category: 'domain',
          categoryLabel: CATEGORY_LABELS.domain,
          summary: `Agent wants to go to ${check.host}, which is outside this profile's allowed domains`,
          elementName: el.name || check.host,
          url: el.href,
          toolName,
          screenshotPreviewDataUrl: latestScreenshotUrl
        }
      }
    }
    const combinedText = [el.name, el.placeholder].filter(Boolean).join(' ')
    let category = matchCategory(combinedText)
    if (!category && el.isSubmit) {
      category = 'submit'
    }
    if (!category || !isCategoryEnabled(category, settings) || approvedCategories.has(category)) {
      return null
    }
    const elementName = el.name || el.placeholder || el.ref
    return {
      category,
      categoryLabel: CATEGORY_LABELS[category],
      summary: `Click '${elementName}' on ${host}`,
      elementName,
      url: currentUrl,
      toolName,
      screenshotPreviewDataUrl: latestScreenshotUrl
    }
  }

  if (toolName === 'type' && args.submit === true && typeof args.ref === 'string') {
    const el = elementsMap.get(args.ref.trim())
    if (!el) return null
    const combinedText = [el.name, el.placeholder].filter(Boolean).join(' ')
    const isPlainSearch =
      (el.type === 'search' || SEARCH_RE.test(combinedText)) &&
      !PAYMENT_RE.test(combinedText) &&
      !DELETE_RE.test(combinedText) &&
      !SUBMIT_RE.test(combinedText)
    if (isPlainSearch) return null

    const category = matchCategory(combinedText) ?? 'submit'
    if (!isCategoryEnabled(category, settings) || approvedCategories.has(category)) {
      return null
    }
    const elementName = el.name || el.placeholder || el.ref
    return {
      category,
      categoryLabel: CATEGORY_LABELS[category],
      summary: `Submit '${elementName}' on ${host}`,
      elementName,
      url: currentUrl,
      toolName,
      screenshotPreviewDataUrl: latestScreenshotUrl
    }
  }

  if (toolName === 'press_key' && args.key === 'Enter') {
    const focused = Array.from(elementsMap.values()).find((el) => el.focused)
    if (!focused) return null
    const combinedText = [focused.name, focused.placeholder].filter(Boolean).join(' ')
    const isPlainSearch =
      (focused.type === 'search' || SEARCH_RE.test(combinedText)) &&
      !PAYMENT_RE.test(combinedText) &&
      !DELETE_RE.test(combinedText) &&
      !SUBMIT_RE.test(combinedText)
    if (isPlainSearch) return null

    const category = matchCategory(combinedText) ?? (focused.isSubmit ? 'submit' : null)
    if (!category || !isCategoryEnabled(category, settings) || approvedCategories.has(category)) {
      return null
    }
    const elementName = focused.name || focused.placeholder || focused.ref
    return {
      category,
      categoryLabel: CATEGORY_LABELS[category],
      summary: `Press Enter on '${elementName}' on ${host}`,
      elementName,
      url: currentUrl,
      toolName,
      screenshotPreviewDataUrl: latestScreenshotUrl
    }
  }

  return null
}

type DecisionOutcome =
  | { kind: 'approval'; decision: ApprovalDecision }
  | { kind: 'ask_user'; answer?: string }
  | { kind: 'resume' }
  | { kind: 'stop' }

interface PendingDecision {
  kind: 'approval' | 'ask_user' | 'pause'
  resolve: (outcome: DecisionOutcome) => void
}

interface RunningTaskState {
  profileId: string
  abortController: AbortController
  stopped: boolean
  pauseRequested: boolean
  pausedWaitMs: number
  approvedCategories: Set<ApprovalCategory>
  pendingDecision: PendingDecision | null
  activeState: ActiveTaskState
}

export class AgentLoop {
  private readonly runningTasks = new Map<string, RunningTaskState>()
  private readonly runningByProfile = new Map<string, string>()
  private lastTaskState: ActiveTaskState | null = null

  constructor(
    private readonly db: Database.Database,
    private readonly browserManager: BrowserManager,
    private readonly browserTools: BrowserTools
  ) {}

  private emitEvent(event: TaskEvent): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.AGENT_TASK_EVENT, event)
      }
    }
  }

  private maybeNotify(title: string, body: string): void {
    try {
      const settings = getSettings(this.db)
      if (!settings.enableNotifications || !Notification.isSupported()) return
      const anyFocused = BrowserWindow.getAllWindows().some(
        (w) => !w.isDestroyed() && w.isFocused()
      )
      if (anyFocused) return
      const notif = new Notification({ title, body })
      notif.on('click', () => {
        const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
        if (win) {
          if (win.isMinimized()) win.restore()
          win.focus()
        }
      })
      notif.show()
    } catch {
      // best-effort
    }
  }

  getActiveState(taskId?: string): ActiveTaskState | null {
    if (taskId) {
      const running = this.runningTasks.get(taskId)
      if (running) return { ...running.activeState }
      if (this.lastTaskState?.taskId === taskId) return { ...this.lastTaskState }
      return null
    }
    const firstRunning = Array.from(this.runningTasks.values())[0]
    if (firstRunning) return { ...firstRunning.activeState }
    return this.lastTaskState ? { ...this.lastTaskState } : null
  }

  runTask(
    profileId: unknown,
    rawGoal: unknown,
    attachmentTokens?: unknown,
    rawCostMode?: unknown
  ): RunTaskResult {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Select a browser profile first.' }
    }
    const profileRow = getProfileRow(this.db, profileId)
    if (!profileRow) {
      return { ok: false, error: 'Selected profile was not found.' }
    }
    const profile = toProfile(profileRow)

    if (typeof rawGoal !== 'string' || !rawGoal.trim()) {
      return { ok: false, error: 'Enter a task description first.' }
    }
    const goal = rawGoal.trim()
    if (goal.length > 2000) {
      return { ok: false, error: 'Task description must be at most 2,000 characters.' }
    }

    const attResult = resolveAttachmentTokens(attachmentTokens)
    if (!attResult.ok) {
      return { ok: false, error: attResult.error }
    }
    const attachments = attResult.attachments

    const apiKey = getDecryptedApiKey(this.db)
    if (!apiKey) {
      return { ok: false, error: 'Add your model API key in Settings first.' }
    }

    if (this.browserManager.isManualLoginOpen(profileId)) {
      return {
        ok: false,
        error: 'Manual login open — finish signing in, then close that Chrome window.'
      }
    }

    if (this.runningByProfile.has(profileId)) {
      return { ok: false, error: `A task is already running on "${profile.name}".` }
    }

    const costMode: CostMode =
      rawCostMode === 'economy' || rawCostMode === 'best' ? rawCostMode : 'balanced'

    const taskId = randomUUID()
    const createdAt = new Date().toISOString()
    const attachmentsJson = attachments.length > 0 ? JSON.stringify(attachments) : null
    createTaskRow(this.db, { id: taskId, profileId, goal, createdAt, attachmentsJson })
    this.browserManager.setActiveTaskId(profileId, taskId)

    const initialActiveState: ActiveTaskState = {
      taskId,
      profileId,
      profileName: profile.name,
      goal,
      status: 'running',
      steps: [],
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      costEstimated: false
    }

    const state: RunningTaskState = {
      profileId,
      abortController: new AbortController(),
      stopped: false,
      pauseRequested: false,
      pausedWaitMs: 0,
      approvedCategories: new Set(),
      pendingDecision: null,
      activeState: initialActiveState
    }
    this.runningTasks.set(taskId, state)
    this.runningByProfile.set(profileId, taskId)
    this.lastTaskState = initialActiveState

    this.emitEvent({
      type: 'started',
      taskId,
      profileId,
      profileName: profile.name,
      goal,
      createdAt
    })

    void this.executeLoop(
      taskId,
      profileId,
      profile.name,
      profile.allowedDomains,
      goal,
      attachments,
      costMode,
      apiKey,
      state
    )

    return { ok: true, taskId }
  }

  retryTask(taskId: unknown): RunTaskResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    const prev = getTaskWithSteps(this.db, taskId)
    if (!prev) {
      return { ok: false, error: 'Task not found.' }
    }
    if (!prev.profileId) {
      return { ok: false, error: 'Original profile was deleted.' }
    }
    return this.runTask(prev.profileId, prev.goal, [])
  }

  stopTask(taskId: unknown): ActionResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    const state = this.runningTasks.get(taskId)
    if (!state) {
      return { ok: false, error: 'Task is not currently running.' }
    }
    state.stopped = true
    state.abortController.abort()
    if (state.pendingDecision) {
      const pending = state.pendingDecision
      state.pendingDecision = null
      pending.resolve({ kind: 'stop' })
    }
    return { ok: true }
  }

  pauseTask(taskId: unknown): ActionResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    const state = this.runningTasks.get(taskId)
    if (!state) {
      return { ok: false, error: 'Task is not currently running.' }
    }
    if (state.activeState.status !== 'running') {
      return { ok: false, error: 'Task can only be paused while running.' }
    }
    state.pauseRequested = true
    return { ok: true }
  }

  resumeTask(taskId: unknown): ActionResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    const state = this.runningTasks.get(taskId)
    if (!state || state.activeState.status !== 'paused' || state.pendingDecision?.kind !== 'pause') {
      return { ok: false, error: 'Task is not currently paused.' }
    }
    const pending = state.pendingDecision
    state.pendingDecision = null
    pending.resolve({ kind: 'resume' })
    return { ok: true }
  }

  resolveApproval(taskId: unknown, decision: unknown): ActionResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    if (decision !== 'approve_once' && decision !== 'approve_task' && decision !== 'reject') {
      return { ok: false, error: 'Invalid approval decision.' }
    }
    const state = this.runningTasks.get(taskId)
    if (
      !state ||
      state.activeState.status !== 'waiting_approval' ||
      state.pendingDecision?.kind !== 'approval'
    ) {
      return { ok: false, error: 'Task is not waiting for approval.' }
    }
    const pending = state.pendingDecision
    state.pendingDecision = null
    pending.resolve({ kind: 'approval', decision })
    return { ok: true }
  }

  answerUser(taskId: unknown, answer?: unknown): ActionResult {
    if (typeof taskId !== 'string' || !taskId) {
      return { ok: false, error: 'Task ID is required.' }
    }
    if (answer !== undefined && typeof answer !== 'string') {
      return { ok: false, error: 'Answer must be text.' }
    }
    const state = this.runningTasks.get(taskId)
    if (
      !state ||
      state.activeState.status !== 'needs_user' ||
      state.pendingDecision?.kind !== 'ask_user'
    ) {
      return { ok: false, error: 'Task is not waiting for user input.' }
    }
    const pending = state.pendingDecision
    state.pendingDecision = null
    pending.resolve({ kind: 'ask_user', answer })
    return { ok: true }
  }

  private async waitForDecision(
    state: RunningTaskState,
    kind: PendingDecision['kind']
  ): Promise<DecisionOutcome> {
    const waitStart = Date.now()
    const outcome = await new Promise<DecisionOutcome>((resolve) => {
      state.pendingDecision = { kind, resolve }
    })
    state.pausedWaitMs += Date.now() - waitStart
    return outcome
  }

  private async executeLoop(
    taskId: string,
    initialProfileId: string,
    initialProfileName: string,
    initialAllowedDomains: string[],
    goal: string,
    attachments: StoredAttachment[],
    costMode: CostMode,
    apiKey: string,
    state: RunningTaskState
  ): Promise<void> {
    const startedMs = Date.now()
    let profileId = initialProfileId
    let profileName = initialProfileName
    let allowedDomains = initialAllowedDomains
    let promptTokens = 0
    let completionTokens = 0
    let costUsd = 0
    let costEstimated = false
    let stepIndex = 0
    let lastElementsMap = new Map<string, SnapshotElement>()
    let currentUrl = ''
    let currentTitle = ''
    let lastSnapshotChars = 0
    let lastFailureKey = ''
    let consecutiveFailures = 0
    let totalConsecutiveErrors = 0
    let escalated = false
    const goalNeedsAccount =
      /\b(my\s+(?:youtube|channel|account|inbox|gmail|email|orders|cart|analytics|profile|drive|calendar|subscriptions|playlist|history)|analytics|dashboard|subscriptions)\b/i.test(
        goal
      )
    const promptedSignedOutHosts = new Set<string>()
    const askedQuestionThemes: string[] = []

    const normalizeQuestionTheme = (q: string): string =>
      q
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80)

    const isRepeatedAskTheme = (q: string): boolean => {
      const norm = normalizeQuestionTheme(q)
      if (!norm) return false
      const words = new Set(norm.split(' ').filter((w) => w.length > 2))
      return askedQuestionThemes.some((prev) => {
        if (prev === norm) return true
        const prevWords = prev.split(' ').filter((w) => w.length > 2)
        if (words.size === 0 || prevWords.length === 0) return false
        const overlap = prevWords.filter((w) => words.has(w)).length
        return overlap / Math.max(words.size, prevWords.length) >= 0.75
      })
    }

    const handleSignedOutGuard = async (
      authSignal?: { signedOut: boolean; reason?: string },
      url?: string
    ): Promise<{ prompted: boolean; cancelled: boolean }> => {
      if (!goalNeedsAccount || !authSignal?.signedOut || !url || url === 'about:blank') {
        return { prompted: false, cancelled: false }
      }
      const host = safeHostname(url)
      if (promptedSignedOutHosts.has(host)) {
        return { prompted: false, cancelled: false }
      }
      promptedSignedOutHosts.add(host)
      const q = `This agent copy is signed out of ${host}. Click Bring Chrome to front / Log in manually, sign in once in this copy, then Resume.`
      const ans = await promptUser(q, ["I'll sign in now", 'Cancel'], true)
      if (ans.stopped || ans.answer === 'Cancel') {
        return { prompted: true, cancelled: true }
      }
      return { prompted: true, cancelled: false }
    }
    let lastActionSig = ''
    let repeatActionCount = 0

    const snapshotCap = costMode === 'economy' ? 3500 : costMode === 'best' ? 9000 : 6000

    const setLiveStatus = (status: TaskStatus): void => {
      state.activeState.status = status
      updateTaskStatus(this.db, taskId, status)
    }

    const finalize = (status: 'completed' | 'failed' | 'stopped', result: string): void => {
      const finishedAt = new Date().toISOString()
      const durationMs = Date.now() - startedMs - state.pausedWaitMs
      const roundedCost = Number(costUsd.toFixed(6))
      state.activeState.status = status
      state.activeState.result = result
      state.activeState.costUsd = roundedCost
      state.activeState.durationMs = durationMs
      state.activeState.pendingApproval = undefined
      state.activeState.pendingQuestion = undefined
      state.activeState.pendingOptions = undefined
      this.lastTaskState = { ...state.activeState }

      finishTaskRow(this.db, {
        id: taskId,
        status,
        result,
        costUsd: roundedCost,
        promptTokens,
        completionTokens,
        finishedAt
      })
      this.browserManager.setActiveTaskId(profileId, null)
      this.runningTasks.delete(taskId)
      this.runningByProfile.delete(initialProfileId)

      this.emitEvent({
        type: 'finished',
        taskId,
        status,
        result,
        costUsd: roundedCost,
        costEstimated,
        promptTokens,
        completionTokens,
        durationMs,
        finishedAt
      })

      if (status === 'completed') {
        this.maybeNotify('Browser Agent — Task Completed', result.slice(0, 140))
      } else if (status === 'failed') {
        this.maybeNotify('Browser Agent — Task Failed', result.slice(0, 140))
      }
    }

    const emitProgress = (text: string): void => {
      const startedAt = Date.now()
      state.activeState.progressText = text
      state.activeState.progressStartedAt = startedAt
      this.emitEvent({ type: 'progress', taskId, text, startedAt })
    }

    const checkPause = async (): Promise<boolean> => {
      if (!state.pauseRequested || state.stopped) return true
      state.pauseRequested = false
      setLiveStatus('paused')
      this.emitEvent({ type: 'paused', taskId })
      const outcome = await this.waitForDecision(state, 'pause')
      if (outcome.kind === 'stop' || state.stopped) {
        finalize('stopped', 'Task stopped by user.')
        return false
      }
      setLiveStatus('running')
      this.emitEvent({ type: 'resumed', taskId })
      return true
    }

    const promptUser = async (
      question: string,
      options?: string[],
      focusChrome = true
    ): Promise<{ stopped: boolean; answer?: string }> => {
      if (focusChrome && this.browserManager.getStatus(profileId) === 'open') {
        await this.browserManager.focusProfile(profileId).catch(() => {})
      }
      state.activeState.pendingQuestion = question
      state.activeState.pendingOptions = options
      setLiveStatus('needs_user')
      this.emitEvent({ type: 'needs_user', taskId, question, options })
      this.maybeNotify('Browser Agent — Input Needed', question.slice(0, 140))

      const outcome = await this.waitForDecision(state, 'ask_user')
      state.activeState.pendingQuestion = undefined
      state.activeState.pendingOptions = undefined

      if (outcome.kind === 'stop' || state.stopped) {
        return { stopped: true }
      }
      setLiveStatus('running')
      this.emitEvent({ type: 'resumed', taskId })
      return {
        stopped: false,
        answer: outcome.kind === 'ask_user' ? outcome.answer : undefined
      }
    }

    try {
      // Check if goal names a specific profile that differs from selected profile
      const allProfiles = listProfileRows(this.db).map((r) => toProfile(r))
      const namedMatch = goal.match(/\b(?:open|use|switch\s+to)\s+["']?([a-z0-9 _-]{2,40}?)["']?\s+profile\b/i)
      const mentionedProfile = allProfiles.find(
        (p) =>
          p.id !== profileId &&
          new RegExp(`\\b${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(goal)
      )

      if (mentionedProfile) {
        const res = await promptUser(
          `Your command mentions "${mentionedProfile.name}", but "${profileName}" is selected. Which profile should I use?`,
          [`Switch to ${mentionedProfile.name}`, `Continue with ${profileName}`, 'Cancel'],
          false
        )
        if (res.stopped || res.answer === 'Cancel') {
          finalize('stopped', 'Task cancelled by user.')
          return
        }
        if (res.answer === `Switch to ${mentionedProfile.name}`) {
          this.browserManager.setActiveTaskId(profileId, null)
          profileId = mentionedProfile.id
          profileName = mentionedProfile.name
          allowedDomains = mentionedProfile.allowedDomains
          this.browserManager.setActiveTaskId(profileId, taskId)
        }
      } else if (
        namedMatch &&
        namedMatch[1].trim().toLowerCase() !== profileName.toLowerCase()
      ) {
        const requested = namedMatch[1].trim()
        const res = await promptUser(
          `Your command mentions "${requested}" profile, which does not exist. Continue using "${profileName}"?`,
          [`Continue with ${profileName}`, 'Cancel'],
          false
        )
        if (res.stopped || res.answer === 'Cancel') {
          finalize('stopped', 'Task cancelled by user.')
          return
        }
      }

      while (this.browserManager.getStatus(profileId) !== 'open') {
        emitProgress('Opening profile…')
        const openRes = await this.browserManager.openProfile(profileId)
        if (openRes.ok) break
        if (openRes.error.startsWith('AMBIGUOUS_PROFILE:')) {
          const cleanMsg = openRes.error.replace(/^AMBIGUOUS_PROFILE:\s*/, '')
          const choice = await promptUser(
            `${cleanMsg} What would you like to do?`,
            ['Retry attach', 'Cancel'],
            false
          )
          if (choice.stopped || choice.answer === 'Cancel') {
            finalize('stopped', 'Task cancelled by user.')
            return
          }
          continue
        }
        finalize('failed', openRes.error)
        return
      }

      if (state.stopped) {
        finalize('stopped', 'Task stopped by user.')
        return
      }

      const initialSnapRes = await this.browserTools.snapshot(profileId)
      if (!initialSnapRes.ok) {
        finalize('failed', initialSnapRes.error)
        return
      }

      currentUrl = initialSnapRes.snapshot.url
      currentTitle = initialSnapRes.snapshot.title
      lastSnapshotChars = initialSnapRes.snapshot.snapshotChars
      lastElementsMap = new Map(initialSnapRes.snapshot.elements.map((el) => [el.ref, el]))

      const activeProfileRow = getProfileRow(this.db, profileId)
      const profileSourceDesc =
        activeProfileRow?.source_type === 'clone'
          ? `clone of ${activeProfileRow.chrome_profile_dir ?? 'Chrome'}${
              activeProfileRow.cloned_at ? ` (cloned ${activeProfileRow.cloned_at})` : ''
            }`
          : activeProfileRow?.source_type === 'chrome'
            ? `live Chrome profile (${activeProfileRow.chrome_profile_dir ?? 'Chrome'})`
            : 'app profile'

      const extraSections: string[] = [
        `Profile Source: ${profileSourceDesc}`,
        ...(activeProfileRow?.account_label
          ? [`Profile Account: ${activeProfileRow.account_label}`]
          : []),
        'Instruction: "my X" refers to the account in THIS profile; check signed-in state first before searching the public web.'
      ]
      if (allowedDomains.length > 0) {
        extraSections.push(`Allowed Domains: ${allowedDomains.join(', ')}`)
      }
      if (attachments.length > 0) {
        const attLines = attachments.map(
          (a, i) => `  [${i}] ${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB)`
        )
        extraSections.push(`Attached Files:\n${attLines.join('\n')}`)
      }

      // Optional planner pass for genuinely multi-step goals (skip for simple single-action tasks)
      const settingsInit = getSettings(this.db)
      const isComplexGoal = goal.length > 85 && /\b(and then|after that|step 1)\b|,/i.test(goal)
      if (isComplexGoal) {
        emitProgress('Planning task…')
        const planRes = await callChatCompletions({
          baseUrl: settingsInit.providerBaseUrl,
          apiKey,
          model: settingsInit.modelName,
          messages: [
            {
              role: 'system',
              content:
                'Write a concise 2-4 bullet action plan for a browser agent. Plain text only, under 300 chars.'
            },
            { role: 'user', content: `Goal: ${goal}` }
          ],
          tools: [],
          signal: state.abortController.signal,
          maxTokens: 160,
          useToolChoice: false
        })
        if (planRes.ok && planRes.kind === 'text') {
          promptTokens += planRes.usage.promptTokens
          completionTokens += planRes.usage.completionTokens
          costUsd +=
            (planRes.usage.promptTokens / 1_000_000) * settingsInit.inputPricePer1M +
            (planRes.usage.completionTokens / 1_000_000) * settingsInit.outputPricePer1M
          extraSections.push(`Plan:\n${planRes.text}`)
          stepIndex += 1
          const planNow = new Date().toISOString()
          insertTaskStepRow(this.db, {
            id: randomUUID(),
            taskId,
            stepIndex,
            tool: 'plan',
            detail: planRes.text.slice(0, 220),
            screenshotPath: null,
            createdAt: planNow
          })
          state.activeState.steps.push({
            stepIndex,
            tool: 'plan',
            detail: planRes.text.slice(0, 220),
            ok: true,
            durationMs: 0,
            tokens: planRes.usage.promptTokens + planRes.usage.completionTokens
          })
          this.emitEvent({
            type: 'step',
            taskId,
            stepIndex,
            tool: 'plan',
            detail: planRes.text.slice(0, 220),
            ok: true,
            durationMs: 0,
            promptTokens,
            completionTokens,
            stepPromptTokens: planRes.usage.promptTokens,
            stepCompletionTokens: planRes.usage.completionTokens,
            costUsd: Number(costUsd.toFixed(6)),
            costEstimated,
            url: currentUrl,
            title: currentTitle,
            createdAt: planNow
          })
        }
      }

      const guardInit = await handleSignedOutGuard(initialSnapRes.snapshot.authSignal, currentUrl)
      if (guardInit.cancelled) {
        finalize('stopped', 'Task cancelled by user.')
        return
      }
      if (guardInit.prompted) {
        const refreshed = await this.browserTools.snapshot(profileId)
        if (refreshed.ok) {
          initialSnapRes.snapshot = refreshed.snapshot
          currentUrl = refreshed.snapshot.url
          currentTitle = refreshed.snapshot.title
          lastSnapshotChars = refreshed.snapshot.snapshotChars
          lastElementsMap = new Map(refreshed.snapshot.elements.map((el) => [el.ref, el]))
        }
      }

      const extraBlock = extraSections.length > 0 ? `\n${extraSections.join('\n')}` : ''
      const messages: ChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Goal: ${goal}\nProfile: ${profileName}${extraBlock}\n\nInitial Page Snapshot:\n${formatCompactSnapshot(initialSnapRes.snapshot, snapshotCap)}`
        }
      ]

      while (true) {
        if (state.stopped) {
          finalize('stopped', 'Task stopped by user.')
          return
        }

        if (!(await checkPause())) return

        const settings = getSettings(this.db)
        const effectiveMaxSteps =
          costMode === 'economy' ? Math.min(settings.maxSteps, 15) : settings.maxSteps
        const activeModel =
          escalated && settings.strongerModelName
            ? settings.strongerModelName
            : costMode === 'best' && settings.strongerModelName
              ? settings.strongerModelName
              : settings.modelName

        if (stepIndex >= effectiveMaxSteps) {
          finalize('failed', `Stopped: reached max steps limit (${effectiveMaxSteps}).`)
          return
        }

        const activeElapsedMinutes = (Date.now() - startedMs - state.pausedWaitMs) / 60000
        if (activeElapsedMinutes >= settings.maxMinutes) {
          finalize('failed', `Stopped: reached max time limit (${settings.maxMinutes} min).`)
          return
        }

        if (costUsd >= settings.costCapUsd) {
          finalize(
            'failed',
            `Stopped: reached per-task cost cap ($${settings.costCapUsd.toFixed(2)}).`
          )
          return
        }

        const compactedMessages = compactConversationHistory(messages)
        emitProgress(`Asking ${activeModel}…`)
        const modelRes = await callChatCompletions({
          baseUrl: settings.providerBaseUrl,
          apiKey,
          model: activeModel,
          messages: compactedMessages,
          tools: AGENT_TOOLS,
          signal: state.abortController.signal,
          maxTokens: 450
        })

        if (!modelRes.ok) {
          if (modelRes.aborted || state.stopped) {
            finalize('stopped', 'Task stopped by user.')
          } else {
            finalize('failed', modelRes.error)
          }
          return
        }

        promptTokens += modelRes.usage.promptTokens
        completionTokens += modelRes.usage.completionTokens
        if (modelRes.usage.estimated) costEstimated = true
        costUsd +=
          (modelRes.usage.promptTokens / 1_000_000) * settings.inputPricePer1M +
          (modelRes.usage.completionTokens / 1_000_000) * settings.outputPricePer1M

        state.activeState.promptTokens = promptTokens
        state.activeState.completionTokens = completionTokens
        state.activeState.costUsd = Number(costUsd.toFixed(6))
        state.activeState.costEstimated = costEstimated

        if (modelRes.kind === 'text') {
          finalize('completed', modelRes.text)
          return
        }

        if (!(await checkPause())) return

        const { id: toolCallId, name: toolName, argumentsRaw } = modelRes.toolCall
        messages.push({
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: toolCallId,
              type: 'function',
              function: { name: toolName, arguments: argumentsRaw }
            }
          ]
        })

        let args: Record<string, unknown> = {}
        let parseError: string | null = null
        try {
          const parsed = JSON.parse(argumentsRaw || '{}')
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            parseError = 'Tool arguments must be a JSON object.'
          } else {
            args = parsed as Record<string, unknown>
          }
        } catch {
          parseError = 'Invalid JSON in tool arguments.'
        }

        // finish tool
        if (toolName === 'finish' && !parseError) {
          const resultText = typeof args.result === 'string' ? args.result.trim() : ''
          if (!resultText) {
            parseError = 'finish requires a non-empty "result" string.'
          } else {
            stepIndex += 1
            const now = new Date().toISOString()
            insertTaskStepRow(this.db, {
              id: randomUUID(),
              taskId,
              stepIndex,
              tool: 'finish',
              detail: 'finish',
              screenshotPath: null,
              createdAt: now
            })
            state.activeState.steps.push({
              stepIndex,
              tool: 'finish',
              detail: 'Completed task',
              ok: true,
              durationMs: 0,
              tokens: modelRes.usage.promptTokens + modelRes.usage.completionTokens
            })
            this.emitEvent({
              type: 'step',
              taskId,
              stepIndex,
              tool: 'finish',
              detail: 'Completed task',
              ok: true,
              durationMs: 0,
              promptTokens,
              completionTokens,
              stepPromptTokens: modelRes.usage.promptTokens,
              stepCompletionTokens: modelRes.usage.completionTokens,
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              url: currentUrl,
              title: currentTitle,
              createdAt: now
            })
            finalize('completed', resultText)
            return
          }
        }

        // ask_user pause/resume with optional choices
        if (toolName === 'ask_user' && !parseError) {
          const question = typeof args.question === 'string' ? args.question.trim() : ''
          const rawOptions = Array.isArray(args.options)
            ? args.options
                .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
                .map((o) => o.trim())
                .slice(0, 4)
            : undefined
          const options = rawOptions && rawOptions.length > 0 ? rawOptions : undefined

          if (!question) {
            parseError = 'ask_user requires a non-empty "question" string.'
          } else if (isRepeatedAskTheme(question)) {
            finalize(
              'failed',
              'Stopped: the agent asked the same question twice without making progress. Use Log in manually or clarify your task.'
            )
            return
          } else {
            askedQuestionThemes.push(normalizeQuestionTheme(question))
            stepIndex += 1
            const now = new Date().toISOString()
            insertTaskStepRow(this.db, {
              id: randomUUID(),
              taskId,
              stepIndex,
              tool: 'ask_user',
              detail: `ask_user: ${question.slice(0, 120)}`,
              screenshotPath: null,
              createdAt: now
            })
            state.activeState.steps.push({
              stepIndex,
              tool: 'ask_user',
              detail: question,
              ok: true,
              durationMs: 0,
              tokens: modelRes.usage.promptTokens + modelRes.usage.completionTokens
            })
            this.emitEvent({
              type: 'step',
              taskId,
              stepIndex,
              tool: 'ask_user',
              detail: question,
              ok: true,
              durationMs: 0,
              promptTokens,
              completionTokens,
              stepPromptTokens: modelRes.usage.promptTokens,
              stepCompletionTokens: modelRes.usage.completionTokens,
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              url: currentUrl,
              title: currentTitle,
              createdAt: now
            })

            const userRes = await promptUser(question, options, true)
            if (userRes.stopped) {
              finalize('stopped', 'Task stopped by user.')
              return
            }

            stepIndex += 1
            const resumeNow = new Date().toISOString()
            insertTaskStepRow(this.db, {
              id: randomUUID(),
              taskId,
              stepIndex,
              tool: 'ask_user',
              detail: 'ask_user answered/resumed',
              screenshotPath: null,
              createdAt: resumeNow
            })
            state.activeState.steps.push({
              stepIndex,
              tool: 'ask_user',
              detail: 'ask_user answered/resumed',
              ok: true,
              durationMs: 0
            })
            this.emitEvent({
              type: 'step',
              taskId,
              stepIndex,
              tool: 'ask_user',
              detail: 'ask_user answered/resumed',
              ok: true,
              durationMs: 0,
              promptTokens,
              completionTokens,
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              url: currentUrl,
              title: currentTitle,
              createdAt: resumeNow
            })

            const answerText = userRes.answer?.trim()
              ? userRes.answer.trim()
              : 'User completed the manual step and resumed.'

            const postSnap = await this.browserTools.snapshot(profileId)
            if (postSnap.ok) {
              currentUrl = postSnap.snapshot.url
              currentTitle = postSnap.snapshot.title
              lastSnapshotChars = postSnap.snapshot.snapshotChars
              lastElementsMap = new Map(postSnap.snapshot.elements.map((el) => [el.ref, el]))
            }

            messages.push({
              role: 'tool',
              tool_call_id: toolCallId,
              content: JSON.stringify({
                ok: true,
                userResponse: answerText,
                snapshot: postSnap.ok
                  ? formatCompactSnapshot(postSnap.snapshot, snapshotCap)
                  : undefined
              })
            })
            continue
          }
        }

        // Approval gate check before executing tool
        let domainApprovedThisStep = false
        if (!parseError) {
          const approvalReq = detectApproval({
            toolName,
            args,
            elementsMap: lastElementsMap,
            currentUrl,
            allowedDomains,
            attachments,
            settings,
            approvedCategories: state.approvedCategories,
            latestScreenshotUrl: state.activeState.latestScreenshotUrl
          })

          if (approvalReq) {
            state.activeState.pendingApproval = approvalReq
            setLiveStatus('waiting_approval')
            this.emitEvent({ type: 'waiting_approval', taskId, approval: approvalReq })
            this.maybeNotify('Browser Agent — Approval Required', approvalReq.summary)

            const outcome = await this.waitForDecision(state, 'approval')
            state.activeState.pendingApproval = undefined

            if (outcome.kind === 'stop' || state.stopped) {
              finalize('stopped', 'Task stopped by user.')
              return
            }

            const decision = outcome.kind === 'approval' ? outcome.decision : 'reject'
            const decisionLabel =
              decision === 'approve_task'
                ? 'approved for task'
                : decision === 'approve_once'
                  ? 'approved'
                  : 'rejected'

            stepIndex += 1
            const decNow = new Date().toISOString()
            const decDetail = `${approvalReq.category}: ${approvalReq.elementName} — ${decisionLabel}`
            insertTaskStepRow(this.db, {
              id: randomUUID(),
              taskId,
              stepIndex,
              tool: 'approval',
              detail: decDetail,
              screenshotPath: null,
              createdAt: decNow
            })
            state.activeState.steps.push({
              stepIndex,
              tool: 'approval',
              detail: decDetail,
              ok: decision !== 'reject',
              durationMs: 0
            })
            this.emitEvent({
              type: 'step',
              taskId,
              stepIndex,
              tool: 'approval',
              detail: decDetail,
              ok: decision !== 'reject',
              durationMs: 0,
              promptTokens,
              completionTokens,
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              url: currentUrl,
              title: currentTitle,
              createdAt: decNow
            })
            this.emitEvent({ type: 'decision', taskId, decision, detail: decDetail })

            setLiveStatus('running')
            this.emitEvent({ type: 'resumed', taskId })

            if (decision === 'approve_task') {
              state.approvedCategories.add(approvalReq.category)
              if (approvalReq.category === 'domain') domainApprovedThisStep = true
            } else if (decision === 'approve_once') {
              if (approvalReq.category === 'domain') domainApprovedThisStep = true
            } else if (decision === 'reject') {
              messages.push({
                role: 'tool',
                tool_call_id: toolCallId,
                content: JSON.stringify({
                  ok: false,
                  error:
                    'The user rejected this action. Do not retry it; choose a different approach, ask_user, or finish.'
                })
              })
              continue
            }
          }
        }

        stepIndex += 1
        const stepStart = Date.now()
        const prevUrlForLoop = currentUrl
        const prevSnapCharsForLoop = lastSnapshotChars
        let toolOk = false
        let toolResultPayload: Record<string, unknown> = {}
        let detail = toolName
        let execAuthSignal: { signedOut: boolean; reason?: string } | undefined

        if (parseError) {
          toolOk = false
          toolResultPayload = { ok: false, error: parseError }
          detail = `${toolName} (invalid arguments)`
        } else {
          const exec = await this.executeValidatedTool(
            taskId,
            profileId,
            toolName,
            args,
            lastElementsMap,
            attachments,
            snapshotCap
          )
          toolOk = exec.ok
          toolResultPayload = exec.payload
          detail = exec.detail
          execAuthSignal = exec.authSignal
          detail = exec.detail

          // Fail cleanly if user closed Chrome / the agent tab mid-task
          if (
            !toolOk &&
            typeof toolResultPayload.error === 'string' &&
            /profile is not open|target page, context or browser has been closed|browser has been closed/i.test(
              toolResultPayload.error
            )
          ) {
            finalize('failed', 'Chrome window or agent tab was closed during the task.')
            return
          }
          if (exec.newElementsMap) {
            lastElementsMap = exec.newElementsMap
          }
          if (typeof exec.payload.url === 'string' && exec.payload.url) {
            currentUrl = exec.payload.url
          }
          if (typeof exec.payload.title === 'string') {
            currentTitle = exec.payload.title
          }
          if (typeof exec.snapshotChars === 'number') {
            lastSnapshotChars = exec.snapshotChars
          }
        }

        // Deterministic signed-out guard for account-dependent tasks
        const guardTool = await handleSignedOutGuard(
          execAuthSignal,
          typeof toolResultPayload.url === 'string' ? toolResultPayload.url : currentUrl
        )
        if (guardTool.cancelled) {
          finalize('stopped', 'Task cancelled by user.')
          return
        }
        if (guardTool.prompted) {
          const postSignInSnap = await this.browserTools.snapshot(profileId)
          if (postSignInSnap.ok) {
            currentUrl = postSignInSnap.snapshot.url
            currentTitle = postSignInSnap.snapshot.title
            lastSnapshotChars = postSignInSnap.snapshot.snapshotChars
            lastElementsMap = new Map(postSignInSnap.snapshot.elements.map((el) => [el.ref, el]))
            toolResultPayload.url = currentUrl
            toolResultPayload.title = currentTitle
            toolResultPayload.snapshot = formatCompactSnapshot(postSignInSnap.snapshot, snapshotCap)
          }
        }

        // Detect Google / site automated browser block or session expiration
        const snapStr = typeof toolResultPayload.snapshot === 'string' ? toolResultPayload.snapshot : ''
        if (
          /browser or app may not be secure|couldn['’]t sign you in/i.test(snapStr)
        ) {
          toolResultPayload.siteBlockedNote =
            'Session expired — log in manually again. This site blocked automated sign-in ("browser or app may not be secure"). Do not retry login — call ask_user telling the user to use "Log in manually" on this profile in normal Chrome, or finish.'
        } else if (
          /session\s*(?:has\s*)?expired|logged\s*out|signed\s*out|please\s*sign\s*in\s*again/i.test(
            snapStr
          )
        ) {
          toolResultPayload.sessionExpiredNote =
            'Session expired — log in manually again. Do not loop retrying credentials; call ask_user with options so the user can sign in.'
        }

        // Wait briefly for any triggered download after action tools
        if (toolOk && ACTION_TOOLS.has(toolName) && !state.stopped) {
          const dlEvents = await this.browserManager.waitForRecentDownloads(profileId, stepStart)
          const messagesDl: string[] = []
          for (const ev of dlEvents) {
            if (ev.record) {
              const kb = Math.max(1, Math.round(ev.record.sizeBytes / 1024))
              const dlText = `Downloaded ${ev.record.filename} (${kb} KB) to the profile downloads folder`
              messagesDl.push(dlText)
              stepIndex += 1
              const dlNow = new Date().toISOString()
              insertTaskStepRow(this.db, {
                id: randomUUID(),
                taskId,
                stepIndex,
                tool: 'download',
                detail: dlText,
                screenshotPath: null,
                createdAt: dlNow
              })
              state.activeState.steps.push({
                stepIndex,
                tool: 'download',
                detail: dlText,
                ok: true,
                durationMs: 0
              })
              this.emitEvent({
                type: 'step',
                taskId,
                stepIndex,
                tool: 'download',
                detail: dlText,
                ok: true,
                durationMs: 0,
                promptTokens,
                completionTokens,
                costUsd: Number(costUsd.toFixed(6)),
                costEstimated,
                url: currentUrl,
                title: currentTitle,
                createdAt: dlNow
              })
            } else if (ev.error) {
              messagesDl.push(ev.error)
            }
          }
          if (messagesDl.length > 0) {
            toolResultPayload.downloads = messagesDl
          }
        }

        let screenshotPath: string | null = null
        let screenshotPreviewDataUrl: string | undefined
        if (ACTION_TOOLS.has(toolName) && !state.stopped) {
          const shot = await this.browserTools.screenshot(profileId).catch(() => null)
          if (shot && shot.ok) {
            screenshotPath = shot.filePath
            screenshotPreviewDataUrl = shot.previewDataUrl
            state.activeState.latestScreenshotUrl = shot.previewDataUrl
          }
        }

        state.activeState.currentUrl = currentUrl
        state.activeState.currentTitle = currentTitle

        const stepDurationMs = Date.now() - stepStart
        const stepNow = new Date().toISOString()

        insertTaskStepRow(this.db, {
          id: randomUUID(),
          taskId,
          stepIndex,
          tool: toolName,
          detail,
          screenshotPath,
          createdAt: stepNow
        })

        state.activeState.steps.push({
          stepIndex,
          tool: toolName,
          detail,
          ok: toolOk,
          durationMs: stepDurationMs,
          tokens: modelRes.usage.promptTokens + modelRes.usage.completionTokens
        })

        this.emitEvent({
          type: 'step',
          taskId,
          stepIndex,
          tool: toolName,
          detail,
          ok: toolOk,
          durationMs: stepDurationMs,
          promptTokens,
          completionTokens,
          stepPromptTokens: modelRes.usage.promptTokens,
          stepCompletionTokens: modelRes.usage.completionTokens,
          costUsd: Number(costUsd.toFixed(6)),
          costEstimated,
          url: currentUrl,
          title: currentTitle,
          screenshotPreviewDataUrl,
          createdAt: stepNow
        })

        // Loop detection: same element + action twice with no page change
        const actionSig = `${toolName}:${typeof args.ref === 'string' ? args.ref : ''}`
        const noPageChange =
          currentUrl === prevUrlForLoop && lastSnapshotChars === prevSnapCharsForLoop
        if (ACTION_TOOLS.has(toolName) && actionSig === lastActionSig && noPageChange) {
          repeatActionCount += 1
        } else {
          lastActionSig = actionSig
          repeatActionCount = 1
        }

        if (!toolOk) {
          totalConsecutiveErrors += 1
          const failureKey = `${toolName}:${argumentsRaw}`
          if (failureKey === lastFailureKey) {
            consecutiveFailures += 1
          } else {
            lastFailureKey = failureKey
            consecutiveFailures = 1
          }
          if (consecutiveFailures >= 3) {
            finalize(
              'failed',
              `Stopped: ${toolName} failed 3 times in a row (${String(toolResultPayload.error ?? 'unknown error')}).`
            )
            return
          }
        } else {
          totalConsecutiveErrors = 0
          lastFailureKey = ''
          consecutiveFailures = 0
        }

        // Escalate to stronger model after 2 failed steps or repeated no-progress action
        if (
          (totalConsecutiveErrors >= 2 || repeatActionCount >= 2) &&
          !escalated &&
          settings.strongerModelName
        ) {
          escalated = true
          repeatActionCount = 0
          const escMsg = `Switched to stronger model (${settings.strongerModelName})`
          stepIndex += 1
          const escNow = new Date().toISOString()
          insertTaskStepRow(this.db, {
            id: randomUUID(),
            taskId,
            stepIndex,
            tool: 'escalate',
            detail: escMsg,
            screenshotPath: null,
            createdAt: escNow
          })
          state.activeState.steps.push({
            stepIndex,
            tool: 'escalate',
            detail: escMsg,
            ok: true,
            durationMs: 0
          })
          this.emitEvent({
            type: 'step',
            taskId,
            stepIndex,
            tool: 'escalate',
            detail: escMsg,
            ok: true,
            durationMs: 0,
            promptTokens,
            completionTokens,
            costUsd: Number(costUsd.toFixed(6)),
            costEstimated,
            url: currentUrl,
            title: currentTitle,
            createdAt: escNow
          })
          toolResultPayload.hint =
            'Previous strategy made no progress. Choose a different element or ask_user with options.'
        } else if (repeatActionCount >= 2) {
          const loopRes = await promptUser(
            `Repeating ${toolName} had no effect on the page. How would you like to proceed?`,
            ['I fixed it in Chrome — continue', 'Try a different approach', 'Stop task'],
            true
          )
          repeatActionCount = 0
          if (loopRes.stopped || loopRes.answer === 'Stop task') {
            finalize('stopped', 'Task stopped by user.')
            return
          }
          toolResultPayload.userGuidance = loopRes.answer
        }

        // Post-navigation allowlist check
        if (
          toolOk &&
          ACTION_TOOLS.has(toolName) &&
          allowedDomains.length > 0 &&
          !domainApprovedThisStep &&
          !state.approvedCategories.has('domain') &&
          currentUrl
        ) {
          const postCheck = isDomainAllowed(currentUrl, allowedDomains)
          if (!postCheck.allowed) {
            const redirectRes = await promptUser(
              `Navigation landed on ${postCheck.host} (${currentUrl}), which is outside this profile's allowed domains (${allowedDomains.join(', ')}).`,
              ['I navigated back in Chrome — continue', 'Stop task'],
              true
            )
            if (redirectRes.stopped || redirectRes.answer === 'Stop task') {
              finalize('stopped', 'Task stopped by user.')
              return
            }
          }
        }

        messages.push({
          role: 'tool',
          tool_call_id: toolCallId,
          content: JSON.stringify(toolResultPayload)
        })
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected agent loop error.'
      finalize('failed', msg)
    } finally {
      const activeProfileRow = getProfileRow(this.db, profileId)
      if (activeProfileRow?.source_type === 'chrome') {
        await this.browserManager.closeProfile(profileId).catch(() => {})
      }
    }
  }

  private async executeValidatedTool(
    taskId: string,
    profileId: string,
    toolName: string,
    args: Record<string, unknown>,
    elementsMap: Map<string, SnapshotElement>,
    attachments: StoredAttachment[],
    snapshotCap: number
  ): Promise<{
    ok: boolean
    detail: string
    payload: Record<string, unknown>
    authSignal?: { signedOut: boolean; reason?: string }
    newElementsMap?: Map<string, SnapshotElement>
    snapshotChars?: number
  }> {
    const labelFor = (ref: string): string => {
      const el = elementsMap.get(ref)
      const label = el ? el.name || el.placeholder || el.role : undefined
      return label ? `${ref} "${label}"` : ref
    }

    switch (toolName) {
      case 'goto': {
        if (typeof args.url !== 'string' || !args.url.trim()) {
          return {
            ok: false,
            detail: 'goto (missing url)',
            payload: { ok: false, error: 'goto requires a non-empty "url" string.' }
          }
        }
        const res = await this.browserTools.goto(profileId, args.url)
        if (!res.ok) {
          return { ok: false, detail: `goto ${args.url}`, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail: `goto ${res.url}`,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title },
          authSignal: snap.ok ? snap.snapshot.authSignal : undefined,
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'click': {
        if (typeof args.ref !== 'string' || !args.ref.trim()) {
          return {
            ok: false,
            detail: 'click (missing ref)',
            payload: { ok: false, error: 'click requires a "ref" string.' }
          }
        }
        const ref = args.ref.trim()
        const detail = `click ${labelFor(ref)}`
        const res = await this.browserTools.click(profileId, ref)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'type': {
        if (typeof args.ref !== 'string' || !args.ref.trim() || typeof args.text !== 'string') {
          return {
            ok: false,
            detail: 'type (invalid arguments)',
            payload: { ok: false, error: 'type requires "ref" and "text" strings.' }
          }
        }
        const ref = args.ref.trim()
        const submit = typeof args.submit === 'boolean' ? args.submit : false
        const detail = `type into ${labelFor(ref)}${submit ? ' + Enter' : ''}`
        const res = await this.browserTools.type(profileId, ref, args.text, submit)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'select': {
        if (typeof args.ref !== 'string' || !args.ref.trim() || typeof args.value !== 'string') {
          return {
            ok: false,
            detail: 'select (invalid arguments)',
            payload: { ok: false, error: 'select requires "ref" and "value" strings.' }
          }
        }
        const ref = args.ref.trim()
        const detail = `select "${args.value}" in ${labelFor(ref)}`
        const res = await this.browserTools.select(profileId, ref, args.value)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'press_key': {
        if (typeof args.key !== 'string' || !args.key) {
          return {
            ok: false,
            detail: 'press_key (missing key)',
            payload: { ok: false, error: 'press_key requires a "key" string.' }
          }
        }
        const detail = `press_key ${args.key}`
        const res = await this.browserTools.pressKey(profileId, args.key)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'scroll': {
        if (args.direction !== 'up' && args.direction !== 'down') {
          return {
            ok: false,
            detail: 'scroll (invalid direction)',
            payload: { ok: false, error: 'scroll requires direction "up" or "down".' }
          }
        }
        const amount = args.amount === 'half' ? 'half' : 'page'
        const detail = `scroll ${args.direction} (${amount})`
        const res = await this.browserTools.scroll(profileId, args.direction, amount)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                scrollY: res.scrollY,
                scrollHeight: res.scrollHeight,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title, scrollY: res.scrollY },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'wait': {
        const seconds = typeof args.seconds === 'number' ? args.seconds : Number(args.seconds)
        if (!Number.isFinite(seconds)) {
          return {
            ok: false,
            detail: 'wait (invalid seconds)',
            payload: { ok: false, error: 'wait requires a numeric "seconds" argument.' }
          }
        }
        const res = await this.browserTools.wait(profileId, seconds)
        if (!res.ok) {
          return { ok: false, detail: `wait ${seconds}s`, payload: { ok: false, error: res.error } }
        }
        return {
          ok: true,
          detail: `wait ${Math.max(0, Math.min(10, seconds))}s`,
          payload: { ok: true, url: res.url, title: res.title }
        }
      }

      case 'extract_text': {
        const maxChars =
          typeof args.max_chars === 'number' && Number.isFinite(args.max_chars)
            ? Math.min(2500, Math.max(100, args.max_chars))
            : 2500
        const res = await this.browserTools.extractText(profileId, maxChars)
        if (!res.ok) {
          return { ok: false, detail: 'extract_text', payload: { ok: false, error: res.error } }
        }
        return {
          ok: true,
          detail: `extract_text (${res.text.length} chars)`,
          payload: {
            ok: true,
            url: res.url,
            title: res.title,
            text: res.truncated ? `${res.text}\n[truncated]` : res.text,
            truncated: res.truncated
          }
        }
      }

      case 'extract_table': {
        const ref = typeof args.ref === 'string' && args.ref.trim() ? args.ref.trim() : undefined
        const maxRows =
          typeof args.max_rows === 'number' && Number.isFinite(args.max_rows) ? args.max_rows : 500
        const res = await this.browserTools.extractTable(profileId, ref, maxRows, taskId)
        if (!res.ok) {
          return { ok: false, detail: 'extract_table', payload: { ok: false, error: res.error } }
        }
        return {
          ok: true,
          detail: `extract_table (${res.rowCount} rows → ${res.filename})`,
          payload: {
            ok: true,
            url: res.url,
            title: res.title,
            filename: res.filename,
            rowCount: res.rowCount,
            columnCount: res.columnCount,
            headers: res.headers,
            previewRows: res.previewRows
          }
        }
      }

      case 'list_downloads': {
        const items = listDownloads(this.db, profileId)
          .slice(0, 20)
          .map((d) => ({
            filename: d.filename,
            sizeBytes: d.sizeBytes,
            createdAt: d.createdAt
          }))
        return {
          ok: true,
          detail: `list_downloads (${items.length} files)`,
          payload: { ok: true, downloads: items }
        }
      }

      case 'upload_file': {
        if (
          typeof args.ref !== 'string' ||
          !args.ref.trim() ||
          typeof args.attachmentIndex !== 'number' ||
          !Number.isInteger(args.attachmentIndex)
        ) {
          return {
            ok: false,
            detail: 'upload_file (invalid arguments)',
            payload: {
              ok: false,
              error:
                'upload_file requires a "ref" string and an integer "attachmentIndex" (raw filesystem paths are not allowed).'
            }
          }
        }
        const idx = args.attachmentIndex
        if (idx < 0 || idx >= attachments.length) {
          return {
            ok: false,
            detail: `upload_file (invalid attachmentIndex ${idx})`,
            payload: {
              ok: false,
              error: `Invalid attachmentIndex ${idx}. Available attachments: 0..${attachments.length - 1}.`
            }
          }
        }
        const att = attachments[idx]
        const ref = args.ref.trim()
        const detail = `upload ${att.name} to ${labelFor(ref)}`
        const res = await this.browserTools.uploadFile(profileId, ref, att.path)
        if (!res.ok) {
          return { ok: false, detail, payload: { ok: false, error: res.error } }
        }
        const snap = await this.browserTools.snapshot(profileId)
        return {
          ok: true,
          detail,
          payload: snap.ok
            ? {
                ok: true,
                url: res.url,
                title: res.title,
                uploadedFile: att.name,
                snapshot: formatCompactSnapshot(snap.snapshot, snapshotCap)
              }
            : { ok: true, url: res.url, title: res.title, uploadedFile: att.name },
          newElementsMap: snap.ok
            ? new Map(snap.snapshot.elements.map((el) => [el.ref, el]))
            : undefined,
          snapshotChars: snap.ok ? snap.snapshot.snapshotChars : undefined
        }
      }

      case 'screenshot': {
        const res = await this.browserTools.screenshot(profileId)
        if (!res.ok) {
          return { ok: false, detail: 'screenshot', payload: { ok: false, error: res.error } }
        }
        return {
          ok: true,
          detail: 'screenshot',
          payload: { ok: true, url: res.url, title: res.title, filePath: res.filePath }
        }
      }

      case 'snapshot': {
        const res = await this.browserTools.snapshot(profileId)
        if (!res.ok) {
          return { ok: false, detail: 'snapshot', payload: { ok: false, error: res.error } }
        }
        return {
          ok: true,
          detail: `snapshot (${res.snapshot.elements.length} elements)`,
          payload: {
            ok: true,
            url: res.url,
            title: res.title,
            snapshot: formatCompactSnapshot(res.snapshot, snapshotCap)
          },
          newElementsMap: new Map(res.snapshot.elements.map((el) => [el.ref, el])),
          snapshotChars: res.snapshot.snapshotChars
        }
      }

      default:
        return {
          ok: false,
          detail: `unknown tool: ${toolName}`,
          payload: { ok: false, error: `Unknown tool "${toolName}".` }
        }
    }
  }
}
