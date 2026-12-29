/**
 * - `not_allowed`: the account may not do this, or is no longer signed in.
 * - `unavailable`: it may work later.
 */
export type FailureCode = 'invalid' | 'not_found' | 'not_allowed' | 'unavailable' | 'failed';

/** What goes wrong, in words a person can read. It never holds a key. */
export class GatewayFailure extends Error {
  override readonly name = 'GatewayFailure';

  constructor(
    readonly code: FailureCode,
    message: string,
  ) {
    super(message);
  }
}
