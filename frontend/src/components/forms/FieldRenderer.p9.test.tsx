/**
 * App review B13 pass 9: a half- or third-width question stayed half or a
 * third of a phone's width in the in-app renderer, squeezing its input to a
 * sliver. The public page already gives it the full width under 640px.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FieldType } from '../../constants/enums';
import FieldRenderer from './FieldRenderer';

describe('FieldRenderer pass 9', () => {
  it.each([
    ['half', 'sm:w-1/2'],
    ['third', 'sm:w-1/3'],
  ])('a %s-width question takes the full width on a phone', (width, desktopWidth) => {
    const { container } = render(
      <FieldRenderer
        field={{ id: 'f1', label: 'Station', field_type: FieldType.TEXT, required: false, sort_order: 0, width }}
        value=""
        onChange={() => undefined}
      />
    );

    // The question's own wrapper is the outermost element the renderer draws.
    const wrapperClass = /^<div class="([^"]*)"/.exec(container.innerHTML)?.[1] ?? '';
    const classes = wrapperClass.split(/\s+/);
    expect(screen.getByLabelText('Station')).toBeInTheDocument();
    expect(classes).toContain('w-full');
    expect(classes).toContain(desktopWidth);
    expect(classes).not.toContain('w-1/2');
    expect(classes).not.toContain('w-1/3');
  });
});
