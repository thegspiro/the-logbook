import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { OrderStatusStepper } from './OrderStatusStepper';
import type { StoreOrder } from '../types';

const order = (overrides: Partial<StoreOrder>): StoreOrder =>
  ({ status: 'fulfilled', paymentStatus: 'paid', fulfillmentMethod: 'pickup', ...overrides }) as StoreOrder;

describe('OrderStatusStepper last stop', () => {
  it('says a fulfilled pickup order was picked up, not that it is waiting', () => {
    render(<OrderStatusStepper order={order({})} />);

    expect(screen.getByText('Picked up')).toBeInTheDocument();
    expect(screen.queryByText('Ready for pickup')).not.toBeInTheDocument();
  });

  it('says a fulfilled shipped order was shipped', () => {
    render(<OrderStatusStepper order={order({ fulfillmentMethod: 'ship' })} />);

    expect(screen.getByText('Shipped')).toBeInTheDocument();
  });

  it('keeps the ready wording until it is handed over', () => {
    render(<OrderStatusStepper order={order({ status: 'ready_for_pickup' })} />);

    expect(screen.getByText('Ready for pickup')).toBeInTheDocument();
  });
});
