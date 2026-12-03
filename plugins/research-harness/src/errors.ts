export class FlowError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'FlowError'
    this.code = code
  }
}

export function fail(code: string, message: string): never {
  throw new FlowError(code, message)
}
