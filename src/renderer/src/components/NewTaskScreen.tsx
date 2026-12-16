import { useEffect, useState } from 'react'
import { Play, Activity } from 'lucide-react'
import type { CostMode, Profile } from '@shared/types'
import { ManualBrowserTestPanel } from './ManualBrowserTestPanel'

const COST_MODES: Array<{ id: CostMode; label: string; description: string }> = [
  { id: 'economy', label: 'Economy', description: 'Lower cost, faster model' },
  { id: 'balanced', label: 'Balanced', description: 'Default accuracy & cost' },
  { id: 'best', label: 'Best', description: 'Highest reasoning capability' }
]

const EXAMPLE_COMMANDS = [
  'Open Gmail, find the latest invoice from AWS, and download the PDF.',
  'Go to LinkedIn, check unread messages, and summarize who reached out.',
  'Open GitHub notifications and list pull requests waiting for my review.'
]

export function NewTaskScreen(): React.JSX.Element {
  const [command, setCommand] = useState('')
  const [costMode, setCostMode] = useState<CostMode>('balanced')
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [selectedProfileId, setSelectedProfileId] = useState('')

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
      .catch(() => {
        // Keep empty state on failure
      })

    const unsubscribe = window.api.profiles.onStatusChanged((event) => {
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

    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const selectedProfile = profiles.find((p) => p.id === selectedProfileId)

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
              Describe what you want the browser agent to do in natural language.
            </p>
          </div>

          <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div>
              <label htmlFor="task-command" className="block text-xs font-medium text-slate-700">
                Task Instructions
              </label>
              <textarea
                id="task-command"
                rows={6}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Describe the task…"
                className="mt-1.5 w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
            </div>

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
                        {profile.accountLabel ? ` (${profile.accountLabel})` : ''}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700">Cost Mode</span>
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

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs text-slate-400">Task execution unlocks in Step 4.</span>
              <button
                type="button"
                disabled
                className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg bg-blue-600/40 px-4 py-2 text-sm font-medium text-white opacity-70"
              >
                <Play className="h-4 w-4" />
                Run
              </button>
            </div>
          </div>

          <ManualBrowserTestPanel profile={selectedProfile} onOpenProfile={handleOpenProfile} />

          <div className="space-y-2">
            <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Example Commands
            </div>
            <ul className="space-y-1.5">
              {EXAMPLE_COMMANDS.map((example) => (
                <li
                  key={example}
                  className="rounded-lg border border-slate-200/70 bg-slate-100/60 px-3.5 py-2 text-xs text-slate-500"
                >
                  {example}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <aside className="flex w-full flex-col border-t border-slate-200 bg-white md:w-80 md:border-t-0 md:border-l lg:w-96">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4">
          <Activity className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Activity</h2>
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p className="max-w-xs text-sm text-slate-400">
            Steps will appear here while a task runs
          </p>
        </div>
      </aside>
    </div>
  )
}
