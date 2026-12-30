import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockToastError } = vi.hoisted(() => ({ mockToastError: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { error: mockToastError } }));

import { downloadCsv } from './csv';
import { downloadICSFile } from './eventHelpers';
import { saveFile } from './fileDownload';
import { saveBlob } from './saveBlob';
import { STATION_DEVICE_KEY } from './stationDevice';
import { keepFileOffStation, NO_FILES_AT_STATIONS } from './stationFiles';

const WAYS_TO_SAVE: [string, () => void][] = [
  ['downloadCsv', () => downloadCsv('a,b', 'a.csv')],
  ['saveBlob', () => saveBlob(new Blob(['a']), 'a.txt')],
  ['saveFile', () => saveFile({ blob: new Blob(['a']), filename: 'a.txt' })],
  [
    'downloadICSFile',
    () =>
      downloadICSFile({
        id: 'e1',
        title: 'Drill',
        start_datetime: '2030-01-01T18:00:00Z',
        end_datetime: '2030-01-01T20:00:00Z',
      }),
  ],
];

describe('saving a file at a shared station', () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

  beforeEach(() => {
    click.mockClear();
    mockToastError.mockReset();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined }));
  });

  afterEach(() => localStorage.removeItem(STATION_DEVICE_KEY));

  it.each(WAYS_TO_SAVE)('%s makes no file and says why', (_name, save) => {
    localStorage.setItem(STATION_DEVICE_KEY, '1');

    save();

    expect(click).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(NO_FILES_AT_STATIONS);
  });

  it.each(WAYS_TO_SAVE)('%s saves on any other browser', (_name, save) => {
    save();

    expect(click).toHaveBeenCalledTimes(1);
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('stops a link to a file at a station, and only there', () => {
    const preventDefault = vi.fn();
    keepFileOffStation({ preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();

    localStorage.setItem(STATION_DEVICE_KEY, '1');
    keepFileOffStation({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(mockToastError).toHaveBeenCalledWith(NO_FILES_AT_STATIONS);
  });
});
