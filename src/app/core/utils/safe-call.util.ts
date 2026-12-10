import { Observable, throwError } from 'rxjs';

/**
 * Runs a service call so that a refusal the client throws on the spot becomes an
 * error on the stream instead of escaping past the caller's error handler.
 *
 * A Supabase call normally hands back a promise that rejects, which the caller
 * sees; a client that refuses synchronously (a read-only fixture, a missing
 * table, a bad argument) throws before an Observable exists, and the caller is
 * left with no next and no error - the screen simply does nothing, which reads
 * to the user as "the save worked" or "the button is broken".
 */
export function safeCall<T>(call: () => Observable<T>): Observable<T> {
  try {
    return call();
  } catch (err) {
    return throwError(() => err);
  }
}
