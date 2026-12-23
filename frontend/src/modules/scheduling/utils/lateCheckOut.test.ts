import { describe, it, expect } from 'vitest';
import { lateCheckOutMessage } from './lateCheckOut';

describe('lateCheckOutMessage', () => {
  it('says where the time was counted to, the hours credited and who can correct it', () => {
    expect(lateCheckOutMessage('13')).toBe(
      'Checked out. Your time counts to one hour after the shift ended (13 hrs). An officer can correct it.'
    );
  });
});
