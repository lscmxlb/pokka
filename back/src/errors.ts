export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export class InsufficientFundsError extends Error {
  constructor() {
    super('筹码余额不足');
    this.name = 'InsufficientFundsError';
  }
}
