export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_call_id?: string
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: {
      name: string
      arguments: string
    }
  }>
}

export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface ModelUsage {
  promptTokens: number
  completionTokens: number
  estimated: boolean
}

export type ModelCallResult =
  | {
      ok: true
      kind: 'tool_call'
      toolCall: { id: string; name: string; argumentsRaw: string }
      usage: ModelUsage
    }
  | {
      ok: true
      kind: 'text'
      text: string
      usage: ModelUsage
    }
  | {
      ok: false
      error: string
      aborted: boolean
      rateLimited?: boolean
      retryAfterSec?: number
    }

function sanitizeError(message: string, apiKey: string): string {
  return message.split(apiKey).join('[REDACTED]')
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4))
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort(): void {
      clearTimeout(timer)
      reject(new Error('Aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after') || headers.get('x-ratelimit-reset-requests')
  if (!retryAfter) return undefined
  const num = Number(retryAfter)
  if (Number.isFinite(num) && num > 0) return Math.ceil(num)
  const dateMs = Date.parse(retryAfter)
  if (!Number.isNaN(dateMs)) {
    const diff = Math.ceil((dateMs - Date.now()) / 1000)
    return diff > 0 ? diff : undefined
  }
  return undefined
}

export async function callChatCompletions(params: {
  baseUrl: string
  apiKey: string
  model: string
  messages: ChatMessage[]
  tools: ToolDefinition[]
  signal: AbortSignal
  maxTokens?: number
  useToolChoice?: boolean
}): Promise<ModelCallResult> {
  const {
    baseUrl,
    apiKey,
    model,
    messages,
    tools,
    signal,
    maxTokens = 450,
    useToolChoice = true
  } = params
  const url = `${baseUrl}/chat/completions`

  let includeReasoningEffort = true
  const buildBody = (): string => {
    const payload: Record<string, unknown> = {
      model,
      messages,
      temperature: 0.2,
      max_tokens: maxTokens
    }
    if (tools.length > 0) {
      payload.tools = tools
      if (useToolChoice) {
        payload.tool_choice = 'auto'
        payload.parallel_tool_calls = false
      }
    }
    if (includeReasoningEffort) {
      payload.reasoning_effort = 'low'
    }
    return JSON.stringify(payload)
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) {
      return { ok: false, error: 'Task stopped by user.', aborted: true }
    }

    const callStart = Date.now()
    const body = buildBody()
    const timeoutController = new AbortController()
    const timeoutId = setTimeout(() => timeoutController.abort(), 60000)
    const combinedSignal = AbortSignal.any([signal, timeoutController.signal])

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body,
        signal: combinedSignal
      })
      clearTimeout(timeoutId)
      console.log(`[model] ${model} @ ${baseUrl} -> HTTP ${res.status} (${Date.now() - callStart}ms)`)

      if (!res.ok) {
        let providerMsg = `HTTP ${res.status}`
        try {
          const errJson = (await res.json()) as { error?: { message?: string } }
          if (errJson?.error?.message) {
            providerMsg = `HTTP ${res.status}: ${errJson.error.message}`
          }
        } catch {
          // ignore
        }
        providerMsg = sanitizeError(providerMsg, apiKey)

        // Fallback cleanly if provider does not support reasoning_effort
        if (
          res.status === 400 &&
          includeReasoningEffort &&
          providerMsg.toLowerCase().includes('reasoning')
        ) {
          includeReasoningEffort = false
          continue
        }

        // 429: stop hammering immediately and report provider message + reset time
        if (res.status === 429) {
          const retryAfterSec = parseRetryAfterSeconds(res.headers)
          const resetHint = retryAfterSec ? ` (reset in ~${retryAfterSec}s)` : ''
          return {
            ok: false,
            error: `Rate limit reached${resetHint}: ${providerMsg}. Use Retry later.`,
            aborted: false,
            rateLimited: true,
            retryAfterSec
          }
        }

        if (res.status === 400 || res.status === 401 || res.status === 403) {
          return { ok: false, error: providerMsg, aborted: false }
        }

        // Transient 5xx: 1 retry with short backoff
        if (res.status >= 500 && attempt < 1) {
          const backoffMs = 800
          await sleepWithAbort(backoffMs, signal)
          continue
        }

        return { ok: false, error: `${providerMsg} (${model} @ ${baseUrl})`, aborted: false }
      }

      const json = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null
            tool_calls?: Array<{
              id?: string
              type?: string
              function?: { name?: string; arguments?: string }
            }>
          }
        }>
        usage?: {
          prompt_tokens?: number
          completion_tokens?: number
        }
      }

      const message = json?.choices?.[0]?.message
      const toolCalls = message?.tool_calls

      let usage: ModelUsage
      if (
        typeof json?.usage?.prompt_tokens === 'number' &&
        typeof json?.usage?.completion_tokens === 'number'
      ) {
        usage = {
          promptTokens: json.usage.prompt_tokens,
          completionTokens: json.usage.completion_tokens,
          estimated: false
        }
      } else {
        const outChars = JSON.stringify(message ?? {}).length
        usage = {
          promptTokens: estimateTokens(body),
          completionTokens: estimateTokens('x'.repeat(outChars)),
          estimated: true
        }
      }

      if (Array.isArray(toolCalls) && toolCalls.length > 0 && toolCalls[0]?.function?.name) {
        const first = toolCalls[0]
        return {
          ok: true,
          kind: 'tool_call',
          toolCall: {
            id: first.id || `call_${Date.now()}`,
            name: first.function!.name!,
            argumentsRaw: first.function?.arguments ?? '{}'
          },
          usage
        }
      }

      const text = typeof message?.content === 'string' ? message.content.trim() : ''
      if (text) {
        return { ok: true, kind: 'text', text, usage }
      }

      return {
        ok: false,
        error: 'Model returned neither a tool call nor a text answer.',
        aborted: false
      }
    } catch (err) {
      clearTimeout(timeoutId)
      const elapsed = Date.now() - callStart
      if (signal.aborted) {
        return { ok: false, error: 'Task stopped by user.', aborted: true }
      }
      if (timeoutController.signal.aborted) {
        console.log(`[model] ${model} @ ${baseUrl} -> TIMEOUT (${elapsed}ms)`)
        if (attempt < 1) {
          await sleepWithAbort(800, signal).catch(() => {})
          continue
        }
        return {
          ok: false,
          error: `Model "${model}" at ${baseUrl} timed out after 60s.`,
          aborted: false
        }
      }

      console.log(`[model] ${model} @ ${baseUrl} -> ERROR (${elapsed}ms)`)
      if (attempt < 1) {
        try {
          await sleepWithAbort(800, signal)
          continue
        } catch {
          return { ok: false, error: 'Task stopped by user.', aborted: true }
        }
      }
      const msg = err instanceof Error ? err.message : 'Network error calling model.'
      return {
        ok: false,
        error: `Provider ${baseUrl} (${model}) error: ${sanitizeError(msg, apiKey)}`,
        aborted: false
      }
    }
  }

  return { ok: false, error: `Model "${model}" at ${baseUrl} failed after retry.`, aborted: false }
}
