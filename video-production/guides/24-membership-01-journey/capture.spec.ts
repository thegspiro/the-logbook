import { expect, test, type FrameLocator, type Locator } from '@playwright/test';

import {
  CHIEF,
  COORDINATOR,
  MEMBER,
  SECRETARY,
  beat,
  guestPhone,
  handset,
  inbox,
  meanwhile,
  open,
  ring,
  type,
} from '../../lib/membership';
import { SCALE, centre, choose, decoyOrigin, decoyQr, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { department } from '../../lib/replay';

/**
 * Membership Coordinator Guide, Episode 1 — "From Application to Voted In".
 *
 * One applicant, Maya Brooks, from the public form to the membership vote and
 * her own member record. Every screen answers from a recording of the real
 * application over the invented Oakville department, so each move here is one
 * the application made: see demo/seed_membership.py for what happens between
 * the shots, and for recording it again.
 *
 * Most of it is Nora Whitfield, with the Membership Coordinator position
 * exactly as a new department gets it. The Chief signs, the secretary shows the
 * guest code and runs the ballot, and one member votes, because the coordinator
 * can do none of those.
 */

const ID = '24-membership-01-journey';
const PIPELINE = '/prospective-members';
const NAME = 'Maya Brooks';
const MEETING = 'New Member Outreach';
const EMAIL = 'maya.brooks@example.org';

const STATEMENT =
  'Maya has met the members, passed her background check and interviewed well. ' +
  'She lives five minutes from Station 1 and can make Tuesday drills. The interview panel recommends her.';

/** A one-page stand-in for a scan; the video never opens it. */
const scan = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  ),
});

test.use({
  viewport: { width: 1180, height: 820 },
  deviceScaleFactor: SCALE,
  timezoneId: 'America/New_York',
  locale: 'en-US',
  colorScheme: 'light',
  serviceWorkers: 'block',
});

test('capture 24-membership-01-journey', async ({ page }) => {
  test.setTimeout(900_000);
  await prepare(page);
  await decoyOrigin(page);
  const answers = await department(page, ID, COORDINATOR);

  const main = page.getByRole('main');
  const drawer = page.getByRole('dialog').filter({ hasText: NAME }).first();
  const button = (within: Locator, name: string) => within.getByRole('button', { name, exact: true });
  const card = main.getByText(NAME).first();
  const memberCode = main.getByTestId('member-qr-section');
  const guestCode = main.getByTestId('guest-qr-card');
  // Application, email, meeting, paperwork, interview: the fifth stage.
  const editStage = (index: number) => main.getByRole('button', { name: 'Edit stage' }).nth(index);
  const [editPaperwork, editInterview] = [editStage(3), editStage(4)];
  let phone: FrameLocator;

  const board = async () => {
    await open(page, PIPELINE);
    await main.getByText(MEETING).first().waitFor();
  };
  /** Pipeline Settings, stopped at one stage of Maya's pipeline. Off camera. */
  const pipelineSettings = async (stage: Locator) => {
    await open(page, `${PIPELINE}/settings`);
    await main.getByRole('button').filter({ hasText: 'New Member Pipeline' }).first().click();
    await main.getByText('Membership Vote').first().waitFor();
    await centre(page, stage);
    await settle(page);
  };
  /** The board with Maya's card open. Off camera. */
  const openCard = async () => {
    await board();
    await card.click();
    await drawer.getByText('Stage History').waitFor();
    await settle(page);
  };
  const advance = async () => {
    await tap(page, button(drawer, 'Advance'));
    await page.getByText('Applicant advanced to next stage').first().waitFor();
  };

  await board();
  await recordShots(page, ID, async (record) => {
    // A ring belongs to the shot that drew it.
    const shot: typeof record = (id, act, then) =>
      record(
        id,
        async () => {
          await ring(page, null);
          await act();
        },
        then
      );

    // ── The pipeline ──
    await shot(
      'hook',
      async () => undefined,
      async () => {
        await open(page, `${PIPELINE}/settings`);
        await main.getByRole('button').filter({ hasText: 'New Member Pipeline' }).first().click();
        await main.getByText('Membership Vote').first().waitFor();
        await settle(page);
      }
    );
    await shot(
      'path',
      async () => {
        await beat(page, 5);
        // The strip at the top names every stage too: `last` is the card.
        for (const stage of [MEETING, 'Interview', 'Membership Vote']) {
          await centre(page, main.getByText(stage, { exact: true }).last());
          await beat(page, 2);
        }
      },
      async () => {
        await answers.signInAs(null);
        await page.goto('/f/0ac5111eb00c');
        await settle(page);
      }
    );

    // ── The application ──
    await shot('form', async () => {
      await beat(page, 5);
      await type(page.getByLabel(/^First Name/), 'Maya');
      await type(page.getByLabel(/^Last Name/), 'Brooks');
      await type(page.getByLabel(/^Email Address/), EMAIL);
      await type(page.getByLabel(/^Phone Number/), '(703) 555-0186');
      await page.getByRole('radio', { name: 'No', exact: true }).check();
      await type(
        page.getByLabel(/^Why are you interested/),
        'I grew up two streets from the station, and I want to help my neighbors.'
      );
    });
    await shot(
      'submit',
      async () => {
        await tap(page, page.getByRole('button', { name: /^Submit/ }));
        await page
          .getByText(/thank you/i)
          .first()
          .waitFor();
      },
      async () => {
        await meanwhile(page, 'plain_status_link');
        await inbox(page, EMAIL);
      }
    );
    await shot(
      'email',
      async () => {
        const email = page.frameLocator('iframe');
        await beat(page, 6);
        await ring(page, email.getByText(MEETING).first());
        await beat(page, 3.5);
        await ring(page, email.getByRole('link').first());
      },
      async () => {
        await page.goto('/application-status/demo-status-link-1');
        await page.getByText(/Your next step/).waitFor();
        await settle(page);
      }
    );
    await shot(
      'status',
      async () => undefined,
      async () => {
        await answers.signInAs(COORDINATOR);
        await board();
      }
    );

    // ── New Member Outreach ──
    await shot('arrive', async () => {
      await centre(page, card);
      await ring(page, card);
    });
    await shot(
      'assign',
      async () => {
        await tap(page, card);
        await drawer.getByText('Stage History').waitFor();
        await beat(page, 3);
        const member = drawer.getByLabel('Member', { exact: true });
        await centre(page, member);
        await choose(page, member, { label: 'Marcus Webb' });
        await choose(page, drawer.getByLabel('As', { exact: true }), 'interviewer');
        await tap(page, button(drawer, 'Assign'));
        await drawer.getByRole('button', { name: 'Remove Marcus Webb as interviewer' }).waitFor();
      },
      async () => {
        await meanwhile(page, 'meeting_night');
        await answers.signInAs(SECRETARY);
        await open(page, '/events');
        await main.getByRole('heading', { name: MEETING }).first().click();
        await page.waitForURL(/\/events\/[\w-]+$/);
        await open(page, `${new URL(page.url()).pathname}/qr-code`);
        await decoyQr(memberCode.locator('.qr-container'));
        await decoyQr(guestCode.locator('.qr-container'));
        await settle(page);
      }
    );
    await shot(
      'guestCode',
      async () => {
        await centre(page, memberCode.locator('.qr-container'));
        await beat(page, 5);
        await centre(page, guestCode.locator('.qr-container'));
        await beat(page, 1);
        await ring(page, guestCode.locator('.qr-container'));
      },
      async () => {
        await answers.signInAs(null);
        const door = await guestPhone(page, '/event-guest/guest-guest-guest-guest-guest-guest-guest-1', {
          title: MEETING,
          where: 'Station 1, Training Room',
        });
        phone = door.phone;
        await decoyQr(door.code);
        await phone.getByLabel(/^Email/).waitFor();
        await settle(page);
      }
    );
    await shot(
      'scan',
      async () => {
        await beat(page, 2);
        const email = phone.getByLabel(/^Email/);
        await tap(page, email);
        await type(email, EMAIL);
        await email.press('Enter');
        await phone.getByRole('heading', { name: 'Is this you, Maya B.?' }).waitFor();
        await beat(page, 2);
        await tap(page, phone.getByRole('button', { name: 'Yes, check me in' }));
        await phone.getByRole('heading', { name: "You're signed in, Maya B.!" }).waitFor();
      },
      async () => {
        await meanwhile(page, 'morning_after');
        await answers.signInAs(COORDINATOR);
        await openCard();
      }
    );
    await shot(
      'refused',
      async () => {
        await beat(page, 3);
        await tap(page, button(drawer, 'Advance'));
        await page
          .getByText(/attendance has not been finalized/)
          .first()
          .waitFor();
      },
      async () => {
        await meanwhile(page, 'meeting_finalized');
        await board();
      }
    );
    await shot(
      'finalized',
      async () => {
        await card.evaluate((el) =>
          el.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
            inline: 'center',
          })
        );
        await page.waitForTimeout(800);
        await ring(page, card);
      },
      async () => {
        await meanwhile(page, 'paperwork_due');
        await pipelineSettings(editPaperwork);
      }
    );

    // ── Paperwork ──
    const pick = async (from: Locator, file: string) => {
      const chooser = page.waitForEvent('filechooser');
      await tap(page, from);
      await (await chooser).setFiles(scan(file));
    };
    await shot(
      'paperworkSetting',
      async () => {
        await beat(page, 1);
        await tap(page, editPaperwork);
        const photo = page.getByLabel('Applicant can upload document type 1');
        await expect(photo).toBeChecked();
        await expect(page.getByLabel('Applicant can upload document type 2')).not.toBeChecked();
        await centre(page, photo);
        await beat(page, 6);
        await ring(page, page.locator('label').filter({ has: photo }));
      },
      async () => {
        await answers.signInAs(null);
        phone = await handset(page, '/application-status/demo-status-link-1');
        await phone.getByText('Upload Your Documents').waitFor();
        await settle(page);
      }
    );
    await shot(
      'applicantUpload',
      async () => {
        await beat(page, 1.5);
        const upload = phone.getByRole('button', {
          name: 'Upload your Photo ID',
        });
        await centre(page, upload);
        await beat(page, 2);
        await pick(upload, 'maya-brooks-photo-id.pdf');
        await phone.getByText('Received', { exact: true }).waitFor();
        await ring(page, null);
      },
      async () => {
        await answers.signInAs(COORDINATOR);
        await openCard();
        await centre(page, drawer.getByText('This step needs each of these before it can advance:'));
      }
    );
    await shot('paperwork', async () => {
      await ring(page, drawer.getByText('From the applicant', { exact: false }).first());
      await beat(page, 5);
      await ring(page, null);
      await pick(
        drawer.getByRole('button', {
          name: 'Upload the Background Check document',
        }),
        'maya-brooks-background-check.pdf'
      );
      await drawer.getByRole('button', { name: 'Upload another Background Check document' }).waitFor();
    });
    await shot(
      'paperworkDone',
      async () => {
        await beat(page, 1);
        await advance();
      },
      async () => {
        await pipelineSettings(editInterview);
      }
    );

    // ── The interview ──
    await shot(
      'interviewSetting',
      async () => {
        await beat(page, 3);
        await tap(page, editInterview);
        const required = page.getByLabel('Required Number of Interviewers');
        await expect(required).toHaveValue('2');
        await centre(page, required);
        await beat(page, 1.5);
        await ring(page, required);
      },
      async () => {
        await meanwhile(page, 'first_interview');
        await openCard();
        await centre(page, drawer.getByText('Interview Requirement').first());
      }
    );

    await shot('interview', async () => {
      await beat(page, 4);
      await tap(page, button(drawer, 'Interview'));
      await page.waitForURL(/\/interview$/);
      await settle(page);
      await tap(page, button(main, 'New Interview'));
      const form = main.locator('form').first();
      await type(
        form.locator('textarea').first(),
        'Calm, curious and clear about the time this takes. Free on weekends.'
      );
      await choose(page, form.locator('select'), 'recommend');
    });
    await shot(
      'interviewDone',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Submit Interview' }));
        await main.getByText('Calm, curious', { exact: false }).first().waitFor();
        await beat(page, 1.5);
        await tap(page, main.getByRole('button', { name: 'Back to prospective members' }));
        await card.waitFor();
        await settle(page);
        await tap(page, card);
        await drawer.getByText('Stage History').waitFor();
        await settle(page);
        await advance();
      },
      async () => {
        await meanwhile(page, 'president_signs');
        await answers.signInAs(CHIEF);
        await open(page, '/dashboard');
      }
    );

    // ── Officer sign-off ──
    await shot('needsYou', async () => {
      const row = main.getByText(`${NAME} is waiting on your sign-off`);
      await beat(page, 5);
      await centre(page, row);
      await ring(page, row);
    });
    await shot(
      'sign',
      async () => {
        await tap(
          page,
          main
            .getByRole('button', { name: 'Review' })
            .or(main.getByRole('link', { name: 'Review' }))
            .first()
        );
        await main.getByText('President: signed').waitFor();
        await beat(page, 1.5);
        await tap(page, main.getByRole('button', { name: /^Sign as/ }));
        const dialog = page.getByRole('dialog');
        await type(dialog.getByLabel('Note'), 'Happy to have her.');
        await tap(page, button(dialog, 'Sign'));
        await page
          .getByText(/is complete for Maya Brooks/)
          .first()
          .waitFor();
        await main.getByText('Nothing is waiting on you').waitFor();
        await beat(page, 1.5);
      },
      async () => {
        await meanwhile(page, 'before_the_vote');
        await answers.signInAs(COORDINATOR);
        await openCard();
        await centre(page, drawer.getByText('Election Package', { exact: true }));
      }
    );

    // ── The membership vote ──
    await shot(
      'package',
      async () => {
        await beat(page, 5);
        await type(drawer.getByPlaceholder('Statement shown to voters on the ballot...'), STATEMENT);
        await tap(page, button(drawer, 'Mark Ready for Ballot'));
        await page.getByText('Election package marked as ready for ballot').first().waitFor();
      },
      async () => {
        await answers.signInAs(SECRETARY);
        await open(page, '/elections');
        await main.getByText('Membership Vote: New Applicants').first().click();
        await settle(page);
        await main
          .getByRole('tab', { name: /Ballot/ })
          .or(main.getByRole('link', { name: /Ballot/ }))
          .first()
          .click();
        await settle(page);
      }
    );
    await shot(
      'ballot',
      async () => {
        await beat(page, 2);
        await tap(page, main.getByRole('button', { name: /Pending Member Applications/ }));
        await main.getByText('ready to', { exact: false }).first().waitFor();
        await beat(page, 1);
        await tap(page, button(main, 'Add to Ballot'));
        await page.getByText(`Added "${NAME}" to ballot`).first().waitFor();
      },
      async () => {
        await meanwhile(page, 'voting_opens');
        await answers.signInAs(MEMBER);
        await open(page, '/elections');
        await main.getByText('Membership Vote: New Applicants').first().click();
        await settle(page);
      }
    );
    await shot(
      'vote',
      async () => {
        await beat(page, 4);
        await tap(page, main.getByText('Approve', { exact: true }).first());
        await tap(page, button(main, 'Cast Ballot'));
        await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Cast ballot' }));
      },
      async () => {
        await meanwhile(page, 'members_vote');
        await answers.signInAs(COORDINATOR);
        await openCard();
        await centre(page, drawer.getByText('Election Package', { exact: true }));
      }
    );
    await shot('elected', async () => {
      await beat(page, 3);
      await ring(page, drawer.getByText('This applicant was elected.', { exact: false }));
    });

    // ── Welcome aboard ──
    const convert = page.getByRole('dialog').filter({ hasText: 'Convert to Member' }).last();
    await shot('convert', async () => {
      await beat(page, 2);
      await tap(page, button(drawer, 'Convert'));
      await beat(page, 2.5);
      await tap(page, button(convert, 'Continue'));
      await beat(page, 3);
      await centre(page, convert.getByText('Email them a link to choose a password'));
      await beat(page, 2);
      await tap(page, button(convert, 'Convert to Member'));
      await convert.getByText('Conversion Complete').waitFor({ timeout: 30_000 });
    });
    await shot(
      'member',
      async () => undefined,
      async () => {
        await board();
        await main
          .getByRole('tab', { name: /Converted/ })
          .or(main.getByRole('button', { name: /Converted/ }))
          .first()
          .click();
        await main.getByText(NAME).first().waitFor();
        await settle(page);
      }
    );
    await shot('recap', async () => {
      await expect(main.getByText(NAME).first()).toBeVisible();
    });
  });
  answers.done();
});
