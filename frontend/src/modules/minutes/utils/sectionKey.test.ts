import { describe, it, expect } from 'vitest';
import { newSectionKey } from './sectionKey';
import type { SectionEntry } from '../types/minutes';

const section = (key: string): SectionEntry => ({ key, title: key, content: '', order: 0 });

describe('newSectionKey', () => {
  it('makes the key from the title', () => {
    expect(newSectionKey(' Fire Prevention Report! ', [])).toBe('fire_prevention_report');
  });

  it('numbers a title already used, past every number in use', () => {
    expect(newSectionKey('Old Business', [section('old_business'), section('old_business_2')])).toBe('old_business_3');
  });

  it('gives a title with no Latin letters a key too', () => {
    expect(newSectionKey('防火', [])).toBe('section');
    expect(newSectionKey('防火', [section('section')])).toBe('section_2');
  });
});
