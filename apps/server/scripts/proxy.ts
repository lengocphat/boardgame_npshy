import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';

/**
 * One local entry point that serves the whole app on a single port.
 *
 * A Cloudflare *quick* tunnel (no account, no domain) forwards one hostname to
 * one port, but the app is two processes. This routes `/socket.io`, `/api` and
 * `/health` to the game server and everything else to Next, so a quick tunnel
 * can expose the lot — and the browser sees one origin, which is what the
 * httpOnly session cookie requires.
 *
 * shortcut: a deliberately minimal proxy for local and tunnel use. It does not
 * do TLS, compression, caching or rate limiting. Use infra/nginx.conf on a VPS,
 * where those matter.
 *
 *   npm run proxy            # listens on 8080
 *   PROXY_PORT=9000 npm run proxy
 */

// Deliberately does NOT read the app's .env: `PORT` there means the game
// server's port, and treating it as this process's listen port made the proxy
// forward to itself. Every port here has its own variable.
// PORT is honoured again now that this script no longer loads the app's .env:
// it can only come from a real supervisor, and the guard below still catches a
// value that would make the proxy forward to itself.
const PORT = Number(process.env['PROXY_PORT'] ?? process.env['PORT'] ?? 8080);
const WEB = { host: '127.0.0.1', port: Number(process.env['WEB_PORT'] ?? 3000) };
const API = { host: '127.0.0.1', port: Number(process.env['GAME_SERVER_PORT'] ?? 4000) };

if (API.port === PORT || WEB.port === PORT) {
  throw new Error(`Proxy would forward to itself on :${PORT}. Set GAME_SERVER_PORT/WEB_PORT.`);
}

const API_PREFIXES = ['/socket.io', '/api', '/health'];

function targetFor(url: string | undefined) {
  const path = url ?? '/';
  return API_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`))
    ? API
    : WEB;
}

const server = createServer((clientReq, clientRes) => {
  const target = targetFor(clientReq.url);

  const upstream = httpRequest(
    {
      ...target,
      method: clientReq.method,
      path: clientReq.url,
      headers: {
        ...clientReq.headers,
        // The tunnel terminates TLS, so tell the app what the browser actually
        // used. Without this a Secure cookie is dropped as mismatched.
        'x-forwarded-proto': clientReq.headers['x-forwarded-proto'] ?? 'https',
        'x-forwarded-for': clientReq.socket.remoteAddress ?? '',
      },
    },
    (upstreamRes) => {
      clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(clientRes);
    },
  );

  upstream.on('error', (error) => {
    // Most often: the target app is not running yet.
    clientRes.writeHead(502, { 'content-type': 'application/json' });
    clientRes.end(JSON.stringify({ error: `Upstream ${target.port} unreachable: ${error.message}` }));
  });

  clientReq.pipe(upstream);
});

/**
 * WebSocket upgrades are a raw TCP splice, not an HTTP round trip. This is the
 * part Next.js `rewrites()` gets wrong, and the reason the socket needs a real
 * proxy rather than a framework redirect.
 */
server.on('upgrade', (req: IncomingMessage, clientSocket: Socket, head: Buffer) => {
  const target = targetFor(req.url);
  const upstream = connect(target.port, target.host, () => {
    const headers = Object.entries(req.headers)
      .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
      .join('\r\n');

    upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers}\r\n\r\n`);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  const drop = () => {
    upstream.destroy();
    clientSocket.destroy();
  };
  upstream.on('error', drop);
  clientSocket.on('error', drop);
});

server.listen(PORT, () => {
  console.log(`[proxy] http://localhost:${PORT}`);
  console.log(`[proxy]   ${API_PREFIXES.join(', ')} -> :${API.port}`);
  console.log(`[proxy]   everything else            -> :${WEB.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
