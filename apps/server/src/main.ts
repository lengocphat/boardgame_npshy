import { createServer } from 'node:http';
import { config } from './config';
import { db } from './db';
import { createHttpApp } from './http';
import { attachSocketServer } from './socket';

const server = createServer(createHttpApp());
const io = attachSocketServer(server);

server.listen(config.PORT, () => {
  console.log(`[server] listening on :${config.PORT} (${config.NODE_ENV})`);
  console.log(`[server] socket origins: ${config.CORS_ORIGINS.join(', ')}`);
});

/**
 * Graceful shutdown: stop accepting connections, close live sockets, release
 * the database pool, then exit. The timeout exists because a single hung socket
 * would otherwise keep the process alive until the supervisor kills it
 * mid-write.
 */
let shuttingDown = false;

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down`);

  const force = setTimeout(() => {
    console.error('[server] forced exit after 10s');
    process.exit(1);
  }, 10_000);
  force.unref();

  void io.close(() => {
    server.close(() => {
      void db.$disconnect().then(() => {
        clearTimeout(force);
        process.exit(0);
      });
    });
  });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => shutdown(signal));
}
