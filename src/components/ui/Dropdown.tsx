import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface DropdownItem { label: string; disabled?: boolean; hint?: string; onSelect?: () => void }

export function Dropdown({ label, icon, items }: { label: string; icon?: ReactNode; items: DropdownItem[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((value) => !value)} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-graphite-700 hover:text-slate-100" aria-expanded={open}>
        {icon}{label}
      </button>
      {open && <div className="absolute left-0 top-[calc(100%+6px)] z-50 min-w-48 rounded-md border border-graphite-600 bg-graphite-800 p-1.5 shadow-2xl shadow-black/30">
        {items.map((item) => <button key={item.label} disabled={item.disabled} onClick={() => { item.onSelect?.(); setOpen(false) }} className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-xs text-slate-300 hover:bg-graphite-700 disabled:text-slate-600">
          <span>{item.label}</span>{item.hint && <span className="ml-4 text-[10px] text-slate-600">{item.hint}</span>}
        </button>)}
      </div>}
    </div>
  )
}
