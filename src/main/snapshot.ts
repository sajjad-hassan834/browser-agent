import type { Locator, Page } from 'playwright-core'
import type { PageSnapshot, SnapshotElement } from '../shared/types'

interface SnapshotRefState {
  page: Page
  refs: Set<string>
}

const profileSnapshots = new Map<string, SnapshotRefState>()

export function invalidateSnapshotRefs(profileId: string): void {
  profileSnapshots.delete(profileId)
}

export function resolveSnapshotRef(profileId: string, page: Page, ref: string): Locator | null {
  if (typeof ref !== 'string' || !/^e\d+$/.test(ref)) {
    return null
  }
  const state = profileSnapshots.get(profileId)
  if (!state || state.page !== page || !state.refs.has(ref)) {
    return null
  }
  return page.locator(`[data-ba-ref="${ref}"]`)
}

/**
 * Collects a compact, ref-tagged snapshot of visible interactive elements and text on the page.
 * Uses `data-ba-ref` attribute injection because playwright-core 1.66.0 `ariaSnapshot({ ref: true })`
 * does not emit `[ref=...]` identifiers and exposes password input values.
 */
function detectAuthSignal(
  url: string,
  title: string,
  elements: SnapshotElement[],
  textSummary: string
): { signedOut: boolean; reason?: string } {
  const lowerUrl = url.toLowerCase()
  if (
    lowerUrl.includes('accounts.google.com') ||
    /\/(signin|login|auth|servicelogin)\b/i.test(lowerUrl)
  ) {
    return { signedOut: true, reason: 'Login page URL' }
  }
  if (/\b(sign in|log in)\b/i.test(title)) {
    return { signedOut: true, reason: 'Sign-in page title' }
  }
  if (elements.some((el) => el.type === 'password')) {
    return { signedOut: true, reason: 'Password field visible' }
  }
  if (
    elements.some(
      (el) =>
        (el.role === 'button' || el.role === 'link') &&
        /^(sign in|log in|login|sign in to .+)$/i.test(el.name.trim())
    )
  ) {
    return { signedOut: true, reason: 'Sign in button/link visible' }
  }
  if (/\bsign in to access\b|\byou are signed out\b|\bplease sign in\b/i.test(textSummary)) {
    return { signedOut: true, reason: 'Signed-out prompt on page' }
  }
  return { signedOut: false }
}

export async function collectPageSnapshot(
  profileId: string,
  page: Page
): Promise<PageSnapshot> {
  const evaluated = await page.evaluate(() => {
    const MAX_ELEMENTS = 80
    const MAX_HEADINGS = 12
    const MAX_TEXT_CHARS = 1500

    for (const old of document.querySelectorAll('[data-ba-ref]')) {
      old.removeAttribute('data-ba-ref')
    }

    function isVisible(el: Element): boolean {
      if (el.closest('[hidden], script, style, noscript, template')) {
        return false
      }
      const style = window.getComputedStyle(el)
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        parseFloat(style.opacity) === 0
      ) {
        return false
      }
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    }

    // Headings
    const headings: string[] = []
    for (const h of document.querySelectorAll('h1, h2, h3')) {
      if (headings.length >= MAX_HEADINGS) break
      if (!isVisible(h)) continue
      const text = (h.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) headings.push(text.slice(0, 200))
    }

    // Interactive elements
    const selector = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'textarea',
      'select',
      '[contenteditable=""]',
      '[contenteditable="true"]',
      '[role="button"]',
      '[role="link"]',
      '[role="textbox"]',
      '[role="checkbox"]',
      '[role="radio"]',
      '[role="combobox"]',
      '[role="tab"]',
      '[role="menuitem"]',
      '[role="switch"]'
    ].join(',')

    interface RawCandidate {
      el: Element
      role: string
      tag: string
      type?: string
      name: string
      href?: string
      placeholder?: string
      value?: string
      checked?: boolean
      disabled?: boolean
      isSubmit?: boolean
      focused?: boolean
      inViewport: boolean
    }

    const rawCandidates: RawCandidate[] = []
    const seenElements = new Set<Element>()
    const seenLinks = new Set<string>()

    for (const el of document.querySelectorAll(selector)) {
      if (seenElements.has(el)) continue
      seenElements.add(el)
      if (!isVisible(el)) continue

      const tag = el.tagName.toLowerCase()
      const explicitRole = el.getAttribute('role')?.toLowerCase()
      const inputEl = el as HTMLInputElement
      const inputType = tag === 'input' ? (inputEl.type || 'text').toLowerCase() : undefined

      let role = explicitRole ?? tag
      if (!explicitRole) {
        if (tag === 'a') role = 'link'
        else if (tag === 'textarea') role = 'textbox'
        else if (tag === 'select') role = 'combobox'
        else if (tag === 'input') {
          if (inputType === 'checkbox') role = 'checkbox'
          else if (inputType === 'radio') role = 'radio'
          else if (inputType === 'submit' || inputType === 'button' || inputType === 'reset') {
            role = 'button'
          } else {
            role = 'textbox'
          }
        }
      }

      const ariaLabel = el.getAttribute('aria-label')?.trim()
      const titleAttr = el.getAttribute('title')?.trim()
      const placeholder =
        tag === 'input' || tag === 'textarea'
          ? (el as HTMLInputElement | HTMLTextAreaElement).placeholder?.trim() || undefined
          : undefined

      let labelText = ''
      if (tag === 'input' && inputEl.labels && inputEl.labels.length > 0) {
        labelText = Array.from(inputEl.labels)
          .map((l) => l.textContent ?? '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
      }

      const innerText = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
      const name = (
        ariaLabel ||
        labelText ||
        (tag === 'input' || tag === 'textarea' || tag === 'select' ? placeholder || titleAttr || '' : innerText || titleAttr || '')
      ).slice(0, 80)

      if (role === 'link' && !name) {
        continue
      }
      if (role === 'link' && name) {
        const linkKey = `${role}:${name.toLowerCase()}`
        if (seenLinks.has(linkKey)) continue
        seenLinks.add(linkKey)
      }

      let value: string | undefined
      if (tag === 'input') {
        if (inputType === 'password') {
          value = undefined // Never expose password values
        } else if (inputType !== 'checkbox' && inputType !== 'radio') {
          const v = inputEl.value
          if (v) value = v.slice(0, 120)
        }
      } else if (tag === 'textarea') {
        const v = (el as HTMLTextAreaElement).value
        if (v) value = v.slice(0, 120)
      } else if (tag === 'select') {
        const sel = el as HTMLSelectElement
        const opt = sel.selectedOptions?.[0]
        if (opt?.text) value = opt.text.trim().slice(0, 120)
      }

      const checked =
        (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) ||
        explicitRole === 'checkbox' ||
        explicitRole === 'switch' ||
        explicitRole === 'radio'
          ? Boolean(inputEl.checked ?? el.getAttribute('aria-checked') === 'true')
          : undefined

      const disabled =
        Boolean((el as HTMLButtonElement).disabled) ||
        el.getAttribute('aria-disabled') === 'true'
          ? true
          : undefined

      const isSubmit =
        (tag === 'input' && inputType === 'submit') ||
        (tag === 'button' &&
          ((el as HTMLButtonElement).type === 'submit' ||
            (!el.getAttribute('type') && el.closest('form') !== null)))
          ? true
          : undefined

      const href =
        tag === 'a' && (el as HTMLAnchorElement).href
          ? (el as HTMLAnchorElement).href.slice(0, 300)
          : undefined

      const focused = el === document.activeElement ? true : undefined

      const rect = el.getBoundingClientRect()
      const inViewport =
        rect.bottom > 0 &&
        rect.right > 0 &&
        rect.top < window.innerHeight &&
        rect.left < window.innerWidth

      // Dedupe identical adjacent elements (same role + non-empty name)
      const prev = rawCandidates[rawCandidates.length - 1]
      if (prev && prev.role === role && prev.name && prev.name === name) {
        continue
      }

      const inMainOrForm = Boolean(
        el.closest('main, form, article, [role="main"]') && !el.closest('nav, header, footer')
      )
      const isControl =
        tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'button' || role === 'button'
      const priority =
        (inMainOrForm && inViewport ? 0 : inViewport && isControl ? 1 : inViewport ? 2 : isControl ? 3 : 4)

      rawCandidates.push({
        el,
        role,
        tag,
        type: inputType,
        name,
        href,
        placeholder,
        value,
        checked,
        disabled,
        isSubmit,
        focused,
        inViewport,
        priority
      } as RawCandidate & { priority: number })
    }

    // Relevance ordering: main/form controls & in-viewport main content first, nav/offscreen later
    const ordered = [...rawCandidates]
      .sort((a, b) => (a as RawCandidate & { priority: number }).priority - (b as RawCandidate & { priority: number }).priority)
      .slice(0, MAX_ELEMENTS)
    const hiddenElementsCount = Math.max(0, rawCandidates.length - ordered.length)

    const elements: SnapshotElement[] = ordered.map((item, idx) => {
      const ref = `e${idx + 1}`
      item.el.setAttribute('data-ba-ref', ref)
      const entry: SnapshotElement = {
        ref,
        role: item.role,
        tag: item.tag,
        name: item.name,
        inViewport: item.inViewport
      }
      if (item.type) entry.type = item.type
      if (item.href) entry.href = item.href
      if (item.placeholder) entry.placeholder = item.placeholder
      if (item.value !== undefined) entry.value = item.value
      if (item.checked !== undefined) entry.checked = item.checked
      if (item.disabled !== undefined) entry.disabled = item.disabled
      if (item.isSubmit) entry.isSubmit = true
      if (item.focused) entry.focused = true
      return entry
    })

    const rawText = (document.body?.innerText ?? '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    const textSummary = rawText.slice(0, MAX_TEXT_CHARS)

    return { headings, elements, textSummary, hiddenElementsCount }
  })

  const url = page.url()
  const title = await page.title().catch(() => '')
  const authSignal = detectAuthSignal(url, title, evaluated.elements, evaluated.textSummary)

  const refs = new Set(evaluated.elements.map((el) => el.ref))
  profileSnapshots.set(profileId, { page, refs })

  const basePayload = {
    url,
    title,
    headings: evaluated.headings,
    elements: evaluated.elements,
    textSummary: evaluated.textSummary,
    hiddenElementsCount: evaluated.hiddenElementsCount,
    authSignal
  }
  const snapshotChars = JSON.stringify(basePayload).length

  return {
    ...basePayload,
    snapshotChars
  }
}
