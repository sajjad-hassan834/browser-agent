import { Plus, Users } from 'lucide-react'

export function ProfilesScreen(): React.JSX.Element {
  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Profiles</h1>
            <p className="mt-1 text-sm text-slate-500">
              Manage isolated persistent Chrome profiles for your accounts.
            </p>
          </div>

          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-2 rounded-lg bg-blue-600/40 px-4 py-2 text-sm font-medium text-white opacity-70"
          >
            <Plus className="h-4 w-4" />
            New profile
          </button>
        </div>

        <div className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <Users className="h-5 w-5" />
          </div>
          <p className="mt-4 text-sm font-medium text-slate-600">
            No profiles yet — profile creation comes in Step 2
          </p>
        </div>
      </div>
    </div>
  )
}
