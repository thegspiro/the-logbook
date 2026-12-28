import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../contexts/ConfirmContext';
import { useOverlaySurface } from '../hooks/useOverlaySurface';
import { useUnsavedChanges } from '../hooks/useUnsavedChanges';
import { getCached, setCache } from '../utils/apiCache';

const { loadPage, reloadPage } = vi.hoisted(() => ({ loadPage: vi.fn(), reloadPage: vi.fn() }));
vi.mock('../utils/browserNavigation', () => ({ loadPage, reloadPage }));

import { NotificationNavigator } from './NotificationNavigator';

let worker: EventTarget;
const originalWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');

const Page = ({ edited, dialog }: { edited: boolean; dialog: boolean }) => {
  useUnsavedChanges({ hasChanges: edited });
  useOverlaySurface(dialog);
  const { pathname, search } = useLocation();
  return <p data-testid="path">{pathname + search}</p>;
};

const renderPage = ({ edited = false, dialog = false } = {}) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={['/training/submit']}>
        <NotificationNavigator />
        <Page edited={edited} dialog={dialog} />
      </MemoryRouter>
    </ConfirmProvider>
  );

/** Delivers what the worker sends, and returns the port it waits on. */
const tapNotification = (url: unknown, type = 'logbook:open-notification') => {
  const port = { postMessage: vi.fn() };
  const event = Object.assign(new Event('message'), { data: { type, url }, ports: [port] });
  act(() => {
    worker.dispatchEvent(event);
  });
  return port;
};

const path = () => screen.getByTestId('path').textContent;

describe('NotificationNavigator', () => {
  beforeEach(() => {
    loadPage.mockReset();
    reloadPage.mockReset();
    worker = new EventTarget();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: worker });
    window.history.replaceState(null, '', '/training/submit');
  });

  afterEach(() => {
    if (originalWorker) Object.defineProperty(navigator, 'serviceWorker', originalWorker);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
    window.history.replaceState(null, '', '/');
  });

  it('opens the page inside the app when nothing would be lost', async () => {
    renderPage();
    const port = tapNotification('/notifications?tab=inbox');
    await waitFor(() => expect(path()).toBe('/notifications?tab=inbox'));
    expect(port.postMessage).toHaveBeenCalledWith('received');
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('answers the worker, then asks, before leaving unsaved entries', async () => {
    renderPage({ edited: true });
    const port = tapNotification('/events/1');
    expect(port.postMessage).toHaveBeenCalledWith('received');
    await userEvent.click(await screen.findByRole('button', { name: 'Stay here' }));
    expect(path()).toBe('/training/submit');

    tapNotification('/events/1');
    await userEvent.click(await screen.findByRole('button', { name: 'Open it' }));
    await waitFor(() => expect(path()).toBe('/events/1'));
  });

  it('asks while a dialog is open', async () => {
    renderPage({ dialog: true });
    tapNotification('/events/1');
    expect(await screen.findByRole('button', { name: 'Stay here' })).toBeInTheDocument();
    expect(path()).toBe('/training/submit');
  });

  it('loads the page again when it is the one already open', () => {
    renderPage();
    tapNotification('/training/submit');
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('loads the page when only the rest of its address differs, since it stays mounted', async () => {
    renderPage();
    tapNotification('/training/submit?tab=inbox');
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/training/submit?tab=inbox'));
    expect(path()).toBe('/training/submit');
  });

  it('drops answers fetched before the notification', async () => {
    setCache('/events/1', { title: 'Old title' });
    renderPage();
    tapNotification('/events/1');
    await waitFor(() => expect(path()).toBe('/events/1'));
    expect(getCached('/events/1')).toBeNull();
  });

  it('leaves the open page alone when it holds unsaved entries', () => {
    renderPage({ edited: true });
    tapNotification('/training/submit');
    expect(reloadPage).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Stay here' })).not.toBeInTheDocument();
  });

  it.each([
    ['https://elsewhere.example/x', 'logbook:open-notification'],
    ['//elsewhere.example/x', 'logbook:open-notification'],
    ['/\\elsewhere.example/x', 'logbook:open-notification'],
    [undefined, 'logbook:open-notification'],
    ['/events/1', 'another-message'],
  ])('ignores %s sent as %s', (url, type) => {
    renderPage();
    const port = tapNotification(url, type);
    expect(port.postMessage).not.toHaveBeenCalled();
    expect(path()).toBe('/training/submit');
  });
});
