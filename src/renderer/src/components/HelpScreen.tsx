import { HelpCircle, ShieldCheck, AlertTriangle } from 'lucide-react'

export function HelpScreen(): React.JSX.Element {
  return (
    <div className="h-full overflow-y-auto p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center gap-2.5">
          <HelpCircle className="h-5 w-5 text-blue-600" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Help &amp; Quick Start
            </h1>
            <p className="mt-0.5 text-sm text-slate-500">
              How to set up profiles, run tasks safely, and troubleshoot common issues.
            </p>
          </div>
        </div>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-xs">
          <h2 className="text-sm font-semibold text-slate-900">1. Everyday Workflow</h2>
          <ol className="list-decimal space-y-1.5 pl-5 text-xs leading-relaxed">
            <li>
              <strong>Profiles &amp; Manual Login:</strong> Create an app profile (recommended for
              Google accounts) or clone an existing Chrome profile. Click{' '}
              <strong>Log in manually</strong> to sign in once in normal Chrome, close Chrome, then
              click <strong>Done — I signed in</strong>.
            </li>
            <li>
              <strong>New Task &amp; Follow-ups:</strong> Pick a profile, describe what you want,
              and click <strong>Run</strong>. You can steer the agent mid-task or ask follow-up
              questions in the timeline after it finishes.
            </li>
            <li>
              <strong>Approvals &amp; CAPTCHAs:</strong> Sensitive actions (Submit/Send, Delete,
              Payment, File Upload, or outside allowed domains) pause for your approval. If a site
              shows a CAPTCHA, 2FA, or login prompt, the agent pauses and asks you to finish it
              directly in Chrome, then click <strong>Resume</strong>.
            </li>
            <li>
              <strong>Downloads &amp; Tables:</strong> Downloaded files and extracted CSV tables are
              saved per profile and listed under <strong>Profiles → Downloads</strong>.
            </li>
          </ol>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-xs">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">2. Privacy &amp; Limits</h2>
          </div>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed">
            <li>
              All profiles, history, and downloads stay on this PC under{' '}
              <code className="rounded bg-slate-100 px-1 py-0.5">%APPDATA%\browser-agent</code>.
            </li>
            <li>Your model API key is encrypted with Windows DPAPI (safeStorage).</li>
            <li>The agent never types passwords or OTP codes on your behalf.</li>
            <li>
              <strong>Requirements:</strong> Your PC must stay awake while tasks run, Google Chrome
              must be installed, and websites may still show anti-bot checks.
            </li>
          </ul>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            <h2 className="text-sm font-semibold text-slate-900">3. Troubleshooting</h2>
          </div>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed">
            <li>
              <strong>Google sign-in rejected / &ldquo;not secure&rdquo;:</strong> Use{' '}
              <strong>Log in manually</strong> (which launches normal Chrome without automation
              flags), sign in, close that Chrome window, then click{' '}
              <strong>Done — I signed in</strong>.
            </li>
            <li>
              <strong>Manual login stuck:</strong> Close the manual Chrome window first, then click{' '}
              <strong>Done — I signed in</strong> on the profile card to clear the lock.
            </li>
            <li>
              <strong>Invalid API key (401):</strong> Open <strong>Settings</strong>, paste a valid
              key, and click <strong>Test connection</strong>.
            </li>
            <li>
              <strong>Task stuck:</strong> Click <strong>Stop</strong> in the Activity panel (your
              Chrome window stays open) or use <strong>Pause</strong> to inspect Chrome directly.
            </li>
          </ul>
        </section>
      </div>
    </div>
  )
}
