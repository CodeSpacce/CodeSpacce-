import { Menu } from 'lucide-react'
import { useState } from 'react'
import { AiAssistant } from '../../components/workspace/AiAssistant'
import { EditorPanel } from '../../components/workspace/EditorPanel'
import { LanguageSidebar } from '../../components/workspace/LanguageSidebar'
import { OutputPanel } from '../../components/workspace/OutputPanel'
import { TopNav } from '../../components/workspace/TopNav'

export function WorkspacePage() { const [showMobileLanguages, setShowMobileLanguages] = useState(false); return <main className="flex h-screen flex-col overflow-hidden bg-graphite-950"><TopNav /><div className="relative flex min-h-0 flex-1"><div className="hidden sm:flex"><LanguageSidebar /></div><button onClick={() => setShowMobileLanguages((v) => !v)} className="absolute left-3 top-3 z-20 flex h-9 w-9 items-center justify-center rounded-md border border-graphite-600 bg-graphite-800 text-slate-400 sm:hidden" title="Open language menu"><Menu size={17} /></button>{showMobileLanguages && <div className="absolute left-0 top-0 z-10 h-full sm:hidden"><LanguageSidebar /></div>}<div className="flex min-w-0 flex-1 flex-col lg:flex-row"><EditorPanel /><OutputPanel /></div></div><AiAssistant /></main> }
