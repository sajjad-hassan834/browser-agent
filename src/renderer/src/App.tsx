import { useState } from 'react'
import type { NavScreen } from '@shared/types'
import { Sidebar } from './components/Sidebar'
import { NewTaskScreen } from './components/NewTaskScreen'
import { ProfilesScreen } from './components/ProfilesScreen'
import { HistoryScreen } from './components/HistoryScreen'
import { SettingsScreen } from './components/SettingsScreen'

export default function App(): React.JSX.Element {
  const [activeScreen, setActiveScreen] = useState<NavScreen>('new-task')

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar activeScreen={activeScreen} onSelectScreen={setActiveScreen} />
      <main className="flex-1 overflow-hidden">
        {activeScreen === 'new-task' && <NewTaskScreen />}
        {activeScreen === 'profiles' && <ProfilesScreen />}
        {activeScreen === 'history' && <HistoryScreen onNavigate={setActiveScreen} />}
        {activeScreen === 'settings' && <SettingsScreen />}
      </main>
    </div>
  )
}
