/**
 * Order Status Labels
 *
 * What an order's status is called, for that order. A shipped order goes
 * through the same statuses as one collected at the station, but "Ready for
 * pickup" tells a member who chose shipping to come in (W67b-18, owner
 * decision 2026-11-17). Only the wording changes; the status values are the
 * same. The backend's `_status_label` gives the same wording to the
 * status-change email and the order timeline.
 *
 * Lists that mix pickup and shipped orders (filters, counts) keep the
 * general `ORDER_STATUS_LABELS`, since no one delivery method applies.
 */

import {
  ORDER_STATUS_LABELS,
  StoreFulfillmentMethod,
  StoreOrderStatus,
  StorePaymentStatus,
  type StoreOrder,
} from '../types';

/** Units ordered, not lines: three of one shirt is three items to hand over. */
export function itemCountLabel(order: Pick<StoreOrder, 'items'>): string {
  const count = order.items.reduce((sum, item) => sum + item.quantity, 0);
  return `${count} ${count === 1 ? 'item' : 'items'}`;
}

/**
 * What the department is still collecting on an order. `balanceDue` is total
 * less paid, which a refund raises and a cancellation leaves alone, so on its
 * own it asked for money nobody owes. Mirrors the backend's `amount_owed`.
 */
export function amountOwed(order: Pick<StoreOrder, 'status' | 'paymentStatus' | 'balanceDue'>): number {
  if (
    order.status === StoreOrderStatus.CANCELLED ||
    order.paymentStatus === StorePaymentStatus.WAIVED ||
    order.paymentStatus === StorePaymentStatus.REFUNDED
  ) {
    return 0;
  }
  return Math.max(0, Number(order.balanceDue));
}

const SHIPPED_STATUS_LABELS: Record<string, string> = {
  ready_for_pickup: 'Ready to ship',
  fulfilled: 'Shipped',
};

export function orderStatusLabel(status: string, fulfillmentMethod: string | null | undefined): string {
  if (fulfillmentMethod === StoreFulfillmentMethod.SHIP) {
    const shipped = SHIPPED_STATUS_LABELS[status];
    if (shipped) return shipped;
  }
  return ORDER_STATUS_LABELS[status] ?? status;
}
