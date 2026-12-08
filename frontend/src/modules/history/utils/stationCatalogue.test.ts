import { describe, expect, it } from 'vitest';
import type { StationFullView } from '../types';
import { EMPTY_STATION_FORM, stationFormFrom, stationForUpdate, type StationForm } from './stationCatalogue';

const filled = (overrides: Partial<StationForm> = {}): StationForm => ({
  ...EMPTY_STATION_FORM,
  name: '  Central Station ',
  number: ' 1 ',
  address: '12 Main Street',
  fate: 'museum',
  names: [
    {
      name: ' Hose House No. 1 ',
      number: ' ',
      start_date: '1890-01-01',
      start_precision: 'year',
      start_circa: true,
      end_date: '1911-01-01',
      end_precision: 'year',
      end_circa: false,
    },
    {
      name: '   ',
      number: '9',
      start_date: null,
      start_precision: 'year',
      start_circa: false,
      end_date: null,
      end_precision: 'year',
      end_circa: false,
    },
  ],
  ...overrides,
});

describe('stationForUpdate', () => {
  it('trims, and sends every name over time except an unfinished row', () => {
    const payload = stationForUpdate(filled());
    expect(payload).toMatchObject({ name: 'Central Station', number: '1', address: '12 Main Street', fate: 'museum' });
    expect(payload.names).toEqual([
      {
        name: 'Hose House No. 1',
        number: null,
        start_date: '1890-01-01',
        start_precision: 'year',
        start_circa: true,
        end_date: '1911-01-01',
        end_precision: 'year',
        end_circa: false,
      },
    ]);
  });

  it('sends a cleared field as null, and an emptied list of names as an empty list', () => {
    const payload = stationForUpdate(
      filled({ number: '', address: '  ', current_use: '', description: '', research_notes: '', names: [] })
    );
    expect(payload).toMatchObject({
      number: null,
      address: null,
      current_use: null,
      description: null,
      research_notes: null,
      source_id: null,
      opened_date: null,
      closed_date: null,
      names: [],
    });
  });
});

describe('stationFormFrom', () => {
  it('fills the form from the server, a missing value as an empty box', () => {
    const form = stationFormFrom({
      id: 's1',
      view: 'full',
      name: 'Central Station',
      number: null,
      address: '12 Main Street',
      opened_date: '1911-01-01',
      opened_precision: 'year',
      opened_circa: false,
      closed_date: null,
      closed_precision: 'year',
      closed_circa: false,
      fate: 'in_use',
      current_use: null,
      description: null,
      source_id: null,
      research_notes: 'Deed in the county office',
      names: [
        {
          id: 'n1',
          name: 'Hose House No. 1',
          number: '1',
          start_date: null,
          start_precision: 'year',
          start_circa: false,
          end_date: '1911-01-01',
          end_precision: 'year',
          end_circa: false,
        },
      ],
    } as unknown as StationFullView);
    expect(form).toMatchObject({
      name: 'Central Station',
      number: '',
      address: '12 Main Street',
      opened_date: '1911-01-01',
      fate: 'in_use',
      research_notes: 'Deed in the county office',
      source_id: '',
    });
    expect(form.names).toEqual([
      {
        name: 'Hose House No. 1',
        number: '1',
        start_date: null,
        start_precision: 'year',
        start_circa: false,
        end_date: '1911-01-01',
        end_precision: 'year',
        end_circa: false,
      },
    ]);
  });
});
