/**
 * A new item starts as a draft, and a draft is offered in no order window, so
 * an item saved with the defaults never reached the store and members saw
 * "Nothing listed yet". The Status field now says so.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCreateProduct = vi.fn();
const mockUpdateProduct = vi.fn();
const mockUploadProductImage = vi.fn();
const mockDeleteProductImage = vi.fn();
const mockGetProduct = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  storefrontService: {
    createProduct: (...args: unknown[]) => mockCreateProduct(...args) as unknown,
    updateProduct: (...args: unknown[]) => mockUpdateProduct(...args) as unknown,
    uploadProductImage: (...args: unknown[]) => mockUploadProductImage(...args) as unknown,
    deleteProductImage: (...args: unknown[]) => mockDeleteProductImage(...args) as unknown,
    getProduct: (...args: unknown[]) => mockGetProduct(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]): void => {
      mockToastError(...args);
    },
    success: vi.fn(),
  },
}));

import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { StoreProduct } from '../types';
import { ProductFormModal } from './ProductFormModal';

// The app shell mounts ConfirmProvider; the dialog needs it to ask before discarding.
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ConfirmProvider });

describe('ProductFormModal status', () => {
  it('starts a new item as a draft and says drafts are not shown to members', () => {
    render(<ProductFormModal isOpen product={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    const status = screen.getByRole('combobox', { name: 'Status' });
    expect(status).toHaveValue('draft');
    expect(status).toHaveAccessibleDescription("Draft items aren't shown to members. Choose Active to sell it.");
  });
});

describe('ProductFormModal personalization prompt', () => {
  // A blank prompt shows the member the method's own wording, so the hint in
  // the empty field is that wording: an engraved plaque never says embroider.
  it('hints the prompt a blank field gives the member, for the method chosen', async () => {
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.click(screen.getByRole('checkbox', { name: /Members can personalize this item/ }));
    const prompt = screen.getByRole('textbox', { name: 'Prompt shown to the member' });
    expect(prompt).toHaveAttribute('placeholder', 'Add name embroidery');

    await user.click(screen.getByRole('radio', { name: /Engraved/ }));
    expect(prompt).toHaveAttribute('placeholder', 'Add name engraving');
  });
});

describe('ProductFormModal price', () => {
  beforeEach(() => {
    mockCreateProduct.mockReset();
    mockCreateProduct.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('will not save an item whose price was left blank', async () => {
    // A blank price used to go out as 0, putting the item on sale for free.
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Name/), 'Station T-shirt');
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    expect(screen.getByLabelText(/^Price/)).toHaveAccessibleDescription('Enter a price (type 0 for a free item).');
    expect(mockCreateProduct).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Price/)).toBeRequired();
  });

  it('saves a price of 0 when it is typed', async () => {
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={null} onClose={vi.fn()} onSaved={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Name/), 'Free sticker');
    await user.type(screen.getByLabelText(/^Price/), '0');
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    await waitFor(() => expect(mockCreateProduct).toHaveBeenCalledTimes(1));
    expect(mockCreateProduct.mock.calls[0]?.[0]).toMatchObject({ name: 'Free sticker', price: 0 });
  });
});

describe('ProductFormModal errors and discarding', () => {
  const tooLong = (field: string) => ({
    response: { status: 422, data: { detail: [{ field, message: 'Value is too long.' }] } },
  });

  beforeEach(() => {
    mockCreateProduct.mockReset();
    mockCreateProduct.mockResolvedValue({});
    mockUpdateProduct.mockReset();
    mockUpdateProduct.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('puts a refusal of a new item on its field, announced, and adds nothing', async () => {
    mockCreateProduct.mockRejectedValueOnce(tooLong('sku'));
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Name/), 'Station T-shirt');
    await user.type(screen.getByLabelText(/^Price/), '20');
    await user.type(screen.getByLabelText(/^SKU/), 'TS-1');
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    const sku = screen.getByLabelText(/^SKU/);
    await waitFor(() => expect(sku).toHaveAccessibleDescription('SKU is too long — keep it to 100 characters.'));
    expect(sku).toHaveAttribute('aria-invalid', 'true');
    expect(mockToastError).toHaveBeenCalledWith('Fix the fields marked below, then save again.');
  });

  it('saves the rest of an edit, keeps the stored price when it is blanked and flags it', async () => {
    const product = {
      id: 'p-1',
      name: 'Station T-shirt',
      sku: null,
      description: null,
      imageUrl: null,
      category: 'Apparel',
      price: 20,
      cost: null,
      isTaxable: false,
      status: 'active',
      maxPerMember: null,
      trackStock: false,
      stockQuantity: null,
      requiresVariant: false,
      personalizationEnabled: false,
      personalizationRequired: false,
      personalizationLabel: null,
      sortOrder: 0,
      internalNotes: null,
      variants: [],
    } as unknown as StoreProduct;
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={product} onClose={vi.fn()} onSaved={onSaved} />);
    await user.clear(screen.getByLabelText(/^Price/));
    await user.clear(screen.getByLabelText('Category'));
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    await waitFor(() => expect(mockUpdateProduct).toHaveBeenCalledTimes(1));
    const payload = mockUpdateProduct.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('price');
    expect(payload).toMatchObject({ category: null });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/^Price/)).toHaveAccessibleDescription('Enter a price (type 0 for a free item).');
  });

  // Orders lower the stock while this form is open, so writing back the figure
  // it opened with would put sold units on the shelf again.
  it('sends a stock count only when it was changed', async () => {
    const variant = { productId: 'p-2', sku: null, priceDelta: '0', isActive: true };
    const product = {
      id: 'p-2',
      name: 'Hoodie',
      price: '40',
      status: 'active',
      isTaxable: false,
      trackStock: true,
      stockQuantity: 9,
      requiresVariant: true,
      personalizationEnabled: false,
      personalizationRequired: false,
      sortOrder: 0,
      variants: [
        { ...variant, id: 'v-m', label: 'M', stockQuantity: 4, sortOrder: 0 },
        { ...variant, id: 'v-l', label: 'L', stockQuantity: 5, sortOrder: 1 },
      ],
    } as unknown as StoreProduct;
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={product} onClose={vi.fn()} onSaved={vi.fn()} />);
    const large = screen.getByDisplayValue('5');
    await user.clear(large);
    await user.type(large, '12');
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    await waitFor(() => expect(mockUpdateProduct).toHaveBeenCalledTimes(1));
    const payload = mockUpdateProduct.mock.calls[0]?.[1] as { variants: Record<string, unknown>[] };
    expect(payload).not.toHaveProperty('stockQuantity');
    expect(payload.variants[0]).not.toHaveProperty('stockQuantity');
    expect(payload.variants[1]).toMatchObject({ id: 'v-l', stockQuantity: 12 });
  });

  it('asks before Escape or Cancel discards what was typed', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ProductFormModal isOpen product={null} onClose={onClose} onSaved={vi.fn()} />);
    await user.type(screen.getByLabelText(/^Name/), 'Station T-shirt');

    fireEvent.keyDown(document, { key: 'Escape' });
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ProductFormModal options and photo', () => {
  const variant = (overrides: Record<string, unknown>) => ({
    id: 'v-1',
    label: 'M',
    sku: null,
    priceDelta: '0.00',
    stockQuantity: null,
    isActive: true,
    ...overrides,
  });
  const polo = (overrides: Record<string, unknown> = {}) =>
    ({
      id: 'p-1',
      name: 'Polo',
      price: 20,
      isTaxable: false,
      status: 'active',
      trackStock: false,
      requiresVariant: false,
      personalizationEnabled: false,
      personalizationRequired: false,
      sortOrder: 0,
      hasImage: false,
      imageUrl: null,
      variants: [],
      ...overrides,
    }) as unknown as StoreProduct;
  const openPolo = (overrides: Record<string, unknown> = {}) => {
    const onSaved = vi.fn();
    render(<ProductFormModal isOpen product={polo(overrides)} onClose={vi.fn()} onSaved={onSaved} />);
    return { user: userEvent.setup(), onSaved };
  };
  const sent = () => mockUpdateProduct.mock.lastCall?.[1] as Record<string, unknown>;

  beforeEach(() => {
    for (const mock of [
      mockUpdateProduct,
      mockUploadProductImage,
      mockDeleteProductImage,
      mockGetProduct,
      mockToastError,
    ])
      mock.mockReset();
    mockUpdateProduct.mockResolvedValue({});
  });

  it('does not list options taken off the item earlier', () => {
    openPolo({ variants: [variant({}), variant({ id: 'v-2', label: 'XS', isActive: false })] });

    expect(screen.getAllByLabelText('Label')).toHaveLength(1);
    expect(screen.getByLabelText('Label')).toHaveValue('M');
  });

  it('will not quietly drop an option whose label was left blank', async () => {
    const { user } = openPolo({ variants: [variant({})] });
    await user.click(screen.getByRole('button', { name: 'Add option' }));
    await user.type(screen.getAllByLabelText('Stock')[1] as HTMLElement, '4');
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    expect(mockUpdateProduct).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Option 2 has no label. Type one, or remove it.');
  });

  it('does not count a blank row as the option an item requires', async () => {
    const { user } = openPolo({ requiresVariant: true });
    await user.click(screen.getByRole('button', { name: 'Add option' }));
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    expect(mockUpdateProduct).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith('Add at least one option, or turn off "requires an option"');
  });

  it('shows an uploaded photo at once', async () => {
    mockUploadProductImage.mockResolvedValue(
      polo({ hasImage: true, imageUrl: '/api/v1/store/products/p-1/image?v=2' })
    );
    const { user } = openPolo();
    await user.upload(screen.getByLabelText('Upload photo'), new File(['x'], 'polo.png', { type: 'image/png' }));

    expect(await screen.findByRole('img', { name: 'Polo' })).toHaveAttribute(
      'src',
      '/api/v1/store/products/p-1/image?v=2'
    );
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument();
  });

  it('shows the linked image again once the photo is removed', async () => {
    mockDeleteProductImage.mockResolvedValue(undefined);
    mockGetProduct.mockResolvedValue(polo({ imageUrl: 'https://img.example/polo.png' }));
    const { user } = openPolo({ hasImage: true, imageUrl: '/api/v1/store/products/p-1/image?v=1' });
    await user.click(screen.getByRole('button', { name: 'Remove photo' }));

    expect(await screen.findByRole('img', { name: 'Polo' })).toHaveAttribute('src', 'https://img.example/polo.png');
    expect(screen.getByLabelText(/Image URL/)).toHaveValue('https://img.example/polo.png');
  });

  it("never saves the uploaded photo's own address as the image link", async () => {
    const { user } = openPolo({ hasImage: true, imageUrl: '/api/v1/store/products/p-1/image?v=1' });

    expect(screen.queryByLabelText(/Image URL/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save item' }));

    await waitFor(() => expect(mockUpdateProduct).toHaveBeenCalled());
    expect(sent()).not.toHaveProperty('imageUrl');
  });

  it('knows a new option it has saved, after a field beside it was refused', async () => {
    mockUpdateProduct
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'sku', message: 'Value is too long.' }] } },
      })
      .mockResolvedValueOnce(polo({ variants: [variant({ id: 'v-9', label: 'XL' })] }));
    const { user } = openPolo();
    await user.type(screen.getByLabelText(/^SKU/), 'TOO-LONG');
    await user.click(screen.getByRole('button', { name: 'Add option' }));
    await user.type(screen.getByLabelText('Label'), 'XL');
    await user.click(screen.getByRole('button', { name: 'Save item' }));
    await waitFor(() => expect(mockUpdateProduct).toHaveBeenCalledTimes(2));

    mockUpdateProduct.mockResolvedValue({});
    await user.clear(screen.getByLabelText(/^SKU/));
    await user.click(screen.getByRole('button', { name: 'Save item' }));
    await waitFor(() => expect(mockUpdateProduct).toHaveBeenCalledTimes(3));

    expect(sent().variants).toEqual([expect.objectContaining({ id: 'v-9', label: 'XL' })]);
  });
});
