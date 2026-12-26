/**
 * Everything both the web client and the game server are allowed to know.
 *
 * The game engines live here rather than server-only on purpose: the rules are
 * not secret, only the *data* is (who holds which role and word). Sharing the
 * engine lets the client validate settings and render phases with the same code
 * the server decides with, while every authoritative call still happens on the
 * server against private data the client never receives.
 */
export * from './game';
export * from './events';
export * from './registry';
export * from './avatars';
export * from './games/mr-white';
export * from './games/werewolf';
export * from './games/spyfall';
export * from './games/monopoly';
