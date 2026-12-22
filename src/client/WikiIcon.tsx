/** Open-book glyph shared by the session picker and the Wiki browser sidebar entry. */
import type { ReactNode } from 'react'

/**
 * Render the Wiki book glyph at the requested square size; stroke and
 * currentColor follow the surrounding DSH controls. It is decorative.
 * @param props - optional square edge in pixels (defaults to the 16px seat size).
 * @returns decorative 16px-grid book icon.
 */
export function WikiIcon({ size = 16 }: { readonly size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false">
      <path d="M8 4.2C6.55 3.25 4.7 2.95 2.95 3.35A.95.95 0 0 0 2.2 4.28v7.3a.95.95 0 0 0 1.15.93c1.55-.28 3.07.02 4.65.9 1.58-.88 3.1-1.18 4.65-.9a.95.95 0 0 0 1.15-.93v-7.3a.95.95 0 0 0-.75-.93C11.3 2.95 9.45 3.25 8 4.2Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M8 4.2v8.21" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M4.35 6.05c.8-.1 1.62-.02 2.35.2M4.35 8.1c.8-.1 1.62-.02 2.35.2M9.3 6.25c.73-.22 1.55-.3 2.35-.2M9.3 8.3c.73-.22 1.55-.3 2.35-.2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  )
}
