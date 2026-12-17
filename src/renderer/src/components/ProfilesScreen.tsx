import { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  File as FileIcon,
  FolderOpen,
  Globe,
  LogIn,
  Pencil,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Users,
  X
} from 'lucide-react'
import type {
  AttachStatus,
  ChromeDiscoveredProfile,
  CloneProgressEvent,
  DownloadRecord,
  Profile,
  ProfileStatus
} from '@shared/types'

const STATUS_DISPLAY: Record<
  ProfileStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  closed: {
    label: 'Closed',
    dotClass: 'bg-slate-400',
    badgeClass: 'bg-slate-100 text-slate-600'
  },
  opening: {
    label: 'Opening…',
    dotClass: 'bg-amber-500 animate-pulse',
    badgeClass: 'bg-amber-50 text-amber-700'
  },
  open: {
    label: 'Open',
    dotClass: 'bg-emerald-500',
    badgeClass: 'bg-emerald-50 text-emerald-700'
  },
  closing: {
    label: 'Closing…',
    dotClass: 'bg-amber-500 animate-pulse',
    badgeClass: 'bg-amber-50 text-amber-700'
  },
  manual_login: {
    label: 'Manual login',
    dotClass: 'bg-amber-500 animate-pulse',
    badgeClass: 'bg-amber-50 text-amber-800'
  },
  error: {
    label: 'Error',
    dotClass: 'bg-red-500',
    badgeClass: 'bg-red-50 text-red-700'
  }
}

function formatLastUsed(iso: string | null): string {
  if (!iso) return 'Never'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Never'
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}

export function ProfilesScreen(): React.JSX.Element {
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [loading, setLoading] = useState(true)
  const [bannerError, setBannerError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  // Create / Rename modal state
  const [formModal, setFormModal] = useState<{
    mode: 'create' | 'rename'
    profile?: Profile
  } | null>(null)
  const [formName, setFormName] = useState('')
  const [formLabel, setFormLabel] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [formSubmitting, setFormSubmitting] = useState(false)
  const [createSource, setCreateSource] = useState<'clone' | 'app' | 'chrome'>('clone')
  const [chromeProfiles, setChromeProfiles] = useState<ChromeDiscoveredProfile[]>([])
  const [chromeDiscoverLoading, setChromeDiscoverLoading] = useState(false)
  const [chromeDiscoverError, setChromeDiscoverError] = useState<string | null>(null)
  const [selectedChromeFolder, setSelectedChromeFolder] = useState<string | null>(null)
  const [chromeDisplayName, setChromeDisplayName] = useState('')
  const [cloneProgress, setCloneProgress] = useState<CloneProgressEvent | null>(null)
  const [cloneBanner, setCloneBanner] = useState<string | null>(null)
  const [refreshTarget, setRefreshTarget] = useState<Profile | null>(null)
  const [refreshBusy, setRefreshBusy] = useState(false)

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<Profile | null>(null)

  // Allowlist modal state
  const [allowlistTarget, setAllowlistTarget] = useState<Profile | null>(null)
  const [allowlistInput, setAllowlistInput] = useState('')
  const [allowlistError, setAllowlistError] = useState<string | null>(null)
  const [allowlistSaving, setAllowlistSaving] = useState(false)

  // Manual login modal state
  const [loginTarget, setLoginTarget] = useState<Profile | null>(null)
  const [loginUrl, setLoginUrl] = useState('https://accounts.google.com')
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginStatus, setLoginStatus] = useState<{ ok: boolean; text: string } | null>(null)

  // Downloads list
  const [downloads, setDownloads] = useState<DownloadRecord[]>([])

  // Attach mode state
  const [attachStatus, setAttachStatus] = useState<AttachStatus | null>(null)
  const [attachModalOpen, setAttachModalOpen] = useState(false)
  const [attachBusy, setAttachBusy] = useState(false)
  const [attachMessage, setAttachMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let active = true
    window.api.profiles
      .list()
      .then((list) => {
        if (active) {
          setProfiles(list)
          setLoading(false)
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setBannerError(err instanceof Error ? err.message : 'Failed to load profiles.')
          setLoading(false)
        }
      })

    window.api.downloads
      .list()
      .then((dls) => {
        if (active) setDownloads(dls)
      })
      .catch(() => {})

    window.api.attach
      .getStatus()
      .then((st) => {
        if (active) setAttachStatus(st)
      })
      .catch(() => {})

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

    const unsubscribeClone = window.api.profiles.onCloneProgress((ev) => {
      setCloneProgress(ev)
    })

    return () => {
      active = false
      unsubscribe()
      unsubscribeClone()
    }
  }, [])

  function openCreateModal(): void {
    setFormName('')
    setFormLabel('')
    setFormError(null)
    setCreateSource('clone')
    setChromeProfiles([])
    setChromeDiscoverError(null)
    setSelectedChromeFolder(null)
    setChromeDisplayName('')
    setCloneProgress(null)
    setFormModal({ mode: 'create' })
    void loadChromeProfiles('clone')
  }

  async function loadChromeProfiles(mode: 'clone' | 'chrome' = createSource === 'chrome' ? 'chrome' : 'clone'): Promise<void> {
    setChromeDiscoverLoading(true)
    setChromeDiscoverError(null)
    try {
      const res = await window.api.profiles.discoverChrome()
      if (!res.ok) {
        setChromeDiscoverError(res.error)
        setChromeProfiles([])
      } else {
        setChromeProfiles(res.profiles)
        const firstAvail =
          mode === 'clone' ? res.profiles[0] : res.profiles.find((p) => !p.alreadyAdded)
        if (firstAvail) {
          setSelectedChromeFolder(firstAvail.folder)
          setChromeDisplayName(
            mode === 'clone' ? `${firstAvail.name} (Agent)`.slice(0, 60) : firstAvail.name
          )
        }
      }
    } catch (err) {
      setChromeDiscoverError(
        err instanceof Error ? err.message : 'Failed to discover Chrome profiles.'
      )
    } finally {
      setChromeDiscoverLoading(false)
    }
  }

  async function handleAddChromeProfile(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!selectedChromeFolder) {
      setFormError('Select a Chrome profile first.')
      return
    }
    setFormSubmitting(true)
    setFormError(null)
    setCloneProgress(null)
    try {
      if (createSource === 'clone') {
        const res = await window.api.profiles.cloneChrome(selectedChromeFolder, chromeDisplayName)
        if (!res.ok) {
          setFormError(res.error)
          return
        }
        setProfiles((prev) => [...prev, res.profile])
        const mb = (res.copiedBytes / (1024 * 1024)).toFixed(1)
        setCloneBanner(
          `Cloned "${res.profile.name}" (${res.copiedFiles} files, ${mb} MB${
            res.skippedFiles > 0 ? `, ${res.skippedFiles} locked non-critical files skipped` : ''
          }). Next: click Log in manually on this profile to sign in once.`
        )
        setFormModal(null)
      } else {
        const res = await window.api.profiles.addChrome(selectedChromeFolder, chromeDisplayName)
        if (!res.ok) {
          setFormError(res.error)
          return
        }
        setProfiles((prev) => [...prev, res.profile])
        setFormModal(null)
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to add Chrome profile.')
    } finally {
      setFormSubmitting(false)
      setCloneProgress(null)
    }
  }

  async function confirmRefreshClone(): Promise<void> {
    if (!refreshTarget) return
    setRefreshBusy(true)
    setBannerError(null)
    setCloneProgress(null)
    try {
      const res = await window.api.profiles.refreshClone(refreshTarget.id)
      if (!res.ok) {
        setBannerError(res.error)
      } else {
        setProfiles((prev) => prev.map((p) => (p.id === res.profile.id ? res.profile : p)))
        const mb = (res.copiedBytes / (1024 * 1024)).toFixed(1)
        setCloneBanner(
          `Refreshed "${res.profile.name}" (${res.copiedFiles} files, ${mb} MB${
            res.skippedFiles > 0 ? `, ${res.skippedFiles} locked files skipped` : ''
          }).`
        )
      }
    } finally {
      setRefreshBusy(false)
      setRefreshTarget(null)
      setCloneProgress(null)
    }
  }

  function openRenameModal(profile: Profile): void {
    setFormName(profile.name)
    setFormLabel(profile.accountLabel ?? '')
    setFormError(null)
    setFormModal({ mode: 'rename', profile })
  }

  async function handleFormSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    const trimmed = formName.trim()
    if (!trimmed) {
      setFormError('Profile name is required.')
      return
    }

    setFormSubmitting(true)
    setFormError(null)

    try {
      if (formModal?.mode === 'rename' && formModal.profile) {
        const res = await window.api.profiles.update(formModal.profile.id, trimmed, formLabel)
        if (!res.ok) {
          setFormError(res.error)
          return
        }
        setProfiles((prev) => prev.map((p) => (p.id === res.profile.id ? res.profile : p)))
      } else {
        const res = await window.api.profiles.create(trimmed, formLabel)
        if (!res.ok) {
          setFormError(res.error)
          return
        }
        setProfiles((prev) => [...prev, res.profile])
      }
      setFormModal(null)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save profile.')
    } finally {
      setFormSubmitting(false)
    }
  }

  async function handleOpenOrClose(profile: Profile): Promise<void> {
    setBannerError(null)
    const res =
      profile.status === 'open'
        ? await window.api.profiles.close(profile.id)
        : await window.api.profiles.open(profile.id)

    if (!res.ok) {
      setBannerError(res.error)
    }
  }

  function openManualLoginModal(profile: Profile): void {
    setLoginTarget(profile)
    setLoginUrl('https://accounts.google.com/')
    setLoginStatus(null)
  }

  async function handleStartManualLogin(): Promise<void> {
    if (!loginTarget) return
    setLoginBusy(true)
    setLoginStatus(null)
    try {
      const res = await window.api.profiles.startManualLogin(loginTarget.id, loginUrl)
      if (!res.ok) {
        setLoginStatus({ ok: false, text: res.error })
      } else {
        setLoginStatus({
          ok: true,
          text: res.message
        })
      }
    } finally {
      setLoginBusy(false)
    }
  }

  async function handleCheckManualLogin(): Promise<void> {
    if (!loginTarget) return
    setLoginBusy(true)
    setLoginStatus(null)
    try {
      const finishRes = await window.api.profiles.finishManualLogin(loginTarget.id)
      if (!finishRes.ok) {
        setLoginStatus({ ok: false, text: finishRes.error })
        return
      }
      const res = await window.api.profiles.checkLogin(loginTarget.id)
      if (!res.ok) {
        setLoginStatus({ ok: false, text: res.error })
      } else {
        setLoginStatus({
          ok: true,
          text: 'Session verified and persisted across close/reopen. You can close Chrome whenever ready.'
        })
      }
    } finally {
      setLoginBusy(false)
    }
  }

  function openAllowlistModal(profile: Profile): void {
    setAllowlistTarget(profile)
    setAllowlistInput(profile.allowedDomains.join(', '))
    setAllowlistError(null)
  }

  async function handleAllowlistSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault()
    if (!allowlistTarget) return
    setAllowlistSaving(true)
    setAllowlistError(null)
    const domains = allowlistInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    try {
      const res = await window.api.profiles.setAllowlist(allowlistTarget.id, domains)
      if (!res.ok) {
        setAllowlistError(res.error)
      } else {
        setProfiles((prev) => prev.map((p) => (p.id === res.profile.id ? res.profile : p)))
        setAllowlistTarget(null)
      }
    } catch (err) {
      setAllowlistError(err instanceof Error ? err.message : 'Failed to save allowlist.')
    } finally {
      setAllowlistSaving(false)
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget) return
    const target = deleteTarget
    setDeletingId(target.id)
    setBannerError(null)

    try {
      const res = await window.api.profiles.delete(target.id)
      if (!res.ok) {
        setBannerError(res.error)
      } else {
        setProfiles((prev) => prev.filter((p) => p.id !== target.id))
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete profile.')
    } finally {
      setDeletingId(null)
      setDeleteTarget(null)
    }
  }

  async function handleRestartInAttachMode(): Promise<void> {
    setAttachBusy(true)
    setAttachMessage(null)
    try {
      const res = await window.api.attach.restartChrome()
      setAttachMessage({ ok: res.ok, text: res.ok ? res.message : res.error })
      const st = await window.api.attach.getStatus()
      setAttachStatus(st)
    } finally {
      setAttachBusy(false)
    }
  }

  async function handleCreateAttachShortcut(): Promise<void> {
    setAttachBusy(true)
    setAttachMessage(null)
    try {
      const res = await window.api.attach.createShortcut()
      setAttachMessage({ ok: res.ok, text: res.ok ? res.message : res.error })
    } finally {
      setAttachBusy(false)
    }
  }

  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Profiles</h1>
            <p className="mt-1 text-sm text-slate-500">
              Manage isolated persistent Chrome profiles for your accounts.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAttachMessage(null)
                setAttachModalOpen(true)
                void window.api.attach.getStatus().then(setAttachStatus).catch(() => {})
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                attachStatus?.cdpReachable
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  attachStatus?.cdpReachable ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              {attachStatus?.cdpReachable ? 'Attach Mode: Active' : 'Enable attach mode'}
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition-colors hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              New profile
            </button>
          </div>
        </div>

        {cloneBanner && (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
            <span>{cloneBanner}</span>
            <button
              type="button"
              onClick={() => setCloneBanner(null)}
              className="cursor-pointer rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="cursor-pointer rounded p-0.5 text-red-600 hover:bg-red-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex min-h-80 items-center justify-center rounded-xl border border-slate-200 bg-white p-10 text-sm text-slate-400">
            Loading profiles…
          </div>
        ) : profiles.length === 0 ? (
          <div className="flex min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-400">
              <Users className="h-5 w-5" />
            </div>
            <p className="mt-4 text-sm font-medium text-slate-600">No profiles yet</p>
            <p className="mt-1 text-xs text-slate-400">
              Create a profile to launch a persistent Chrome session and log in to your accounts.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {profiles.map((profile) => {
              const statusInfo = STATUS_DISPLAY[profile.status]
              const isManualLogin = profile.status === 'manual_login'
              const isTransitioning =
                profile.status === 'opening' ||
                profile.status === 'closing' ||
                isManualLogin ||
                deletingId === profile.id
              const isOpen = profile.status === 'open'

              return (
                <div
                  key={profile.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h2 className="truncate text-sm font-semibold text-slate-900">
                            {profile.name}
                          </h2>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              profile.sourceType === 'clone'
                                ? 'bg-emerald-50 text-emerald-700'
                                : profile.sourceType === 'chrome'
                                  ? 'bg-blue-50 text-blue-700'
                                  : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {profile.sourceType === 'clone'
                              ? 'Agent copy'
                              : profile.sourceType === 'chrome'
                                ? 'Chrome profile'
                                : 'App profile'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {profile.accountLabel ??
                            (profile.sourceType === 'chrome' && profile.chromeProfileDir
                              ? `Folder: ${profile.chromeProfileDir}`
                              : 'No account label')}
                        </p>
                      </div>

                      <span
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusInfo.badgeClass}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`} />
                        {statusInfo.label}
                      </span>
                    </div>

                    <div className="mt-4 space-y-1 text-xs text-slate-400">
                      <div>
                        Last used:{' '}
                        <span className="text-slate-600">{formatLastUsed(profile.lastUsedAt)}</span>
                      </div>
                      <div className="truncate">
                        Domains:{' '}
                        <span className="text-slate-600">
                          {profile.allowedDomains.length > 0
                            ? profile.allowedDomains.join(', ')
                            : 'All allowed'}
                        </span>
                      </div>
                      {profile.sourceType === 'clone' && (
                        <p className="mt-1.5 rounded-md bg-slate-50 px-2 py-1.5 text-[11px] leading-relaxed text-slate-600">
                          Agent copy of {profile.chromeProfileDir ?? 'Chrome'} (cloned{' '}
                          {formatLastUsed(profile.clonedAt)}). Changes in your real Chrome
                          won&apos;t sync here. Sign in once in this copy using Log in manually.
                        </p>
                      )}
                      {isManualLogin && (
                        <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] font-medium text-amber-800">
                          <span>Manual login open — sign in, then close Chrome.</span>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await window.api.profiles.finishManualLogin(profile.id)
                              if (!res.ok) setBannerError(res.error)
                            }}
                            className="shrink-0 cursor-pointer rounded bg-amber-700 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-800"
                          >
                            Done — I signed in
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-5 flex items-center gap-2 border-t border-slate-100 pt-3.5">
                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => void handleOpenOrClose(profile)}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        isTransitioning
                          ? 'cursor-not-allowed bg-slate-100 text-slate-400'
                          : isOpen
                            ? 'cursor-pointer bg-slate-900 text-white hover:bg-slate-800'
                            : 'cursor-pointer bg-blue-600 text-white hover:bg-blue-700'
                      }`}
                    >
                      {isOpen ? (
                        <>
                          <Square className="h-3.5 w-3.5" />
                          Close
                        </>
                      ) : (
                        <>
                          <ExternalLink className="h-3.5 w-3.5" />
                          {profile.status === 'opening'
                            ? 'Opening…'
                            : profile.status === 'closing'
                              ? 'Closing…'
                              : 'Open'}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => openManualLoginModal(profile)}
                      title="Log in manually"
                      aria-label={`Log in manually for ${profile.name}`}
                      className={`inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors ${
                        isTransitioning
                          ? 'cursor-not-allowed opacity-40'
                          : 'cursor-pointer hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <LogIn className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => openAllowlistModal(profile)}
                      title="Allowed domains"
                      aria-label={`Allowed domains for ${profile.name}`}
                      className={`inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors ${
                        isTransitioning
                          ? 'cursor-not-allowed opacity-40'
                          : 'cursor-pointer hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Globe className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => openRenameModal(profile)}
                      title="Rename profile"
                      aria-label={`Rename ${profile.name}`}
                      className={`inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors ${
                        isTransitioning
                          ? 'cursor-not-allowed opacity-40'
                          : 'cursor-pointer hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    {profile.sourceType === 'clone' && (
                      <button
                        type="button"
                        disabled={isTransitioning || isOpen}
                        onClick={() => setRefreshTarget(profile)}
                        title={
                          isOpen
                            ? 'Close profile before refreshing clone'
                            : 'Refresh clone from Chrome'
                        }
                        aria-label={`Refresh clone ${profile.name}`}
                        className={`inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors ${
                          isTransitioning || isOpen
                            ? 'cursor-not-allowed opacity-40'
                            : 'cursor-pointer hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isTransitioning}
                      onClick={() => setDeleteTarget(profile)}
                      title="Delete profile"
                      aria-label={`Delete ${profile.name}`}
                      className={`inline-flex items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors ${
                        isTransitioning
                          ? 'cursor-not-allowed opacity-40'
                          : 'cursor-pointer hover:border-red-200 hover:bg-red-50 hover:text-red-600'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Downloads Section */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Download className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Downloads</h2>
            </div>
            <span className="text-xs text-slate-400">{downloads.length} files</span>
          </div>

          {downloads.length === 0 ? (
            <p className="mt-4 text-xs text-slate-400">No downloaded files yet.</p>
          ) : (
            <div className="mt-4 divide-y divide-slate-100">
              {downloads.slice(0, 30).map((dl) => (
                <div key={dl.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <FileIcon className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-800">{dl.filename}</div>
                      <div className="text-[11px] text-slate-400">
                        {Math.max(1, Math.round(dl.sizeBytes / 1024))} KB ·{' '}
                        {formatLastUsed(dl.createdAt)}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void window.api.downloads.openFile(dl.id)}
                      className="cursor-pointer rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Open file
                    </button>
                    <button
                      type="button"
                      onClick={() => void window.api.downloads.openFolder(dl.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <FolderOpen className="h-3 w-3" />
                      Open folder
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Create / Rename Modal */}
      {formModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="profile-modal-title" className="text-base font-semibold text-slate-900">
              {formModal.mode === 'rename' ? 'Rename Profile' : 'Add Profile'}
            </h2>

            {formModal.mode === 'create' && (
              <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setCreateSource('clone')
                    setFormError(null)
                    void loadChromeProfiles('clone')
                  }}
                  className={`cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    createSource === 'clone'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Clone Chrome
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateSource('app')
                    setFormError(null)
                  }}
                  className={`cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    createSource === 'app'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  New app profile
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateSource('chrome')
                    setFormError(null)
                    void loadChromeProfiles('chrome')
                  }}
                  className={`cursor-pointer rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    createSource === 'chrome'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Link live Chrome
                </button>
              </div>
            )}

            {formModal.mode === 'create' &&
            (createSource === 'clone' || createSource === 'chrome') ? (
              <form onSubmit={(e) => void handleAddChromeProfile(e)} className="mt-4 space-y-3">
                <div
                  className={`rounded-lg border px-3 py-2 text-[11px] ${
                    createSource === 'clone'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {createSource === 'clone'
                    ? 'Recommended: makes an isolated agent copy of your Chrome profile while Chrome stays open. Because Windows Chrome encrypts cookies per browser session, sign in once in this agent copy using Log in manually.'
                    : 'Advanced: runs directly in your real Chrome profile (requires closing Chrome or enabling Attach Mode).'}
                </div>

                {chromeDiscoverLoading ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    Scanning Chrome profiles…
                  </div>
                ) : chromeDiscoverError ? (
                  <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {chromeDiscoverError}
                  </p>
                ) : (
                  <>
                    <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {chromeProfiles.map((cp) => {
                        const selected = selectedChromeFolder === cp.folder
                        const disabled = createSource === 'chrome' && cp.alreadyAdded
                        return (
                          <button
                            key={cp.folder}
                            type="button"
                            disabled={disabled}
                            onClick={() => {
                              setSelectedChromeFolder(cp.folder)
                              setChromeDisplayName(
                                createSource === 'clone'
                                  ? `${cp.name} (Agent)`.slice(0, 60)
                                  : cp.name
                              )
                              setFormError(null)
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                              disabled
                                ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60'
                                : selected
                                  ? 'cursor-pointer border-blue-600 bg-blue-50/50'
                                  : 'cursor-pointer border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                                style={{ backgroundColor: cp.avatarColor ?? '#3b82f6' }}
                              >
                                {cp.name.charAt(0).toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-slate-900">{cp.name}</div>
                                <div className="truncate text-[11px] text-slate-400">
                                  {cp.folder}
                                  {cp.userName ? ` · ${cp.userName}` : ''}
                                </div>
                              </div>
                            </div>
                            {createSource === 'chrome' && cp.alreadyAdded && (
                              <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                Added
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>

                    {selectedChromeFolder && (
                      <div>
                        <label
                          htmlFor="chrome-display-name"
                          className="block text-xs font-medium text-slate-700"
                        >
                          Display name in Browser Agent
                        </label>
                        <input
                          id="chrome-display-name"
                          type="text"
                          maxLength={60}
                          value={chromeDisplayName}
                          onChange={(e) => setChromeDisplayName(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    )}
                  </>
                )}

                {cloneProgress && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                    {cloneProgress.phase} ({cloneProgress.copiedFiles} files ·{' '}
                    {(cloneProgress.copiedBytes / (1024 * 1024)).toFixed(1)} MB
                    {cloneProgress.skippedFiles > 0
                      ? ` · ${cloneProgress.skippedFiles} skipped`
                      : ''}
                    )
                  </div>
                )}

                {formError && <p className="text-xs font-medium text-red-600">{formError}</p>}

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={formSubmitting}
                    onClick={() => setFormModal(null)}
                    className="cursor-pointer rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={formSubmitting || !selectedChromeFolder || chromeDiscoverLoading}
                    className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {formSubmitting
                      ? createSource === 'clone'
                        ? 'Cloning…'
                        : 'Adding…'
                      : createSource === 'clone'
                        ? 'Clone for agent'
                        : 'Add Chrome profile'}
                  </button>
                </div>
              </form>
            ) : (
            <>
            <p className="mt-1 text-xs text-slate-500">
              Each app profile gets an isolated Chrome directory for cookies, logins, and downloads.
            </p>

            <form onSubmit={(e) => void handleFormSubmit(e)} className="mt-4 space-y-4">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-medium text-slate-700">
                  Name <span className="text-red-50">*</span>
                </label>
                <input
                  id="profile-name"
                  type="text"
                  autoFocus
                  maxLength={60}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. Work Chrome"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              <div>
                <label htmlFor="profile-label" className="block text-xs font-medium text-slate-700">
                  Account Label <span className="text-slate-400">(optional)</span>
                </label>
                <input
                  id="profile-label"
                  type="text"
                  maxLength={80}
                  value={formLabel}
                  onChange={(e) => setFormLabel(e.target.value)}
                  placeholder="e.g. alex@company.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>

              {formError && <p className="text-xs font-medium text-red-600">{formError}</p>}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={formSubmitting}
                  onClick={() => setFormModal(null)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSubmitting}
                  className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {formSubmitting
                    ? 'Saving…'
                    : formModal.mode === 'rename'
                      ? 'Save changes'
                      : 'Create profile'}
                </button>
              </div>
            </form>
            </>
            )}
          </div>
        </div>
      )}

      {/* Manual Login Modal */}
      {loginTarget && (() => {
        const liveLoginProfile = profiles.find((p) => p.id === loginTarget.id) ?? loginTarget
        const manualOpen = liveLoginProfile.status === 'manual_login'
        return (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="login-modal-title" className="text-base font-semibold text-slate-900">
              Log in manually — {liveLoginProfile.name}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Opens your normal Google Chrome (without automation flags) on this profile so sites
              like Google allow sign-in. Finish signing in, close that Chrome window, then click
              &ldquo;I&apos;m done — check login&rdquo;.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="manual-login-url" className="block text-xs font-medium text-slate-700">
                  Website URL
                </label>
                <input
                  id="manual-login-url"
                  type="text"
                  value={loginUrl}
                  onChange={(e) => setLoginUrl(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {manualOpen && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                  Manual login open — finish signing in, then close that Chrome window.
                </div>
              )}

              {loginStatus && (
                <p
                  className={`flex items-start gap-1.5 text-xs ${
                    loginStatus.ok ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {loginStatus.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{loginStatus.text}</span>
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={loginBusy}
                  onClick={() => setLoginTarget(null)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={loginBusy || manualOpen}
                    onClick={() => void handleStartManualLogin()}
                    className="cursor-pointer rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Open Chrome
                  </button>
                  <button
                    type="button"
                    disabled={loginBusy}
                    onClick={() => void handleCheckManualLogin()}
                    className="cursor-pointer rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Done — I signed in
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
        )
      })()}

      {/* Allowlist Modal */}
      {allowlistTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="allowlist-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="allowlist-modal-title" className="text-base font-semibold text-slate-900">
              Allowed Domains — {allowlistTarget.name}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Comma-separated bare domains (e.g. facebook.com, github.com). Leave empty to allow
              all domains.
            </p>

            <form onSubmit={(e) => void handleAllowlistSubmit(e)} className="mt-4 space-y-4">
              <input
                id="allowlist-input"
                type="text"
                autoFocus
                value={allowlistInput}
                onChange={(e) => setAllowlistInput(e.target.value)}
                placeholder="example.com, github.com"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
              />
              {allowlistError && <p className="text-xs font-medium text-red-600">{allowlistError}</p>}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={allowlistSaving}
                  onClick={() => setAllowlistTarget(null)}
                  className="cursor-pointer rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={allowlistSaving}
                  className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {allowlistSaving ? 'Saving…' : 'Save domains'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attach Mode Modal */}
      {attachModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="attach-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="attach-modal-title" className="text-base font-semibold text-slate-900">
              Chrome Attach Mode (127.0.0.1:{attachStatus?.port ?? 9222})
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              Attach Mode lets Browser Agent work in a new tab inside your existing Chrome profiles
              while your other Chrome windows stay open. Chrome needs one restart with a local
              debugging port.
            </p>

            <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <strong>Security note:</strong> While Attach Mode is on, any local program on this PC
              can control Chrome over localhost. To turn off Attach Mode later, close Chrome and
              reopen it normally.
            </div>

            {attachMessage && (
              <p
                className={`mt-3 flex items-start gap-1.5 text-xs ${
                  attachMessage.ok ? 'text-emerald-700' : 'text-red-600'
                }`}
              >
                {attachMessage.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{attachMessage.text}</span>
              </p>
            )}

            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                disabled={attachBusy}
                onClick={() => void handleRestartInAttachMode()}
                className="w-full cursor-pointer rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {attachBusy ? 'Working…' : 'Restart Chrome in attach mode'}
              </button>
              <button
                type="button"
                disabled={attachBusy}
                onClick={() => void handleCreateAttachShortcut()}
                className="w-full cursor-pointer rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Create &ldquo;Chrome (Agent-ready)&rdquo; desktop shortcut
              </button>
              <button
                type="button"
                disabled={attachBusy}
                onClick={() => setAttachModalOpen(false)}
                className="w-full cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Refresh Clone Confirmation Modal */}
      {refreshTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="refresh-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="refresh-modal-title" className="text-base font-semibold text-slate-900">
              Refresh clone &ldquo;{refreshTarget.name}&rdquo;?
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              This will re-copy your Chrome profile ({refreshTarget.chromeProfileDir}) and
              overwrite the agent copy&apos;s current session, cookies, and history. Your real
              Chrome profile will not be modified.
            </p>
            {cloneProgress && (
              <p className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900">
                {cloneProgress.phase} ({cloneProgress.copiedFiles} files ·{' '}
                {(cloneProgress.copiedBytes / (1024 * 1024)).toFixed(1)} MB)
              </p>
            )}
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={refreshBusy}
                onClick={() => setRefreshTarget(null)}
                className="cursor-pointer rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={refreshBusy}
                onClick={() => void confirmRefreshClone()}
                className="cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {refreshBusy ? 'Refreshing…' : 'Refresh clone'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 id="delete-modal-title" className="text-base font-semibold text-slate-900">
              {deleteTarget.sourceType === 'chrome'
                ? `Remove “${deleteTarget.name}” from Browser Agent?`
                : `Delete “${deleteTarget.name}”?`}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {deleteTarget.sourceType === 'chrome'
                ? 'This only removes the profile from Browser Agent. Your real Google Chrome profile, logins, history, and bookmarks will NOT be deleted.'
                : 'All saved logins, cookies, and browser data for this profile will be permanently deleted.'}
              {deleteTarget.status === 'open' &&
                ' Its open Chrome window will be closed first.'}
            </p>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingId === deleteTarget.id}
                onClick={() => setDeleteTarget(null)}
                className="cursor-pointer rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingId === deleteTarget.id}
                onClick={() => void confirmDelete()}
                className="cursor-pointer rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletingId === deleteTarget.id
                  ? 'Removing…'
                  : deleteTarget.sourceType === 'chrome'
                    ? 'Remove from app'
                    : 'Delete profile'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
