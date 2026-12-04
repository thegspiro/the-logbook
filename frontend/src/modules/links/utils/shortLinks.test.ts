import { describe, it, expect } from 'vitest';
import { codeProblem, destinationProblem, linkState, shortUrl } from './shortLinks';

describe('shortUrl', () => {
  it('joins the server path to the address in use', () => {
    expect(shortUrl({ short_path: '/go/open-house' }, 'https://logbook.example.org')).toBe(
      'https://logbook.example.org/go/open-house'
    );
  });
});

describe('destinationProblem', () => {
  it.each(['https://example.org/open-house', 'http://example.org', '  https://example.org/padded  '])(
    'accepts %s',
    (url) => {
      expect(destinationProblem(url)).toBeNull();
    }
  );

  it.each([
    ['', 'Enter the address the link goes to.'],
    ['example.org', 'Enter a full address, starting with https://'],
    ['javascript:alert(1)', 'The address must start with http:// or https://'],
    ['ftp://example.org/file', 'The address must start with http:// or https://'],
    ['https://example.org/has space', 'An address cannot contain spaces.'],
    ['https://user:secret@example.org/', 'An address cannot contain a username or password.'],
    [`https://example.org/${'a'.repeat(2048)}`, 'That address is too long.'],
  ])('refuses %s', (url, message) => {
    expect(destinationProblem(url)).toBe(message);
  });
});

describe('codeProblem', () => {
  it('accepts a blank name, since one is generated', () => {
    expect(codeProblem('  ')).toBeNull();
  });

  it('accepts a name whatever its case, since it is stored lowercase', () => {
    expect(codeProblem('Open-House-2027')).toBeNull();
  });

  it.each([
    ['ab', 'Use at least 3 characters.'],
    ['a'.repeat(65), 'Use at most 64 characters.'],
    ['-leading', 'Use letters, numbers and hyphens only, not starting or ending with a hyphen.'],
    ['has space', 'Use letters, numbers and hyphens only, not starting or ending with a hyphen.'],
    ['sl/ash', 'Use letters, numbers and hyphens only, not starting or ending with a hyphen.'],
  ])('refuses %s', (code, message) => {
    expect(codeProblem(code)).toBe(message);
  });
});

describe('linkState', () => {
  it('tells a link switched off from one that ran out', () => {
    expect(linkState({ is_active: true, is_live: true })).toBe('live');
    expect(linkState({ is_active: true, is_live: false })).toBe('expired');
    expect(linkState({ is_active: false, is_live: false })).toBe('off');
  });
});
