import { Observable, throwError } from 'rxjs';
import { map } from 'rxjs/operators';

/**
 * Postgres unique-violation (SQLSTATE 23505) reaches the app through PostgREST
 * in more than one shape: a structured `code`, a plain `duplicate key value`
 * message, or a translated `Key already exists` message. Idempotent creates
 * treat all three the same way, so the check lives here instead of being
 * repeated in every service.
 */
export function isDuplicateKeyError(err: any): boolean {
  return (
    err?.code === '23505' ||
    !!err?.message?.includes('duplicate key value') ||
    !!err?.message?.includes('Key already exists')
  );
}

/**
 * Turns a lost race into the row the winner persisted. When the error is not a
 * unique violation it is rethrown unchanged, so a caller can pass this straight
 * to `catchError`.
 */
export function resolveDuplicateKeyError<T>(
  err: any,
  getById: (id: string) => Observable<T | undefined>,
  id: string
): Observable<T> {
  if (!isDuplicateKeyError(err)) {
    return throwError(() => err);
  }

  return getById(id).pipe(
    map(existing => {
      if (!existing) {
        throw new Error('Duplicate key violation but record not found on fetch');
      }
      return existing;
    })
  );
}
