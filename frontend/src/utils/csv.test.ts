/**
 * The cases that a split(',') parser gets wrong, and which of them a supply
 * catalog actually contains.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { parseCsv, parseCsvRecords, csvValue, escapeCsvCell, normalizeHeader, buildCsv, downloadCsv } from './csv';

const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../e2e/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('parseCsv', () => {
  it('splits plain rows and columns', () => {
    expect(parseCsv('a,b\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('keeps a quoted comma inside its own field', () => {
    // The case that motivated this: splitting on the comma shifts every
    // column after it, so the quantity gets read out of the unit column.
    expect(parseCsv('name,qty\n"Gauze Pads, 4x4 Sterile",4')).toEqual([
      ['name', 'qty'],
      ['Gauze Pads, 4x4 Sterile', '4'],
    ]);
  });

  it('unescapes a doubled quote', () => {
    expect(parseCsv('size\n"2"" hose"')).toEqual([['size'], ['2" hose']]);
  });

  it('keeps a newline inside a quoted field', () => {
    expect(parseCsv('notes\n"line one\nline two"')).toEqual([['notes'], ['line one\nline two']]);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('reads the last row when the file has no trailing newline', () => {
    expect(parseCsv('a\n1')).toEqual([['a'], ['1']]);
  });

  it('drops blank lines rather than emitting empty rows', () => {
    expect(parseCsv('a\n\n1\n\n')).toEqual([['a'], ['1']]);
  });

  it('trims an unquoted field but not a quoted one', () => {
    expect(parseCsv('a,b\n  padded  ,"  kept  "')).toEqual([
      ['a', 'b'],
      ['padded', '  kept  '],
    ]);
  });

  it('preserves empty fields in the middle of a row', () => {
    expect(parseCsv('a,b,c\n1,,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '', '3'],
    ]);
  });

  it('returns nothing for empty input', () => {
    expect(parseCsv('')).toEqual([]);
  });

  it('treats a quote mid-field as literal text', () => {
    // Not valid RFC 4180, but real files contain it and dropping the row
    // would be worse than reading it as written.
    expect(parseCsv('a\n2" hose')).toEqual([['a'], ['2" hose']]);
  });
});

describe('parseCsvRecords', () => {
  it('keys rows by normalized header', () => {
    const { rows } = parseCsvRecords('Item Name,Check Type\nGauze,quantity');
    expect(rows[0]).toEqual({ 'item name': 'Gauze', 'check type': 'quantity' });
  });

  it('reports the headers it found', () => {
    const { headers } = parseCsvRecords('Item_Name,QTY\nGauze,4');
    expect(headers).toEqual(['item name', 'qty']);
  });

  it('fills missing trailing columns with empty strings', () => {
    const { rows } = parseCsvRecords('a,b,c\n1,2');
    expect(rows[0]).toEqual({ a: '1', b: '2', c: '' });
  });

  it('returns nothing for a file with no header row', () => {
    expect(parseCsvRecords('')).toEqual({ headers: [], rows: [], surplusRow: null });
  });

  it('names the first data row with values past the last column', () => {
    expect(parseCsvRecords('a,b\n1,2\n1,2,3').surplusRow).toBe(2);
    expect(parseCsvRecords('a,b\n1,2,,').surplusRow).toBeNull();
  });
});

describe('normalizeHeader', () => {
  it('collapses spelling variants onto one key', () => {
    expect(normalizeHeader('Item_Type')).toBe(normalizeHeader('ITEM TYPE'));
    expect(normalizeHeader('  Serial-Number ')).toBe('serial number');
  });
});

describe('csvValue', () => {
  const record = { 'item name': 'Gauze', qty: '' };

  it('reads the first alias that is present', () => {
    expect(csvValue(record, 'Name', 'Item Name')).toBe('Gauze');
  });

  it('skips an alias whose value is empty', () => {
    expect(csvValue({ ...record, quantity: '4' }, 'qty', 'quantity')).toBe('4');
  });

  it('returns an empty string when no alias matches', () => {
    expect(csvValue(record, 'nothing')).toBe('');
  });
});

describe('escapeCsvCell', () => {
  it('escapes quotes and commas for CSV syntax', () => {
    expect(escapeCsvCell('Smith, "Jane"')).toBe('"Smith, ""Jane"""');
  });

  it.each(['=1+1', '+cmd', '-2+3', '@SUM(A1:A2)', '  =1+1', '\t@SUM(A1:A2)'])(
    'neutralizes formula-like value %j',
    (value) => {
      expect(escapeCsvCell(value)).toBe(`'${value}`);
    }
  );

  it('does not alter ordinary text containing formula markers', () => {
    expect(escapeCsvCell('Jane = Treasurer')).toBe('Jane = Treasurer');
  });
});

describe('escapeCsvCell — leading control characters', () => {
  // A tab or CR leads the trigger list because some importers strip it and act
  // on what follows; skipping whitespace before testing would let these past.
  it.each(['\tformula', '\rformula'])('should neutralize a leading control character: %j', (value) => {
    expect(escapeCsvCell(value)).toBe(value.startsWith('\r') ? `"'${value}"` : `'${value}`);
  });

  it('should neutralize a formula hidden behind a leading space', () => {
    expect(escapeCsvCell('  =cmd')).toBe("'  =cmd");
  });
});

describe('escapeCsvCell — blank cells', () => {
  it('should not prefix an apostrophe onto an empty or whitespace-only cell', () => {
    expect(escapeCsvCell('')).toBe('');
    expect(escapeCsvCell('   ')).toBe('   ');
  });
});

describe('buildCsv', () => {
  it('should join cells and rows with RFC 4180 CRLF endings', () => {
    expect(
      buildCsv([
        ['Title', 'Going'],
        ['CPR Training', 30],
      ])
    ).toBe('Title,Going\r\nCPR Training,30');
  });

  it('should neutralize every cell it writes, not only the first', () => {
    expect(buildCsv([['ok', '=EVIL()']])).toBe("ok,'=EVIL()");
  });

  it('should render null and undefined as empty cells', () => {
    expect(buildCsv([[null, undefined, false]])).toBe(',,false');
  });
});

describe('downloadCsv', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('should hand the browser a named text/csv blob and clean up after itself', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:fake');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadCsv('a,b', 'events.csv');

    expect(click).toHaveBeenCalled();
    expect((createObjectURL.mock.calls[0]?.[0] as Blob).type).toBe('text/csv;charset=utf-8');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake');
    // The anchor must not be left behind in the document.
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('marks the file as UTF-8 so Excel reads accented names', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:fake');
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadCsv('Name\r\nJosé', 'members.csv');

    // Read as bytes: Blob.text() strips the mark.
    const bytes = new Uint8Array(await (createObjectURL.mock.calls[0]?.[0] as Blob).arrayBuffer());
    expect(Array.from(bytes.slice(0, 4))).toEqual([0xef, 0xbb, 0xbf, 'N'.charCodeAt(0)]);
  });

  it('is the only place a CSV file is built, so none goes out unmarked', () => {
    const builders = Object.entries(sources)
      .filter(([, text]) => /new Blob\([^;]*text\/csv/.test(text))
      .map(([file]) => file);
    expect(builders).toEqual(['./csv.ts']);
  });
});
