import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { test, type Locator } from '@playwright/test';

import {
  SCALE,
  VIDEO_ROOT,
  centre,
  decoyOrigin,
  holdStill,
  prepare,
  recordShots,
  settle,
  tap,
} from '../../lib/recorder';
import { RECORDING, department } from '../../lib/replay';

/**
 * Training Pipelines, Officer's Guide, Chapter 9: one driver candidate from
 * the classroom to the driver's seat, on a landscape tablet.
 *
 * Classes, the schedule, shift reports and the program all read each other's
 * work here, so the answers are recorded from a real backend over the invented
 * department in demo/seed_trainee.py and replayed; that file says how to record
 * them again. Every credit on screen is one the application gave: nothing on
 * Jamie's page is set up for the picture.
 *
 * The story takes six weeks, so each scene names its own moment. The browser's
 * clock is set to it in both modes; while recording, the seeder also does what
 * happens off camera and moves the backend's clock to match.
 */

const ID = '09-pipelines-officer-06-journey';
const TRAINEE = 'jortiz';
const TRAINING_OFFICER = 'awhitfield';
const CAPTAIN = 'rcastillo';

const LAST_CLASS = '2026-10-24T13:10';
const EXAM = '2026-10-28T19:00';
const SIGN_UP = '2026-11-02T19:00';
const SHIFT_OVER = '2026-11-07T19:10';
const ROAD_TEST = '2026-12-05T10:00';

/** The right answers to the exam in demo/seed_trainee.py, in the order asked. */
const ANSWERS = [
  'Post a spotter where you can see them',
  'Stop until you can see them again',
  'Its rated capacity',
  'More friction loss',
  'Never',
];

/** The instant of a New York wall-clock time; standard time begins November 1. */
const instant = (wall: string) => new Date(`${wall}:00${wall < '2026-11-01' ? '-04:00' : '-05:00'}`);

test.use({
  viewport: { width: 1180, height: 820 },
  deviceScaleFactor: SCALE,
  timezoneId: 'America/New_York',
  locale: 'en-US',
  colorScheme: 'light',
  serviceWorkers: 'block',
});

test('training pipelines: a trainee’s journey', async ({ page }) => {
  test.setTimeout(900_000);
  const dry = process.env.VIDEO_DRY_RUN === '1';
  await prepare(page);
  await decoyOrigin(page);
  const { signInAs, done } = await department(page, ID, null);

  /** Move the story to `wall`, after the seeder's `scene` if there is one, as `username`. */
  const cut = async (wall: string, username: string, scene?: string) => {
    if (scene) {
      // Replayed answers are told apart by how many writes the page has made,
      // and the seeder's are not the page's. Without this one, Jamie's page a
      // month later answers for the evening of the first shift too.
      await page.evaluate(() => fetch('/api/v1/video-scene', { method: 'POST' }));
    }
    if (RECORDING) {
      execFileSync(
        process.env.VIDEO_BACKEND_PYTHON ?? 'python3',
        [join(VIDEO_ROOT, 'demo/seed_trainee.py'), ...(scene ? ['--scene', scene] : []), '--at', wall],
        { stdio: 'inherit' }
      );
    }
    await page.clock.setFixedTime(instant(wall));
    await signInAs(username);
  };
  const open = async (path: string) => {
    await page.goto(path);
    await settle(page);
    const fold = page.getByRole('button', { name: 'Collapse navigation' });
    if (await fold.isVisible()) {
      await fold.click();
      await page.mouse.move(0, 0);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.waitForTimeout(500);
    }
  };
  const beat = (seconds: number) => page.waitForTimeout(dry ? 50 : seconds * 1000);
  const type = async (field: Locator, text: string) => {
    await field.click();
    await field.fill('');
    await field.pressSequentially(text, { delay: dry ? 0 : 35 });
  };

  /** Jamie's own page for the program, off camera. */
  const program = async () => {
    await open('/training/my-training');
    await page.getByText('View full progress').first().click();
    await phase('Phase 1').waitFor();
    await settle(page);
  };
  const phase = (name: string) => page.getByRole('heading', { name: new RegExp(`^${name}`) });

  /** Avery's view of Jamie's progress, off camera. */
  const progress = page.getByRole('dialog', { name: /^Progress —/ });
  const enrollments = async () => {
    await open('/training/programs');
    await page.getByText('Driver/Operator Program', { exact: true }).click();
    await page
      .getByRole('tab', { name: /Enrollments/ })
      .or(page.getByRole('button', { name: /^Enrollments/ }))
      .first()
      .click();
    await page.getByRole('button', { name: 'Manage progress for Jamie Ortiz' }).waitFor();
    await settle(page);
  };
  const requirement = (name: string) => progress.locator('div.bg-theme-surface-secondary').filter({ hasText: name });

  const shiftDetails = page.getByRole('dialog', { name: 'Shift Details' });
  const saturday = async (day: string) => {
    await open(`/scheduling?date=${day}`);
    await page.getByRole('gridcell', { name: /Saturday/ }).click();
    await centre(page, page.getByRole('button', { name: 'Shift details' }));
    await settle(page);
  };
  const report = page.getByText('Jamie Ortiz — Sat, Nov 7, 2026');

  await cut(LAST_CLASS, TRAINEE);
  await program();

  await recordShots(page, ID, async (shot) => {
    await shot('open', async () => undefined);
    await shot('classes', () => centre(page, phase('Phase 1')));
    await shot(
      'ahead',
      () => centre(page, page.getByText('Emergency Responses', { exact: true })),
      async () => {
        await cut(LAST_CLASS, TRAINING_OFFICER);
        await open('/events');
        await page.getByRole('button', { name: 'Past', exact: true }).click();
        await page.getByText('Driver/Operator Class 4: Hydraulics').first().click();
        await page
          .getByRole('button', { name: /finalize attendance/i })
          .first()
          .waitFor();
        await settle(page);
      }
    );

    await shot('finalize', async () => {
      await beat(5);
      await tap(page, page.getByRole('button', { name: /finalize attendance/i }).first());
      await page.getByRole('button', { name: 'Finalize and close' }).waitFor();
    });
    await shot(
      'credited',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Finalize and close' }));
        await page.getByText(/training records completed/).waitFor();
        await settle(page);
      },
      async () => {
        await cut(EXAM, TRAINING_OFFICER);
        await open('/training/admin?page=evaluations&tab=knowledge-tests');
        await page.getByText('Counts toward: Written Exam').waitFor();
        await settle(page);
      }
    );

    const settings = page.getByRole('dialog');
    await shot(
      'link',
      async () => {
        await beat(2);
        await tap(page, page.getByRole('button', { name: 'Settings', exact: true }));
        const link = settings.getByRole('checkbox', { name: /^Written Exam/ });
        await link.waitFor();
        await beat(1);
        await centre(page, link);
      },
      async () => {
        await cut(EXAM, TRAINEE);
        await open('/training/knowledge-tests');
        await page.getByRole('button', { name: 'Start' }).waitFor();
      }
    );
    const submit = page.getByRole('button', { name: 'Submit answers' });
    await shot('start', async () => {
      await beat(2.2);
      await tap(page, page.getByRole('button', { name: 'Start', exact: true }));
      const rules = page.getByRole('dialog', { name: /^Before you start/ });
      await rules.waitFor();
      await beat(1.5);
      await tap(page, rules.getByRole('checkbox', { name: /one sitting/ }));
      await tap(page, rules.getByRole('button', { name: 'Start the test' }));
      await submit.waitFor();
      await settle(page);
    });
    await shot('answers', async () => {
      for (const answer of ANSWERS) {
        const choice = page.getByRole('radio', { name: answer });
        await centre(page, choice);
        // Each answer is a write, and a replay counts writes.
        const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/answers'));
        await tap(page, choice);
        await saved;
      }
    });
    await shot(
      'graded',
      async () => {
        await tap(page, submit);
        await tap(page, page.getByRole('button', { name: 'Submit', exact: true }));
        await page.getByText('100%').first().waitFor();
      },
      async () => {
        await program();
        await centre(page, page.getByText('Written Exam', { exact: true }));
      }
    );
    await shot(
      'moved',
      async () => {
        await beat(5);
        await centre(page, phase('Phase 2'));
      },
      async () => {
        await cut(SIGN_UP, CAPTAIN);
        await saturday('2026-11-07');
      }
    );

    await shot('seat', async () => {
      await beat(2.5);
      await tap(page, page.getByRole('button', { name: 'Shift details' }));
      const box = shiftDetails.getByRole('checkbox', {
        name: 'Driver/Operator training seat',
      });
      await box.waitFor();
      await settle(page);
      await centre(page, box);
      await beat(3);
      await tap(page, box);
      await shiftDetails.getByLabel('The trainee uses').waitFor();
    });
    await shot(
      'giveup',
      async () => {
        const used = shiftDetails.getByLabel('The trainee uses');
        await beat(3);
        await used.focus();
        await used.selectOption({ label: 'Firefighter' });
        await beat(3);
        await tap(page, shiftDetails.getByRole('button', { name: 'Add the training seat' }));
        await shiftDetails.getByText('Driver/Operator trainer: Casey Morgan').waitFor();
      },
      () => saturday('2026-11-07')
    );
    await shot(
      'board',
      async () => undefined,
      async () => {
        await cut(SIGN_UP, TRAINEE);
        await saturday('2026-11-07');
      }
    );
    await shot(
      'signup',
      async () => {
        await beat(5);
        await tap(
          page,
          page.getByRole('button', {
            name: 'Take the Driving Candidate seat on this shift',
          })
        );
        await page.getByText('Seat claimed.').waitFor();
      },
      async () => {
        await cut(SIGN_UP, CAPTAIN);
        await saturday('2026-11-07');
      }
    );
    await shot(
      'aboard',
      async () => undefined,
      async () => {
        await cut(SHIFT_OVER, CAPTAIN, 'first-shift');
        await saturday('2026-11-07');
        await page.getByRole('button', { name: 'Shift details' }).click();
        await shiftDetails.getByRole('button', { name: 'Close out shift' }).first().waitFor();
        await settle(page);
      }
    );

    const next = shiftDetails.getByRole('button', {
      name: 'Next',
      exact: true,
    });
    const steps = shiftDetails.getByRole('navigation', {
      name: 'Close-out progress',
    });
    // Clear of the dialog's sticky header, so the step's question can be read.
    const topOfStep = async () => {
      await steps.evaluate((el) => {
        el.style.scrollMarginTop = '120px';
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      await holdStill(steps);
    };
    await shot('hours', async () => {
      await beat(0.3);
      await tap(page, shiftDetails.getByRole('button', { name: 'Close out shift' }).first());
      await shiftDetails.getByLabel('Hours for Jamie Ortiz').waitFor();
      await topOfStep();
      await beat(1);
      await tap(page, next);
      await shiftDetails.getByLabel('EMS calls').waitFor();
    });
    await shot('calls', async () => {
      await topOfStep();
      await type(shiftDetails.getByLabel('EMS calls'), '2');
      await type(shiftDetails.getByLabel('Alarm / Good Intent calls'), '1');
    });
    await shot(
      'closed',
      async () => {
        await tap(page, next);
        await shiftDetails.getByLabel('Calls credited to Jamie Ortiz').waitFor();
        await topOfStep();
        await beat(2);
        await tap(page, shiftDetails.getByRole('button', { name: 'Close out shift' }).last());
        await shiftDetails.getByText(/Shift finalized on/).waitFor();
      },
      async () => {
        await open('/scheduling?tab=shift-reports&view=drafts');
        await report.waitFor();
      }
    );

    await shot('draft', async () => {
      await beat(0.5);
      await tap(page, report);
      await tap(page, page.getByRole('button', { name: 'Complete Draft' }));
      const narrative = page.getByPlaceholder('Summary of trainee performance during this shift...');
      await centre(page, narrative);
      await tap(page, page.getByRole('button', { name: '4 stars' }));
      await type(narrative, 'Good radio work, and spotted every backing move.');
    });
    await shot(
      'submit',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Submit Report' }));
        await page.getByText('No draft reports').waitFor();
      },
      async () => {
        await cut(SHIFT_OVER, TRAINING_OFFICER);
        await open('/scheduling?tab=shift-reports&view=pending-review');
        await report.waitFor();
      }
    );
    await shot(
      'approve',
      async () => {
        await beat(1);
        await tap(page, report);
        await tap(page, page.getByRole('button', { name: 'Review Report' }));
        const review = page.getByRole('dialog', { name: 'Review Report' });
        await review.waitFor();
        await beat(2);
        await tap(page, review.getByRole('button', { name: 'Approve' }));
        await page.getByText('No reports pending review').waitFor();
      },
      async () => {
        await cut(SHIFT_OVER, TRAINEE);
        await program();
        await centre(page, page.getByText('Training Shifts Completed', { exact: true }));
      }
    );

    await shot(
      'counted',
      async () => {
        await page.getByText('1 / 4 shifts').waitFor();
        await page.getByText('3 / 10 calls').waitFor();
      },
      async () => {
        await cut(ROAD_TEST, TRAINEE, 'saturdays');
        await program();
        await centre(page, page.getByText('Training Shifts Completed', { exact: true }));
      }
    );
    await shot(
      'saturdays',
      async () => {
        await page.getByText('4 / 4 shifts').waitFor();
        await page.getByText('11 / 10 calls').waitFor();
      },
      async () => {
        await cut(ROAD_TEST, TRAINING_OFFICER);
        await enrollments();
        await page.getByRole('button', { name: 'Manage progress for Jamie Ortiz' }).click();
        await progress.getByText('Training Shifts Completed').waitFor();
        await centre(page, progress.getByText('Manual advancement'));
      }
    );

    await shot('gate', async () => {
      await beat(8);
      await tap(page, progress.getByRole('button', { name: 'Advance to next phase' }));
      await progress.getByText('Current phase: Final Sign-Off').waitFor();
    });
    await shot(
      'road',
      async () => {
        const road = requirement('Road Test');
        await centre(page, road);
        await beat(1.5);
        await tap(page, road.getByRole('button', { name: 'Mark complete' }));
        await progress.getByText('5/5 requirements · 100% overall').waitFor();
      },
      async () => {
        await cut(ROAD_TEST, TRAINEE);
        await saturday('2026-12-12');
        await centre(
          page,
          page.getByRole('button', {
            name: 'Take the Driver/Operator seat on this shift',
          })
        );
      }
    );
    await shot(
      'drive',
      async () => {
        await beat(6.8);
        await tap(
          page,
          page.getByRole('button', {
            name: 'Take the Driver/Operator seat on this shift',
          })
        );
        await page.getByText('Seat claimed.').waitFor();
        // The moment the whole story leads to; hold on it.
        await beat(2.5);
      },
      program
    );
    await shot('outro', async () => undefined);
  });
  done();
});
