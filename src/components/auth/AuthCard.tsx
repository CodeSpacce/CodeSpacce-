import { Eye, EyeOff, GitBranch } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'

export function Field({ label, type = 'text', placeholder, value, onChange, required = true }: { label: string; type?: string; placeholder: string; value?: string; onChange?: (value: string) => void; required?: boolean }) {
  const [visible, setVisible] = useState(false)
  const isPassword = type === 'password'
  return <label className="block space-y-2"><span className="text-xs font-medium text-slate-400">{label}</span><span className="relative block"><input required={required} type={isPassword && visible ? 'text' : type} value={value} onChange={(event) => onChange?.(event.target.value)} placeholder={placeholder} className="control h-11 w-full px-3.5 text-sm placeholder:text-slate-600" />{isPassword && <button type="button" onClick={() => setVisible((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-300" aria-label={visible ? 'Hide password' : 'Show password'}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button>}</span></label>
}

export function AuthCard({ title, description, children, onSubmit, footer }: { title: string; description: string; children: ReactNode; onSubmit: (event: FormEvent<HTMLFormElement>) => void; footer: ReactNode }) {
  return <div><p className="eyebrow mb-3">Welcome to CodeSpacce</p><h2 className="text-2xl font-semibold tracking-tight text-slate-100">{title}</h2><p className="mt-2 text-sm leading-6 text-slate-500">{description}</p><form onSubmit={onSubmit} className="mt-8 space-y-4">{children}<Button type="submit" className="mt-2 h-11 w-full">Continue</Button></form><div className="my-5 flex items-center gap-3"><div className="h-px flex-1 bg-graphite-600" /><span className="text-[11px] text-slate-600">or</span><div className="h-px flex-1 bg-graphite-600" /></div><Button type="button" variant="secondary" className="h-11 w-full" icon={<GitBranch size={16} />}>Continue with GitHub <span className="sr-only">(mock)</span></Button><p className="mt-7 text-center text-xs text-slate-500">{footer}</p></div>
}

export function AuthLink({ children, to }: { children: ReactNode; to: string }) { return <Link className="font-medium text-[#9eb8d3] hover:text-slate-100" to={to}>{children}</Link> }
