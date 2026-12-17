import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Globe,
  KeyRound,
  PlugZap,
  ShieldCheck,
  Sparkles,
  Users
} from 'lucide-react'
import type { Profile, SetupStatus } from '@shared/types'

interface FirstRunWizardProps {
  setupStatus: SetupStatus
  onComplete: () => void
}

const EXAMPLE_TASKS = [
  'Open Gmail, find the latest invoice from AWS, and download the PDF.',
  'Open Wikipedia, search for Lahore, and summarize the population figure.',
  'Open GitHub notifications and list pull requests waiting for my review.'
]

export function FirstRunWizard({
  setupStatus,
  onComplete
}: FirstRunWizardProps): React.JSX.Element {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1)

  // Step 2: Model + API Key
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1')
  const [modelName, setModelName] = useState('gpt-6-luna')
  const [apiKey, setApiKey] = useState('')
  const [keySaved, setKeySaved] = useState(false)
  const [keyLast4, setKeyLast4] = useState<string | null>(null)
  const [modelBusy, setModelBusy] = useState(false)
  const [modelMsg, setModelMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Step 3: Profile
  const [profileName, setProfileName] = useState('')
  const [profileLabel, setProfileLabel] = useState('')
  const [createdProfile, setCreatedProfile] = useState<Profile | null>(null)
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const [finishing, setFinishing] = useState(false)

  useEffect(() => {
    window.api.settings
      .get()
      .then((s) => {
        setBaseUrl(s.providerBaseUrl)
        setModelName(s.modelName)
        setKeySaved(s.hasApiKey)
        setKeyLast4(s.apiKeyLast4)
      })
      .catch(() => {})

    window.api.profiles
      .list()
      .then((list) => {
        if (list.length > 0) setCreatedProfile(list[0])
      })
      .catch(() => {})
  }, [])

  async function handleSaveModelAndKey(): Promise<boolean> {
    setModelBusy(true)
    setModelMsg(null)
    try {
      const current = await window.api.settings.get()
      const upd = await window.api.settings.update({
        ...current,
        providerBaseUrl: baseUrl,
        modelName
      })
      if (!upd.ok) {
        setModelMsg({ ok: false, text: upd.error })
        return false
      }

      if (apiKey.trim()) {
        const keyRes = await window.api.settings.setApiKey(apiKey)
        if (!keyRes.ok) {
          setModelMsg({ ok: false, text: keyRes.error })
          return false
        }
        setApiKey('')
        setKeySaved(true)
        setKeyLast4(keyRes.settings.apiKeyLast4)
        setModelMsg({
          ok: true,
          text: `Model settings & API key saved securely (••••${keyRes.settings.apiKeyLast4 ?? ''}).`
        })
      } else if (!keySaved) {
        setModelMsg({ ok: false, text: 'Enter an API key or click "Skip for now".' })
        return false
      } else {
        setModelMsg({ ok: true, text: 'Model settings saved.' })
      }
      return true
    } finally {
      setModelBusy(false)
    }
  }

  async function handleTestConnection(): Promise<void> {
    setModelBusy(true)
    setModelMsg(null)
    try {
      if (apiKey.trim() || !keySaved) {
        const saved = await handleSaveModelAndKey()
        if (!saved) return
      }
      const res = await window.api.settings.testConnection()
      setModelMsg({ ok: res.ok, text: res.ok ? res.message : res.error })
    } finally {
      setModelBusy(false)
    }
  }

  async function handleCreateProfile(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    setProfileBusy(true)
    setProfileMsg(null)
    try {
      const res = await window.api.profiles.create(profileName, profileLabel)
      if (!res.ok) {
        setProfileMsg({ ok: false, text: res.error })
      } else {
        setCreatedProfile(res.profile)
        setProfileMsg({
          ok: true,
          text: `Profile "${res.profile.name}" created. Open it below to log in manually.`
        })
      }
    } finally {
      setProfileBusy(false)
    }
  }

  async function handleOpenCreatedProfile(): Promise<void> {
    if (!createdProfile) return
    setProfileBusy(true)
    setProfileMsg(null)
    try {
      const res = await window.api.profiles.open(createdProfile.id)
      if (!res.ok) {
        setProfileMsg({ ok: false, text: res.error })
      } else {
        setProfileMsg({
          ok: true,
          text: 'Chrome opened. Log in to your accounts, then close the Chrome window — your session stays saved.'
        })
      }
    } finally {
      setProfileBusy(false)
    }
  }

  async function handleFinish(): Promise<void> {
    setFinishing(true)
    await window.api.completeSetup()
    onComplete()
  }

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-slate-950 p-6">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-800 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-900">Browser Agent Setup</div>
              <div className="text-xs text-slate-500">Step {step} of 4</div>
            </div>
          </div>

          <div className="flex gap-1.5">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className={`h-1.5 w-8 rounded-full ${
                  n <= step ? 'bg-blue-600' : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="p-6">
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-semibold text-slate-900">Welcome to Browser Agent</h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  Browser Agent opens isolated Google Chrome profiles and carries out browser tasks
                  from natural-language instructions — while asking for your approval before
                  sensitive actions.
                </p>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <div>
                    <span className="font-semibold text-slate-900">Your data stays on this PC:</span>{' '}
                    profiles, cookies, SQLite history, and your encrypted API key are stored locally
                    in your Windows user folder.
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  {setupStatus.chromeInstalled ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  )}
                  <div>
                    <span className="font-semibold text-slate-900">Google Chrome required:</span>{' '}
                    {setupStatus.chromeInstalled ? (
                      <span className="text-emerald-700">
                        Detected on this PC ({setupStatus.chromePath}).
                      </span>
                    ) : (
                      <span className="text-red-700">
                        Google Chrome was not found. Install Google Chrome from google.com/chrome
                        before opening profiles.
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="cursor-pointer rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700"
                >
                  Continue
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Connect Your Model API Key</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Your key is encrypted with Windows DPAPI (Electron safeStorage) and never leaves
                  this PC except in requests to your configured provider.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wiz-url" className="block text-xs font-medium text-slate-700">
                    Provider Base URL
                  </label>
                  <input
                    id="wiz-url"
                    type="url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="wiz-model" className="block text-xs font-medium text-slate-700">
                    Model Name
                  </label>
                  <input
                    id="wiz-model"
                    type="text"
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="wiz-key" className="block text-xs font-medium text-slate-700">
                    API Key
                  </label>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <input
                      id="wiz-key"
                      type="password"
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={
                        keySaved ? `••••${keyLast4 ?? ''} (saved — enter new to replace)` : 'sk-...'
                      }
                      className="min-w-52 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={modelBusy}
                      onClick={() => void handleSaveModelAndKey()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Save
                    </button>
                    <button
                      type="button"
                      disabled={modelBusy}
                      onClick={() => void handleTestConnection()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <PlugZap className="h-3.5 w-3.5" />
                      Test connection
                    </button>
                  </div>
                </div>
              </div>

              {modelMsg && (
                <p
                  className={`flex items-center gap-1.5 text-xs ${
                    modelMsg.ok ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {modelMsg.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {modelMsg.text}
                </p>
              )}

              <p className="text-xs text-slate-400">
                If you skip this step, you can add your key later in Settings — tasks will not run
                until an API key is saved.
              </p>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Back
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="cursor-pointer rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Skip for now
                  </button>
                  <button
                    type="button"
                    disabled={modelBusy}
                    onClick={async () => {
                      const ok = keySaved && !apiKey.trim() ? true : await handleSaveModelAndKey()
                      if (ok) setStep(3)
                    }}
                    className="cursor-pointer rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Create Your First Profile</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Each profile has its own persistent Chrome session. Create one, open it to log in
                  manually, and close Chrome when finished.
                </p>
              </div>

              {!createdProfile ? (
                <form onSubmit={(e) => void handleCreateProfile(e)} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="wiz-prof-name"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Profile Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="wiz-prof-name"
                        type="text"
                        maxLength={60}
                        value={profileName}
                        onChange={(e) => setProfileName(e.target.value)}
                        placeholder="e.g. Work Chrome"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="wiz-prof-label"
                        className="block text-xs font-medium text-slate-700"
                      >
                        Account Label (optional)
                      </label>
                      <input
                        id="wiz-prof-label"
                        type="text"
                        maxLength={80}
                        value={profileLabel}
                        onChange={(e) => setProfileLabel(e.target.value)}
                        placeholder="e.g. you@company.com"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={profileBusy}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Users className="h-3.5 w-3.5" />
                    Create profile
                  </button>
                </form>
              ) : (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold text-slate-900">
                        {createdProfile.name}
                      </div>
                      <div className="text-xs text-slate-500">
                        {createdProfile.accountLabel ?? 'No account label'}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={profileBusy}
                      onClick={() => void handleOpenCreatedProfile()}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open profile to log in
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Log in manually inside Chrome, then close the Chrome window. Your logins stay
                    saved for future tasks.
                  </p>
                </div>
              )}

              {profileMsg && (
                <p
                  className={`flex items-center gap-1.5 text-xs ${
                    profileMsg.ok ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {profileMsg.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  )}
                  {profileMsg.text}
                </p>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Back
                </button>
                <div className="flex gap-2">
                  {!createdProfile && (
                    <button
                      type="button"
                      onClick={() => setStep(4)}
                      className="cursor-pointer rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Skip for now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStep(4)}
                    className="cursor-pointer rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700"
                  >
                    Continue
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5">
                <Sparkles className="h-5 w-5 text-blue-600" />
                <h2 className="text-lg font-semibold text-slate-900">You&rsquo;re Ready</h2>
              </div>

              <p className="text-sm text-slate-600">
                Try one of these first commands on the New Task screen:
              </p>

              <ul className="space-y-2">
                {EXAMPLE_TASKS.map((ex) => (
                  <li
                    key={ex}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
                  >
                    {ex}
                  </li>
                ))}
              </ul>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => void handleFinish()}
                  className="cursor-pointer rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  Open Browser Agent
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
