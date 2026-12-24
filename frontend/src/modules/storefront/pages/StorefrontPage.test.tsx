import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetStorefront = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: {
    getStorefront: (...args: unknown[]) => mockGetStorefront(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import StorefrontPage from './StorefrontPage';
import { useAuthStore } from '../../../stores/authStore';
import type { CurrentUser } from '../../../types/auth';
import { useStorefrontStore } from '../store/storefrontStore';
import { EmbroideryThreadColor, PersonalizationMethod } from '../types';
import type { Storefront, StorefrontProductOffer } from '../types';

const product = (overrides: Partial<StorefrontProductOffer> = {}): StorefrontProductOffer => ({
  id: 'p1',
  name: 'Job Shirt',
  description: 'Navy quarter-zip',
  imageUrl: null,
  category: 'Uniforms',
  price: '65.00',
  isTaxable: true,
  requiresVariant: false,
  maxPerMember: null,
  personalizationEnabled: false,
  personalizationRequired: false,
  personalizationLabel: null,
  personalizationMaxLength: 16,
  personalizationPrice: '0.00',
  personalizationThreadColor: EmbroideryThreadColor.GOLD,
  personalizationThreadColorHex: '#c8a02c',
  personalizationMethod: PersonalizationMethod.EMBROIDERY,
  availableQuantity: null,
  isAvailable: true,
  variants: [],
  ...overrides,
});

const storefront = (overrides: Partial<Storefront> = {}): Storefront => ({
  isEnabled: true,
  storeName: 'Department Store',
  tagline: 'Uniforms and gear',
  currency: 'USD',
  showOpenOrderBanner: true,
  allowPickup: true,
  allowShipping: false,
  pickupLocation: 'Station 1',
  shippingFlatRate: '0',
  taxRate: '0',
  acceptedPaymentMethods: ['venmo', 'zelle', 'cash'],
  paymentMethods: [
    { method: 'venmo', label: 'Venmo', handle: '@FallsChurchFire', instructions: null },
    { method: 'zelle', label: 'Zelle', handle: 'treasurer@fcfd.example', instructions: null },
    { method: 'cash', label: 'Cash', handle: null, instructions: 'To the quartermaster at Station 1' },
  ],
  paymentPolicy: 'none',
  sendsOrderConfirmation: true,
  otherOpenWindows: [],
  window: {
    id: 'w1',
    name: 'Fall 2026 Uniform Order',
    opensAt: '2026-09-01T00:00:00Z',
    closesAt: '2026-09-12T00:00:00Z',
    expectedDeliveryDate: '2026-10-15',
  },
  products: [
    product(),
    product({ id: 'p2', name: 'Ball Cap', category: 'Accessories', description: 'Adjustable', price: '22.00' }),
  ],
  ...overrides,
});

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/store']}>
      <Routes>
        <Route path="/store" element={<StorefrontPage />} />
        <Route path="/store/checkout" element={<div>Checkout</div>} />
      </Routes>
    </MemoryRouter>
  );

const realLoadStorefront = useStorefrontStore.getState().loadStorefront;

describe('StorefrontPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // A signed-in member's cart is kept here and would reach the next test.
    localStorage.clear();
    useStorefrontStore.setState({
      loadStorefront: realLoadStorefront,
      storefront: null,
      cart: [],
      myOrders: [],
      isLoading: false,
      isSubmitting: false,
      error: null,
    });
    mockGetStorefront.mockResolvedValue(storefront());
    useAuthStore.setState({
      user: { id: 'u1', permissions: ['storefront.view', 'storefront.order'] } as unknown as CurrentUser,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('states how long is left rather than only when the window shuts', async () => {
    // Five days before the close, from inside the window.
    vi.setSystemTime(new Date('2026-09-07T00:00:00Z'));
    renderPage();

    expect(await screen.findByText('5 days')).toBeInTheDocument();
    expect(screen.getByText('Fall 2026 Uniform Order is open')).toBeInTheDocument();
    expect(screen.getByText(/Delivery expected Oct 15, 2026 · pickup at Station 1/)).toBeInTheDocument();
  });

  it('drops the countdown for a window with no closing date', async () => {
    const open = storefront();
    mockGetStorefront.mockResolvedValue({
      ...open,
      window: { ...open.window, closesAt: null },
    });
    renderPage();

    await screen.findByText('Fall 2026 Uniform Order is open');
    expect(screen.queryByText('Closes in')).not.toBeInTheDocument();
    expect(screen.queryByText('Ordering closes')).not.toBeInTheDocument();
  });

  it('filters the catalog by category, counting before the search box', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.click(screen.getByRole('button', { name: 'Accessories 1' }));

    expect(screen.getByRole('heading', { name: 'Ball Cap' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Job Shirt' })).not.toBeInTheDocument();
    // The counts describe the catalog, not the current filter.
    expect(screen.getByRole('button', { name: 'Uniforms 1' })).toBeInTheDocument();
  });

  it('searches on name and description', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.type(screen.getByLabelText('Search the catalog'), 'quarter-zip');

    expect(screen.getByRole('heading', { name: 'Job Shirt' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ball Cap' })).not.toBeInTheDocument();
  });

  it('says so when nothing matches instead of showing a bare grid', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.type(screen.getByLabelText('Search the catalog'), 'turnout gear');

    expect(screen.getByText('Nothing matches that')).toBeInTheDocument();
  });

  it('names the configured payment routes before the member commits', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.click(screen.getAllByRole('button', { name: /Add to cart · \$65\.00/ })[0] as HTMLElement);

    expect(
      screen.getByText(/Nothing is charged here\..*Venmo, Zelle or Cash.*as soon as you submit/)
    ).toBeInTheDocument();
  });

  it('never promises a method the department has not configured', async () => {
    const user = userEvent.setup();
    // `acceptedPaymentMethods` still lists Venmo, but the backend drops a method
    // whose handle is missing from `paymentMethods` — and from the instructions
    // a placed order would carry. Promising it here names a route that checkout
    // will not offer and the order cannot explain.
    const open = storefront();
    mockGetStorefront.mockResolvedValue({
      ...open,
      paymentMethods: open.paymentMethods.filter((method) => method.method !== 'venmo'),
    });
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.click(screen.getAllByRole('button', { name: /Add to cart · \$65\.00/ })[0] as HTMLElement);

    expect(screen.getByText(/Zelle or Cash/)).toBeInTheDocument();
    expect(screen.queryByText(/Venmo/)).not.toBeInTheDocument();
  });

  it('takes the member to checkout from the cart', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    await user.click(screen.getAllByRole('button', { name: /Add to cart · \$65\.00/ })[0] as HTMLElement);
    await user.click(screen.getByRole('button', { name: /Review order · \$65\.00/ }));

    expect(await screen.findByText('Checkout')).toBeInTheDocument();
  });

  it('keeps today’s empty and error states', async () => {
    mockGetStorefront.mockRejectedValueOnce(new Error('Network Error'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(/network error/i);
    expect(screen.queryByText('The store is closed')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByRole('heading', { name: 'Job Shirt' })).toBeInTheDocument();
  });

  // The store's isLoading starts false, so the first render — before the load
  // has begun — used to say "The store is closed" for an open store, and the
  // route announcer read that heading out. The load here never flips
  // isLoading, which is exactly the gap that first render fell into.
  it('does not call the store closed before its first load has answered', async () => {
    let finishLoad: () => void = () => undefined;
    useStorefrontStore.setState({
      loadStorefront: () =>
        new Promise<void>((resolve) => {
          finishLoad = () => {
            useStorefrontStore.setState({ storefront: storefront({ isEnabled: false }) });
            resolve();
          };
        }),
    });
    renderPage();

    expect(screen.queryByText('The store is closed')).not.toBeInTheDocument();

    finishLoad();
    expect(await screen.findByText('The store is closed')).toBeInTheDocument();
  });

  it('still leads to past orders while the store is closed', async () => {
    mockGetStorefront.mockResolvedValue(storefront({ isEnabled: false }));
    renderPage();

    expect(await screen.findByText('The store is closed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View my past orders' })).toHaveAttribute('href', '/store/orders');
  });

  it('says so when switching to another order window fails', async () => {
    mockGetStorefront.mockResolvedValueOnce(storefront({ otherOpenWindows: [{ id: 'w2', name: 'Coin order' }] }));
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    mockGetStorefront.mockRejectedValueOnce(new Error('Network Error'));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Choose an order window' }), 'w2');

    expect(await screen.findByRole('alert')).toHaveTextContent(/network error/i);
  });

  it('tells a member who may only look that they cannot order', async () => {
    useAuthStore.setState({ user: { id: 'u1', permissions: ['storefront.view'] } as unknown as CurrentUser });
    renderPage();
    await screen.findByRole('heading', { name: 'Job Shirt' });

    expect(screen.getByText(/You can browse the store, but/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add to cart/ })).not.toBeInTheDocument();
  });

  it("shows the store's description and the window's pickup instructions", async () => {
    mockGetStorefront.mockResolvedValue(
      storefront({
        description: 'Run by the auxiliary. All proceeds go to the kids camp.',
        window: { id: 'w1', name: 'Fall', pickupInstructions: 'After Tuesday drill, station office' },
      })
    );
    renderPage();

    expect(await screen.findByText(/All proceeds go to the kids camp/)).toBeInTheDocument();
    expect(screen.getByText(/After Tuesday drill, station office/)).toBeInTheDocument();
  });
});
