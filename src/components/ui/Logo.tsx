import { Braces } from 'lucide-react'

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5" aria-label="CodeSpacce">
      <span className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-500/50 bg-slate-700/40 text-[#9eb8d3]">
        <Braces size={17} strokeWidth={1.8} />
      </span>
      {!compact && <span className="text-sm font-semibold tracking-wide text-slate-100">CodeSpacce</span>}
    </div>
  )
}
