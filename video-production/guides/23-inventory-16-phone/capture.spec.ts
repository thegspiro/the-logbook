import type { Request } from '@playwright/test';
import { settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';
import { phone, type Label } from '../../lib/phone';

/**
 * The Inventory Manager's Guide, Episode 16 — "Your Phone Is the Scanner".
 *
 * The storeroom worked from a phone: labels read by the camera, then NFC tags
 * read by touch, with and without a signal. The phone runs the application;
 * the shelf beside it is drawn (see lib/phone.ts).
 */

const TOP: Label = { name: 'Top Shelf', code: 'SA-000002' };
const CAMERAS: Label[] = [
  { name: 'Thermal Camera 1', code: 'INV-000035' },
  { name: 'Thermal Camera 2', code: 'INV-000036' },
];
/** Invented tag serials, by what each tag is stuck to. */
const RADIO_CODE = 'INVTDEMORADIO1';
const SHELF_TAGS = { 'Top Shelf': '04A10001', 'Radio Drawer': '04A10002' };
const ITEM_TAGS: Record<string, string> = {
  'Gas Meter 1': '04B10001',
  'Gas Meter 2': '04B10002',
  'Gas Meter 3': '04B10003',
  'Fog Nozzle, 1.75 inch': '04B10004',
  'Spanner Wrench': '04B10005',
};
const RADIOS = [3, 4, 5, 6, 7];
for (const n of RADIOS) ITEM_TAGS[`Portable Radio ${n}`] = `04C1000${n}`;

const nfc = (id: string) => `<span class="nfc" id="${id}">NFC</span>`;
const label = (id: string, { name, code }: Label) =>
  `<span class="label" id="${id}"><svg width="44" height="44" viewBox="0 0 11 11"><path d="M0 0h4v4H0zM7 0h4v4H7zM0 7h4v4H0zM5 1h1v2H5zM5 5h2v1H5zM8 5h1v2H8zM5 8h1v3H5zM7 8h3v1H7zM9 10h2v1H9z"/><path fill="#fff" d="M1 1h2v2H1zM8 1h2v2H8zM1 8h2v2H1z"/></svg><span>${name}<small>${code}</small></span></span>`;
const thing = (id: string, x: number, y: number, w: number, h: number, inner: string) =>
  `<div class="thing" id="${id}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">${inner}</div>`;
const heading = (words: string) => `<div class="h">${words}</div>`;
const board = (y: number) => `<div class="board" style="top:${y}px"></div>`;
const edge = (y: number, inner: string) =>
  `<div style="position:absolute;left:64px;top:${y}px;display:flex;align-items:center;gap:12px;font-weight:700">${inner}</div>`;

const STOREROOM =
  heading('Your storeroom') +
  thing('a1', 70, 160, 170, 120, 'Thermal cameras') +
  thing('a2', 262, 160, 170, 120, 'Gas meters') +
  thing('a3', 454, 160, 190, 120, 'Helmets') +
  board(282) +
  thing('b1', 70, 370, 170, 120, 'Radios') +
  thing('b2', 262, 370, 170, 120, 'Batteries') +
  thing('b3', 454, 370, 190, 120, 'Exam gloves') +
  board(492);

const LABELS =
  heading('Printed labels') +
  thing('c1', 70, 130, 280, 160, `Thermal Camera 1${label('l1', CAMERAS[0] ?? TOP)}`) +
  thing('c2', 376, 130, 280, 160, `Thermal Camera 2${label('l2', CAMERAS[1] ?? TOP)}`) +
  board(292) +
  edge(322, label('l0', TOP));

const tagged = (title: string, shelf: string, names: string[]) =>
  heading(title) +
  names
    .map((name, i) =>
      thing(`t${i}`, 52 + (i * 624) / names.length, 130, 616 / names.length - 8, 170, `${nfc(`n${i}`)}${name}`)
    )
    .join('') +
  board(302) +
  edge(336, `${nfc('ns')}<span style="font-size:21px">${shelf}</span>`);

const ONE_TAG =
  heading('An NFC tag') +
  thing(
    'r',
    190,
    130,
    340,
    330,
    `<span style="transform:scale(2);margin:28px">${nfc('nr')}</span><span style="font-size:24px">Portable Radio 1</span>`
  );

const row = (words: string, a: string, b: string) => `<tr><th>${words}</th><td>${a}</td><td>${b}</td></tr>`;
const WHICH =
  heading('Printed label or NFC tag?') +
  `<style>.w{position:absolute;left:48px;top:120px;width:640px;border-collapse:collapse;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 8px 22px rgba(15,23,42,.16)}.w th,.w td{padding:16px 14px;border-bottom:1px solid #cbd5e1;text-align:left;font-size:18px;vertical-align:top;line-height:1.3}.w tr:first-child th{background:#1e293b;color:#fff;font-size:20px}</style>
  <table class="w"><tr><th></th><th>Label</th><th>Tag</th></tr>` +
  row('How it reads', 'Point the camera', 'Touch it') +
  row('Open an item’s page', 'Search for it', 'iPhone or Android') +
  row('Put away and count', 'iPhone or Android', 'Android, in Chrome') +
  row('No signal', 'Needs a signal', 'Keeps going') +
  `</table>`;

inventoryGuide(
  '23-inventory-16-phone',
  'your phone is the scanner',
  '/inventory/storage-areas',
  async ({ page, shot, beat, changed }) => {
    const { app, go, scene, mark, aim, touch, lower, home, signal, scrollTo } = await phone(
      page,
      '/inventory/admin/items'
    );
    const button = (name: string | RegExp) => app.getByRole('button', { name });
    const search = app.getByPlaceholder('Search items...');

    await scene(STOREROOM);
    await home(true);
    await shot('hook', async () => {
      await beat(5.5);
      await home(false);
    });
    await shot(
      'small',
      async () => {
        await scrollTo(search);
        await beat(1);
        await search.click();
        await search.pressSequentially('Thermal', { delay: 60 });
        await page.waitForTimeout(1200);
        await settle(page);
        await scrollTo(app.getByRole('link', { name: 'Thermal Camera 1' }).first(), 180);
      },
      async () => {
        await go('/inventory/storage-areas');
        await scene(LABELS);
      }
    );
    await shot('camera', async () => {
      await beat(1.5);
      await tap(page, button('Put away'));
      await scrollTo(app.getByRole('heading', { name: 'Put away', exact: true }), 80);
      await tap(page, button('Camera'));
      await button('Stop camera').waitFor();
      await beat(0.8);
      await mark('#l0', 'hot');
      await aim(TOP);
      await app.getByText('Filing onto').waitFor();
      await beat(1);
      await aim(null);
      await mark('#l0', 'hot', false);
    });
    await shot('scan', async () => {
      for (const [i, camera] of CAMERAS.entries()) {
        await mark(`#l${i + 1}`, 'hot');
        await aim(camera);
        await button(`Remove ${camera.name}`).waitFor();
        await beat(1.6);
        await aim(null);
        await mark(`#l${i + 1}`, 'hot', false);
        await beat(0.6);
      }
    });
    await shot(
      'file',
      async () => {
        await tap(page, button(/^File 2 items/));
        await app.getByText('2 filed').waitFor();
        await mark('#c1', 'on');
        await mark('#c2', 'on');
      },
      async () => {
        await go('/inventory/my-equipment');
        await home(true);
        await scene(ONE_TAG);
      }
    );
    await shot('tag', () => beat(6));
    await shot(
      'open',
      async () => {
        await beat(2);
        await touch('#nr', null);
        // The tag page asks what the tag is as it opens. React asks twice on the
        // dev server this was recorded on and once in a built copy, and the
        // answers that follow are found by how many times it asked.
        let asked = 0;
        const count = (request: Request) => {
          if (request.url().endsWith('/inventory/nfc/resolve-any')) asked += 1;
        };
        page.on('request', count);
        await go(`/inventory/tag/${RADIO_CODE}`);
        await home(false);
        await app.getByRole('heading', { name: 'Portable Radio 1' }).first().waitFor();
        page.off('request', count);
        if (asked === 1) changed();
        await lower();
        await beat(2);
        await scrollTo(app.getByText('Storage Area', { exact: true }).first(), 200);
        await beat(1.4);
        await scrollTo(app.getByRole('link', { name: 'Sam Reyes' }), 260);
        await beat(2.2);
        await home(true, 'NFC tag<small>Open this page in your browser</small>');
      },
      async () => {
        await go('/inventory/put-away');
        await home(false);
        await scene(tagged('Put away', 'Top Shelf', ['Gas Meter 1', 'Gas Meter 2', 'Gas Meter 3']));
      }
    );
    await shot(
      'away',
      async () => {
        await beat(1.5);
        await tap(page, button('Start tapping tags'));
        await beat(0.8);
        await touch('#ns', SHELF_TAGS['Top Shelf']);
        await app.getByText('Items tapped now go on').waitFor();
        await beat(0.8);
        for (const [i, name] of ['Gas Meter 1', 'Gas Meter 2', 'Gas Meter 3'].entries()) {
          await touch(`#n${i}`, ITEM_TAGS[name] ?? '');
          await app.getByRole('listitem').filter({ hasText: name }).waitFor();
          await mark(`#t${i}`, 'on');
          if (i === 0) await scrollTo(app.getByRole('heading', { name: 'Put away this session' }), 330);
          await beat(0.4);
        }
        await lower();
      },
      async () => {
        await go('/inventory/shelf-audit');
        await scene(
          tagged(
            'Count the radio drawer',
            'Radio Drawer',
            RADIOS.map((n) => `Radio ${n}`)
          )
        );
      }
    );
    await shot(
      'audit',
      async () => {
        await tap(page, button('Start tapping tags'));
        await beat(0.5);
        await touch('#ns', SHELF_TAGS['Radio Drawer']);
        await button('Finish audit').waitFor();
        for (const [i, n] of RADIOS.entries()) {
          await touch(`#n${i}`, `04C1000${n}`);
          await button(`Remove Portable Radio ${n} from this audit`).waitFor();
          await mark(`#t${i}`, 'on');
        }
        await lower();
        await tap(page, button('Finish audit'));
        await app.getByText('Missing (1)').waitFor();
        await scrollTo(app.getByRole('heading', { name: 'Radio Drawer' }));
      },
      async () => {
        await go('/inventory/put-away');
        await scene(tagged('In the basement', 'Top Shelf', ['Fog Nozzle, 1.75 inch', 'Spanner Wrench']));
      }
    );
    await shot('offline', async () => {
      await tap(page, button('Start tapping tags'));
      await beat(1);
      await signal(false);
      await app.getByText('No signal: keep tapping').waitFor();
      await scrollTo(app.getByRole('region', { name: 'Offline taps' }).or(app.getByLabel('Offline taps')).first());
      await beat(2.5);
      await touch('#ns', SHELF_TAGS['Top Shelf']);
      await beat(0.5);
      for (const [i, name] of ['Fog Nozzle, 1.75 inch', 'Spanner Wrench'].entries()) {
        await touch(`#n${i}`, ITEM_TAGS[name] ?? '');
        await mark(`#t${i}`, 'on');
        await beat(0.5);
      }
      await app.getByText(/^3 taps saved on this phone/).waitFor();
      await lower();
    });
    await shot(
      'online',
      async () => {
        await signal(true);
        await app.getByText('Your offline taps have been sent').waitFor();
      },
      async () => {
        await go('/inventory/storage-areas');
        await scene(WHICH);
      }
    );
    await shot(
      'which',
      () => beat(5),
      () => scene(STOREROOM)
    );
    await shot('start', () => beat(2));
  },
  async (call) => {
    type Named = { id: string; name: string };
    const areas = await call<Named[]>('GET', '/inventory/storage-areas?flat=true');
    for (const [name, serial] of Object.entries(SHELF_TAGS)) {
      const area = areas.find((a) => a.name === name);
      await call('POST', `/inventory/storage-areas/${area?.id ?? name}/nfc-tags`, { tag_uid: serial });
    }
    const { items } = await call<{ items: Named[] }>('GET', '/inventory/items?limit=500');
    const link = (name: string, body: object) =>
      call('POST', `/inventory/items/${items.find((i) => i.name === name)?.id ?? name}/nfc-tags`, body);
    for (const [name, serial] of Object.entries(ITEM_TAGS)) await link(name, { tag_uid: serial });
    await link('Portable Radio 1', { tag_uid: RADIO_CODE, credential_type: 'written' });
  }
);
