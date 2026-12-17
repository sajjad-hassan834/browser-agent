import type { ComponentType } from 'react'
import { PlusCircle, Users, History, Settings, Globe, HelpCircle } from 'lucide-react'
import type { NavScreen } from '@shared/types'

interface SidebarProps {
  activeScreen: NavScreen
  onSelectScreen: (screen: NavScreen) => void
}

interface NavItem {
  id: NavScreen
  label: string
  icon: ComponentType<{ className?: string }>
}

const NAV_ITEMS: NavItem[] = [
  { id: 'new-task', label: 'New Task', icon: PlusCircle },
  { id: 'profiles', label: 'Profiles', icon: Users },
  { id: 'history', label: 'History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'help', label: 'Quick Start', icon: HelpCircle }
]

export function Sidebar({ activeScreen, onSelectScreen }: SidebarProps): React.JSX.Element {
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-slate-950 text-slate-300 border-r border-slate-800">
      <div className="flex items-center gap-2.5 px-5 py-5 border-b border-slate-800/80">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
          <Globe className="h-4 w-4" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-tight text-white">Browser Agent</div>
          <div className="text-[11px] text-slate-400">Personal Automation</div>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary Navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activeScreen === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectScreen(item.id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="border-t border-slate-800/80 px-5 py-3.5 text-xs text-slate-500">
        Browser Agent v0.1.0
      </div>
    </aside>
  )
}
