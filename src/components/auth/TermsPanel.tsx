import { Check, ShieldCheck } from 'lucide-react'
import { Button } from '../ui/Button'

export function TermsPanel({ accepted, onAccept }: { accepted: boolean; onAccept: () => void }) {
  return <section className="relative flex min-h-[360px] flex-1 flex-col justify-between overflow-hidden border-b border-graphite-600 bg-graphite-950 p-8 lg:min-h-screen lg:border-b-0 lg:border-r lg:p-14">
    <div className="absolute -right-24 -top-24 h-64 w-64 rounded-full border border-slate-700/20" />
    <div className="absolute -bottom-32 -left-24 h-72 w-72 rounded-full border border-slate-700/20" />
    <div className="relative"><div className="mb-16 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600/60 bg-graphite-800 text-[#9eb8d3]"><ShieldCheck size={21} /></div>
      <p className="eyebrow mb-3">A focused place to build</p><h1 className="max-w-md text-3xl font-semibold leading-tight tracking-tight text-slate-100 sm:text-4xl">Write, run, and grow your ideas in one workspace.</h1>
      <p className="mt-5 max-w-sm text-sm leading-7 text-slate-500">A calm, collaborative coding environment for learning and shipping software across languages.</p>
    </div>
    <div className="relative mt-12 max-w-md"><h2 className="mb-3 text-sm font-semibold text-slate-200">Terms and conditions</h2><p className="text-xs leading-6 text-slate-500">By continuing, you agree to use CodeSpacce responsibly and keep your account secure. Your code remains yours. We may store workspace metadata to provide the product experience.</p>
      <Button className="mt-6" variant={accepted ? 'secondary' : 'primary'} onClick={onAccept} icon={accepted ? <Check size={15} /> : undefined}>{accepted ? 'Terms accepted' : 'Accept and continue'}</Button>
    </div>
  </section>
}
