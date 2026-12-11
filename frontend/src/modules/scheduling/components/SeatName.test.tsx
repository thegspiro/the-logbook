/**
 * The "(training)" marker keeps its own case on a capitalized roster line.
 *
 * jsdom applies no stylesheet, so what is asserted is the structure that
 * makes it true in a browser: the seat's name is plain text on the line, and
 * the marker sits in an element that opts out of the line's `capitalize`.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeatName } from './SeatName';

vi.mock('../services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve(),
  getCachedShiftSettings: () => ({ customPositions: [] }),
}));

describe('SeatName', () => {
  it('names an ordinary seat as positionLabel does, with no marker', () => {
    const { container } = render(
      <p className="capitalize">
        <SeatName position="driver" />
      </p>
    );

    expect(container).toHaveTextContent('Driver/Operator');
    expect(screen.queryByText('(training)')).not.toBeInTheDocument();
  });

  it('keeps the training marker out of the line’s capitalization', () => {
    const { container } = render(
      <p className="capitalize">
        <SeatName position="training:driver" />
      </p>
    );

    expect(container).toHaveTextContent('Driver/Operator (training)');
    expect(screen.getByText('(training)')).toHaveClass('normal-case');
    // Name and marker share one element, so a flex row keeps the space
    // between them.
    expect(
      screen.getByText(
        (_, element) => element?.tagName === 'SPAN' && element.textContent === 'Driver/Operator (training)'
      )
    ).toBeInTheDocument();
  });

  it('renders nothing for a missing seat', () => {
    const { container } = render(<SeatName position={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
