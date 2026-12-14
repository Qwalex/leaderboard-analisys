export class PolymarketError extends Error {
  readonly status: number;
  readonly code: string;
  readonly traceId: string | null;
  readonly retryable: boolean;

  constructor(message: string, status: number, code: string, traceId: string | null, retryable: boolean) {
    super(message);
    this.name = "PolymarketError";
    this.status = status;
    this.code = code;
    this.traceId = traceId;
    this.retryable = retryable;
  }
}
