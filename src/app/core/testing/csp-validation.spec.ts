import { CANONICAL_ISOLATED, parsePolicy, policyProblems } from './csp-validation';

/**
 * The policy validator is the thing that decides whether the isolated app boots.
 * These cases are the ones that have to fail: a policy that is present, plausible
 * and weaker than the canonical one.
 */
describe('CSP policy validation', () => {
  const canonical = Object.entries(CANONICAL_ISOLATED)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ');

  it('accepts the canonical policy it was generated from', () => {
    expect(policyProblems(canonical)).toEqual([]);
  });

  it('rejects a policy with no directives', () => {
    expect(policyProblems('')).toContain('default-src is missing (expected "\'self\'")');
  });

  it('rejects a repeated directive instead of keeping one of the two', () => {
    const duplicated = `${canonical}; connect-src https://external.example`;
    expect(policyProblems(duplicated)).toContain(
      'connect-src appears more than once; a repeated directive can hide a weaker value'
    );
    expect(parsePolicy(duplicated).duplicates).toEqual(['connect-src']);
  });

  it('rejects the exact duplicated form from the review', () => {
    const problems = policyProblems("default-src 'self'; connect-src https://external.example; connect-src 'self'");
    expect(problems).toContain('connect-src appears more than once; a repeated directive can hide a weaker value');
  });

  it('rejects a weak script-src', () => {
    const weak = canonical.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
    expect(policyProblems(weak)).toContain("script-src allows 'unsafe-inline', which the isolated policy does not (\"'self'\")");
  });

  it('rejects a wildcard source', () => {
    const wild = canonical.replace("connect-src 'self'", 'connect-src *');
    const problems = policyProblems(wild);
    expect(problems).toContain('connect-src contains a wildcard source');
    expect(problems).toContain("connect-src allows *, which the isolated policy does not (\"'self'\")");
  });

  it('rejects a directive the canonical policy does not define', () => {
    const extra = `${canonical}; script-src-attr 'unsafe-inline'`;
    expect(policyProblems(extra)).toContain(
      "script-src-attr is not part of the isolated policy and could weaken it"
    );
  });

  it('accepts a stricter policy', () => {
    const stricter = canonical.replace("img-src 'self' data: blob:", "img-src 'self'");
    expect(policyProblems(stricter)).toEqual([]);
  });
});
