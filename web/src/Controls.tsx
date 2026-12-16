import { useEffect, useRef, type ReactNode } from 'react'
import { count } from './lib/view'

const paths = {
  left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6', down: 'm6 9 6 6 6-6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  close: 'M6 6l12 12M6 18 18 6', search: 'M16 16l5 5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  stats: 'M4 20v-8m8 8V4m8 16V9', panels: 'M3 4h18v16H3zM14 4v16',
  filters: 'M4 7h5m4 0h7M4 17h9m4 0h3M9 4v6m8 4v6',
  check: 'M4 12l5 5L20 6', sort: 'M8 10l4-5 4 5m-8 4 4 5 4-5',
}

export function Icon({ name, size = 16 }: { name: keyof typeof paths; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}

export function Estimate() {
  return <span className="estimate" title="Estimate">est.</span>
}

export function SampleSize({ n, min, unit = '' }: { n: number; min: number; unit?: string }) {
  return <span className={n < min ? 'small-n' : 'n'}>n {count(n)}{unit && ' ' + unit}{n < min && <span>low sample</span>}</span>
}

export function Segments<T extends string>({ name, value, options, onChange, disabled = () => false }:
  { name: string; value: T; options: [T, string][]; onChange: (value: T) => void; disabled?: (value: T) => boolean }) {
  return <div role="group" aria-label={name} className="segments">
    {options.map(([key, label]) => <button type="button" key={key} aria-pressed={key === value}
      disabled={disabled(key)} title={disabled(key) ? (name === 'Layer' ? 'Coming later' : 'No data for this selection') : undefined}
      onClick={() => onChange(key)}>{label}</button>)}
  </div>
}

export function Popover({ children, close, className = '' }: { children: ReactNode; close: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    function outside(event: PointerEvent) {
      if (!ref.current?.parentElement?.contains(event.target as Node)) close()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        const trigger = ref.current?.previousElementSibling
        if (trigger instanceof HTMLButtonElement) trigger.focus()
        close()
      }
    }
    function focusChanged(event: FocusEvent) {
      if (!ref.current?.parentElement?.contains(event.target as Node)) close()
    }
    document.addEventListener('focusin', focusChanged)
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('focusin', focusChanged)
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [close])
  return <div className={'popover ' + className} ref={ref} data-no-export="">{children}</div>
}
