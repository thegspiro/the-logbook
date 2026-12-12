import { describe, expect, it } from 'vitest';

import { driveFolderId, isDriveFolderId } from './driveFolderId';

describe('driveFolderId', () => {
  it('keeps a bare id, trimmed', () => {
    expect(driveFolderId('  0AbCdEfGhIjKlMnOpQ ')).toBe('0AbCdEfGhIjKlMnOpQ');
  });

  it("takes the id out of a folder's address", () => {
    expect(driveFolderId('https://drive.google.com/drive/folders/1AbC_d-E2fGh?usp=sharing')).toBe('1AbC_d-E2fGh');
    expect(driveFolderId('https://drive.google.com/drive/u/0/folders/1AbCdEfGh')).toBe('1AbCdEfGh');
  });

  it('turns a blank box into null so a saved folder is cleared', () => {
    expect(driveFolderId('')).toBeNull();
    expect(driveFolderId('   ')).toBeNull();
  });

  it('passes anything else through for the server to judge', () => {
    expect(driveFolderId('not an id')).toBe('not an id');
  });
});

describe('isDriveFolderId', () => {
  it('accepts what Drive issues and nothing else', () => {
    expect(isDriveFolderId('0AbCdEfGhIjKlMnOpQ')).toBe(true);
    expect(isDriveFolderId('1AbC_d-E2fGh')).toBe(true);
    expect(isDriveFolderId('short')).toBe(false);
    expect(isDriveFolderId('https://drive.google.com/file/d/abc/view')).toBe(false);
    expect(isDriveFolderId('a b c d e f g')).toBe(false);
  });
});
