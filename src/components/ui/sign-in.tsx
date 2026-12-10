import { Eye, EyeOff, GitBranch, Sparkles } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { ThemeToggle } from '../theme/ThemeToggle'

export interface Testimonial {
  avatarSrc?: string
  name: string
  handle: string
  text: string
}

export interface SignInPageProps {
  title?: ReactNode
  description?: ReactNode
  onSignIn?: (event: FormEvent<HTMLFormElement>) => void
  onGoogleSignIn?: () => void
  onResetPassword?: () => void
  onCreateAccount?: () => void
  error?: string
}

export function GlassInputWrapper({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-graphite-600 bg-white/[0.03] backdrop-blur-sm transition-colors focus-within:border-[#7896b5]/80 focus-within:bg-[#7896b5]/[0.08]">{children}</div>
}

function GoogleIcon() {
  return <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-2.641-.21-5.236-.611-7.743z" /><path fill="#FF3D00" d="M6.306 14.691l6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z" /><path fill="#4CAF50" d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238C29.211 35.091 26.715 36 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z" /><path fill="#1976D2" d="M43.611 20.083H42V20H24v8h11.303c-.792 2.237-2.231 4.166-4.087 5.571l6.19 5.238C42.022 35.026 44 30.038 44 24c0-2.641-.21-5.236-.611-7.743z" /></svg>
}

function HeroPanel() {
  return <section className="relative hidden min-h-full overflow-hidden border-l border-graphite-600 bg-[#30302e] p-4 md:block"><div className="auth-hero absolute inset-4 overflow-hidden rounded-3xl border border-white/10"><div className="absolute inset-0 bg-[radial-gradient(circle_at_24%_20%,rgba(255,255,255,0.14),transparent_30%),radial-gradient(circle_at_80%_80%,rgba(0,0,0,0.2),transparent_38%)]" /><div className="absolute left-[12%] top-[18%] h-48 w-48 rounded-full border border-white/20" /><div className="absolute bottom-[14%] right-[10%] h-72 w-72 rounded-full border border-white/10" /><div className="relative flex h-full flex-col justify-between p-8 lg:p-12"><div className="flex items-center gap-2 text-sm font-medium text-slate-200"><Sparkles size={16} className="text-slate-300" /> Build with clarity</div><div className="max-w-md"><p className="mb-3 font-mono text-xs text-slate-300">// your next idea starts here</p><h2 className="text-3xl font-semibold leading-tight tracking-tight text-slate-100 lg:text-5xl">A calmer way to write code.</h2><p className="mt-5 max-w-sm text-sm leading-7 text-slate-400">Keep your experiments, projects, and learning in one focused workspace.</p></div><div className="flex items-center gap-3"><div className="flex -space-x-2"><span className="h-8 w-8 rounded-full border-2 border-[#30302e] bg-[#b8b8b4]" /><span className="h-8 w-8 rounded-full border-2 border-[#30302e] bg-[#777773]" /><span className="h-8 w-8 rounded-full border-2 border-[#30302e] bg-[#4b4b48]" /></div><p className="text-xs text-slate-500">Made for curious builders</p></div></div></div></section>
}

export function AuthSplitShell({ children }: { children: ReactNode }) {
  return <div className="relative flex min-h-screen w-full bg-graphite-950 font-sans text-slate-100 md:flex-row"><div className="absolute right-4 top-4 z-20"><ThemeToggle /></div><section className="flex flex-1 items-center justify-center px-6 py-10 sm:px-10 lg:px-16"><div className="w-full max-w-md">{children}</div></section><div className="hidden w-1/2 md:block lg:w-[52%]"><HeroPanel /></div></div>
}

export function SignInPage({ title = <span className="font-light tracking-tighter text-slate-100">Welcome back</span>, description = 'Access your account and continue your journey with us.', onSignIn, onGoogleSignIn, onResetPassword, onCreateAccount, error }: SignInPageProps) {
  const [showPassword, setShowPassword] = useState(false)
  return <AuthSplitShell><div className="flex flex-col gap-6"><div><div className="mb-6 flex h-9 w-9 items-center justify-center rounded-lg border border-graphite-600 bg-graphite-800 text-slate-500"><GitBranch size={17} /></div><h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">{title}</h1><p className="mt-3 text-sm leading-6 text-slate-500">{description}</p></div>{error && <div role="alert" className="rounded-xl border border-[#b55f5f]/40 bg-[#b55f5f]/10 px-3 py-2.5 text-xs text-[#a84848]">{error}</div>}<form className="space-y-5" onSubmit={onSignIn}><label className="block space-y-2"><span className="text-xs font-medium text-slate-400">Email address</span><GlassInputWrapper><input required name="email" type="email" placeholder="Enter your email address" className="w-full rounded-2xl bg-transparent p-4 text-sm outline-none placeholder:text-slate-600" /></GlassInputWrapper></label><label className="block space-y-2"><span className="text-xs font-medium text-slate-400">Password</span><GlassInputWrapper><div className="relative"><input required name="password" type={showPassword ? 'text' : 'password'} placeholder="Enter your password" className="w-full rounded-2xl bg-transparent p-4 pr-12 text-sm outline-none placeholder:text-slate-600" /><button type="button" onClick={() => setShowPassword((value) => !value)} className="absolute inset-y-0 right-3 flex items-center text-slate-500 hover:text-slate-200" aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></GlassInputWrapper></label><div className="flex items-center justify-between text-xs"><label className="flex cursor-pointer items-center gap-2.5 text-slate-400"><input type="checkbox" name="rememberMe" className="h-4 w-4 accent-[#555555]" /> Keep me signed in</label><button type="button" onClick={onResetPassword} className="text-slate-500 transition-colors hover:text-slate-900">Reset password</button></div><button type="submit" className="h-12 w-full rounded-2xl bg-[#555555] font-medium text-white transition-colors hover:bg-[#222222]">Sign in</button></form><div className="relative flex items-center justify-center"><span className="w-full border-t border-graphite-600" /><span className="absolute bg-graphite-950 px-4 text-xs text-slate-600">Or continue with</span></div><button type="button" onClick={onGoogleSignIn} className="flex h-12 w-full items-center justify-center gap-3 rounded-2xl border border-graphite-600 text-sm text-slate-300 transition-colors hover:bg-graphite-800"><GoogleIcon /> Continue with Google</button><p className="text-center text-xs text-slate-500">New to CodeSpacce? <button type="button" onClick={onCreateAccount} className="text-slate-600 hover:underline">Create account</button></p><p className="text-center text-[10px] text-slate-700">Frontend demonstration · Authentication API not connected</p></div></AuthSplitShell>
}
