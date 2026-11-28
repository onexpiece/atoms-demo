export const ErrCode = {
  OK: 0,
  BAD_REQUEST: 4001,
  UNAUTHORIZED: 4401,
  FORBIDDEN: 4403,
  QUOTA_EXHAUSTED: 42901,
  RATE_LIMITED: 429,
  INTERNAL: 50001
} as const;

export type ErrCodeValue = (typeof ErrCode)[keyof typeof ErrCode];

const HTTP_STATUS: Record<number, number> = {
  [ErrCode.BAD_REQUEST]: 400,
  [ErrCode.UNAUTHORIZED]: 401,
  [ErrCode.FORBIDDEN]: 403,
  [ErrCode.QUOTA_EXHAUSTED]: 402,
  [ErrCode.RATE_LIMITED]: 429,
  [ErrCode.INTERNAL]: 500
};

export class ApiError extends Error {
  constructor(
    public readonly code: ErrCodeValue,
    message: string,
    public readonly data: unknown = {}
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get httpStatus(): number {
    return HTTP_STATUS[this.code] ?? 500;
  }
}

export interface Envelope<T> {
  code: number;
  message: string;
  data: T;
  now_ts: number;
}

export function ok<T>(data: T): Envelope<T> {
  return { code: ErrCode.OK, message: '成功。', data, now_ts: Date.now() / 1000 };
}

export function fail(code: ErrCodeValue, message: string, data: unknown = {}): Envelope<unknown> {
  return { code, message, data, now_ts: Date.now() / 1000 };
}