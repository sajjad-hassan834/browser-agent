import { useEffect, useState } from 'react'
import type { NavScreen, SetupStatus } from '@shared/types'
import { Sidebar } from './components/Sidebar'
import { NewTaskScreen } from './components/NewTaskScreen'
import { ProfilesScreen } from './components/ProfilesScreen'
import { HistoryScreen } from './components/HistoryScreen'
import { SettingsScreen } from './components/SettingsScreen'
import { HelpScreen } from './components/HelpScreen'
import { FirstRunWizard } from './components/FirstRunWizard'

export default function App(): React.JSX.Element {
  const [activeScreen, setActiveScreen] = useState<NavScreen>('new-task')
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null)

  useEffect(() => {
    let active = true
    window.api
      .getSetupStatus()
      .then((status) => {
        if (active) setSetupStatus(status)
      })
      .catch(() => {
        if (active) {
          setSetupStatus({ needsWizard: false, chromeInstalled: true, chromePath: null })
        }
      })
    return () => {
      active = false
    }
  }, [])

  if (setupStatus === null) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Loading Browser Agent…
      </div>
    )
  }

  if (setupStatus.needsWizard) {
    return (
      <FirstRunWizard
        setupStatus={setupStatus}
        onComplete={() => setSetupStatus({ ...setupStatus, needsWizard: false })}
      />
    )
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar activeScreen={activeScreen} onSelectScreen={setActiveScreen} />
      <main className="flex-1 overflow-hidden">
        {activeScreen === 'new-task' && <NewTaskScreen />}
        {activeScreen === 'profiles' && <ProfilesScreen />}
        {activeScreen === 'history' && <HistoryScreen onNavigate={setActiveScreen} />}
        {activeScreen === 'settings' && <SettingsScreen />}
        {activeScreen === 'help' && <HelpScreen />}
      </main>
    </div>
  )
}
