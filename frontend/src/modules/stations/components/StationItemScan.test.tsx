import { useRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../../../components/Modal';
import { useScanTarget } from '../../../hooks/useScanTarget';

const lookupByCode = vi.hoisted(() => vi.fn());
const checkPermission = vi.hoisted(() => vi.fn());
vi.mock('../../../services/inventoryService', () => ({ inventoryService: { lookupByCode } }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (pick: (s: object) => unknown) => pick({ checkPermission }),
}));

import { StationItemScan } from './StationItemScan';

const helmet = { id: 'item-1', name: 'Structural helmet', barcode: 'INV-0042', size: 'l', color: 'Black' };
const hit = (item = helmet) => ({
  results: [{ item, matched_field: 'barcode', matched_value: item.barcode }],
  total: 1,
  storage_areas: [],
});

const pageTakes = vi.fn();
const ScanPage = ({ children }: { children?: React.ReactNode }) => {
  const box = useRef<HTMLDivElement>(null);
  useScanTarget(box, pageTakes);
  return <div ref={box}>put away{children}</div>;
};
const dialogTakes = vi.fn();
const DialogBox = () => {
  const box = useRef<HTMLDivElement>(null);
  useScanTarget(box, dialogTakes);
  return <div ref={box}>issue items</div>;
};

const pages = (path: string, scanning = true) => (
  <MemoryRouter initialEntries={[path]}>
    {scanning && <StationItemScan />}
    <Link to="/events">Events</Link>
    <Link to="/a-form">A form</Link>
    <Link to="/inventory/put-away">Put away</Link>
    <Routes>
      <Route path="/station/home" element={<p>home</p>} />
      <Route path="/inventory/items/:id" element={<p>the item page</p>} />
      <Route path="/inventory/storage-areas" element={<p>the shelves page</p>} />
      <Route
        path="/events"
        element={
          <>
            <button type="button">Sign up</button>
            <input aria-label="Search" />
          </>
        }
      />
      <Route path="/inventory/put-away" element={<ScanPage />} />
      <Route
        path="/a-form"
        element={
          <ScanPage>
            <Modal isOpen onClose={vi.fn()} title="Edit">
              a form
            </Modal>
          </ScanPage>
        }
      />
      <Route
        path="/issue"
        element={
          <ScanPage>
            <Modal isOpen onClose={vi.fn()} title="Issue">
              <DialogBox />
            </Modal>
          </ScanPage>
        }
      />
    </Routes>
  </MemoryRouter>
);
const show = (path: string) => render(pages(path));

/** Whether the reader's Enter was left for the page to act on. */
const read = async (code: string, into: Element = document.body) => {
  for (const key of code) fireEvent.keyDown(into, { key });
  const left = fireEvent.keyDown(into, { key: 'Enter' });
  await act(async () => {
    await Promise.resolve();
  });
  return left;
};

beforeEach(() => {
  lookupByCode.mockReset().mockResolvedValue(hit());
  checkPermission.mockReset().mockReturnValue(true);
  pageTakes.mockReset();
  dialogTakes.mockReset();
});

describe('StationItemScan', () => {
  it.each(['/station/home', '/inventory/items/item-9'])('opens the item at once from %s', async (path) => {
    show(path);
    await read('INV-0042');
    expect(lookupByCode).toHaveBeenCalledExactlyOnceWith('INV-0042');
    expect(await screen.findByText('the item page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('when the answer comes after the member moved on', () => {
    const slowScan = async () => {
      let answer: (value: ReturnType<typeof hit>) => void = () => undefined;
      lookupByCode.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        })
      );
      const view = show('/station/home');
      await read('INV-0042');
      return {
        view,
        arrive: () =>
          act(async () => {
            answer(hit());
            await Promise.resolve();
          }),
      };
    };

    it('asks before leaving the page they are on now', async () => {
      const { arrive } = await slowScan();
      fireEvent.click(screen.getByRole('link', { name: 'Events' }));
      await arrive();
      expect(screen.getByRole('button', { name: 'Sign up' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open item' })).toBeInTheDocument();
    });

    it('says nothing once a page has taken the next scan', async () => {
      const { arrive } = await slowScan();
      fireEvent.click(screen.getByRole('link', { name: 'Put away' }));
      await read('INV-0099');
      await arrive();
      expect(pageTakes).toHaveBeenCalledExactlyOnceWith('INV-0099');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('leaves alone a dialog opened since', async () => {
      const { arrive } = await slowScan();
      fireEvent.click(screen.getByRole('link', { name: 'A form' }));
      await arrive();
      expect(screen.getByText('a form')).toBeInTheDocument();
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
    });

    it('goes nowhere once scanning is off, as in a knowledge test', async () => {
      const { view, arrive } = await slowScan();
      view.rerender(pages('/station/home', false));
      await arrive();
      expect(screen.getByText('home')).toBeInTheDocument();
    });
  });

  it('says what was scanned elsewhere, and leaves going there to the member', async () => {
    show('/events');
    const button = screen.getByRole('button', { name: 'Sign up' });
    button.focus();
    // Handled, so it cannot press the button that was touched last.
    expect(await read('INV-0042', button)).toBe(false);
    expect(await screen.findByText('Structural helmet')).toBeInTheDocument();
    expect(screen.getByText('Size L · Black')).toBeInTheDocument();
    expect(button).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Open item' }));
    expect(await screen.findByText('the item page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the next item scanned while the last one is still up', async () => {
    show('/events');
    await read('INV-0042');
    expect(await screen.findByText('Structural helmet')).toBeInTheDocument();
    lookupByCode.mockResolvedValue(hit({ ...helmet, id: 'item-2', name: 'Gloves', barcode: 'INV-0043' }));
    await read('INV-0043');
    expect(await screen.findByText('Gloves')).toBeInTheDocument();
    expect(screen.queryByText('Structural helmet')).toBeNull();
  });

  it('keeps the latest scan when an earlier one answers late', async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    lookupByCode.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    show('/events');
    await read('INV-0042');
    lookupByCode.mockResolvedValue(hit({ ...helmet, id: 'item-2', name: 'Gloves', barcode: 'INV-0043' }));
    await read('INV-0043');
    expect(await screen.findByText('Gloves')).toBeInTheDocument();
    await act(async () => {
      answerFirst(hit());
      await Promise.resolve();
    });
    expect(screen.getByText('Gloves')).toBeInTheDocument();
  });

  it('does not take an item that only contains the code', async () => {
    show('/station/home');
    await read('INV-004');
    expect(await screen.findByText('No item has the code “INV-004”.')).toBeInTheDocument();
    expect(screen.getByText('home')).toBeInTheDocument();
  });

  it('offers the shelf for a shelf label, to those who may open it', async () => {
    lookupByCode.mockResolvedValue({ results: [], total: 0, storage_areas: [{ id: 'sa 1', name: 'Bay 2 shelf' }] });
    const { unmount } = show('/station/home');
    await read('SA-000001');
    expect(await screen.findByText('Bay 2 shelf')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open storage area' })).toHaveAttribute(
      'href',
      '/inventory/storage-areas?area=sa%201'
    );
    unmount();
    checkPermission.mockReturnValue(false);
    show('/station/home');
    await read('SA-000001');
    expect(await screen.findByText('Bay 2 shelf')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open storage area' })).toBeNull();
  });

  it('never looks a member’s ID card up as an item', async () => {
    show('/station/home');
    await read('MB-7KQ2W9HXRT');
    expect(await screen.findByText('That is a member’s ID card, not an item.')).toBeInTheDocument();
    expect(lookupByCode).not.toHaveBeenCalled();
  });

  it.each(['/inventory/put-away', '/issue'])('keeps an ID card from the item box at %s', async (path) => {
    show(path);
    await read('MB-23456789AB');
    expect(screen.getByText('That is a member’s ID card, not an item.')).toBeInTheDocument();
    expect(pageTakes).not.toHaveBeenCalled();
    expect(dialogTakes).not.toHaveBeenCalled();
  });

  it('says so when the lookup fails', async () => {
    lookupByCode.mockRejectedValue(new Error('Network Error'));
    show('/station/home');
    await read('INV-0042');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();
  });

  it('leaves a code read into a text box to that box', async () => {
    show('/events');
    expect(await read('INV-0042', screen.getByLabelText('Search'))).toBe(true);
    expect(lookupByCode).not.toHaveBeenCalled();
  });

  it('gives the code to a page that takes codes', async () => {
    show('/inventory/put-away');
    await read('INV-0042');
    expect(pageTakes).toHaveBeenCalledExactlyOnceWith('INV-0042');
    expect(lookupByCode).not.toHaveBeenCalled();
  });

  it('gives it to an open dialog that takes codes, and never past one that does not', async () => {
    const { unmount } = show('/issue');
    await read('INV-0042');
    expect(dialogTakes).toHaveBeenCalledExactlyOnceWith('INV-0042');
    unmount();
    show('/a-form');
    // Taken, or the reader's Enter would press the button it has focused.
    expect(await read('INV-0042')).toBe(false);
    expect(pageTakes).not.toHaveBeenCalled();
    expect(lookupByCode).not.toHaveBeenCalled();
  });
});
