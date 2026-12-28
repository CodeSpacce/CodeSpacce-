import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { apiRequest, isApiConfigured } from '../../api/client';
import { API_ENDPOINTS } from '../../api/endpoints';
import type { AiChatMessage, WorkspaceFile } from '../../types/workspace';
import { Spinner } from '../ui';

interface AIAssistantTriggerProps {
  open: boolean;
  onToggle: () => void;
}

export function AIAssistantTrigger({ open, onToggle }: AIAssistantTriggerProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? 'Close AI Assistant' : 'Open AI Assistant'}
      className="inline-flex h-[38px] shrink-0 items-center gap-2 rounded-lg border border-[var(--ide-ai-border)] bg-[var(--ide-surface)] px-3.5 text-xs font-semibold text-[var(--ide-text)] transition-colors hover:bg-[var(--ide-ai-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ide-ai)]"
    >
      <Sparkles className="h-4 w-4 text-[var(--ide-ai)]" aria-hidden="true" />
      <span>AI Assistant</span>
      {open ? (
        <ChevronDown className="h-3.5 w-3.5 text-[var(--ide-muted)]" aria-hidden="true" />
      ) : (
        <ChevronUp className="h-3.5 w-3.5 text-[var(--ide-muted)]" aria-hidden="true" />
      )}
    </button>
  );
}

interface AIAssistantProps {
  open: boolean;
  isMobile?: boolean;
  activeFile: WorkspaceFile | null;
  getSelectedCode: () => string;
  onClose: () => void;
}

const QUICK_ACTIONS = [
  'Ask a coding question',
  'Explain selected code',
  'Debug code',
  'Suggest improvements',
  'Generate code',
] as const;

export default function AIAssistant({
  open,
  isMobile = false,
  activeFile,
  getSelectedCode,
  onClose,
}: AIAssistantProps) {
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const submitPrompt = async (promptText: string, actionLabel?: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-err-${Date.now()}`,
          role: 'error',
          content: 'Enter a prompt or select a quick action before sending.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      return;
    }

    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: AiChatMessage = {
      id: `ai-user-${Date.now()}`,
      role: 'user',
      content: trimmed,
      actionLabel,
      timestamp: time,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsLoading(true);

    const selectedSnippet = getSelectedCode().trim();
    const fallbackNotice = () => {
      const lines = (selectedSnippet || activeFile?.content || '').split('\n').filter(Boolean).length;
      return `Local static inspection for ${activeFile?.name ?? 'workspace'} (${activeFile?.languageId ?? 'plaintext'}, ${lines} non-empty lines): Connect the FastAPI backend to use server-side diagnostics or LLM completions.`;
    };

    try {
      let replyText: string;
      if (isApiConfigured()) {
        const res = await apiRequest<{
          reply: string;
          mode: string;
          model: string;
        }>(API_ENDPOINTS.assistant.chat, {
          method: 'POST',
          body: JSON.stringify({
            prompt: trimmed,
            action: actionLabel ?? null,
            file_name: activeFile?.name ?? null,
            language: activeFile?.languageId ?? null,
            selected_code: selectedSnippet || null,
            file_content: activeFile?.content ? activeFile.content.slice(0, 30000) : null,
          }),
        });
        replyText = res.reply;
      } else {
        replyText = fallbackNotice();
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `ai-res-${Date.now()}`,
          role: 'assistant',
          content: replyText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-err-${Date.now()}`,
          role: 'error',
          content:
            err instanceof Error
              ? err.message
              : 'Unable to reach backend assistant service.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleQuickAction = (action: (typeof QUICK_ACTIONS)[number]) => {
    if (action === 'Ask a coding question') {
      setInput(
        activeFile
          ? `Question about ${activeFile.name}: `
          : 'How should I structure this function?'
      );
      return;
    }

    if (action === 'Explain selected code') {
      const selection = getSelectedCode().trim();
      const prompt = selection
        ? `Explain selected code from ${activeFile?.name ?? 'editor'}:\n\n${selection}`
        : `Explain ${activeFile?.name ?? 'the current file'} (no selection detected).`;
      void submitPrompt(prompt, action);
      return;
    }

    void submitPrompt(
      `${action}${activeFile ? ` for ${activeFile.name} (${activeFile.languageId})` : ''}.`,
      action
    );
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isLoading) return;
    void submitPrompt(input);
  };

  if (!open) return null;

  return (
    <aside
      aria-label="AI Assistant panel"
      className={
        isMobile
          ? 'flex h-full w-full flex-col overflow-hidden rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)]'
          : 'flex h-full w-[320px] shrink-0 flex-col overflow-hidden rounded-lg border border-[var(--ide-border-strong)] bg-[var(--ide-surface)] xl:w-[350px]'
      }
    >
      {/* Drawer Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--ide-border)] px-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ide-ai-soft)] text-[var(--ide-ai)]">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="text-xs font-semibold text-[var(--ide-text)]">AI Assistant</span>
          <span className="rounded border border-[var(--ide-ai-border)] bg-[var(--ide-ai-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--ide-ai)]">
            {isApiConfigured() ? 'Connected' : 'Local'}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {messages.length > 0 ? (
            <button
              type="button"
              onClick={() => setMessages([])}
              title="Clear chat"
              aria-label="Clear chat"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
          {!isMobile ? (
            <button
              type="button"
              onClick={onClose}
              title="Close AI Assistant (Esc)"
              aria-label="Close AI Assistant"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--ide-muted)] hover:bg-[var(--ide-surface-hover)] hover:text-[var(--ide-text)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Mode Notice */}
      <div className="border-b border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-3 py-2 text-[11px] text-[var(--ide-muted)]">
        {isApiConfigured()
          ? 'Connected to backend /assistant/chat with active file diagnostics & optional LLM support.'
          : 'Running offline local inspection. Configure VITE_API_BASE_URL for backend analysis.'}
      </div>

      {/* Quick Actions */}
      <div className="border-b border-[var(--ide-border)] p-3">
        <p className="mb-2 text-[11px] font-medium text-[var(--ide-muted)]">Quick Actions</p>
        <div className="flex flex-wrap gap-1.5">
          {QUICK_ACTIONS.map((action) => (
            <button
              key={action}
              type="button"
              disabled={isLoading}
              onClick={() => handleQuickAction(action)}
              className="rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--ide-text)] transition-colors hover:border-[var(--ide-ai-border)] hover:bg-[var(--ide-ai-soft)] disabled:opacity-50"
            >
              {action}
            </button>
          ))}
        </div>
      </div>

      {/* Chat Thread */}
      <div className="cs-ide-scroll flex-1 space-y-2.5 overflow-y-auto p-3 text-left">
        {messages.length === 0 ? (
          <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-4 text-center">
            <Sparkles className="mb-2 h-6 w-6 text-[var(--ide-ai)]" aria-hidden="true" />
            <p className="text-xs font-semibold text-[var(--ide-text)]">
              Start an assistant thread
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--ide-muted)]">
              Pick a quick action above or type a coding question for{' '}
              <span className="font-medium text-[var(--ide-text)]">
                {activeFile?.name ?? 'your workspace'}
              </span>
              .
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-lg border p-2.5 text-xs leading-relaxed ${
                msg.role === 'user'
                  ? 'ml-6 border-[var(--ide-accent-border)] bg-[var(--ide-accent-soft)] text-[var(--ide-text)]'
                  : msg.role === 'error'
                    ? 'border-[var(--ide-danger)]/40 bg-[var(--ide-danger-soft)] text-[var(--ide-danger)]'
                    : 'mr-4 border-[var(--ide-border)] bg-[var(--ide-surface-2)] text-[var(--ide-text)]'
              }`}
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-[var(--ide-muted)]">
                <span className="font-semibold uppercase">
                  {msg.role === 'user'
                    ? msg.actionLabel ?? 'You'
                    : msg.role === 'error'
                      ? 'Error'
                      : 'Assistant'}
                </span>
                <span>{msg.timestamp}</span>
              </div>

              {msg.role === 'error' ? (
                <div className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{msg.content}</span>
                </div>
              ) : (
                <p className="whitespace-pre-wrap">{msg.content}</p>
              )}
            </div>
          ))
        )}

        {isLoading ? (
          <div className="mr-6 flex items-center gap-2 rounded-lg border border-[var(--ide-border)] bg-[var(--ide-surface-2)] p-2.5 text-xs text-[var(--ide-muted)]">
            <Spinner size="sm" label="Analyzing request" />
            <span>Analyzing workspace context...</span>
          </div>
        ) : null}
      </div>

      {/* Input Box */}
      <form
        onSubmit={handleFormSubmit}
        className="flex items-center gap-2 border-t border-[var(--ide-border)] p-3"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask a coding question..."
          aria-label="Ask AI Assistant"
          className="h-9 min-w-0 flex-1 rounded-md border border-[var(--ide-border)] bg-[var(--ide-surface-2)] px-2.5 text-xs text-[var(--ide-text)] placeholder:text-[var(--ide-subtle)] focus:border-[var(--ide-ai)] focus:outline-none"
        />
        <button
          type="submit"
          disabled={isLoading}
          aria-label="Send prompt"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--ide-ai)] text-white transition-opacity hover:opacity-90 disabled:opacity-55"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </form>
    </aside>
  );
}
