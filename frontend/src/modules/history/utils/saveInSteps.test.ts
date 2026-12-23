import { describe, expect, it, vi } from 'vitest';
import { saveInSteps } from './saveInSteps';

const done = () => Promise.resolve();
const refused = () => Promise.reject(new Error('That person was removed'));

describe('saveInSteps', () => {
  it('runs every step in order', async () => {
    const ran: string[] = [];
    await saveInSteps(
      ['the details', 'the people'].map((what) => ({
        what,
        run: () => {
          ran.push(what);
          return done();
        },
      })),
      'Could not save'
    );
    expect(ran).toEqual(['the details', 'the people']);
  });

  it('says what was stored and what was not when a later step fails', async () => {
    const last = vi.fn(done);
    await expect(
      saveInSteps(
        [
          { what: 'the details', run: done },
          { what: 'the people', run: refused },
          { what: 'the stations', run: last },
        ],
        'Could not save'
      )
    ).rejects.toThrow('Saved the details, but not the people and the stations: That person was removed');
    expect(last).not.toHaveBeenCalled();
  });

  it('gives the plain reason when nothing was stored', async () => {
    await expect(saveInSteps([{ what: 'the details', run: refused }], 'Could not save')).rejects.toThrow(
      /^That person was removed$/
    );
  });
});
