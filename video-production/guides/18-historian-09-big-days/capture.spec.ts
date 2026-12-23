import type { Locator } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { find, historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 9 — "Trucks, Stations and Big Days".
 *
 * A record begun from the fleet, the 1924 pumper typed in with both of its
 * numbers, the first firehouse, and the Mill Street fire joined to everything
 * that was there. Recorded over the "papers" stage, which has none of them.
 */
historianGuide('18-historian-09-big-days', 'trucks, stations and big days', '/history/media', async (on) => {
  const { page, shot, ring, beat, open, top, type, year, pick, record, behind } = on;
  const main = page.getByRole('main');
  const box = (scope: Locator, name: string) => scope.getByRole('textbox', { name, exact: true });
  const region = (name: string) => main.getByRole('region', { name, exact: true });
  const send = async (name: string, made: string) => {
    const button = main.getByRole('button', { name, exact: true });
    await centre(page, button);
    await tap(page, button);
    await main.getByRole('heading', { level: 1, name: made }).waitFor();
    await settle(page);
  };

  await record('media', /^Engine 1 and its crew/);
  await shot(
    'hook',
    () => beat(1),
    () => open('/history')
  );
  await shot(
    'fleet',
    async () => {
      await beat(0.8);
      await tap(page, main.getByRole('link', { name: 'Apparatus' }));
      await beat(0.8);
      await tap(page, main.getByRole('link', { name: 'Add an apparatus' }).first());
      const truck = main.getByRole('combobox', { name: 'Truck' });
      await truck.waitFor();
      await settle(page);
      await beat(1);
      await choose(page, truck, { label: 'E-1 (Engine 1) · 2004 Example Motors Guardian' });
      await beat(0.6);
      await tap(page, main.getByRole('button', { name: 'Start record' }));
      await main.getByRole('heading', { level: 1, name: /Engine 1/ }).waitFor();
      await settle(page);
    },
    async () => {
      await open('/history/apparatus/new');
      await top(region('The apparatus'));
    }
  );
  await shot(
    'older',
    async () => {
      await type(box(main, 'Name'), '1924 pumper');
      await choose(page, main.getByRole('combobox', { name: 'Type' }), { label: 'Engine' });
      await year(main, 'Into service', '1924');
      await year(main, 'Out of service', '1951');
      const fate = main.getByRole('combobox', { name: 'What became of it' });
      await choose(page, fate, { label: 'Sold' });
      await type(box(main, 'Where it is now'), 'With a collector in the next county');
      await ring(fate);
    },
    () => top(region('Unit numbers'), 160)
  );
  await shot(
    'numbers',
    async () => {
      const add = main.getByRole('button', { name: 'Add a unit number' });
      for (const [n, name, from, to] of [
        [1, 'Engine 1', '1924', '1938'],
        [2, 'Engine 3', '1938', '1951'],
      ] as const) {
        await tap(page, add);
        const number = main.getByRole('group', { name: `Unit number ${n}` });
        await type(box(number, 'Unit number'), name);
        await year(number, 'From', from);
        await year(number, 'To', to);
      }
    },
    async () => {
      await send('Add apparatus', '1924 pumper');
      await behind(async (call) => {
        const kinds = await call<{ id: string; name: string }[]>('GET', '/history/apparatus-types');
        const pumper = await call<{ id: string }>('POST', '/history/apparatus', {
          name: '1951 pumper',
          apparatus_type_id: kinds.find((k) => k.name === 'Engine')?.id,
          in_service_date: '1951-01-01',
          in_service_precision: 'year',
        });
        for (const truck of [pumper.id, await find(call, 'apparatus', '1924 pumper')]) {
          await call('POST', `/history/apparatus/${truck}/publish`, { level: 'members' });
        }
      });
      await open('/history/stations/new');
      await top(region('The station'));
    }
  );
  await shot(
    'station',
    async () => {
      await beat(0.5);
      await type(box(region('The station'), 'Name'), 'First firehouse');
      await type(box(region('The station'), 'Address'), '18 Mill Street');
      await year(main, 'Opened', '1921');
      await year(main, 'Closed', '1950');
      await choose(page, main.getByRole('combobox', { name: 'What became of it' }), { label: 'Put to another use' });
      const now = box(main, 'In use today as');
      await type(now, 'A bakery');
      await ring(now);
    },
    async () => {
      await send('Add station', 'First firehouse');
      await open('/history/events');
    }
  );
  await shot(
    'event',
    async () => {
      await beat(3);
      await tap(page, main.getByRole('link', { name: 'Add an event' }).first());
      await box(main, 'Title').waitFor();
      await settle(page);
      await type(box(main, 'Title'), 'Mill Street lumber yard fire');
      await box(main, 'Began').fill('1962-12-23');
      await choose(page, main.getByRole('combobox', { name: 'Type' }), { label: 'Fire or incident' });
    },
    () => top(region('People'))
  );
  await shot(
    'connect',
    async () => {
      const people = region('People');
      await pick(people.getByRole('searchbox'), 'Hollis', /^Raymond "Skip" Hollis/);
      await type(people.getByRole('textbox', { name: 'Role' }), 'commanded');
      await pick(region('Apparatus').getByRole('searchbox'), '1951', '1951 pumper');
      const papers = region('Photos and documents');
      await pick(
        papers.getByRole('searchbox', { name: 'Add a photo, recording or film' }),
        'lumber',
        /^Mill Street lumber yard fire/
      );
      await pick(papers.getByRole('searchbox', { name: 'Add a document' }), 'lumber', /^Fire Levels/);
    },
    async () => {
      await send('Add event', 'Mill Street lumber yard fire');
      await behind(async (call) => {
        const fire = await find(call, 'events', 'Mill Street lumber yard fire');
        await call('POST', `/history/events/${fire}/publish`, { level: 'members' });
        // Left a draft, for the photo a member would not see.
        const photo = await find(call, 'media', 'Mill Street lumber yard fire');
        await call('POST', `/history/media/${photo}/unpublish`, { level: 'draft' });
      });
      await record('apparatus', /^1951 pumper/);
    }
  );
  await shot('leads', async () => {
    const day = main.getByRole('link', { name: 'Mill Street lumber yard fire' }).last();
    await centre(page, day);
    await ring(day);
    await beat(1.2);
    await tap(page, day);
    await main.getByRole('heading', { level: 1, name: 'Mill Street lumber yard fire' }).waitFor();
    await settle(page);
  });
  await shot(
    'missing',
    async () => {
      const photo = region('Photos and media').getByRole('link', { name: /^Mill Street lumber yard fire/ });
      await centre(page, photo);
      await beat(1.5);
      await tap(page, photo);
      await main.getByRole('heading', { level: 1, name: 'Mill Street lumber yard fire' }).waitFor();
      await settle(page);
      await ring(main.getByText('Draft', { exact: true }).first());
    },
    async () => {
      await record('events', /^Mill Street lumber yard fire/);
      await main.getByRole('link', { name: 'Edit', exact: true }).click();
      await box(main, 'Research notes (Historian only)').waitFor();
      await settle(page);
      await top(box(main, 'Research notes (Historian only)'), 420);
    }
  );
  await shot('names', async () => {
    const notes = box(main, 'Research notes (Historian only)');
    await beat(2);
    await type(notes, 'The house at 22 Mill Street was the Albright family’s. Ask before using their name.');
    await ring(notes);
  });
});
