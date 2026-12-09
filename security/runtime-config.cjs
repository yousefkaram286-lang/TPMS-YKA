'use strict';
/**
 * Reads a runtime-config.js without executing it.
 *
 * The gate used to evaluate the file with vm.runInNewContext. A sandbox is not a
 * security boundary: code inside it reached the Node process and could set
 * process.exitCode while the gate still printed PASS. A release gate must never
 * run the code it is inspecting.
 *
 * So this is a parser, not an interpreter. The file must be exactly one
 * assignment of a flat object literal to window.__TPMS_CONFIG__:
 *
 *   window.__TPMS_CONFIG__ = { supabasePublishableKey: 'sb_publishable_...' };
 *
 * Allowed: whitespace, comments, an object literal with identifier or quoted
 * keys, and string, number, boolean or null values. Refused with a reason:
 * every expression, call, identifier value, template literal, array, nested
 * object, getter, spread, assignment other than the one above, extra statement,
 * and anything that would need evaluation to know its value.
 */
const ALLOWED_KEYS = new Set(['supabasePublishableKey', 'supabaseUrl']);

function fail(message) {
  const error = new Error(message);
  error.code = 'RUNTIME_CONFIG_NOT_STATIC';
  throw error;
}

function tokenize(source) {
  const tokens = [];
  let index = 0;
  const push = (type, value) => tokens.push({ type, value, index });
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if (char === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      if (end < 0) fail('an unterminated block comment');
      index = end + 2;
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      let value = '';
      index += 1;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === '\\') {
          const next = source[index + 1];
          const simple = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'" }[next];
          if (simple === undefined) fail(`an escape sequence \\${next} that this parser does not evaluate`);
          value += simple;
          index += 2;
          continue;
        }
        if (current === quote) { closed = true; index += 1; break; }
        if (current === '\n') fail('a newline inside a string literal');
        value += current;
        index += 1;
      }
      if (!closed) fail('an unterminated string literal');
      push('string', value);
      continue;
    }
    if (char === '`') fail('a template literal, which this parser does not evaluate');
    if (/[0-9]/.test(char)) {
      let value = '';
      while (index < source.length && /[0-9.]/.test(source[index])) { value += source[index]; index += 1; }
      push('number', value);
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let value = '';
      while (index < source.length && /[A-Za-z0-9_$]/.test(source[index])) { value += source[index]; index += 1; }
      push('word', value);
      continue;
    }
    if ('{}=:;,.()[]+-*/%!?<>|&'.includes(char)) {
      push('punct', char);
      index += 1;
      continue;
    }
    fail(`the character ${JSON.stringify(char)} at offset ${index}, which is not part of a static configuration`);
  }
  return tokens;
}

/**
 * Returns { key, url, keys } from a static runtime-config.js.
 * Throws an Error with code RUNTIME_CONFIG_NOT_STATIC for anything else.
 */
function parseRuntimeConfig(source, filename = 'runtime-config.js') {
  const tokens = tokenize(String(source));
  const expect = (type, value) => {
    const token = tokens.shift();
    if (!token || token.type !== type || (value !== undefined && token.value !== value)) {
      fail(`${filename} is not a static configuration: expected ${value !== undefined ? `${type} ${value}` : type}, found ${token ? `${token.type} ${JSON.stringify(token.value)}` : 'end of file'}`);
    }
    return token;
  };

  expect('word', 'window');
  expect('punct', '.');
  expect('word', '__TPMS_CONFIG__');
  expect('punct', '=');
  expect('punct', '{');

  const config = {};
  if (!(tokens[0] && tokens[0].type === 'punct' && tokens[0].value === '}')) {
    for (;;) {
      const keyToken = tokens.shift();
      if (!keyToken || (keyToken.type !== 'string' && keyToken.type !== 'word')) {
        fail(`${filename} is not a static configuration: expected an object key, found ${keyToken ? keyToken.type : 'end of file'}`);
      }
      const key = keyToken.value;
      if (!ALLOWED_KEYS.has(key)) {
        fail(`${filename} sets ${JSON.stringify(key)}, which is not a recognised runtime configuration field (${[...ALLOWED_KEYS].join(', ')})`);
      }
      expect('punct', ':');
      const valueToken = tokens.shift();
      if (!valueToken) fail(`${filename} ends in the middle of a value`);
      if (valueToken.type === 'string' || valueToken.type === 'number') {
        config[key] = valueToken.type === 'number' ? Number(valueToken.value) : valueToken.value;
      } else if (valueToken.type === 'word' && ['true', 'false', 'null'].includes(valueToken.value)) {
        config[key] = valueToken.value === 'null' ? null : valueToken.value === 'true';
      } else {
        fail(`${filename} computes ${JSON.stringify(key)} with ${valueToken.type} ${JSON.stringify(valueToken.value)}: only literal strings, numbers, booleans and null are allowed, because the gate does not execute the file`);
      }
      const separator = tokens.shift();
      if (!separator) fail(`${filename} ends inside the object literal`);
      if (separator.type === 'punct' && separator.value === '}') break;
      if (!(separator.type === 'punct' && separator.value === ',')) {
        fail(`${filename} has ${separator.type} ${JSON.stringify(separator.value)} where a comma or the end of the object was expected`);
      }
    }
  } else {
    tokens.shift();
  }

  if (tokens.length && tokens[0].type === 'punct' && tokens[0].value === ';') tokens.shift();
  if (tokens.length) {
    fail(`${filename} continues after the configuration object (${tokens[0].type} ${JSON.stringify(tokens[0].value)}): only one static assignment is allowed, so nothing else in the file runs`);
  }

  return {
    key: typeof config.supabasePublishableKey === 'string' ? config.supabasePublishableKey.trim() : '',
    url: typeof config.supabaseUrl === 'string' ? config.supabaseUrl.trim() : '',
    keys: Object.keys(config)
  };
}

module.exports = { parseRuntimeConfig, ALLOWED_KEYS };
