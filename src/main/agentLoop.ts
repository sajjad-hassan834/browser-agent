import type Database from 'better-sqlite3'
import { randomUUID } from 'crypto'
import { BrowserWindow } from 'electron'
import type {
  ActionResult,
  PageSnapshot,
  RunTaskResult,
  SnapshotElement,
  TaskEvent,
  TaskStatus
} from '../shared/types'
import { IPC_CHANNELS } from '../shared/ipc'
import type { BrowserManager } from './browserManager'
import type { BrowserTools } from './browserTools'
import { callChatCompletions, type ChatMessage, type ToolDefinition } from './modelClient'
import { getProfileRow } from './profiles'
import { getDecryptedApiKey, getSettings } from './settings'
import { createTaskRow, finishTaskRow, insertTaskStepRow } from './tasks'

const ACTION_TOOLS = new Set(['goto', 'click', 'type', 'select', 'press_key', 'scroll'])

const SYSTEM_PROMPT = `You are Browser Agent, an autonomous assistant controlling a real Google Chrome browser through tools.

Rules:
1. Call one tool at a time.
2. Element refs (e1, e2, ...) are only valid from the latest snapshot you received.
3. After navigation or action tools (goto, click, type, select, press_key, scroll), you automatically receive a fresh compact snapshot in the tool result.
4. Never invent or guess page content. Call finish(result) only with evidence you actually observed on the page.
5. If you encounter a CAPTCHA, OTP, 2FA prompt, login wall, payment step, or anything requiring human input, call ask_user(question) with a clear question instead of guessing.
6. Never type passwords or OTP codes even if they appear in the goal — call ask_user instead.
7. Never repeat secrets in your result.
8. Be economical with steps.`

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
      description: 'Select an option in a <select> dropdown by visible label or value.',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string', description: 'Element ref of the <select>.' },
          value: { type: 'string', description: 'Option label or value.' }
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
      description: 'Extract visible text from the current page.',
      parameters: {
        type: 'object',
        properties: {
          max_chars: { type: 'number', description: 'Optional max character cap.' }
        }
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
      description: 'Stop and ask the human user to handle CAPTCHA, OTP, login, or payment.',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Clear instruction or question for the user.' }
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
  if (el.placeholder && el.placeholder !== el.name) parts.push(`placeholder="${el.placeholder}"`)
  if (el.value !== undefined) parts.push(`value="${el.value}"`)
  if (el.checked !== undefined) parts.push(`checked=${el.checked}`)
  if (el.disabled) parts.push('disabled')
  return parts.join(' ')
}

function formatCompactSnapshot(snap: PageSnapshot): string {
  const lines = [`URL: ${snap.url}`, `Title: ${snap.title}`]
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
    lines.push(`Text Summary:\n${snap.textSummary.slice(0, 2000)}`)
  }
  return lines.join('\n')
}

interface RunningTaskState {
  profileId: string
  abortController: AbortController
  stopped: boolean
}

export class AgentLoop {
  private readonly runningTasks = new Map<string, RunningTaskState>()
  private readonly runningByProfile = new Map<string, string>()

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

  runTask(profileId: unknown, rawGoal: unknown): RunTaskResult {
    if (typeof profileId !== 'string' || !profileId) {
      return { ok: false, error: 'Select a browser profile first.' }
    }
    const profile = getProfileRow(this.db, profileId)
    if (!profile) {
      return { ok: false, error: 'Selected profile was not found.' }
    }

    if (typeof rawGoal !== 'string' || !rawGoal.trim()) {
      return { ok: false, error: 'Enter a task description first.' }
    }
    const goal = rawGoal.trim()
    if (goal.length > 2000) {
      return { ok: false, error: 'Task description must be at most 2,000 characters.' }
    }

    const apiKey = getDecryptedApiKey(this.db)
    if (!apiKey) {
      return { ok: false, error: 'Add your model API key in Settings first.' }
    }

    if (this.runningByProfile.has(profileId)) {
      return { ok: false, error: `A task is already running on "${profile.name}".` }
    }

    const taskId = randomUUID()
    const createdAt = new Date().toISOString()
    createTaskRow(this.db, { id: taskId, profileId, goal, createdAt })

    const state: RunningTaskState = {
      profileId,
      abortController: new AbortController(),
      stopped: false
    }
    this.runningTasks.set(taskId, state)
    this.runningByProfile.set(profileId, taskId)

    this.emitEvent({
      type: 'started',
      taskId,
      profileId,
      profileName: profile.name,
      goal,
      createdAt
    })

    void this.executeLoop(taskId, profileId, profile.name, goal, apiKey, state)

    return { ok: true, taskId }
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
    return { ok: true }
  }

  private async executeLoop(
    taskId: string,
    profileId: string,
    profileName: string,
    goal: string,
    apiKey: string,
    state: RunningTaskState
  ): Promise<void> {
    const startedMs = Date.now()
    const settings = getSettings(this.db)
    let promptTokens = 0
    let completionTokens = 0
    let costUsd = 0
    let costEstimated = false
    let stepIndex = 0
    let lastElementsMap = new Map<string, string>()
    let lastFailureKey = ''
    let consecutiveFailures = 0

    const finalize = (status: Exclude<TaskStatus, 'running'>, result: string): void => {
      const finishedAt = new Date().toISOString()
      const durationMs = Date.now() - startedMs
      const roundedCost = Number(costUsd.toFixed(6))
      finishTaskRow(this.db, {
        id: taskId,
        status,
        result,
        costUsd: roundedCost,
        finishedAt
      })
      this.runningTasks.delete(taskId)
      this.runningByProfile.delete(profileId)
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
    }

    try {
      // Auto-open profile if closed
      if (this.browserManager.getStatus(profileId) !== 'open') {
        const openRes = await this.browserManager.openProfile(profileId)
        if (!openRes.ok) {
          finalize('failed', openRes.error)
          return
        }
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

      lastElementsMap = new Map(
        initialSnapRes.snapshot.elements.map((el) => [
          el.ref,
          el.name || el.placeholder || el.role
        ])
      )

      const messages: ChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Goal: ${goal}\nProfile: ${profileName}\n\nInitial Page Snapshot:\n${formatCompactSnapshot(initialSnapRes.snapshot)}`
        }
      ]

      while (true) {
        if (state.stopped) {
          finalize('stopped', 'Task stopped by user.')
          return
        }

        if (stepIndex >= settings.maxSteps) {
          finalize('failed', `Stopped: reached max steps limit (${settings.maxSteps}).`)
          return
        }

        const elapsedMinutes = (Date.now() - startedMs) / 60000
        if (elapsedMinutes >= settings.maxMinutes) {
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

        const modelRes = await callChatCompletions({
          baseUrl: settings.providerBaseUrl,
          apiKey,
          model: settings.modelName,
          messages,
          tools: AGENT_TOOLS,
          signal: state.abortController.signal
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

        if (modelRes.kind === 'text') {
          finalize('completed', modelRes.text)
          return
        }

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
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              createdAt: now
            })
            finalize('completed', resultText)
            return
          }
        }

        if (toolName === 'ask_user' && !parseError) {
          const question = typeof args.question === 'string' ? args.question.trim() : ''
          if (!question) {
            parseError = 'ask_user requires a non-empty "question" string.'
          } else {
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
              costUsd: Number(costUsd.toFixed(6)),
              costEstimated,
              createdAt: now
            })
            finalize('needs_user', question)
            return
          }
        }

        stepIndex += 1
        const stepStart = Date.now()
        let toolOk = false
        let toolResultPayload: Record<string, unknown> = {}
        let detail = toolName

        if (parseError) {
          toolOk = false
          toolResultPayload = { ok: false, error: parseError }
          detail = `${toolName} (invalid arguments)`
        } else {
          const exec = await this.executeValidatedTool(
            profileId,
            toolName,
            args,
            lastElementsMap
          )
          toolOk = exec.ok
          toolResultPayload = exec.payload
          detail = exec.detail
          if (exec.newElementsMap) {
            lastElementsMap = exec.newElementsMap
          }
        }

        // Capture timeline screenshot after action tools
        let screenshotPath: string | null = null
        let screenshotPreviewDataUrl: string | undefined
        if (ACTION_TOOLS.has(toolName) && !state.stopped) {
          const shot = await this.browserTools.screenshot(profileId).catch(() => null)
          if (shot && shot.ok) {
            screenshotPath = shot.filePath
            screenshotPreviewDataUrl = shot.previewDataUrl
          }
        }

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
          costUsd: Number(costUsd.toFixed(6)),
          costEstimated,
          screenshotPreviewDataUrl,
          createdAt: stepNow
        })

        // Consecutive identical failure guard
        if (!toolOk) {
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
          lastFailureKey = ''
          consecutiveFailures = 0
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
    }
  }

  private async executeValidatedTool(
    profileId: string,
    toolName: string,
    args: Record<string, unknown>,
    elementsMap: Map<string, string>
  ): Promise<{
    ok: boolean
    detail: string
    payload: Record<string, unknown>
    newElementsMap?: Map<string, string>
  }> {
    const labelFor = (ref: string): string => {
      const label = elementsMap.get(ref)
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
          return {
            ok: false,
            detail: `goto ${args.url}`,
            payload: { ok: false, error: res.error }
          }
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
        // Never include typed text in detail or logs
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
                snapshot: formatCompactSnapshot(snap.snapshot)
              }
            : { ok: true, url: res.url, title: res.title, scrollY: res.scrollY },
          newElementsMap: snap.ok
            ? new Map(
                snap.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
              )
            : undefined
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
            ? Math.min(4000, Math.max(100, args.max_chars))
            : 4000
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
            text: res.text,
            truncated: res.truncated
          }
        }
      }

      case 'screenshot': {
        const res = await this.browserTools.screenshot(profileId)
        if (!res.ok) {
          return { ok: false, detail: 'screenshot', payload: { ok: false, error: res.error } }
        }
        // Do not send image to model in Step 4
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
            snapshot: formatCompactSnapshot(res.snapshot)
          },
          newElementsMap: new Map(
            res.snapshot.elements.map((el) => [el.ref, el.name || el.placeholder || el.role])
          )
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
