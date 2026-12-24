'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MessageCircle, Send, Smile, X } from 'lucide-react';
import type { ChatMessage } from '@party/shared';

/** Enough to react with, few enough to tap without hunting. */
const EMOJI = [
  '😀', '😂', '🥹', '😍', '🥰', '😎', '🤔', '😱',
  '😭', '😡', '👍', '👏', '🙏', '🔥', '💯', '🎉',
  '❤️', '💀', '👀', '🤫', '😈', '🐺', '🕵️', '🤡',
];

/** Server cap, mirrored so the picker cannot build a message it would refuse. */
const MAX_LENGTH = 300;

/**
 * Room chat, as a floating panel so it never competes with the game screen for
 * vertical space.
 *
 * Nothing here is authoritative: the list is exactly what the server broadcast,
 * and the composer only sends text — the author on every line was stamped
 * server-side from the sender's socket.
 */
export function ChatPanel({
  messages,
  youId,
  canChat,
  onSend,
}: {
  messages: ChatMessage[];
  youId: string;
  /** The dead still read the room; the server refuses what they would send. */
  canChat: boolean;
  onSend: (text: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [picker, setPicker] = useState(false);
  const [text, setText] = useState('');
  const [seen, setSeen] = useState(0);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: 'end' });
  }, [open, messages.length]);

  // Read state is settled when the panel closes, in the handler — marking lines
  // read from an effect is what React 19's lint rejects.
  const toggle = () => {
    if (open) setSeen(messages.length);
    setOpen(!open);
  };

  const unread = open ? 0 : Math.max(0, messages.length - seen);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    // Clear optimistically: the line arrives back as a broadcast either way, and
    // a rejected send leaves the error to the room-level banner.
    setText('');
    setPicker(false);
    await onSend(body);
  };

  // Appended whole, never sliced: cutting at the cap would split an emoji's
  // surrogate pair and leave a broken glyph in the box.
  const addEmoji = (emoji: string) =>
    setText((current) => (current.length + emoji.length > MAX_LENGTH ? current : current + emoji));

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-label={open ? 'Đóng khung chat' : 'Mở khung chat'}
        className="glass fixed right-4 bottom-4 z-40 flex size-14 items-center justify-center rounded-full hover:bg-white/10"
      >
        {open ? <X className="size-6" /> : <MessageCircle className="size-6" />}
        {!open && unread > 0 && (
          <span className="bg-neon-purple absolute -top-1 -right-1 min-w-6 rounded-full px-1.5 py-0.5 text-xs font-bold">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.18 }}
            className="glass fixed right-4 bottom-20 z-40 flex h-[26rem] w-[min(22rem,calc(100vw-2rem))] flex-col rounded-2xl"
          >
            <p className="border-b border-white/10 px-4 py-3 text-sm font-semibold">Chat phòng</p>

            <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
              {messages.length === 0 && (
                <p className="pt-10 text-center text-sm text-white/50">Chưa có tin nhắn nào.</p>
              )}
              {messages.map((message) => (
                <Line key={message.id} message={message} mine={message.playerId === youId} />
              ))}
              <div ref={endRef} />
            </div>

            {picker && canChat && (
              <div className="grid grid-cols-8 gap-1 border-t border-white/10 px-3 py-2">
                {EMOJI.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`Chèn ${emoji}`}
                    onClick={() => addEmoji(emoji)}
                    className="rounded-lg py-1 text-xl transition hover:bg-white/10"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={submit} className="flex gap-2 border-t border-white/10 p-3">
              <button
                type="button"
                aria-label="Chèn emoji"
                aria-expanded={picker}
                disabled={!canChat}
                onClick={() => setPicker((shown) => !shown)}
                className={`rounded-xl px-2 transition disabled:opacity-40 ${
                  picker ? 'bg-white/15 text-white' : 'text-white/55 hover:bg-white/10'
                }`}
              >
                <Smile className="size-5" />
              </button>
              <input
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={300}
                disabled={!canChat}
                placeholder={canChat ? 'Nhập tin nhắn…' : 'Người đã bị loại không nhắn được'}
                aria-label="Tin nhắn"
                className="min-w-0 flex-1 rounded-xl bg-white/5 px-3 py-2 text-sm outline-none placeholder:text-white/40 focus:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="submit"
                aria-label="Gửi"
                className="bg-neon-purple rounded-xl px-3 py-2 disabled:opacity-40"
                disabled={!canChat || !text.trim()}
              >
                <Send className="size-4" />
              </button>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function Line({ message, mine }: { message: ChatMessage; mine: boolean }) {
  return (
    <div className={`flex gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
      <span aria-hidden className="shrink-0 text-lg">
        {message.avatar}
      </span>
      <div className={`max-w-[75%] ${mine ? 'text-right' : ''}`}>
        {!mine && <p className="text-xs text-white/50">{message.nickname}</p>}
        <p
          className={`inline-block rounded-xl px-3 py-1.5 text-sm break-words ${
            mine ? 'bg-neon-purple/30' : 'bg-white/10'
          }`}
        >
          {message.text}
        </p>
      </div>
    </div>
  );
}
