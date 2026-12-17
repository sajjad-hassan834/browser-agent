import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, KeyRound, PlugZap, Trash2 } from 'lucide-react'
import type { AppInfo, AppSettings } from '@shared/types'

export function SettingsScreen(): React.JSX.Element {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)

  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [baseUrl, setBaseUrl] = useState('')
  const [modelName, setModelName] = useState('')
  const [strongerModelName, setStrongerModelName] = useState('')
  const [maxSteps, setMaxSteps] = useState('25')
  const [maxMinutes, setMaxMinutes] = useState('5')
  const [costCapUsd, setCostCapUsd] = useState('0.20')
  const [inputPrice, setInputPrice] = useState('0.10')
  const [outputPrice, setOutputPrice] = useState('0.50')
  const [approveSubmit, setApproveSubmit] = useState(true)
  const [approveDelete, setApproveDelete] = useState(true)
  const [approvePayment, setApprovePayment] = useState(true)
  const [approveUpload, setApproveUpload] = useState(true)
  const [enableNotifications, setEnableNotifications] = useState(true)
  const [developerMode, setDeveloperMode] = useState(false)

  const [apiKeyInput, setApiKeyInput] = useState('')
  const [savingSettings, setSavingSettings] = useState(false)
  const [savingKey, setSavingKey] = useState(false)
  const [testingConn, setTestingConn] = useState(false)

  const [saveMessage, setSaveMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [keyMessage, setKeyMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null)

  function applySettings(s: AppSettings): void {
    setSettings(s)
    setBaseUrl(s.providerBaseUrl)
    setModelName(s.modelName)
    setStrongerModelName(s.strongerModelName)
    setMaxSteps(String(s.maxSteps))
    setMaxMinutes(String(s.maxMinutes))
    setCostCapUsd(String(s.costCapUsd))
    setInputPrice(String(s.inputPricePer1M))
    setOutputPrice(String(s.outputPricePer1M))
    setApproveSubmit(s.approveSubmit)
    setApproveDelete(s.approveDelete)
    setApprovePayment(s.approvePayment)
    setApproveUpload(s.approveUpload)
    setEnableNotifications(s.enableNotifications)
    setDeveloperMode(s.developerMode)
  }

  useEffect(() => {
    let active = true
    window.api
      .getAppInfo()
      .then((info) => {
        if (active) setAppInfo(info)
      })
      .catch((err: unknown) => {
        if (active) {
          setInfoError(err instanceof Error ? err.message : 'Failed to load application info')
        }
      })

    window.api.settings
      .get()
      .then((s) => {
        if (active) applySettings(s)
      })
      .catch((err: unknown) => {
        if (active) {
          setSaveMessage({
            ok: false,
            text: err instanceof Error ? err.message : 'Failed to load settings.'
          })
        }
      })

    return () => {
      active = false
    }
  }, [])

  function currentSettingsPayload(): Parameters<typeof window.api.settings.update>[0] {
    return {
      providerBaseUrl: baseUrl,
      modelName,
      strongerModelName,
      maxSteps: Number(maxSteps),
      maxMinutes: Number(maxMinutes),
      costCapUsd: Number(costCapUsd),
      inputPricePer1M: Number(inputPrice),
      outputPricePer1M: Number(outputPrice),
      approveSubmit,
      approveDelete,
      approvePayment,
      approveUpload,
      enableNotifications,
      developerMode
    }
  }

  async function handleSaveSettings(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    setSavingSettings(true)
    setSaveMessage(null)

    try {
      if (apiKeyInput.trim()) {
        const keyRes = await window.api.settings.setApiKey(apiKeyInput)
        if (!keyRes.ok) {
          setSaveMessage({ ok: false, text: keyRes.error })
          return
        }
        setApiKeyInput('')
        setSettings(keyRes.settings)
      }

      const res = await window.api.settings.update(currentSettingsPayload())

      if (!res.ok) {
        setSaveMessage({ ok: false, text: res.error })
      } else {
        applySettings(res.settings)
        setSaveMessage({ ok: true, text: 'Settings saved.' })
      }
    } catch (err) {
      setSaveMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save settings.'
      })
    } finally {
      setSavingSettings(false)
    }
  }

  async function handleSaveApiKey(): Promise<void> {
    if (!apiKeyInput.trim()) {
      setKeyMessage({ ok: false, text: 'Enter an API key first.' })
      return
    }
    setSavingKey(true)
    setKeyMessage(null)
    setTestMessage(null)
    try {
      const keyRes = await window.api.settings.setApiKey(apiKeyInput)
      if (!keyRes.ok) {
        setKeyMessage({ ok: false, text: keyRes.error })
        return
      }
      setSettings(keyRes.settings)
      setApiKeyInput('')

      const updateRes = await window.api.settings.update(currentSettingsPayload())
      if (!updateRes.ok) {
        setKeyMessage({ ok: false, text: `API key saved, but settings error: ${updateRes.error}` })
        return
      }
      applySettings(updateRes.settings)

      setKeyMessage({
        ok: true,
        text: `API key saved securely (••••${keyRes.settings.apiKeyLast4 ?? ''}) and model settings saved.`
      })
    } catch (err) {
      setKeyMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save API key.'
      })
    } finally {
      setSavingKey(false)
    }
  }

  async function handleClearApiKey(): Promise<void> {
    setSavingKey(true)
    setKeyMessage(null)
    setTestMessage(null)
    try {
      const res = await window.api.settings.clearApiKey()
      if (!res.ok) {
        setKeyMessage({ ok: false, text: res.error })
      } else {
        setSettings(res.settings)
        setApiKeyInput('')
        setKeyMessage({ ok: true, text: 'API key cleared.' })
      }
    } finally {
      setSavingKey(false)
    }
  }

  async function handleTestConnection(): Promise<void> {
    setTestingConn(true)
    setTestMessage(null)
    try {
      if (apiKeyInput.trim()) {
        const keyRes = await window.api.settings.setApiKey(apiKeyInput)
        if (!keyRes.ok) {
          setTestMessage({ ok: false, text: keyRes.error })
          return
        }
        setSettings(keyRes.settings)
        setApiKeyInput('')
      }
      const updateRes = await window.api.settings.update(currentSettingsPayload())
      if (!updateRes.ok) {
        setTestMessage({ ok: false, text: updateRes.error })
        return
      }
      setSettings(updateRes.settings)

      const res = await window.api.settings.testConnection()
      if (!res.ok) {
        setTestMessage({ ok: false, text: res.error })
      } else {
        setTestMessage({ ok: true, text: res.message })
      }
    } catch (err) {
      setTestMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection test failed.'
      })
    } finally {
      setTestingConn(false)
    }
  }

  const isDirty = Boolean(
    settings &&
      (baseUrl.trim().replace(/\/+$/, '') !== settings.providerBaseUrl ||
        modelName.trim() !== settings.modelName ||
        strongerModelName.trim() !== settings.strongerModelName ||
        Number(maxSteps) !== settings.maxSteps ||
        Number(maxMinutes) !== settings.maxMinutes ||
        Number(costCapUsd) !== settings.costCapUsd ||
        Number(inputPrice) !== settings.inputPricePer1M ||
        Number(outputPrice) !== settings.outputPricePer1M ||
        approveSubmit !== settings.approveSubmit ||
        approveDelete !== settings.approveDelete ||
        approvePayment !== settings.approvePayment ||
        approveUpload !== settings.approveUpload ||
        enableNotifications !== settings.enableNotifications ||
        developerMode !== settings.developerMode ||
        apiKeyInput.trim().length > 0)
  )

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Settings</h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure your OpenAI-compatible model provider, execution limits, and inspect local
            environment details.
          </p>
        </div>

        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Model</h2>
              <div className="flex items-center gap-2">
                {isDirty && (
                  <span className="rounded-md bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                    Unsaved changes
                  </span>
                )}
                {settings?.hasApiKey && (
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                    Key saved (••••{settings.apiKeyLast4})
                  </span>
                )}
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="model-base-url" className="block text-xs font-medium text-slate-600">
                  Provider Base URL
                </label>
                <input
                  id="model-base-url"
                  type="text"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="model-name" className="block text-xs font-medium text-slate-600">
                  Model Name
                </label>
                <input
                  id="model-name"
                  type="text"
                  value={modelName}
                  onChange={(e) => setModelName(e.target.value)}
                  placeholder="gpt-6-luna"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Mid-tier model recommended for Balanced mode (fast + reliable tool calling).
                </p>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="stronger-model-name"
                  className="block text-xs font-medium text-slate-600"
                >
                  Stronger Escalation Model <span className="text-slate-400">(optional)</span>
                </label>
                <input
                  id="stronger-model-name"
                  type="text"
                  value={strongerModelName}
                  onChange={(e) => setStrongerModelName(e.target.value)}
                  placeholder="e.g. gpt-4o or sensenova-6.8-pro"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Used in Best mode or automatically after 2 failed/repeated steps.{' '}
                  {!strongerModelName.trim() && (
                    <span className="text-amber-700">
                      (Unset — Best mode will fall back to your primary model.)
                    </span>
                  )}
                </p>
                <div className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  <strong>Cost Modes:</strong> Economy (3.5k snapshot cap, max 15 steps) · Balanced
                  (6k cap, primary model) · Best (9k cap, uses Stronger Model when set).
                </div>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="model-api-key" className="block text-xs font-medium text-slate-600">
                  API Key
                </label>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <input
                    id="model-api-key"
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      settings?.hasApiKey
                        ? `••••${settings.apiKeyLast4 ?? ''} (enter new key to replace)`
                        : 'sk-...'
                    }
                    className="min-w-56 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                  />
                  <button
                    type="button"
                    disabled={savingKey}
                    onClick={() => void handleSaveApiKey()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Save key
                  </button>
                  {settings?.hasApiKey && (
                    <button
                      type="button"
                      disabled={savingKey}
                      onClick={() => void handleClearApiKey()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear key
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={testingConn || !settings?.hasApiKey}
                    onClick={() => void handleTestConnection()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <PlugZap className="h-3.5 w-3.5" />
                    {testingConn ? 'Testing…' : 'Test connection'}
                  </button>
                </div>

                {keyMessage && (
                  <p
                    className={`mt-2 flex items-center gap-1.5 text-xs ${
                      keyMessage.ok ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {keyMessage.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {keyMessage.text}
                  </p>
                )}

                {testMessage && (
                  <p
                    className={`mt-2 flex items-center gap-1.5 text-xs ${
                      testMessage.ok ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {testMessage.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {testMessage.text}
                  </p>
                )}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">Limits &amp; Pricing</h2>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label htmlFor="max-steps" className="block text-xs font-medium text-slate-600">
                  Max Steps (1–100)
                </label>
                <input
                  id="max-steps"
                  type="number"
                  min={1}
                  max={100}
                  value={maxSteps}
                  onChange={(e) => setMaxSteps(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="max-minutes" className="block text-xs font-medium text-slate-600">
                  Max Minutes (1–30)
                </label>
                <input
                  id="max-minutes"
                  type="number"
                  min={1}
                  max={30}
                  value={maxMinutes}
                  onChange={(e) => setMaxMinutes(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="cost-cap" className="block text-xs font-medium text-slate-600">
                  Cost Cap USD (0.01–10)
                </label>
                <input
                  id="cost-cap"
                  type="number"
                  step="0.01"
                  min={0.01}
                  max={10}
                  value={costCapUsd}
                  onChange={(e) => setCostCapUsd(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="input-price" className="block text-xs font-medium text-slate-600">
                  Input Price ($ / 1M tokens)
                </label>
                <input
                  id="input-price"
                  type="number"
                  step="0.01"
                  min={0}
                  value={inputPrice}
                  onChange={(e) => setInputPrice(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="output-price" className="block text-xs font-medium text-slate-600">
                  Output Price ($ / 1M tokens)
                </label>
                <input
                  id="output-price"
                  type="number"
                  step="0.01"
                  min={0}
                  value={outputPrice}
                  onChange={(e) => setOutputPrice(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-sm font-semibold text-slate-900">Approvals &amp; Notifications</h2>
            <p className="mt-1 text-xs text-slate-500">
              Require confirmation before sensitive actions and configure desktop alerts.
            </p>

            <div className="mt-4 space-y-3">
              <label className="flex items-start gap-3 text-sm">
                <input
                  id="approve-submit"
                  type="checkbox"
                  checked={approveSubmit}
                  onChange={(e) => setApproveSubmit(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <div className="font-medium text-slate-800">
                    Submit, send, post, or publish actions
                  </div>
                  {!approveSubmit && (
                    <p className="mt-0.5 text-xs text-amber-700">
                      Warning: the agent will submit, send, or post without asking.
                    </p>
                  )}
                </div>
              </label>

              <label className="flex items-start gap-3 text-sm">
                <input
                  id="approve-delete"
                  type="checkbox"
                  checked={approveDelete}
                  onChange={(e) => setApproveDelete(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <div className="font-medium text-slate-800">Delete or remove actions</div>
                  {!approveDelete && (
                    <p className="mt-0.5 text-xs text-amber-700">
                      Warning: the agent will delete or remove items without asking.
                    </p>
                  )}
                </div>
              </label>

              <label className="flex items-start gap-3 text-sm">
                <input
                  id="approve-payment"
                  type="checkbox"
                  checked={approvePayment}
                  onChange={(e) => setApprovePayment(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <div className="font-medium text-slate-800">
                    Payment, checkout, or order actions
                  </div>
                  {!approvePayment && (
                    <p className="mt-0.5 text-xs text-amber-700">
                      Warning: the agent will perform payment or checkout actions without asking.
                    </p>
                  )}
                </div>
              </label>

              <label className="flex items-start gap-3 text-sm">
                <input
                  id="approve-upload"
                  type="checkbox"
                  checked={approveUpload}
                  onChange={(e) => setApproveUpload(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                <div>
                  <div className="font-medium text-slate-800">Require approval for file uploads</div>
                  {!approveUpload && (
                    <p className="mt-0.5 text-xs text-amber-700">
                      Warning: the agent will upload attached files without asking.
                    </p>
                  )}
                </div>
              </label>

              <div className="border-t border-slate-100 pt-3">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    id="enable-notifications"
                    type="checkbox"
                    checked={enableNotifications}
                    onChange={(e) => setEnableNotifications(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <div className="font-medium text-slate-800">Desktop notifications</div>
                    <p className="text-xs text-slate-500">
                      Notify when waiting for approval, user input, or task completion while the app
                      is unfocused.
                    </p>
                  </div>
                </label>
              </div>

              <div className="border-t border-slate-100 pt-3">
                <label className="flex items-start gap-3 text-sm">
                  <input
                    id="developer-mode"
                    type="checkbox"
                    checked={developerMode}
                    onChange={(e) => setDeveloperMode(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                  <div>
                    <div className="font-medium text-slate-800">Developer mode</div>
                    <p className="text-xs text-slate-500">
                      Show the Manual Browser Test panel on the New Task screen for low-level tool
                      testing.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
              <div>
                {saveMessage && (
                  <p
                    className={`flex items-center gap-1.5 text-xs ${
                      saveMessage.ok ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {saveMessage.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {saveMessage.text}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-3">
                {isDirty && (
                  <span className="text-xs font-medium text-amber-700">Unsaved changes</span>
                )}
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingSettings ? 'Saving…' : 'Save settings'}
                </button>
              </div>
            </div>
          </section>
        </form>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">About</h2>

          {infoError ? (
            <p className="mt-3 text-sm text-red-600">{infoError}</p>
          ) : appInfo === null ? (
            <p className="mt-3 text-sm text-slate-400">Loading environment info…</p>
          ) : (
            <dl className="mt-4 divide-y divide-slate-100 text-sm">
              <div className="grid grid-cols-3 gap-4 py-2.5">
                <dt className="font-medium text-slate-500">App Version</dt>
                <dd className="col-span-2 font-mono text-xs text-slate-900">
                  {appInfo.appVersion}
                </dd>
              </div>
              <div className="grid grid-cols-3 gap-4 py-2.5">
                <dt className="font-medium text-slate-500">Electron Version</dt>
                <dd className="col-span-2 font-mono text-xs text-slate-900">
                  {appInfo.electronVersion}
                </dd>
              </div>
              <div className="grid grid-cols-3 gap-4 py-2.5">
                <dt className="font-medium text-slate-500">Platform</dt>
                <dd className="col-span-2 font-mono text-xs text-slate-900">{appInfo.platform}</dd>
              </div>
              <div className="grid grid-cols-3 gap-4 py-2.5">
                <dt className="font-medium text-slate-500">Database Path</dt>
                <dd className="col-span-2 break-all font-mono text-xs text-slate-900">
                  {appInfo.dbPath}
                </dd>
              </div>
              <div className="grid grid-cols-3 gap-4 py-2.5">
                <dt className="font-medium text-slate-500">Data Folder</dt>
                <dd className="col-span-2 break-all font-mono text-xs text-slate-900">
                  {appInfo.dataDir}
                </dd>
              </div>
            </dl>
          )}
        </section>
      </div>
    </div>
  )
}
