import { History } from 'lucide-react'

export function HistoryScreen(): React.JSX.Element {
  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">History</h1>
          <p className="mt-1 text-sm text-slate-500">
            Review past browser agent runs, steps, and outcomes.
          </p>
        </div>

        <div className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
            <History className="h-5 w-5" />
          </div>
          <p className="mt-4 text-sm font-medium text-slate-600">No tasks yet</p>
        </div>
      </div>
    </div>
  )
}
