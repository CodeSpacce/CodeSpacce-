import type { ReactNode } from 'react'
import { Logo } from '../ui/Logo'
import { TermsPanel } from './TermsPanel'

export function AuthLayout({ children, accepted, onAccept }: { children: ReactNode; accepted: boolean; onAccept: () => void }) {
  return <main className="min-h-screen bg-graphite-950 lg:flex"><TermsPanel accepted={accepted} onAccept={onAccept} /><section className="flex min-h-[560px] flex-1 flex-col bg-graphite-900 px-6 py-8 sm:px-12 lg:min-h-screen lg:max-w-[40%] lg:px-16"><Logo /><div className="flex flex-1 items-center justify-center py-12"><div className="w-full max-w-[390px]">{children}</div></div><p className="text-center text-[11px] text-slate-600">Frontend demonstration · Authentication API not connected</p></section></main>
}
