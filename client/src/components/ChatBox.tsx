import { type FormEvent, useEffect, useRef, useState } from 'react';
import { CHAT_MAX_LENGTH, type ChatMessage } from '@tienlen/shared';

const QUICK_CHAT_ITEMS = [
  'Nhanh lên!',
  'Chặt luôn!',
  'Xin tha 🙏',
  'Hết nước chấm 🔥',
  'Heo đâu ra đây 🐷',
  'Đỏ quá 😂',
];

interface ChatBoxProps {
  messages: ChatMessage[];
  myPlayerId: string;
  isOpen: boolean;
  unreadCount: number;
  chatError: string | null;
  hideFloatingTrigger?: boolean;
  compactLandscape?: boolean;
  onToggleOpen: () => void;
  onSendMessage: (text: string) => void;
}

function formatTime(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function ChatBox({
  messages,
  myPlayerId,
  isOpen,
  unreadCount,
  chatError,
  hideFloatingTrigger = false,
  compactLandscape = false,
  onToggleOpen,
  onSendMessage,
}: ChatBoxProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [isOpen, messages.length]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
  };

  if (!isOpen) {
    if (hideFloatingTrigger) {
      return null;
    }
    return (
      <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] sm:bottom-3 right-2 sm:right-3 z-40">
        <button
          type="button"
          onClick={onToggleOpen}
          aria-label="Mở khung chat"
          className="relative inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-2 sm:px-4 sm:py-2.5 rounded-full bg-emerald-950/95 hover:bg-emerald-900 text-amber-200 border border-amber-300/45 shadow-xl shadow-black/45 text-xs sm:text-sm font-bold transition cursor-pointer"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="hidden sm:inline">Chat</span>

          {unreadCount > 0 && (
            <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1.5 rounded-full bg-rose-500 text-white text-[11px] font-extrabold flex items-center justify-center shadow-md border border-emerald-950">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Khung chat phòng chơi"
      className={`fixed z-40 rounded-2xl bg-emerald-950/95 backdrop-blur-md border border-amber-300/35 shadow-2xl shadow-black/60 flex flex-col overflow-hidden select-text ${
        compactLandscape
          ? 'top-10 bottom-2 right-2 w-[290px] max-w-[calc(100vw-1rem)]'
          : 'bottom-[calc(env(safe-area-inset-bottom)+0.5rem)] sm:bottom-3 right-2 sm:right-3 w-[calc(100vw-1rem)] max-w-[330px]'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-black/35 border-b border-emerald-700/50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-300">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4"
            aria-hidden="true"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>Khung Chat</span>
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          title="Thu gọn khung chat"
          className="px-2 py-1 rounded-lg bg-emerald-900/80 hover:bg-emerald-800 text-emerald-100 text-xs font-semibold transition cursor-pointer"
        >
          Thu gọn
        </button>
      </div>

      {/* Message List */}
      <div
        ref={listRef}
        className={`${
          compactLandscape ? 'flex-1 min-h-0' : 'h-48 sm:h-56'
        } overflow-y-auto p-3 space-y-2 text-xs sm:text-sm`}
      >
        {messages.length === 0 ? (
          <p className="text-center text-emerald-200/50 text-xs pt-12">
            Chưa có tin nhắn nào. Bấm chat nhanh bên dưới!
          </p>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderId === myPlayerId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-baseline gap-1.5 mb-0.5 px-1">
                  <span
                    className={`text-[11px] font-semibold ${
                      isMine ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {isMine ? 'Bạn' : msg.senderName}
                  </span>
                  <span className="text-[10px] text-emerald-200/45">
                    {formatTime(msg.timestamp)}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-1.5 break-words leading-snug ${
                    isMine
                      ? 'bg-emerald-700/85 text-white rounded-tr-sm'
                      : 'bg-black/45 text-emerald-50 border border-emerald-700/40 rounded-tl-sm'
                  }`}
                >
                  {msg.text}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Chat / Emoji Bar */}
      <div className="px-2.5 py-2 border-t border-emerald-800/60 bg-black/25 flex gap-1.5 overflow-x-auto">
        {QUICK_CHAT_ITEMS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => onSendMessage(preset)}
            className="shrink-0 px-2.5 py-1 rounded-full bg-emerald-900/90 hover:bg-amber-400 hover:text-emerald-950 text-emerald-100 border border-emerald-600/50 text-[11px] font-medium transition cursor-pointer"
          >
            {preset}
          </button>
        ))}
      </div>

      {/* Rate-limit / validation warning */}
      {chatError && (
        <div className="px-3 py-1 bg-rose-950/90 border-t border-rose-500/40 text-[11px] text-rose-200">
          {chatError}
        </div>
      )}

      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="p-2 bg-black/35 border-t border-emerald-800/60 flex items-center gap-1.5"
      >
        <div className="relative flex-1">
          <input
            ref={inputRef}
            type="text"
            maxLength={CHAT_MAX_LENGTH}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Nhắn tin..."
            className="w-full pl-3 pr-10 py-2 rounded-xl bg-emerald-950/90 border border-emerald-600/50 text-xs sm:text-sm text-white placeholder:text-emerald-200/40 focus:outline-none focus:border-amber-400 transition"
          />
          {draft.length >= 110 && (
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-amber-300/80 font-mono">
              {CHAT_MAX_LENGTH - draft.length}
            </span>
          )}
        </div>

        <button
          type="submit"
          disabled={draft.trim().length === 0}
          aria-label="Gửi tin nhắn"
          className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed text-emerald-950 font-bold text-xs sm:text-sm transition cursor-pointer shrink-0"
        >
          Gửi
        </button>
      </form>
    </aside>
  );
}
