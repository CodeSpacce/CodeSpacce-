import type { ButtonHTMLAttributes, ReactNode } from 'react'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  icon?: ReactNode
}

export function Button({ variant = 'primary', icon, className = '', children, ...props }: ButtonProps) {
  const styles = {
    primary: 'bg-[#555555] text-white hover:bg-[#222222]',
    secondary: 'border border-graphite-600 bg-graphite-700 text-slate-200 hover:bg-graphite-600',
    ghost: 'text-slate-400 hover:bg-graphite-700 hover:text-slate-100',
    danger: 'border border-[#69424a] bg-[#3d2a31] text-[#e1a5aa] hover:bg-[#4a3038]',
  }[variant]
  return <button className={`inline-flex items-center justify-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${styles} ${className}`} {...props}>{icon}{children}</button>
}
