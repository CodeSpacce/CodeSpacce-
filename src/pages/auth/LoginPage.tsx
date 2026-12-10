import { FormEvent, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { SignInPage } from '../../components/ui/sign-in'

export function LoginPage() {
  const navigate = useNavigate(); const [error, setError] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const data = new FormData(event.currentTarget); const email = String(data.get('email') || ''); const password = String(data.get('password') || ''); if (email === 'test@codespacce.in' && password === 'test2026') { setError(''); navigate('/workspace') } else setError('Incorrect email or password. Demo credentials: test@codespacce.in / test2026') }
  return <SignInPage error={error} onSignIn={submit} onCreateAccount={() => navigate('/register')} onResetPassword={() => undefined} onGoogleSignIn={() => undefined} />
}
