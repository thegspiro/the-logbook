/**
 * Storefront Store
 *
 * Member-facing store state: the offer catalog for the open order window, the
 * local (unsubmitted) cart, and the member's own order history.
 *
 * The cart lives here rather than on the server: it holds no money — prices are
 * recomputed server-side at checkout. It is also kept in this browser, per
 * member and per order window (utils/savedCart), holding only which lines and
 * how many; prices are rebuilt from the catalog on restore, so a saved cart
 * cannot carry a stale one.
 */

import { create } from 'zustand';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import { registerSessionReset } from '../../../utils/sessionReset';
import { storefrontService } from '../services/api';
import type { CartLine, StoreOrder, Storefront, StorefrontProductOffer, StorefrontVariantOption } from '../types';
import { loadSavedCart, pruneSavedCarts, saveCart, type SavedCartLine } from '../utils/savedCart';

interface StorefrontState {
  storefront: Storefront | null;
  cart: CartLine[];
  /** The order window `cart` belongs to; each window keeps its own cart. */
  cartWindowId: string | null;
  myOrders: StoreOrder[];
  isLoading: boolean;
  isSubmitting: boolean;
  error: string | null;

  loadStorefront: (windowId?: string) => Promise<void>;
  loadMyOrders: () => Promise<void>;
  addToCart: (
    offer: StorefrontProductOffer,
    variantId: string | undefined,
    quantity: number,
    personalizationText?: string
  ) => void;
  updateCartQuantity: (
    productId: string,
    variantId: string | undefined,
    quantity: number,
    personalizationText?: string
  ) => void;
  removeFromCart: (productId: string, variantId: string | undefined, personalizationText?: string) => void;
  clearCart: () => void;
  placeOrder: (payload: {
    paymentMethod?: string | undefined;
    fulfillmentMethod: string;
    shippingAddress?: string | undefined;
    memberNotes?: string | undefined;
  }) => Promise<StoreOrder>;
  reset: () => void;
}

/** Two cart lines are the same line only if product, variant AND
 *  personalization all match — a shirt reading "SMITH" is not the same
 *  physical good as one reading "JONES". */
const sameLine = (line: CartLine, productId: string, variantId: string | undefined, personalizationText?: string) =>
  line.productId === productId &&
  (line.variantId ?? '') === (variantId ?? '') &&
  (line.personalizationText ?? '') === (personalizationText ?? '');

/** The preview unit price; the server recomputes it at submit. Personalizing
 *  costs the department extra per unit, so it is priced per line. */
const unitPriceFor = (
  offer: StorefrontProductOffer,
  variant: StorefrontVariantOption | undefined,
  personalizationText: string | undefined
): number => {
  const basePrice = Number(variant ? variant.price : offer.price);
  return personalizationText ? basePrice + Number(offer.personalizationPrice ?? 0) : basePrice;
};

/** Rebuild saved lines against the current catalog. A line whose product or
 *  variant is no longer offered, or whose personalization the product no
 *  longer takes, is dropped rather than shown at a guessed price. */
const restoreLines = (saved: SavedCartLine[], products: StorefrontProductOffer[]): CartLine[] =>
  saved.flatMap((line) => {
    const offer = products.find((p) => p.id === line.productId);
    if (!offer) return [];
    const variant = line.variantId ? offer.variants.find((v) => v.id === line.variantId) : undefined;
    if (line.variantId ? !variant : offer.requiresVariant) return [];
    const text = line.personalizationText?.trim() || undefined;
    if (text && !offer.personalizationEnabled) return [];
    return [
      {
        productId: offer.id,
        variantId: variant?.id,
        productName: offer.name,
        variantLabel: variant?.label,
        personalizationText: text,
        personalizationMethod: text ? offer.personalizationMethod : undefined,
        unitPrice: unitPriceFor(offer, variant, text),
        quantity: line.quantity,
        isTaxable: offer.isTaxable,
      },
    ];
  });

const currentMemberId = (): string | undefined => useAuthStore.getState().user?.id;

// Advanced by reset(), which the auth store runs at sign-in and sign-out. A
// load that answers after it belongs to the previous member and is dropped.
let session = 0;

/** Keep the cart for the signed-in member and its window, if both are known. */
const persistCart = (cart: CartLine[], windowId: string | null): void => {
  const memberId = currentMemberId();
  if (memberId && windowId) saveCart(memberId, windowId, cart);
};

export const useStorefrontStore = create<StorefrontState>((set, get) => ({
  storefront: null,
  cart: [],
  cartWindowId: null,
  myOrders: [],
  isLoading: false,
  isSubmitting: false,
  error: null,

  loadStorefront: async (windowId?: string) => {
    const started = session;
    set({ isLoading: true, error: null });
    try {
      const storefront = await storefrontService.getStorefront(windowId);
      if (started !== session) return;
      const openWindowId = storefront.window?.id ?? null;
      const memberId = currentMemberId();
      // Read defensively: a body without these lists rendered the closed-store
      // page before carts were saved, and must not now fail to load. Without
      // the window list nothing is pruned, since which windows are open is
      // unknown and a cart for one still open would be lost.
      const otherWindows: unknown = storefront.otherOpenWindows;
      const products = Array.isArray(storefront.products) ? storefront.products : [];
      if (memberId && Array.isArray(otherWindows)) {
        // A closed window's cart can never be ordered, so it goes.
        const openIds = [openWindowId, ...storefront.otherOpenWindows.map((w) => w.id)];
        pruneSavedCarts(
          memberId,
          openIds.filter((id): id is string => Boolean(id))
        );
      }
      const { cart: current, cartWindowId } = get();
      let cart: CartLine[];
      if (cartWindowId === openWindowId && current.length > 0) {
        // Rebuilt, not kept: the catalog just loaded may have repriced a line
        // or stopped offering it, and checkout charges the current price.
        cart = Array.isArray(storefront.products) ? restoreLines(current, products) : current;
        persistCart(cart, openWindowId);
      } else if (memberId && openWindowId) {
        cart = restoreLines(loadSavedCart(memberId, openWindowId), products);
        persistCart(cart, openWindowId);
      } else {
        cart = [];
      }
      set({ storefront, cart, cartWindowId: openWindowId, isLoading: false });
    } catch (err: unknown) {
      if (started !== session) return;
      set({
        isLoading: false,
        error: getErrorMessage(err, 'Could not load the store'),
      });
    }
  },

  loadMyOrders: async () => {
    const started = session;
    set({ isLoading: true, error: null });
    try {
      const myOrders = await storefrontService.getMyOrders();
      if (started !== session) return;
      set({ myOrders, isLoading: false });
    } catch (err: unknown) {
      if (started !== session) return;
      set({
        isLoading: false,
        error: getErrorMessage(err, 'Could not load your orders'),
      });
    }
  },

  addToCart: (offer, variantId, quantity, personalizationText) => {
    if (quantity <= 0) return;
    const variant = variantId ? offer.variants.find((v) => v.id === variantId) : undefined;
    const text = personalizationText?.trim() || undefined;
    const unitPrice = unitPriceFor(offer, variant, text);

    const existing = get().cart.find((line) => sameLine(line, offer.id, variantId, text));
    if (existing) {
      set({
        cart: get().cart.map((line) =>
          sameLine(line, offer.id, variantId, text) ? { ...line, quantity: line.quantity + quantity } : line
        ),
      });
      persistCart(get().cart, get().cartWindowId);
      return;
    }

    const line: CartLine = {
      productId: offer.id,
      variantId,
      productName: offer.name,
      variantLabel: variant?.label,
      personalizationText: text,
      personalizationMethod: text ? offer.personalizationMethod : undefined,
      unitPrice,
      quantity,
      isTaxable: offer.isTaxable,
    };
    set({ cart: [...get().cart, line] });
    persistCart(get().cart, get().cartWindowId);
  },

  updateCartQuantity: (productId, variantId, quantity, personalizationText) => {
    if (quantity <= 0) {
      get().removeFromCart(productId, variantId, personalizationText);
      return;
    }
    set({
      cart: get().cart.map((line) =>
        sameLine(line, productId, variantId, personalizationText) ? { ...line, quantity } : line
      ),
    });
    persistCart(get().cart, get().cartWindowId);
  },

  removeFromCart: (productId, variantId, personalizationText) => {
    set({
      cart: get().cart.filter((line) => !sameLine(line, productId, variantId, personalizationText)),
    });
    persistCart(get().cart, get().cartWindowId);
  },

  clearCart: () => {
    set({ cart: [] });
    persistCart([], get().cartWindowId);
  },

  placeOrder: async (payload) => {
    const { cart, storefront } = get();
    if (cart.length === 0) {
      throw new Error('Your cart is empty');
    }
    set({ isSubmitting: true, error: null });
    try {
      const order = await storefrontService.placeOrder({
        windowId: storefront?.window?.id,
        items: cart.map((line) => ({
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          personalizationText: line.personalizationText,
        })),
        paymentMethod: payload.paymentMethod,
        fulfillmentMethod: payload.fulfillmentMethod,
        shippingAddress: payload.shippingAddress,
        memberNotes: payload.memberNotes,
      });
      set({ isSubmitting: false, cart: [] });
      persistCart([], get().cartWindowId);
      return order;
    } catch (err: unknown) {
      const message = getErrorMessage(err, 'Could not place your order');
      set({ isSubmitting: false, error: message });
      throw new Error(message, { cause: err });
    }
  },

  reset: () => {
    session += 1;
    set({
      storefront: null,
      cart: [],
      cartWindowId: null,
      myOrders: [],
      isLoading: false,
      isSubmitting: false,
      error: null,
    });
  },
}));

// The cart, its personalization text and the member's own orders: on a shared
// station the next member was handed the previous member's cart for the same
// window, and saved it as their own on the next add. Each member's saved cart
// stays in localStorage under their id and comes back at their next load.
registerSessionReset(() => useStorefrontStore.getState().reset());

// Rates carry up to five decimal places (store_settings.tax_rate).
const TAX_RATE_SCALE = 100_000;

const toCents = (amount: number): number => Math.round(amount * 100);

/**
 * Subtotal, tax and total for the current cart, using the store's tax rate.
 *
 * Worked in whole cents and an integer rate so the preview matches what the
 * order is charged: the backend rounds tax half a cent up
 * (storefront_service._money), and a float product such as 6.00 × 0.0875
 * lands a hair under 0.525 and would round down to 0.52.
 */
export const computeCartTotals = (
  cart: CartLine[],
  taxRate: number,
  shipping = 0
): { subtotal: number; tax: number; shipping: number; total: number } => {
  const subtotalCents = cart.reduce((sum, line) => sum + toCents(line.unitPrice) * line.quantity, 0);
  const taxableCents = cart.reduce(
    (sum, line) => (line.isTaxable ? sum + toCents(line.unitPrice) * line.quantity : sum),
    0
  );
  const rateUnits = Math.round(taxRate * TAX_RATE_SCALE);
  const taxCents = Math.floor((2 * taxableCents * rateUnits + TAX_RATE_SCALE) / (2 * TAX_RATE_SCALE));
  const shippingCents = toCents(shipping);
  return {
    subtotal: subtotalCents / 100,
    tax: taxCents / 100,
    shipping,
    total: (subtotalCents + taxCents + shippingCents) / 100,
  };
};
