/**
 * Errors whose message is safe to show a player. Anything else becomes a
 * generic message and a server-side log, so internals never reach the client.
 */
export class AppError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function toClientMessage(error: unknown, context: string): string {
  if (error instanceof AppError) return error.message;
  console.error(`[${context}]`, error);
  return 'Có lỗi xảy ra. Thử lại sau.';
}
