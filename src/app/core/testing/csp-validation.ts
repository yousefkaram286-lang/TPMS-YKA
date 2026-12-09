import generatedPolicy from './csp-policy.generated.json';

/**
 * Validation of a served Content-Security-Policy against the canonical isolated
 * policy. Kept apart from the boot entry point so it can be tested directly: a
 * check that can only be exercised by loading the application is a check nobody
 * will exercise.
 *
 * The expectation is generated from security/csp-policy.cjs by
 * `npm run csp:sync`. There is no directive table here.
 */

interface GeneratedPolicy {
  isolated: { policy: string; directives: Record<string, string[]> };
}

/** The canonical isolated policy: the single source of truth. */
export const CANONICAL_ISOLATED: Record<string, string[]> =
  (generatedPolicy as unknown as GeneratedPolicy).isolated.directives;

export interface ParsedPolicy {
  directives: Record<string, string[]>;
  /** Directive names that appeared more than once, in the order they repeated. */
  duplicates: string[];
}

/**
 * Parses a policy string. A repeated directive is recorded instead of being
 * silently merged: browsers keep one of the two, and a policy that names
 * connect-src twice can therefore allow an origin the reader never sees.
 */
export function parsePolicy(policy: string): ParsedPolicy {
  const directives: Record<string, string[]> = {};
  const duplicates: string[] = [];
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const name = tokens[0].toLowerCase();
    const values = tokens.slice(1).map(value => value.toLowerCase());
    if (Object.prototype.hasOwnProperty.call(directives, name)) {
      duplicates.push(name);
      continue;
    }
    directives[name] = values;
  }
  return { directives, duplicates };
}

function lowercase(directives: Record<string, string[]>): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const [name, values] of Object.entries(directives)) {
    result[name.toLowerCase()] = values.map(value => value.toLowerCase());
  }
  return result;
}

/**
 * Every way the served policy is weaker than the canonical isolated policy, plus
 * every way it is malformed. A served directive may use fewer sources than the
 * canonical one (stricter), never a source the canonical policy does not have,
 * and never a directive the canonical policy does not define.
 */
export function policyProblems(
  policy: string,
  canonical: Record<string, string[]> = CANONICAL_ISOLATED
): string[] {
  const problems: string[] = [];
  const { directives: served, duplicates } = parsePolicy(policy);
  const expected = lowercase(canonical);

  for (const name of duplicates) {
    problems.push(`${name} appears more than once; a repeated directive can hide a weaker value`);
  }

  for (const [name, sources] of Object.entries(expected)) {
    const actual = served[name];
    if (!actual) {
      problems.push(`${name} is missing (expected "${sources.join(' ')}")`);
      continue;
    }
    const extra = actual.filter(source => !sources.includes(source));
    if (extra.length) {
      problems.push(`${name} allows ${extra.join(' ')}, which the isolated policy does not ("${sources.join(' ')}")`);
    }
    if (!actual.length && sources.length) problems.push(`${name} has no sources`);
  }

  for (const [name, sources] of Object.entries(served)) {
    if (!expected[name]) {
      problems.push(`${name} is not part of the isolated policy and could weaken it`);
    }
    if (sources.includes('*')) problems.push(`${name} contains a wildcard source`);
  }

  return problems;
}
