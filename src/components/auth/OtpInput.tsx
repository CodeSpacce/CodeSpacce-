import { useEffect, useRef, useState } from 'react'

export function OtpInput({ length = 6, onChange }: { length?: number; onChange?: (value: string) => void }) {
  const [digits, setDigits] = useState<string[]>(Array(length).fill(''))
  const refs = useRef<Array<HTMLInputElement | null>>([])
  useEffect(() => { onChange?.(digits.join('')) }, [digits, onChange])
  const update = (index: number, value: string) => {
    const clean = value.replace(/\D/g, '').slice(-1)
    const next = [...digits]; next[index] = clean; setDigits(next)
    if (clean && index < length - 1) refs.current[index + 1]?.focus()
  }
  const onPaste = (event: React.ClipboardEvent) => { event.preventDefault(); const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, length).split(''); const next = Array(length).fill(''); pasted.forEach((digit, i) => { next[i] = digit }); setDigits(next); refs.current[Math.min(pasted.length, length - 1)]?.focus() }
  return <div className="flex gap-2 sm:gap-3" onPaste={onPaste}>{digits.map((digit, index) => <input key={index} ref={(element) => { refs.current[index] = element }} value={digit} onChange={(event) => update(index, event.target.value)} onKeyDown={(event) => { if (event.key === 'Backspace' && !digits[index] && index > 0) refs.current[index - 1]?.focus() }} inputMode="numeric" maxLength={1} aria-label={`OTP digit ${index + 1}`} className="control h-12 w-10 text-center font-mono text-lg text-slate-100 sm:w-12" />)}</div>
}
