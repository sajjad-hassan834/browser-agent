# Browser Agent — Quick-Start Guide

Welcome to **Browser Agent** (by Kodra Labs). This guide covers installation, first-time setup, daily use, safety controls, and troubleshooting.

---

## 1. Installing on Windows

1. **Requirement:** Make sure **Google Chrome** is installed on your PC. Browser Agent uses your installed Chrome rather than downloading a separate browser.
2. Run **`Browser-Agent-0.1.0-Setup.exe`** (installs for your Windows user account — no administrator password required, and adds Desktop + Start Menu shortcuts) or launch **`Browser-Agent-0.1.0-Portable.exe`** directly.
3. **Windows SmartScreen note:** Because this build is not yet code-signed with a certificate, Windows may show *"Windows protected your PC"* on first launch. Click **More info → Run anyway** to continue.
4. **Updates:** Updates are manual installs for now. Installing a newer version or uninstalling/reinstalling keeps your profiles, logins, and history in `%APPDATA%\browser-agent`.

---

## 2. First-Run Setup Wizard

When you open Browser Agent for the first time, a 4-step wizard walks you through:

1. **Welcome & Chrome check:** Confirms Google Chrome is detected on your PC.
2. **Model API Key:** Paste your OpenAI-compatible API key, confirm the Base URL and Model Name, and click **Test connection** (or click **Skip for now** and add it later in **Settings**).
3. **First Profile:** Create a profile (e.g., *Work Chrome*) and click **Open profile to log in**. Sign in to your websites manually inside Chrome, then close Chrome — your cookies and logins stay saved.
4. **Ready:** Review example commands and open the main app.

---

## 3. Creating Profiles & Manual Login

- Use **Profiles** to create separate, isolated Chrome sessions (for example: *Personal*, *Work*, *Storefront*).
- Sign in once per profile using **Log in manually** (the key icon on the profile card). This launches your normal Google Chrome (without automation flags) so sites like Google allow sign-in. Finish signing in, close that Chrome window, and click **Done — I signed in**.
- For Google accounts, creating a fresh **App profile** and signing in once via **Log in manually** is recommended (cloned Windows Chrome profiles cannot decrypt v20 cookies across browser copies).
- Once signed in, agent tasks automatically reuse that saved session. You can steer a running task mid-flight or ask follow-up questions after it finishes. Browser Agent **never** types passwords or one-time codes for you.
- If a site expires your session later or asks for CAPTCHA/2FA during a task, the agent pauses (`ask_user`) for you to complete it or sign in manually again.
- Optionally, click the **Globe** icon on a profile card to restrict which domains that profile is allowed to visit without asking.

---

## 4. Giving Commands (5 Example Tasks)

Go to **New Task**, choose a **Browser Profile**, optionally attach files with **Attach files**, type what you want, and click **Run**:

1. *"Open Gmail, find the latest invoice from AWS, and download the PDF."*
2. *"Go to Wikipedia, search for Lahore, and tell me the population figure mentioned on the page."*
3. *"Open GitHub notifications and list pull requests waiting for my review."*
4. *"Go to my supplier portal, extract the open orders table to a CSV file, and summarize the total."*
5. *"Open the contact form on example.com, fill in my name and message, and stop before sending."*

---

## 5. Approval Cards & CAPTCHA / OTP Pauses

- **Approval cards:** By default, Browser Agent pauses and asks for your confirmation before:
  - Submitting, sending, posting, or publishing
  - Deleting or removing items
  - Payment, checkout, or order actions
  - Uploading attached files
  - Navigating outside a profile's allowed domains
  Choose **Approve once**, **Approve for this task**, or **Reject**.
- **CAPTCHA / 2FA / Login walls:** When a site asks for a CAPTCHA, OTP, or login, the agent pauses (`Waiting for you`). Click **Bring Chrome to front**, complete the step directly in Chrome, and click **Resume** in Browser Agent.

---

## 6. Downloads, Extracted Tables & Cost Controls

- **Downloads & CSVs:** Downloaded files and extracted tables (`*-table.csv`, Excel-ready UTF-8 with BOM) are saved per profile under `%APPDATA%\browser-agent\downloads\<profileId>\` and listed under **Profiles → Downloads** with **Open file** and **Open folder** buttons.
- **Cost controls:** In **Settings**, you can set **Max Steps**, **Max Minutes**, **Cost Cap (USD)**, and token prices. The **History** screen shows today's and this month's task counts and total model cost, plus a **Retry** button on finished tasks.

---

## 7. Privacy & Honest Limits

- **Local data:** Profiles, task history, screenshots, and downloads stay on your PC in `%APPDATA%\browser-agent`.
- **Encrypted key:** Your API key is encrypted with Windows DPAPI (`safeStorage`) and is never shown back in the UI or logs.
- **Limits:**
  - Your PC must stay on and awake while a task runs.
  - Google Chrome must be installed.
  - There is no "zero-detection" guarantee — websites can still show CAPTCHAs or block automated actions.
  - Sensitive actions ask first unless you turn off their approval toggles in **Settings**.

---

## 8. Troubleshooting

| Issue | What to do |
| --- | --- |
| **Google Chrome was not found** | Install Google Chrome from google.com/chrome, then try opening the profile again. |
| **Invalid API key (401)** | Go to **Settings**, paste a valid API key, click **Save key**, then **Test connection**. |
| **Profile won't open** | Make sure no stuck Chrome window is still closing; wait a few seconds or restart Browser Agent. |
| **Task appears stuck** | Click **Stop** in the Activity panel (your Chrome window stays open), or click **Pause** to inspect Chrome directly. |
