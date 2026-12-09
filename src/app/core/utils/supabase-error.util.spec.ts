import { of, throwError } from 'rxjs';
import { isDuplicateKeyError, resolveDuplicateKeyError } from './supabase-error.util';

describe('supabase-error.util', () => {
  describe('isDuplicateKeyError', () => {
    it('recognises the structured SQLSTATE code', () => {
      expect(isDuplicateKeyError({ code: '23505' })).toBeTrue();
    });

    it('recognises the Postgres message text', () => {
      expect(isDuplicateKeyError({ message: 'duplicate key value violates unique constraint "x_pkey"' })).toBeTrue();
    });

    it('recognises the translated message text', () => {
      expect(isDuplicateKeyError({ message: 'Key already exists' })).toBeTrue();
    });

    it('rejects unrelated errors', () => {
      expect(isDuplicateKeyError({ code: '23503', message: 'foreign key violation' })).toBeFalse();
      expect(isDuplicateKeyError(new Error('network down'))).toBeFalse();
      expect(isDuplicateKeyError(null)).toBeFalse();
      expect(isDuplicateKeyError(undefined)).toBeFalse();
    });
  });

  describe('resolveDuplicateKeyError', () => {
    it('returns the row the winning writer persisted', (done) => {
      const stored = { id: 'rec-1' };
      resolveDuplicateKeyError({ code: '23505' }, () => of(stored), 'rec-1').subscribe({
        next: value => {
          expect(value).toBe(stored);
          done();
        },
        error: done.fail
      });
    });

    it('asks for the row by the id it was given', (done) => {
      let asked: string | undefined;
      resolveDuplicateKeyError({ message: 'duplicate key value' }, (id: string) => {
        asked = id;
        return of({ id });
      }, 'rec-42').subscribe({
        next: () => {
          expect(asked).toBe('rec-42');
          done();
        },
        error: done.fail
      });
    });

    it('fails loudly when the duplicate row cannot be read back', (done) => {
      resolveDuplicateKeyError({ code: '23505' }, () => of(undefined), 'rec-1').subscribe({
        next: () => done.fail('expected the missing row to be an error'),
        error: err => {
          expect(err.message).toContain('Duplicate key violation');
          done();
        }
      });
    });

    it('rethrows anything that is not a unique violation', (done) => {
      const original = new Error('permission denied');
      resolveDuplicateKeyError(original, () => of({ id: 'x' }), 'x').subscribe({
        next: () => done.fail('expected the original error to surface'),
        error: err => {
          expect(err).toBe(original);
          done();
        }
      });
    });

    it('does not swallow an error raised by the read-back itself', (done) => {
      const readError = new Error('read failed');
      resolveDuplicateKeyError({ code: '23505' }, () => throwError(() => readError), 'x').subscribe({
        next: () => done.fail('expected the read error to surface'),
        error: err => {
          expect(err).toBe(readError);
          done();
        }
      });
    });
  });
});
