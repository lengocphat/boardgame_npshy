import { Suspense } from 'react';
import { listGames } from '@party/shared';
import { StartFlow } from '@/components/start-flow';

/** Invitation links land here; the code is prefilled and the sheet auto-opens. */
export default function JoinPage({ params }: PageProps<'/join/[code]'>) {
  return (
    <main className="flex w-full flex-col items-center">
      {/*
        `params` is runtime data, so reading it has to happen inside Suspense —
        otherwise Cache Components cannot prerender the shell around it.
      */}
      <Suspense fallback={<InviteSkeleton />}>
        <Invite params={params} />
      </Suspense>
    </main>
  );
}

async function Invite({ params }: { params: PageProps<'/join/[code]'>['params'] }) {
  const { code } = await params;
  const normalised = code.toUpperCase();

  return (
    <>
      <section className="flex w-full max-w-3xl flex-col items-center gap-4 px-5 pt-24 pb-8 text-center">
        <h1 className="text-4xl font-black sm:text-5xl">
          Bạn được mời vào <span className="text-gradient">phòng {normalised}</span>
        </h1>
        <p className="text-white/70">Nhập tên để tham gia.</p>
      </section>

      <StartFlow games={listGames()} initialCode={normalised} />
    </>
  );
}

function InviteSkeleton() {
  return (
    <section className="flex w-full max-w-3xl flex-col items-center gap-4 px-5 pt-24 text-center">
      <div className="h-12 w-3/4 animate-pulse rounded-2xl bg-white/10" />
      <div className="h-5 w-40 animate-pulse rounded-lg bg-white/10" />
    </section>
  );
}
