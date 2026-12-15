import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/types'

export function SettingsScreen(): React.JSX.Element {
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.api
      .getAppInfo()
      .then((info) => {
        if (active) {
          setAppInfo(info)
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load application info')
        }
      })
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Settings</h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure model providers, execution limits, and inspect local environment details.
          </p>
        </div>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Model</h2>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              Available in a later step
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="model-provider" className="block text-xs font-medium text-slate-600">
                Provider
              </label>
              <input
                id="model-provider"
                type="text"
                disabled
                value=""
                placeholder="Not configured"
                className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500"
              />
            </div>

            <div>
              <label htmlFor="model-name" className="block text-xs font-medium text-slate-600">
                Model Name
              </label>
              <input
                id="model-name"
                type="text"
                disabled
                value=""
                placeholder="Not configured"
                className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="model-api-key" className="block text-xs font-medium text-slate-600">
                API Key
              </label>
              <input
                id="model-api-key"
                type="password"
                disabled
                value=""
                placeholder="Available in a later step"
                className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500"
              />
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Limits</h2>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
              Available in a later step
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="max-steps" className="block text-xs font-medium text-slate-600">
                Max Steps per Task
              </label>
              <input
                id="max-steps"
                type="number"
                disabled
                value=""
                placeholder="25"
                className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500"
              />
            </div>

            <div>
              <label htmlFor="cost-cap" className="block text-xs font-medium text-slate-600">
                Cost Cap (USD)
              </label>
              <input
                id="cost-cap"
                type="number"
                disabled
                value=""
                placeholder="0.50"
                className="mt-1.5 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-sm text-slate-500"
              />
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">About</h2>

          {error ? (
            <p className="mt-3 text-sm text-red-600">{error}</p>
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
