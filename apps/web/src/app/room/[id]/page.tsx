import { Suspense } from 'react';
import { RoomView } from '@/components/room-view';

export default function RoomPage({ params }: PageProps<'/room/[id]'>) {
  return (
    // `params` is runtime data, so reading it sits inside Suspense and the
    // shell around it still prerenders.
    <Suspense fallback={<RoomSkeleton />}>
      <Room params={params} />
    </Suspense>
  );
}

async function Room({ params }: { params: PageProps<'/room/[id]'>['params'] }) {
  const { id } = await params;
  // Identity comes from the socket handshake, not from this render: the web
  // app has no database access and is never trusted to assert a player id.
  return <RoomView roomId={id} />;
}

function RoomSkeleton() {
  return (
    <main className="flex flex-1 items-center justify-center">
      <div className="border-t-neon-purple size-10 animate-spin rounded-full border-2 border-white/15" />
    </main>
  );
}
