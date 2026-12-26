'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Crown, Link2, LogOut, Play, Settings2, UserX } from 'lucide-react';
import { getGame, type RoomView } from '@party/shared';
import { apiGet } from '@/lib/socket';

interface Category {
  id: string;
  nameVi: string;
  nameEn: string;
  /** Pairs available per language, so an empty category is visible up front. */
  counts: Record<string, number>;
}

/** The roles a Werewolf host sets a count for; the rest of the table is villagers. */
const WEREWOLF_ROLES = [
  { key: 'WEREWOLF', label: 'Sói' },
  { key: 'SEER', label: 'Tiên tri' },
  { key: 'GUARD', label: 'Bảo vệ' },
  { key: 'WITCH', label: 'Phù thuỷ' },
  { key: 'HUNTER', label: 'Thợ săn' },
] as const;

interface LobbyProps {
  room: RoomView;
  youId: string;
  onSend: (event: 'room:ready' | 'room:kick' | 'room:settings' | 'room:leave' | 'game:start', payload?: unknown) => void;
}

export function Lobby({ room, youId, onSend }: LobbyProps) {
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [categories, setCategories] = useState<Category[] | null>(null);

  const game = getGame(room.gameId);
  const isHost = room.hostId === youId;
  const isWerewolf = room.gameId === 'werewolf';
  // Spyfall deals exactly one spy, so it has no role counters and no word
  // categories — only the two clocks.
  const isSpyfall = room.gameId === 'spyfall';
  // Cờ Tỉ Phú deals no roles and no words: money and clocks are all it has.
  const isMonopoly = room.gameId === 'monopoly';
  const me = room.players.find((p) => p.playerId === youId);
  const settings = room.settings as {
    roles?: Record<string, number>;
    nightSeconds?: number;
    undercovers?: number;
    mrWhites?: number;
    descriptionSeconds?: number;
    discussionSeconds?: number;
    votingSeconds?: number;
    categories?: string[];
    lang?: string;
    startingCash?: number;
    salary?: number;
    maxRounds?: number;
    turnSeconds?: number;
  };
  const lang = settings.lang ?? 'vi';
  const roles = settings.roles ?? {};
  const totalSpecialRoles = WEREWOLF_ROLES.reduce((sum, { key }) => sum + (roles[key] ?? 0), 0);
  // Empty means "all", which is how the server reads it when picking a pair.
  const chosen = settings.categories ?? [];

  /**
   * Loaded when the panel opens rather than on mount: a fetch in an effect body
   * trips React's setState-in-effect rule, and nobody needs this list until the
   * host actually looks at it.
   */
  async function openSettings() {
    const opening = !showSettings;
    setShowSettings(opening);
    if (!opening || categories || isWerewolf || isSpyfall || isMonopoly) return;
    try {
      const body = await apiGet<{ categories: Category[] }>('/api/categories');
      setCategories(body.categories);
    } catch {
      // The rest of the panel still works; categories simply stay hidden.
    }
  }

  function toggleCategory(id: string) {
    const all = (categories ?? []).map((c) => c.id);
    const current = chosen.length === 0 ? all : chosen;
    const next = current.includes(id) ? current.filter((c) => c !== id) : [...current, id];

    // Refuse to clear the last one: an empty list means "all" to the server, so
    // unchecking everything would silently re-enable everything.
    if (next.length === 0) return;
    onSend('room:settings', { settings: { categories: next.length === all.length ? [] : next } });
  }
  // Built from the live origin inside the click handler, not from an env var:
  // a tunnel hands out a different hostname on every run, and reading
  // `location` during render would break prerendering.
  const copyInvite = () => copy('link', `${window.location.origin}/join/${room.code}`);

  const minPlayers = game?.meta.minPlayers ?? 3;
  const enoughPlayers = room.players.length >= minPlayers;

  async function copy(kind: 'code' | 'link', value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // Clipboard needs a secure context; the code is on screen regardless.
    }
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-5 py-8">
      <header className="glass mb-5 rounded-3xl p-6 text-center">
        <p className="text-sm text-white/55">{game?.meta.name ?? room.gameId}</p>
        <button
          type="button"
          onClick={() => copy('code', room.code)}
          aria-label={`Sao chép mã phòng ${room.code}`}
          className="mx-auto mt-1 flex items-center gap-3 rounded-2xl px-4 py-2 transition hover:bg-white/5"
        >
          <span className="text-gradient font-mono text-5xl font-black tracking-[0.25em]">
            {room.code}
          </span>
          {copied === 'code' ? (
            <Check size={20} className="text-emerald-400" aria-hidden />
          ) : (
            <Copy size={20} className="text-white/45" aria-hidden />
          )}
        </button>

        <button
          type="button"
          onClick={copyInvite}
          className="mx-auto mt-3 flex items-center gap-2 rounded-xl bg-white/5 px-4 py-2 text-sm text-white/70 transition hover:bg-white/10"
        >
          {copied === 'link' ? <Check size={15} aria-hidden /> : <Link2 size={15} aria-hidden />}
          {copied === 'link' ? 'Đã sao chép link mời' : 'Sao chép link mời'}
        </button>
      </header>

      <section className="glass mb-5 rounded-3xl p-5">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="text-lg font-bold">
            Người chơi{' '}
            <span className="text-white/50">
              {room.players.length}/{room.maxPlayers}
            </span>
          </h2>
          <span className="text-sm text-white/50">
            {room.players.filter((p) => p.isReady).length} sẵn sàng
          </span>
        </div>

        <ul className="flex flex-col gap-2">
          <AnimatePresence initial={false}>
            {room.players.map((player) => (
              <motion.li
                key={player.playerId}
                layout
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 16 }}
                transition={{ duration: 0.22 }}
                className="flex items-center gap-3 rounded-2xl bg-white/5 px-4 py-3"
              >
                <span className="relative text-2xl" aria-hidden>
                  {player.avatar}
                  <span
                    className={`border-ink-800 absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 ${
                      player.isOnline ? 'bg-emerald-400' : 'bg-white/30'
                    }`}
                  />
                </span>

                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="truncate font-semibold">{player.nickname}</span>
                  {player.playerId === room.hostId && (
                    <Crown size={14} className="shrink-0 text-amber-300" aria-label="Chủ phòng" />
                  )}
                  {!player.isOnline && <span className="text-xs text-white/40">(mất kết nối)</span>}
                </span>

                {player.isReady && (
                  <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                    Sẵn sàng
                  </span>
                )}

                {isHost && player.playerId !== youId && (
                  <button
                    type="button"
                    aria-label={`Mời ${player.nickname} rời phòng`}
                    onClick={() => onSend('room:kick', { targetId: player.playerId })}
                    className="rounded-lg p-1.5 text-white/40 transition hover:bg-red-500/20 hover:text-red-300"
                  >
                    <UserX size={16} aria-hidden />
                  </button>
                )}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </section>

      {isHost && (
        <section className="glass mb-5 rounded-3xl p-5">
          <button
            type="button"
            onClick={openSettings}
            className="flex w-full items-center justify-between text-left"
          >
            <span className="flex items-center gap-2 font-bold">
              <Settings2 size={18} aria-hidden />
              Cài đặt
            </span>
            <span className="text-sm text-white/50">
              {isMonopoly
                ? `$${settings.startingCash ?? 1500} · ${settings.maxRounds ? `${settings.maxRounds} vòng` : 'đến khi còn một người'}`
                : isSpyfall
                ? '1 Điệp viên'
                : isWerewolf
                  ? `${settings.roles?.WEREWOLF ?? 0} Sói · ${room.players.length - totalSpecialRoles} Dân`
                  : `${settings.undercovers ?? 0} Undercover · ${settings.mrWhites ?? 0} Mr. White`}
            </span>
          </button>

          <AnimatePresence>
            {showSettings && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                {isMonopoly ? (
                  <MonopolySettings settings={settings} onSend={onSend} />
                ) : isSpyfall ? (
                  <p className="mt-4 text-xs text-white/45">
                    Luôn có đúng một Điệp viên. Cả bàn thấy danh sách địa điểm, chỉ Điệp viên không
                    biết đang ở đâu.
                  </p>
                ) : isWerewolf ? (
                  <>
                    <div className="mt-4 grid grid-cols-2 gap-4">
                      {WEREWOLF_ROLES.map(({ key, label }) => (
                        <Counter
                          key={key}
                          label={label}
                          value={settings.roles?.[key] ?? 0}
                          onChange={(value) =>
                            // Only the counter that moved: the server merges a
                            // nested block key by key, so two quick taps on
                            // different roles cannot clobber each other.
                            onSend('room:settings', { settings: { roles: { [key]: value } } })
                          }
                        />
                      ))}
                    </div>
                    <p className="mt-3 text-xs text-white/45">
                      Còn lại là Dân làng ({Math.max(0, room.players.length - totalSpecialRoles)}{' '}
                      người). Phe dân phải đông hơn phe Sói.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="mt-4 grid grid-cols-2 gap-4">
                      <Counter
                        label="Undercover"
                        value={settings.undercovers ?? 0}
                        onChange={(value) =>
                          onSend('room:settings', { settings: { undercovers: value } })
                        }
                      />
                      <Counter
                        label="Mr. White"
                        value={settings.mrWhites ?? 0}
                        onChange={(value) =>
                          onSend('room:settings', { settings: { mrWhites: value } })
                        }
                      />
                    </div>
                    <p className="mt-3 text-xs text-white/45">
                      Số dân thường phải nhiều hơn tổng số Undercover và Mr. White.
                    </p>
                  </>
                )}

                {!isMonopoly && (
                <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-4">
                  <p className="text-sm font-medium text-white/70">Thời gian</p>
                  {isSpyfall ? null : isWerewolf ? (
                    <Seconds
                      label="Mỗi lượt đêm"
                      value={settings.nightSeconds ?? 40}
                      onChange={(value) =>
                        onSend('room:settings', { settings: { nightSeconds: value } })
                      }
                    />
                  ) : (
                    <Seconds
                      label="Mô tả"
                      value={settings.descriptionSeconds ?? 45}
                      onChange={(value) =>
                        onSend('room:settings', { settings: { descriptionSeconds: value } })
                      }
                    />
                  )}
                  <Seconds
                    label={isSpyfall ? 'Hỏi đáp' : 'Thảo luận'}
                    value={settings.discussionSeconds ?? 120}
                    onChange={(value) =>
                      onSend('room:settings', { settings: { discussionSeconds: value } })
                    }
                  />
                  <Seconds
                    label="Bỏ phiếu"
                    value={settings.votingSeconds ?? 45}
                    onChange={(value) =>
                      onSend('room:settings', { settings: { votingSeconds: value } })
                    }
                  />
                  <p className="text-xs text-white/45">
                    Từ 10 đến 600 giây, hoặc 0 để tắt đồng hồ (chủ phòng tự bấm tiếp).
                  </p>
                </div>
                )}

                {!isWerewolf && !isSpyfall && !isMonopoly && (
                <div className="mt-5 border-t border-white/10 pt-4">
                  <p className="mb-2 text-sm font-medium text-white/70">
                    Thể loại từ{' '}
                    <span className="text-white/45">
                      {chosen.length === 0 ? '(tất cả)' : `(${chosen.length} đã chọn)`}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(categories ?? []).map((category) => {
                      const on = chosen.length === 0 || chosen.includes(category.id);
                      const available = category.counts[lang] ?? 0;
                      return (
                        <button
                          key={category.id}
                          type="button"
                          aria-pressed={on}
                          disabled={available === 0}
                          onClick={() => toggleCategory(category.id)}
                          className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            on
                              ? 'bg-neon-purple/30 ring-neon-purple text-white ring-1'
                              : 'bg-white/5 text-white/50 hover:bg-white/10'
                          } disabled:cursor-not-allowed disabled:opacity-30`}
                        >
                          {category.nameVi}
                          <span className="ml-1.5 font-mono text-[10px] opacity-60">{available}</span>
                        </button>
                      );
                    })}
                  </div>
                  {categories === null && (
                    <p className="text-xs text-white/40">Đang tải thể loại…</p>
                  )}
                </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      )}

      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => onSend('room:ready', { ready: !me?.isReady })}
          className={`flex-1 rounded-2xl py-4 font-bold transition active:scale-[0.98] ${
            me?.isReady
              ? 'glass text-white/80 hover:bg-white/10'
              : 'from-neon-purple to-neon-pink bg-linear-to-r hover:brightness-115'
          }`}
        >
          {me?.isReady ? 'Huỷ sẵn sàng' : 'Sẵn sàng'}
        </button>

        <button
          type="button"
          aria-label="Rời phòng"
          onClick={() => onSend('room:leave')}
          className="glass rounded-2xl px-5 text-white/70 transition hover:bg-red-500/20 hover:text-red-200"
        >
          <LogOut size={20} aria-hidden />
        </button>
      </div>

      {isHost && (
        <button
          type="button"
          disabled={!enoughPlayers}
          onClick={() => onSend('game:start')}
          className="from-neon-cyan to-neon-blue mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-linear-to-r py-4 text-lg font-black transition enabled:hover:brightness-115 enabled:active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-none disabled:bg-white/5 disabled:text-white/35"
        >
          <Play size={20} aria-hidden />
          {enoughPlayers ? 'Bắt đầu' : `Cần ít nhất ${minPlayers} người`}
        </button>
      )}
    </div>
  );
}

/**
 * Steps in 15s jumps between 0 and 600.
 *
 * Stepping from 0 lands on 15, never on 1–9, so the UI cannot produce a value
 * the server would reject (valid is 0, or 10–600). The server still validates:
 * this only keeps the control from offering an invalid one.
 */
function Seconds({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const step = (delta: number) => Math.min(600, Math.max(0, value + delta * 15));

  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-sm text-white/70">{label}</span>
      <button
        type="button"
        aria-label={`Giảm thời gian ${label}`}
        disabled={value === 0}
        onClick={() => onChange(step(-1))}
        className="size-9 rounded-lg bg-white/5 text-lg transition enabled:hover:bg-white/10 disabled:opacity-30"
      >
        −
      </button>
      <span className="w-16 text-center font-mono text-sm font-bold">
        {value === 0 ? 'Tắt' : `${value}s`}
      </span>
      <button
        type="button"
        aria-label={`Tăng thời gian ${label}`}
        disabled={value >= 600}
        onClick={() => onChange(step(1))}
        className="size-9 rounded-lg bg-white/5 text-lg transition enabled:hover:bg-white/10 disabled:opacity-30"
      >
        +
      </button>
    </div>
  );
}

/** One control for the four numbers Cờ Tỉ Phú exposes; each has its own range. */
function Stepper({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const next = (delta: number) => Math.min(max, Math.max(min, value + delta * step));

  return (
    <div className="flex items-center gap-3">
      <span className="flex-1 text-sm text-white/70">{label}</span>
      <button
        type="button"
        aria-label={`Giảm ${label}`}
        disabled={value <= min}
        onClick={() => onChange(next(-1))}
        className="size-9 rounded-lg bg-white/5 text-lg transition enabled:hover:bg-white/10 disabled:opacity-30"
      >
        −
      </button>
      <span className="w-20 text-center font-mono text-sm font-bold">{format(value)}</span>
      <button
        type="button"
        aria-label={`Tăng ${label}`}
        disabled={value >= max}
        onClick={() => onChange(next(1))}
        className="size-9 rounded-lg bg-white/5 text-lg transition enabled:hover:bg-white/10 disabled:opacity-30"
      >
        +
      </button>
    </div>
  );
}

function MonopolySettings({
  settings,
  onSend,
}: {
  settings: { startingCash?: number; salary?: number; maxRounds?: number; turnSeconds?: number };
  onSend: LobbyProps['onSend'];
}) {
  const set = (key: string, value: number) =>
    onSend('room:settings', { settings: { [key]: value } });

  return (
    <div className="mt-4 flex flex-col gap-3">
      <Stepper
        label="Tiền khởi điểm"
        value={settings.startingCash ?? 1500}
        min={500}
        max={5000}
        step={100}
        format={(v) => `$${v}`}
        onChange={(v) => set('startingCash', v)}
      />
      <Stepper
        label="Lương qua Ô Xuất Phát"
        value={settings.salary ?? 200}
        min={0}
        max={1000}
        step={50}
        format={(v) => `$${v}`}
        onChange={(v) => set('salary', v)}
      />
      <Stepper
        label="Giới hạn vòng"
        value={settings.maxRounds ?? 20}
        min={0}
        max={200}
        step={5}
        format={(v) => (v === 0 ? 'Không' : String(v))}
        onChange={(v) => set('maxRounds', v)}
      />
      <Stepper
        label="Mỗi lượt"
        value={settings.turnSeconds ?? 90}
        min={0}
        max={300}
        step={15}
        format={(v) => (v === 0 ? 'Tắt' : `${v}s`)}
        onChange={(v) => set('turnSeconds', v)}
      />
      <p className="text-xs text-white/45">
        Hết giới hạn vòng thì người giàu nhất thắng. Để 0 là chơi đến khi chỉ còn một người chưa
        phá sản.
      </p>
    </div>
  );
}

function Counter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-sm text-white/70">{label}</p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Giảm ${label}`}
          onClick={() => onChange(Math.max(0, value - 1))}
          className="size-9 rounded-lg bg-white/5 text-lg transition hover:bg-white/10"
        >
          −
        </button>
        <span className="w-8 text-center font-mono text-xl font-bold">{value}</span>
        <button
          type="button"
          aria-label={`Tăng ${label}`}
          onClick={() => onChange(value + 1)}
          className="size-9 rounded-lg bg-white/5 text-lg transition hover:bg-white/10"
        >
          +
        </button>
      </div>
    </div>
  );
}
