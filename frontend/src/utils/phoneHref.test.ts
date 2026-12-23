import { describe, expect, it } from 'vitest';
import { phoneHref } from './phoneHref';

describe('phoneHref', () => {
  it.each([
    ['(703) 555-0142', 'tel:7035550142'],
    ['+1 703-555-0142', 'tel:+17035550142'],
    ['555-0142 ext. 3', 'tel:5550142,,3'],
    ['555-0142 x12', 'tel:5550142,,12'],
    ['555-0142 Extension 204', 'tel:5550142,,204'],
    ['555-0142 #7', 'tel:5550142,,7'],
  ])('dials %s as %s', (typed, href) => {
    expect(phoneHref(typed)).toBe(href);
  });
});
