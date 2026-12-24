/**
 * Lightweight Vitest stand-in for the browser-only ui-primitives closure
 * bundle. Tests exercise our own wiring; production uses the shared platform
 * module from the Web shell.
 */
import type { ReactNode } from 'react'

export interface StubMenuEntry {
  readonly id: string
  readonly label?: ReactNode
  readonly icon?: ReactNode
  readonly disabled?: boolean
  readonly type?: 'separator' | 'label'
  readonly text?: string
}

export function Menu(props: {
  open: boolean
  anchor: ReactNode
  items?: readonly StubMenuEntry[]
  selectedId?: string
  onSelect?: (id: string) => void
  onClose?: () => void
  children?: ReactNode
  [key: string]: unknown
}): ReactNode {
  return (
    <span data-test-menu-root="">
      {props.anchor}
      {props.open ? (
        <div role="menu">
          {props.items?.map(entry => entry.type === 'separator'
            ? <div key={entry.id} role="separator" />
            : entry.type === 'label'
              ? <div key={entry.id}>{entry.text}</div>
              : (
                <button
                  key={entry.id}
                  type="button"
                  role="menuitem"
                  disabled={entry.disabled === true}
                  aria-current={props.selectedId === entry.id ? 'true' : undefined}
                  onClick={() => { if (entry.disabled !== true) props.onSelect?.(entry.id) }}
                >
                  {entry.icon}{entry.label}
                </button>
              ))}
          {props.children}
          <button type="button" data-test-menu-close="" onClick={() => props.onClose?.()}>close</button>
        </div>
      ) : null}
    </span>
  )
}

export function IconChevronDownOutlineRegular(props: { size?: number }): ReactNode {
  return <svg data-test-chevron="" width={props.size ?? 16} height={props.size ?? 16} aria-hidden="true" />
}

export function MarkdownText(props: { text: string; labels?: unknown; [key: string]: unknown }): ReactNode {
  return <div data-test-markdown="">{props.text.split('\n').map((line, index) => <p key={index}>{line}</p>)}</div>
}

export type MarkdownLabels = { code: { copyLabel: string; copiedLabel: string }; footnotes: string }
