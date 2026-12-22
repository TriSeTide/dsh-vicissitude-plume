/**
 * Same-origin event bridge between the plugin's own settings, picker and
 * browser UIs. Host remains the source of truth; panels re-read RPC snapshots
 * when another panel writes. No timers or polling are used.
 * @module @trisetide/vicissitude-plume/client/events
 */

const EVENT_NAME = 'vicissitude-plume:changed'
const CHANNEL_NAME = 'vicissitude-plume:changed'

/** Notify every mounted panel (same document and other tabs). */
export function notifyChanged(): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new Event(EVENT_NAME))
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(CHANNEL_NAME)
      channel.postMessage({ type: 'changed' })
      channel.close()
    } catch { /* optional */ }
  }
}

/** Subscribe to plugin change notifications. Returns a disposer. */
export function subscribeChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined
  const onEvent = (): void => { listener() }
  window.addEventListener(EVENT_NAME, onEvent)
  let channel: BroadcastChannel | undefined
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.onmessage = (event: MessageEvent<unknown>): void => {
        if (typeof event.data === 'object' && event.data !== null && (event.data as { type?: unknown }).type === 'changed') listener()
      }
    } catch { channel = undefined }
  }
  return () => {
    window.removeEventListener(EVENT_NAME, onEvent)
    channel?.close()
  }
}