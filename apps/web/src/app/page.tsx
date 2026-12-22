import { Sparkles } from 'lucide-react';
import { listGames } from '@party/shared';
import { StartFlow } from '@/components/start-flow';

export default function HomePage() {
  const games = listGames();

  return (
    <main className="flex w-full flex-col items-center">
      <section className="flex w-full max-w-3xl flex-col items-center gap-6 px-5 pt-24 pb-8 text-center">
        <span className="glass flex items-center gap-2 rounded-full px-4 py-1.5 text-sm text-white/70">
          <Sparkles size={14} className="text-neon-cyan" aria-hidden />
          Chơi cùng bạn bè, mỗi người một điện thoại
        </span>

        <h1 className="text-5xl font-black tracking-tight sm:text-7xl">
          <span className="text-gradient">Một người</span> đang giả vờ
        </h1>

        <p className="max-w-xl text-lg text-white/70">
          Tạo phòng riêng, chia sẻ mã cho bạn bè, và tìm ra kẻ không biết từ khoá. Mọi thứ đồng bộ
          theo thời gian thực.
        </p>
      </section>

      {/* Renders the create/join buttons, the library grid, and the setup sheet. */}
      <StartFlow games={games} />
    </main>
  );
}
