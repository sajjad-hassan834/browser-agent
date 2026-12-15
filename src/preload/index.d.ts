import type { BrowserAgentApi } from '../shared/types'

declare global {
  interface Window {
    api: BrowserAgentApi
  }
}
