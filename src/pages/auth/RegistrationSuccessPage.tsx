import { Check } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { AuthSplitShell } from '../../components/ui/sign-in'
import { Button } from '../../components/ui/Button'

export function RegistrationSuccessPage() { const navigate = useNavigate(); return <AuthSplitShell><div className="text-center"><div className="success-pop mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-full border border-graphite-600 bg-graphite-800 text-slate-600"><Check size={28} /></div><p className="eyebrow mb-3">Verification complete</p><h2 className="text-2xl font-semibold tracking-tight">Account created successfully</h2><p className="mx-auto mt-3 max-w-xs text-sm leading-6 text-slate-500">Your frontend demo account flow is complete. Continue to login to enter the workspace.</p><Button className="mt-8 h-11 w-full" onClick={() => navigate('/login')}>Continue to Login</Button></div></AuthSplitShell> }
