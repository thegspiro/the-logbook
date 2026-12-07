import { describe, it, expect } from 'vitest';
import { withRecordIds } from './recordIds';

interface Row {
  id: string;
  recordId?: string | undefined;
}

describe('withRecordIds', () => {
  it('pairs each row with the id returned in its position', () => {
    expect(withRecordIds<Row>([{ id: 'a' }, { id: 'b' }], ['r1', 'r2'])).toEqual([
      { id: 'a', recordId: 'r1' },
      { id: 'b', recordId: 'r2' },
    ]);
  });

  it('drops ids it cannot pair rather than guessing', () => {
    expect(withRecordIds<Row>([{ id: 'a', recordId: 'old' }, { id: 'b' }], ['r1'])).toEqual([
      { id: 'a', recordId: undefined },
      { id: 'b', recordId: undefined },
    ]);
  });

  it('drops ids when the server returned none', () => {
    expect(withRecordIds<Row>([{ id: 'a', recordId: 'old' }], undefined)).toEqual([{ id: 'a', recordId: undefined }]);
  });
});
