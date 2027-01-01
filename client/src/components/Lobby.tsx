import { type FormEvent, useState } from 'react';

interface LobbyProps {
  connected: boolean;
  initialName: string;
  initialRoomCode?: string;
  busy: boolean;
  error: string | null;
  onCreateRoom: (playerName: string) => void;
  onJoinRoom: (roomCode: string, playerName: string) => void;
}

export function Lobby({
  connected,
  initialName,
  initialRoomCode = '',
  busy,
  error,
  onCreateRoom,
  onJoinRoom,
}: LobbyProps) {
  const [playerName, setPlayerName] = useState(initialName);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [localError, setLocalError] = useState<string | null>(null);
  const isInvited = initialRoomCode.length === 4;

  const displayError = localError ?? error;

  const validateName = (): string | null => {
    const trimmed = playerName.trim();
    if (!trimmed) {
      setLocalError('Vui lòng nhập tên hiển thị của bạn.');
      return null;
    }
    setLocalError(null);
    return trimmed;
  };

  const handleCreate = () => {
    const name = validateName();
    if (!name) return;
    onCreateRoom(name);
  };

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault();
    const name = validateName();
    if (!name) return;
    const code = roomCode.trim().toUpperCase();
    if (code.length !== 4) {
      setLocalError('Mã phòng gồm đúng 4 ký tự.');
      return;
    }
    setLocalError(null);
    onJoinRoom(code, name);
  };

  return (
    <main className="min-h-dvh casino-felt flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-6">
        {/* Title & Connection Badge */}
        <header className="text-center space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-black/30 border border-emerald-500/30 text-xs text-emerald-100/90">
            <span
              className={`w-2 h-2 rounded-full ${
                connected ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-amber-400 animate-pulse'
              }`}
            />
            {connected ? 'Máy chủ sẵn sàng' : 'Đang kết nối máy chủ...'}
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-amber-300 drop-shadow">
            Tiến Lên Miền Nam
          </h1>
          <p className="text-sm text-emerald-100/75">
            Chơi trực tuyến 2–4 người • Chuẩn luật chặt miền Nam
          </p>
        </header>

        {/* Main Card */}
        <section className="rounded-2xl bg-emerald-950/80 backdrop-blur-md border border-amber-300/25 shadow-2xl p-6 space-y-5">
          {isInvited && (
            <div className="rounded-xl bg-amber-400/15 border border-amber-300/50 px-3.5 py-2.5 text-xs sm:text-sm text-amber-100 text-center font-medium">
              🎉 Bạn được mời vào phòng{' '}
              <span className="font-mono font-extrabold text-amber-300 tracking-wider">
                {initialRoomCode}
              </span>{' '}
              — nhập tên rồi bấm <span className="font-bold">Vào phòng</span>!
            </div>
          )}

          {/* Player Name Input */}
          <div className="space-y-2">
            <label
              htmlFor="player-name"
              className="block text-xs font-semibold uppercase tracking-wider text-emerald-200/80"
            >
              Tên hiển thị
            </label>
            <input
              id="player-name"
              type="text"
              maxLength={20}
              value={playerName}
              onChange={(e) => {
                setPlayerName(e.target.value);
                if (localError) setLocalError(null);
              }}
              placeholder="Ví dụ: Minh, Lan, Tuấn..."
              className="w-full px-4 py-3 rounded-xl bg-black/35 border border-emerald-600/50 text-white placeholder:text-emerald-200/35 focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400 transition"
            />
          </div>

          {/* Create Room CTA */}
          <button
            type="button"
            disabled={!connected || busy}
            onClick={handleCreate}
            className="w-full py-3.5 rounded-xl bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-emerald-950 font-bold text-base shadow-lg shadow-amber-950/30 transition cursor-pointer"
          >
            {busy ? 'Đang xử lý...' : 'Tạo phòng mới'}
          </button>

          {/* Divider */}
          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-emerald-700/60" />
            <span className="mx-3 text-xs uppercase tracking-wider text-emerald-300/60">
              hoặc vào phòng có sẵn
            </span>
            <div className="flex-grow border-t border-emerald-700/60" />
          </div>

          {/* Join by 4-char code */}
          <form onSubmit={handleJoinSubmit} className="flex gap-2.5">
            <input
              type="text"
              maxLength={4}
              value={roomCode}
              onChange={(e) => {
                setRoomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                if (localError) setLocalError(null);
              }}
              placeholder="MÃ 4 KÝ TỰ"
              aria-label="Mã phòng"
              className="flex-1 px-4 py-3 rounded-xl bg-black/35 border border-emerald-600/50 text-center font-mono text-lg font-bold tracking-[0.3em] uppercase text-amber-200 placeholder:text-emerald-200/30 placeholder:tracking-normal placeholder:font-sans placeholder:text-sm focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400 transition"
            />
            <button
              type="submit"
              disabled={!connected || busy}
              className={`px-5 py-3 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed font-bold transition cursor-pointer shrink-0 ${
                isInvited
                  ? 'bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-emerald-950 shadow-lg'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
            >
              Vào phòng
            </button>
          </form>

          {/* Error Banner */}
          {displayError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-950/80 border border-rose-500/50 px-3.5 py-2.5 text-sm text-rose-200"
            >
              {displayError}
            </div>
          )}
        </section>

        {/* Quick Rules Footer */}
        <footer className="grid grid-cols-2 gap-2 text-[11px] text-emerald-100/65 text-center">
          <div className="rounded-xl bg-black/20 border border-emerald-800/50 px-3 py-2">
            3♠ đi trước ván đầu • 25 giây/lượt
          </div>
          <div className="rounded-xl bg-black/20 border border-emerald-800/50 px-3 py-2">
            4 đôi thông chặt không cần vòng
          </div>
        </footer>
      </div>
    </main>
  );
}
