import { FormEvent, useCallback, useState } from 'react'
import { ArrowLeft, MailCheck } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { AuthSplitShell } from '../../components/ui/sign-in'
import { Button } from '../../components/ui/Button'
import { OtpInput } from '../../components/auth/OtpInput'

export function VerifyOtpPage() {
  const [otp, setOtp] = useState(''); const [error, setError] = useState(''); const navigate = useNavigate(); const onOtpChange = useCallback((value: string) => { setOtp(value); setError('') }, [])
  const submit = (event: FormEvent) => { event.preventDefault(); if (otp !== '123456') return setError('Invalid demo code. Use 123456.'); navigate('/register-success') }
  return <AuthSplitShell><div><Link to="/register" className="mb-8 inline-flex items-center gap-2 text-xs text-slate-500 hover:text-slate-900"><ArrowLeft size={14} /> Back to registration</Link><div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-graphite-600 bg-graphite-800 text-slate-500"><MailCheck size={21} /></div><p className="eyebrow mb-3">Email verification</p><h2 className="text-2xl font-semibold tracking-tight">Enter your code</h2><p className="mt-2 text-sm leading-6 text-slate-500">Frontend demo only. No email is sent. Use the six-digit code <span className="font-mono text-slate-700">123456</span>.</p>{error && <div role="alert" className="mt-5 rounded-xl border border-[#b55f5f]/40 bg-[#b55f5f]/10 px-3 py-2.5 text-xs text-[#a84848]">{error}</div>}<form onSubmit={submit} className="mt-8"><OtpInput onChange={onOtpChange} /><Button type="submit" disabled={otp.length !== 6} className="mt-7 h-11 w-full">Verify code</Button></form><button type="button" onClick={() => setError('Resend is not connected in this frontend demo.')} className="mt-5 block w-full text-center text-xs text-slate-500 hover:text-slate-900">Resend code <span className="text-slate-600">(demo)</span></button></div></AuthSplitShell>
}
