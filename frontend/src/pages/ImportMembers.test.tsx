import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import ImportMembers from './ImportMembers';

const mockCreateMember = vi.fn();
const mockGetRoles = vi.fn();
// Default: no ladder, so the server alone judges a rank. Kept by vi.clearAllMocks.
const mockGetRankLadder = vi.fn(() => Promise.resolve<unknown[]>([]));
const mockGetLocations = vi.fn(() => Promise.resolve<unknown[]>([]));
const mockGetTierNames = vi.fn(() => Promise.resolve<unknown[]>([]));
const mockGetUsers = vi.fn();
const mockGetWelcomeEmailAvailability = vi.fn();
// Default: numbering off, as in a fresh install. vi.clearAllMocks keeps this
// implementation, so every block starts from it (CLAUDE.md pitfall 28).
const mockPreviewMembershipId = vi.fn(() => Promise.resolve({ enabled: false, next_id: null as string | null }));

vi.mock('../services/api', () => ({
  userService: {
    createMember: (...args: unknown[]) => mockCreateMember(...args) as unknown,
    // The pre-check reads the with-roles list (W09); the mock keeps its name.
    getUsersWithRoles: (...args: unknown[]) => mockGetUsers(...args) as unknown,
    getWelcomeEmailAvailability: (...args: unknown[]) => mockGetWelcomeEmailAvailability(...args) as unknown,
  },
  roleService: {
    getRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
  },
  ranksService: { getRankLadder: () => mockGetRankLadder() },
  organizationService: {
    previewNextMembershipId: () => mockPreviewMembershipId(),
  },
  locationsService: { getLocations: () => mockGetLocations() },
  memberStatusService: { getTierNames: () => mockGetTierNames() },
}));

const mockToast = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: Object.assign((...args: unknown[]) => mockToast(...args) as unknown, {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  }),
}));

/**
 * Captures the CSV text handed to the Blob constructor by downloadTemplate, so
 * a test can feed the real template straight back into the uploader.
 */
const captureTemplate = async (): Promise<string> => {
  const user = userEvent.setup();
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = vi.fn(() => 'blob:mock');
  URL.revokeObjectURL = vi.fn();

  let captured = '';
  const originalBlob = globalThis.Blob;
  class CapturingBlob extends originalBlob {
    constructor(parts: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      // Less the byte order mark, which a reader of the file also skips.
      captured = parts
        .map(String)
        .join('')
        .replace(/^\uFEFF/, '');
    }
  }
  globalThis.Blob = CapturingBlob as unknown as typeof Blob;

  try {
    renderWithRouter(<ImportMembers />);
    await user.click(screen.getByText('Download CSV Template'));
    await waitFor(() => expect(captured).not.toBe(''));
  } finally {
    globalThis.Blob = originalBlob;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }

  return captured;
};

const uploadCsv = async (csv: string): Promise<void> => {
  const user = userEvent.setup();
  const file = new File([csv], 'members.csv', { type: 'text/csv' });
  await user.upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file);
};

const IMPORT_BUTTON = /^Import \d+ Members?$/;

/** Waits for pre-flight to finish, then starts the import. */
const clickImport = async (): Promise<void> => {
  await screen.findByText(IMPORT_BUTTON);
  await userEvent.setup().click(screen.getByText(IMPORT_BUTTON));
};

describe('ImportMembers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Member' }]);
    mockGetUsers.mockResolvedValue([]);
    mockCreateMember.mockResolvedValue({ id: 'u1' });
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  describe('welcome emails', () => {
    const welcomeToggle = () => screen.getByRole('checkbox', { name: /send welcome emails now/i });

    it('can be turned on when email can deliver them', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com');

      await waitFor(() => expect(welcomeToggle()).toBeEnabled());
    });

    it('are withdrawn, with the reason, when email cannot deliver them', async () => {
      // POST /users refuses a create that asks for a welcome email it cannot
      // send, so leaving the option on would fail every row.
      mockGetWelcomeEmailAvailability.mockReset();
      mockGetWelcomeEmailAvailability.mockResolvedValue({ available: false });
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com');

      await waitFor(() => expect(welcomeToggle()).toBeDisabled());
      expect(welcomeToggle()).not.toBeChecked();
      expect(screen.getByText(/email isn't set up for this department/i)).toBeInTheDocument();
    });
  });

  it('renders the page header and instructions', () => {
    renderWithRouter(<ImportMembers />);

    expect(screen.getByText('Import Members from CSV')).toBeInTheDocument();
    expect(screen.getByText('How to Import Members')).toBeInTheDocument();
    expect(screen.getByText('Download CSV Template')).toBeInTheDocument();
    // The importer rejects the template's example rows; the instructions used
    // to say it was imported like any other.
    expect(screen.getByText(/Delete the sample rows — any left in are rejected/)).toBeInTheDocument();
    expect(screen.queryByText(/imported like any other row/)).not.toBeInTheDocument();
  });

  // Regression: the template used to ship `membershipNumber` while the
  // validator demanded a `departmentId` column, so the downloaded file was
  // rejected on upload with "Missing required columns: departmentid".
  it('accepts every column of its own downloaded template', async () => {
    const template = await captureTemplate();
    expect(template).not.toBe('');

    await uploadCsv(template);

    await screen.findByText(IMPORT_BUTTON);
    expect(mockToastError).not.toHaveBeenCalledWith(expect.stringContaining('Missing required columns'));
    expect(mockToast).not.toHaveBeenCalledWith(expect.stringContaining('unrecognized column'), expect.anything());
  });

  it('uses the organization member-position display name in the template', async () => {
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Volunteer' }]);

    const template = await captureTemplate();

    expect(template).toContain(',Volunteer,');
  });

  it('rejects every one of the template example rows rather than importing them', async () => {
    const template = await captureTemplate();
    const examples = template.trim().split(/\r?\n/).length - 1;
    await uploadCsv(template);

    expect(
      await screen.findAllByText(/This is the template's example row, not a member — delete it from the file/)
    ).toHaveLength(examples);
    expect(examples).toBe(10);
    expect(screen.getByRole('button', { name: /Import 0 Members/ })).toBeDisabled();
  });

  it('includes every column the create-member API accepts', async () => {
    const template = await captureTemplate();
    // Split on either ending: the template is written with RFC 4180 CRLF, the
    // same as the error report, and this assertion is about the columns.
    const headers = (template.split(/\r?\n/)[0] ?? '').split(',');

    expect(headers).toEqual([
      'firstName',
      'lastName',
      'middleName',
      'membershipNumber',
      'username',
      'dateOfBirth',
      'street',
      'city',
      'state',
      'zipCode',
      'primaryPhone',
      'secondaryPhone',
      'email',
      'joinDate',
      'memberClass',
      'memberStatus',
      'rank',
      'role',
      'station',
      'platoon',
      'emergencyName1',
      'emergencyRelationship1',
      'emergencyPhone1',
      'emergencyEmail1',
      'emergencyName2',
      'emergencyRelationship2',
      'emergencyPhone2',
      'emergencyEmail2',
    ]);
  });

  it('rejects a file that is missing a genuinely required column', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName\nJohn,Doe');

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith('Missing required columns: email');
    });
  });

  it('validates a minimal file containing only the required columns', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com');

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 1 member ready to import.');
    });
  });

  it('warns about — but does not block on — absent optional columns', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        'Importing without 25 optional columns: middleName, membershipNumber, username, dateOfBirth and 21 more',
        { icon: '⚠️' }
      );
    });
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('does not warn about membershipNumber when departmentId supplies it', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,departmentId\nJohn,Doe,john@example.com,FF-001');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.not.stringContaining('membershipNumber'), { icon: '⚠️' });
    });
  });

  it('still accepts the legacy departmentId column as the membership number', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,departmentId\nJohn,Doe,john@example.com,FF-001');

    await waitFor(() => {
      expect(screen.getByText('FF-001')).toBeInTheDocument();
    });
  });

  it('keeps columns aligned when a quoted field contains a comma', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,street,email\nJohn,Doe,"123 Main St, Apt 4",john@example.com');

    await waitFor(() => {
      expect(screen.getByText('john@example.com')).toBeInTheDocument();
    });

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'john@example.com',
          address_street: '123 Main St, Apt 4',
        })
      );
    });
  });

  // Not John Doe: that name with that address is the template's own example
  // row, which the importer rejects rather than creating.
  it('derives the username from the email when the column is omitted', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nMary,Smith,mary.smith@example.com');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ username: 'mary_smith' }));
    });
  });

  it('names a username nobody could sign in with', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,username\nMary,Smith,mary@example.com,john@example.com');

    expect(
      await screen.findByText(
        'username "john@example.com" can only have letters, numbers, dots, hyphens and underscores'
      )
    ).toBeInTheDocument();
  });

  it('uses an explicit username column when present', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,username\nJohn,Doe,john@example.com,jdoe');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ username: 'jdoe' }));
    });
  });

  it('sends the membershipType column as the class and status pair', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,membershipType\nJohn,Doe,john@example.com,Probationary');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ member_class: 'operational', member_status: 'probationary' })
      );
    });
  });

  it('sends no membership fields for a blank membershipType, so the member imports as regular', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,membershipType\nJohn,Doe,john@example.com,');

    await clickImport();

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
    const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('member_class');
    expect(payload).not.toHaveProperty('member_status');
  });

  it('rejects a membershipType it cannot express instead of importing the member as regular', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,membershipType\nJohn,Doe,john@example.com,Senior');

    await waitFor(() => {
      expect(
        screen.getByText(/membershipType “Senior” is not one of probationary, regular, life or administrative/)
      ).toBeInTheDocument();
    });
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('resolves the role column to a role id', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-1', name: 'Member' },
      { id: 'role-2', name: 'Officer' },
    ]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,officer');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ role_ids: ['role-2'] }));
    });
  });

  it('reports an unknown role instead of silently dropping it', async () => {
    mockGetRoles.mockResolvedValue([{ id: 'role-1', name: 'Member' }]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,Chief');

    await clickImport();

    await waitFor(() => {
      expect(screen.getByText(/role “Chief” does not match any role configured under Roles/)).toBeInTheDocument();
    });
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('reports a partial emergency contact as a row error', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,emergencyName1,emergencyRelationship1,emergencyPhone1\n' +
        'John,Doe,john@example.com,Jane Doe,,'
    );

    await clickImport();

    await waitFor(() => {
      expect(
        screen.getByText(/Emergency contact 1 “Jane Doe” is missing emergencyRelationship1 and emergencyPhone1/)
      ).toBeInTheDocument();
    });
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('reports a contact with no name instead of importing the member without it', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,emergencyName1,emergencyRelationship1,emergencyPhone1,emergencyEmail2\n' +
        'John,Doe,john@example.com,,Spouse,555-0100,kin@example.com'
    );

    expect(await screen.findByText(/Emergency contact 1 is missing emergencyName1/)).toBeInTheDocument();
    expect(
      screen.getByText(/Emergency contact 2 is missing emergencyName2 and emergencyRelationship2 and emergencyPhone2/)
    ).toBeInTheDocument();
  });

  it('reads a two-digit year as the past when the date cannot be in the future', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,dateOfBirth,joinDate\nJohn,Doe,john@example.com,3/15/65,6/1/20');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ date_of_birth: '1965-03-15', hire_date: '2020-06-01' })
      );
    });
  });

  it('checks the same file again once it has been corrected in place', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com');
    await screen.findByText(IMPORT_BUTTON);

    // A browser fires a change event for the same path only when the input is empty.
    expect(screen.getByTestId<HTMLInputElement>('csv-file-input').value).toBe('');
    expect(screen.getByTestId<HTMLInputElement>('csv-file-input').files).toHaveLength(0);
  });

  it('accepts a file whose extension is in capitals', async () => {
    renderWithRouter(<ImportMembers />);
    const file = new File(['firstName,lastName,email\nJohn,Doe,john@example.com'], 'MEMBERS.CSV', {
      type: 'text/csv',
    });
    await userEvent.setup({ applyAccept: false }).upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), file);

    expect(await screen.findByText(IMPORT_BUTTON)).toBeInTheDocument();
  });

  it('matches headers exported with spaces, underscores or mixed case', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('First Name,LAST_NAME,E-Mail,Membership Number\nJohn,Doe,john@example.com,FF-001');

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 1 member ready to import.');
    });
    expect(mockToastError).not.toHaveBeenCalled();
    expect(screen.getByText('FF-001')).toBeInTheDocument();
  });

  // Regression: Excel rewrites the template's ISO dates into the workstation's
  // locale format on save, which the API's `date` fields reject with a 422.
  it('converts locale-formatted dates to the ISO form the API accepts', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,dateOfBirth,joinDate\nJohn,Doe,john@example.com,3/15/1985,1/5/2020');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ date_of_birth: '1985-03-15', hire_date: '2020-01-05' })
      );
    });
  });

  it('passes ISO dates through unchanged', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,dateOfBirth\nJohn,Doe,john@example.com,1985-03-15');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ date_of_birth: '1985-03-15' }));
    });
  });

  it('reports an unparseable date against its row instead of sending it', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,dateOfBirth\nJohn,Doe,john@example.com,March 15 1985');

    await clickImport();

    await waitFor(() => {
      expect(screen.getByText(/dateOfBirth “March 15 1985” is not a recognized date/)).toBeInTheDocument();
    });
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('ignores trailing blank lines when counting members', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com\n\n');

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 1 member ready to import.');
    });
  });

  // The shape a real roster failed on: a quoted address shifted every later
  // column by one, so the empty secondaryPhone landed in email and the row was
  // rejected as "missing required fields" while the email sat one cell over.
  it('imports a row whose quoted address precedes an empty optional column', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,street,city,state,zipCode,primaryPhone,secondaryPhone,email,joinDate\n' +
        'David,Conner,"699 Great Falls Street, Apt 21",Falls Church,VA,22040,(555) 272-7510,,' +
        'david.conner@example.com,11/11/2012'
    );

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'david.conner@example.com',
          address_street: '699 Great Falls Street, Apt 21',
          address_city: 'Falls Church',
          address_zip: '22040',
          phone: '(555) 272-7510',
          hire_date: '2012-11-11',
        })
      );
    });
    expect(mockCreateMember.mock.calls[0]?.[0]).not.toHaveProperty('mobile');
  });

  // A roster exported from another system carries a status column, and the
  // import silently created every one of those members Active.
  it('says so when a status column will be ignored', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,status\nJohn,Doe,john@example.com,probationary');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('The status column is ignored'), { icon: '⚠️' });
    });
  });

  // A probationary membership makes the account Probationary
  // (account_status_for_membership), so "every member is created Active" was
  // untrue for exactly the rows a status column is most likely to carry.
  it('does not claim every member is created Active', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,status\nJohn,Doe,john@example.com,probationary');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        'The status column is ignored. Members are created Active, or Probationary when their membership status is probationary. Change a status on the member record after importing.',
        { icon: '⚠️' }
      );
    });
  });

  it('names columns it does not recognize instead of dropping them silently', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,certifications,notes\nJohn,Doe,john@example.com,EMT-B,none');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith('Ignoring 2 unrecognized columns: certifications, notes', {
        icon: '⚠️',
      });
    });
  });

  it('counts one ignored column and one refused row as one', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,notes\nJohn,Doe,not-an-email,none');

    expect(await screen.findByText('1 row will not be imported')).toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith('Ignoring 1 unrecognized column: notes', { icon: '⚠️' });
  });

  it('does not call a recognized column unrecognized', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('First Name,LAST_NAME,E-Mail,Membership Number\nJohn,Doe,john@example.com,FF-001');

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 1 member ready to import.');
    });
    expect(mockToast).not.toHaveBeenCalledWith(expect.stringContaining('unrecognized column'), expect.anything());
  });

  // Every row of a roster whose role column holds assignments rather than
  // configured role names fails, so it is reported before the import runs
  // rather than one row at a time afterwards.
  it('reports unmatched role names at upload time', async () => {
    mockGetRoles.mockResolvedValue([{ id: 'role-1', name: 'Member' }]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,role\n' +
        'John,Doe,john@example.com,Engine Operator\n' +
        'Jane,Roe,jane@example.com,EMT\n' +
        'Jim,Poe,jim@example.com,Engine Operator'
    );

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        expect.stringContaining('No rows can be imported — all 3 have problems')
      );
    });
    // Both rows naming that role are reported, not just the first.
    expect(screen.getAllByText(/role “Engine Operator” does not match any role configured under Roles/)).toHaveLength(
      2
    );
    expect(screen.getByRole('button', { name: /Import 0 Members/ })).toBeDisabled();
  });

  it('stays quiet at upload time when every role name matches', async () => {
    mockGetRoles.mockResolvedValue([{ id: 'role-1', name: 'Member' }]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,member');

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 1 member ready to import.');
    });
    expect(mockToastError).not.toHaveBeenCalled();
  });

  describe('shifted columns', () => {
    // The whole point of the exercise: an unquoted comma used to slide a phone
    // number into the email column and import it without a word.
    const UNQUOTED_COMMA =
      'firstName,lastName,street,city,primaryPhone,email\n' +
      'John,Doe,123 Main St, Apt 4,Springfield,(555) 111-2222,john@example.com';

    it('rejects a row carrying more values than the header has columns', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv(UNQUOTED_COMMA);

      expect(
        await screen.findByText(
          /Row has 7 values but the header has 6 columns, so every column after the extra comma is shifted/
        )
      ).toBeInTheDocument();
    });

    it('names the phone number sitting in the email column', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv(UNQUOTED_COMMA);

      expect(
        await screen.findByText(/email “\(555\) 111-2222” is not an email address — that looks like a phone number/)
      ).toBeInTheDocument();
    });

    it('never sends a shifted row to the API', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv(UNQUOTED_COMMA);
      await clickImport();

      expect(mockCreateMember).not.toHaveBeenCalled();
    });

    // A missing comma shifts the other way and cannot be caught by counting
    // cells, so the email check is the only thing standing between a merged row
    // and a member whose email address is a state abbreviation.
    it('catches a leftward shift that keeps the column count plausible', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email,state\nJohn,Doe,VA,');

      expect(await screen.findByText(/email “VA” is not an email address/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Import 0 Members/ })).toBeDisabled();
    });
  });

  it('reports every problem in a row at once, not just the first', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,dateOfBirth,joinDate\nJohn,Doe,not-an-email,32/1/1985,someday');

    expect(await screen.findByText(/email “not-an-email” is not an email address/)).toBeInTheDocument();
    expect(screen.getByText(/dateOfBirth “32\/1\/1985” is not a recognized date/)).toBeInTheDocument();
    expect(screen.getByText(/joinDate “someday” is not a recognized date/)).toBeInTheDocument();
  });

  it('flags a cell longer than the column the API stores it in', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(`firstName,lastName,email,platoon\nJohn,Doe,john@example.com,${'A'.repeat(21)}`);

    expect(await screen.findByText('platoon is 21 characters long; the limit is 20')).toBeInTheDocument();
  });

  describe('duplicates within one file', () => {
    it('points at the line the value was first used on', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,dup@example.com\nJane,Roe,dup@example.com');

      expect(
        await screen.findByText('email “dup@example.com” is already used on line 2 of this file')
      ).toBeInTheDocument();
    });

    it('keeps the first occurrence importable', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,dup@example.com\nJane,Roe,dup@example.com');
      await clickImport();

      await waitFor(() => {
        expect(mockCreateMember).toHaveBeenCalledTimes(1);
      });
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ first_name: 'John' }));
    });

    // Two different addresses can still collide, because an omitted username is
    // derived from the local part.
    it('catches usernames that collide only after being derived', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,j.doe@example.com\nJane,Doe,j.doe@other.org');

      expect(await screen.findByText('username “j_doe” is already used on line 2 of this file')).toBeInTheDocument();
    });
  });

  it('imports the good rows and skips the bad ones', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email\n' +
        'John,Doe,john@example.com\n' +
        'Jane,Roe,not-an-email\n' +
        'Jim,Poe,jim@example.com'
    );

    expect(await screen.findByText('Import 2 Members')).toBeInTheDocument();
    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText('Import Complete')).toBeInTheDocument();
    expect(screen.getByText('Imported 2 members')).toBeInTheDocument();
  });

  describe('counts in the preview', () => {
    it('says one row is ready, not are', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com\nJane,Roe,not-an-email');

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(
          '1 of 2 rows is ready; 1 will be skipped. Review the reasons below.',
          expect.anything()
        );
      });
      expect(screen.getByText('Showing the 1 member that will be imported')).toBeInTheDocument();
    });

    it('says the only row has a problem', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJane,Roe,not-an-email');

      await waitFor(() => {
        expect(mockToastError).toHaveBeenCalledWith(
          'No rows can be imported — the only row has a problem. Download the error report for the reason.'
        );
      });
    });

    it('says how many of a longer file the preview shows', async () => {
      renderWithRouter(<ImportMembers />);
      const people = ['Alma', 'Boris', 'Cyrus', 'Diana', 'Edgar', 'Flora'].map(
        (name) => `${name},Roe,${name}@example.com`
      );
      await uploadCsv(['firstName,lastName,email', ...people].join('\n'));

      expect(await screen.findByText('Showing the first 5 of 6 members that will be imported')).toBeInTheDocument();
    });
  });

  // Creating a member emails a temporary password immediately, and an import
  // creates them by the dozen — so a bulk load does not send until asked.
  describe('welcome emails', () => {
    it('does not send them unless the box is ticked', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nMary,Smith,mary@example.com');
      await clickImport();

      await waitFor(() => {
        expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ send_welcome_email: false }));
      });
      // An existing roster is not a class of recruits: they start cleared to staff.
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ already_serving: true }));
    });

    it('sends them when the box is ticked', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nMary,Smith,mary@example.com');

      await screen.findByText(IMPORT_BUTTON);
      await userEvent.setup().click(screen.getByRole('checkbox', { name: /Send welcome emails now/ }));
      await clickImport();

      await waitFor(() => {
        expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ send_welcome_email: true }));
      });
    });

    // The welcome email carries a temporary password in plain text (users.py
    // create_member), not a link; the officer deciding whether to tick the box
    // needs to know that is what every address on the roster will receive.
    it('says the email carries a temporary password, not a link', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nMary,Smith,mary@example.com');

      // The label wraps the description, so it is part of the checkbox's name.
      const option = await screen.findByRole('checkbox', { name: /Send welcome emails now/ });
      expect(option).toHaveAccessibleName(/emailed a temporary password/);
      expect(option).toHaveAccessibleName(/Reset Password in Member Management/);
      expect(option).not.toHaveAccessibleName(/link/);
    });
  });

  describe('members already on the roster', () => {
    const EXISTING = [
      {
        id: 'u-1',
        username: 'mary_smith',
        email: 'mary@example.com',
        membership_number: 'FF-001',
        full_name: 'Mary Smith',
      },
    ];

    it('names the member an email already belongs to', async () => {
      mockGetUsers.mockResolvedValue(EXISTING);

      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nMary,Smith,mary@example.com');

      expect(
        await screen.findByText(
          'email “mary@example.com” already belongs to Mary Smith in this organization — this member is already on the roster'
        )
      ).toBeInTheDocument();
      await clickImport();
      expect(mockCreateMember).not.toHaveBeenCalled();
    });

    it('catches a membership number already in use', async () => {
      mockGetUsers.mockResolvedValue(EXISTING);

      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email,membershipNumber\nPat,Jones,pat@example.com,FF-001');

      expect(await screen.findByText(/membershipNumber “FF-001” already belongs to Mary Smith/)).toBeInTheDocument();
    });

    it('imports a member who collides with nobody', async () => {
      mockGetUsers.mockResolvedValue(EXISTING);

      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nPat,Jones,pat@example.com');
      await clickImport();

      await waitFor(() => {
        expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ email: 'pat@example.com' }));
      });
    });

    // Losing the roster lookup must not block the upload; the server still
    // rejects a genuine duplicate.
    it('imports anyway when the roster cannot be loaded', async () => {
      mockGetUsers.mockRejectedValue(new Error('network'));

      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nPat,Jones,pat@example.com');

      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('Could not load the current roster'), {
          icon: '⚠️',
        });
      });
      await clickImport();
      await waitFor(() => {
        expect(mockCreateMember).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('error report', () => {
    /** Captures the CSV handed to Blob by a download, without touching the DOM download. */
    const captureDownload = async (act: () => Promise<void>): Promise<string> => {
      const originalCreateObjectURL = URL.createObjectURL;
      const originalRevokeObjectURL = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => 'blob:mock');
      URL.revokeObjectURL = vi.fn();

      let captured = '';
      const originalBlob = globalThis.Blob;
      class CapturingBlob extends originalBlob {
        constructor(parts: BlobPart[], options?: BlobPropertyBag) {
          super(parts, options);
          // Less the byte order mark, which a reader of the file also skips.
          captured = parts
            .map(String)
            .join('')
            .replace(/^\uFEFF/, '');
        }
      }
      globalThis.Blob = CapturingBlob as unknown as typeof Blob;

      try {
        await act();
      } finally {
        globalThis.Blob = originalBlob;
        URL.createObjectURL = originalCreateObjectURL;
        URL.revokeObjectURL = originalRevokeObjectURL;
      }
      return captured;
    };

    it('hands back the failed rows with the reason in the first column', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,john@example.com\nJane,Roe,not-an-email');
      await screen.findByText('Download Error Report');

      const report = await captureDownload(async () => {
        await userEvent.setup().click(screen.getByText('Download Error Report'));
      });

      const lines = report.split('\r\n');
      expect(lines[0]).toBe('errorReason,firstName,lastName,email');
      expect(lines[1]).toBe('email “not-an-email” is not an email address,Jane,Roe,not-an-email');
      // Only the failures, so the corrected file cannot collide with the
      // members that already imported.
      expect(lines).toHaveLength(2);
    });

    it('neutralizes spreadsheet formulas in rejected rows', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\n=1+1,+cmd,-2,@SUM(A1),not-an-email');
      await screen.findByText('Download Error Report');

      const report = await captureDownload(async () => {
        await userEvent.setup().click(screen.getByText('Download Error Report'));
      });

      expect(report.split('\r\n')[1]).toMatch(/,'=1\+1,'\+cmd,'-2,'@SUM\(A1\),not-an-email$/);
    });

    it('carries a shifted row through verbatim so it can be re-quoted', async () => {
      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,street,email\nJohn,Doe,123 Main St, Apt 4,john@example.com');
      await screen.findByText('Download Error Report');

      const report = await captureDownload(async () => {
        await userEvent.setup().click(screen.getByText('Download Error Report'));
      });

      // Every original cell survives, including the two the stray comma made.
      expect(report).toContain('123 Main St, Apt 4');
      expect(report).toContain('Row has 5 values but the header has 4 columns');
    });

    it('lists a cancelled row as work still to do', async () => {
      // The first row parks until the test releases it, so Stop is pressed at a
      // known point rather than racing the render of its own button.
      let releaseFirstRow: () => void = () => {};
      const firstRowParked = new Promise<void>((resolve) => {
        releaseFirstRow = resolve;
      });
      let started = 0;
      mockCreateMember.mockImplementation(async () => {
        started++;
        if (started === 1) await firstRowParked;
        return { id: `u${started}` };
      });

      renderWithRouter(<ImportMembers />);
      await uploadCsv(
        'firstName,lastName,email\n' +
          'Ann,One,ann@example.com\n' +
          'Bob,Two,bob@example.com\n' +
          'Cal,Three,cal@example.com'
      );
      await clickImport();

      await userEvent.setup().click(await screen.findByText('Stop importing'));
      releaseFirstRow();

      await screen.findByText('Import Complete');

      expect(mockCreateMember).toHaveBeenCalledTimes(1);

      const report = await captureDownload(async () => {
        await userEvent.setup().click(screen.getByText('Download Error Report'));
      });
      expect(report).toContain('Not imported — the import was stopped before this row.');
      expect(report).toContain('bob@example.com');
      expect(report).toContain('cal@example.com');
      expect(report).not.toContain('ann@example.com');
    });

    it('includes rows the server rejected alongside rows pre-flight rejected', async () => {
      mockCreateMember.mockRejectedValueOnce({
        response: { data: { detail: 'Email already exists' }, status: 400 },
      });

      renderWithRouter(<ImportMembers />);
      await uploadCsv('firstName,lastName,email\nJohn,Doe,taken@example.com\nJane,Roe,not-an-email');
      await clickImport();
      // Every row failed, so the result must not read as a success (W09).
      await screen.findByText('Nothing Was Imported');
      expect(screen.queryByText('Import Complete')).not.toBeInTheDocument();

      const report = await captureDownload(async () => {
        await userEvent.setup().click(screen.getByText('Download Error Report'));
      });

      expect(report).toContain('Email already exists');
      expect(report).toContain('is not an email address');
    });
  });
});

describe('ImportMembers — a role column naming a rank', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The page reads the ladder on opening and again for each file, so a test
    // sets it for good; reset so that does not reach the next one.
    mockGetRankLadder.mockReset();
    mockGetRankLadder.mockResolvedValue([]);
    mockGetUsers.mockResolvedValue([]);
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  // "Firefighter" in the role column used to assign the seeded position that
  // mirrors the rank, which put the word on the roster as a position and left
  // the rank column blank.
  it('reports the row and points at the rank column instead of assigning the mirror', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-1', name: 'Member', mirrors_rank: false },
      { id: 'role-2', name: 'Firefighter', mirrors_rank: true },
    ]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,Firefighter');

    await clickImport();

    await waitFor(() => {
      expect(screen.getByText(/role “Firefighter” is a rank — put it in the rank column instead/)).toBeInTheDocument();
    });
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('reports a role the uploader cannot give out before the import, without sending it', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-1', name: 'Member', can_assign: true },
      { id: 'role-2', name: 'Treasurer', can_assign: false },
    ]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,Treasurer');

    expect(
      await screen.findByText(/role “Treasurer” grants access you do not have, so you cannot give it to a member/)
    ).toBeInTheDocument();
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('reports a rank the uploader cannot give out before the import, by its name or its code', async () => {
    mockGetRankLadder.mockResolvedValue([
      { rank_code: 'fire_chief', display_name: 'Chief of Department', can_assign: false },
    ]);

    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,rank\nJohn,Doe,john@example.com,Chief of Department\nJane,Roe,jane@example.com,fire_chief'
    );

    expect(await screen.findByText(/rank “Chief of Department” grants access you do not have/)).toBeInTheDocument();
    expect(screen.getByText(/rank “fire_chief” grants access you do not have/)).toBeInTheDocument();
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  // The screens show a rank's name, and the server knows it by its code only.
  // A name that is also another rank's code is read as the code, as the server
  // would read it.
  it('sends the code for a rank written as the screens show it', async () => {
    mockGetRankLadder.mockResolvedValue([
      { rank_code: 'fire_chief', display_name: 'Captain', can_assign: true },
      { rank_code: 'captain', display_name: 'Company Officer', can_assign: true },
    ]);
    mockCreateMember.mockResolvedValue({ id: 'u1' });

    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,rank\nJohn,Doe,john@example.com,Company Officer\nJane,Roe,jane@example.com,Captain'
    );
    await clickImport();

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(2));
    expect(mockCreateMember.mock.calls.map(([payload]) => (payload as { rank?: string }).rank)).toEqual([
      'captain',
      'captain',
    ]);
  });

  it('still resolves an ordinary role beside it', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-1', name: 'Member', mirrors_rank: false },
      { id: 'role-2', name: 'Firefighter', mirrors_rank: true },
    ]);
    mockCreateMember.mockResolvedValue({ id: 'u1' });

    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role,rank\nJohn,Doe,john@example.com,Member,Firefighter');

    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ role_ids: ['role-1'], rank: 'Firefighter' })
      );
    });
  });
});

// W09-4: the pre-check passed an administrative member with a rank, which
// the server refuses, so the preview counted a member the import then failed.
describe('ImportMembers — an administrative member with a rank', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Member' }]);
    mockGetUsers.mockResolvedValue([]);
    mockCreateMember.mockResolvedValue({ id: 'u1' });
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  it.each([
    ['memberClass', 'firstName,lastName,email,memberClass,rank\nSky,Brandt,sky@example.com,administrative,Captain'],
    [
      'membershipType',
      'firstName,lastName,email,membershipType,rank\nSky,Brandt,sky@example.com,administrative,Captain',
    ],
  ])('flags the row before import when %s makes the member administrative', async (_column, csv) => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(csv);

    expect(
      await screen.findByText(/rank “Captain” is set on an administrative member, who holds no operational rank/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 0 Members' })).toBeDisabled();
  });

  it('passes an operational member with the same rank', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberClass,rank\nSky,Brandt,sky@example.com,operational,Captain');

    expect(await screen.findByRole('button', { name: 'Import 1 Member' })).toBeEnabled();
  });
});

// W09-5: the instructions said a blank membershipNumber is assigned by the
// system. That holds only when the department numbers members automatically;
// otherwise the member is imported with no number at all.
describe('ImportMembers — the membershipNumber instruction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Member' }]);
    mockGetUsers.mockResolvedValue([]);
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
    mockPreviewMembershipId.mockReset();
    mockPreviewMembershipId.mockResolvedValue({ enabled: false, next_id: null });
  });

  it('promises an assigned number only when numbering is on', async () => {
    mockPreviewMembershipId.mockResolvedValue({ enabled: true, next_id: 'FD-0042' });
    renderWithRouter(<ImportMembers />);

    expect(
      await screen.findByText('Leave membershipNumber blank to have the system assign one, starting at FD-0042')
    ).toBeInTheDocument();
  });

  it('says a blank number stays blank when numbering is off', async () => {
    renderWithRouter(<ImportMembers />);

    expect(
      await screen.findByText(/This department does not assign membership numbers automatically/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/to have the system assign one/)).not.toBeInTheDocument();
  });
});

// The file input is display:none, so the zone is the only way to it. It was a
// clickable <div>: no keyboard user could choose a file, and the "or drag and
// drop" it offered handled no drop.
describe('ImportMembers — choosing the file', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Member' }]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([]);
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  const csvFile = () =>
    new File(['first_name,last_name,email\nAda,Lovelace,ada@example.com\n'], 'members.csv', { type: 'text/csv' });

  it('opens the file picker from the keyboard', async () => {
    renderWithRouter(<ImportMembers />);
    const zone = screen.getByRole('button', { name: /^Choose a CSV file to upload/ });
    const pick = vi.spyOn(screen.getByTestId<HTMLInputElement>('csv-file-input'), 'click').mockImplementation(() => {});

    zone.focus();
    expect(zone).toHaveFocus();
    await userEvent.setup().keyboard('{Enter}');
    await userEvent.setup().keyboard(' ');

    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('accepts a dropped CSV file', async () => {
    renderWithRouter(<ImportMembers />);
    fireEvent.drop(screen.getByRole('button', { name: /^Choose a CSV file to upload/ }), {
      dataTransfer: { files: [csvFile()] },
    });

    expect(await screen.findByRole('button', { name: /^members\.csv/ })).toBeInTheDocument();
  });

  // WCAG 2.5.3: the zone is named by what it shows, so saying what is on
  // screen reaches it — an aria-label of its own drifted from its text.
  it('names the zone by its visible text before and after a file is chosen', async () => {
    renderWithRouter(<ImportMembers />);
    const zone = screen.getByRole('button', { name: /^Choose a CSV file to upload/ });
    expect(zone).toHaveAccessibleName('Choose a CSV file to upload or drag and drop');

    await userEvent.setup().upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), csvFile());
    expect(await screen.findByRole('button', { name: /^members\.csv/ })).toHaveAccessibleName(
      /^members\.csv [\d.]+ KB Choose a different file$/
    );
  });

  it('keeps Remove file outside the zone, so it is a button of its own', async () => {
    renderWithRouter(<ImportMembers />);
    await userEvent.setup().upload(screen.getByTestId<HTMLInputElement>('csv-file-input'), csvFile());

    const zone = await screen.findByRole('button', { name: /^members\.csv/ });
    const remove = screen.getByRole('button', { name: 'Remove file' });
    expect(zone).not.toContainElement(remove);

    await userEvent.setup().click(remove);
    expect(screen.getByRole('button', { name: /^Choose a CSV file to upload/ })).toBeInTheDocument();
  });
});

// App review B21 pass 7: the file could be changed while one was being checked
// or imported. The first file's check answering last filled the preview under
// the second file's name, and Import then created the first file's members.
describe('ImportMembers — a file is not swapped mid-check', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([{ id: 'member-role', slug: 'member', name: 'Member' }]);
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  it('keeps the file being checked, and offers no Remove while it is', async () => {
    let releaseCheck: (users: unknown[]) => void = () => undefined;
    mockGetUsers.mockImplementation(() => new Promise((resolve) => (releaseCheck = resolve)));
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    const input = screen.getByTestId<HTMLInputElement>('csv-file-input');

    await user.upload(
      input,
      new File(['firstName,lastName,email\nAda,Lovelace,ada@example.com\n'], 'first.csv', { type: 'text/csv' })
    );
    await screen.findByText('Checking file…');
    expect(screen.queryByRole('button', { name: 'Remove file' })).not.toBeInTheDocument();
    await user.upload(
      input,
      new File(['firstName,lastName,email\nBo,Smith,bo@example.com\nCy,Jones,cy@example.com\n'], 'second.csv', {
        type: 'text/csv',
      })
    );
    releaseCheck([]);

    expect(await screen.findByText(/^Import 1 Member$/)).toBeInTheDocument();
    expect(screen.getByText('first.csv')).toBeInTheDocument();
    expect(screen.queryByText('second.csv')).not.toBeInTheDocument();
  });
});

describe('ImportMembers — the department’s own values', () => {
  const rank = (rank_code: string, display_name: string, sort_order: number, can_assign = true) => ({
    id: rank_code,
    rank_code,
    display_name,
    sort_order,
    can_assign,
  });
  const LADDER = [
    rank('fire_chief', 'Fire Chief', 0, false),
    rank('captain', 'Captain', 1),
    rank('lieutenant', 'Lieutenant', 2),
    rank('firefighter', 'Firefighter II', 3),
    rank('emt', 'EMT', 4),
  ];
  const ROLES = [
    { id: 'r-member', slug: 'member', name: 'Member', kind: 'system' },
    { id: 'r-training', slug: 'training_officer', name: 'Training Officer', kind: 'office' },
    { id: 'r-treasurer', slug: 'treasurer', name: 'Treasurer', kind: 'office' },
    { id: 'r-owner', slug: 'it_manager', name: 'IT Manager', kind: 'system', can_assign: false },
    { id: 'r-captain', slug: 'captain', name: 'Captain', mirrors_rank: true },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRankLadder.mockReset();
    mockGetRankLadder.mockResolvedValue(LADDER);
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue(ROLES);
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([
      { name: 'Headquarters', address: '1 Main St' },
      { name: 'Riverside', address: '9 River Rd' },
      { name: 'Drill ground' },
    ]);
    mockGetTierNames.mockReset();
    mockGetTierNames.mockResolvedValue([
      { id: 'active', name: 'Active Member' },
      { id: 'senior', name: 'Senior Member' },
    ]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([]);
    mockCreateMember.mockReset();
    mockCreateMember.mockResolvedValue({ id: 'u1' });
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  /** The examples as real members, at an address the importer does not know as its own. */
  const asRealMembers = (template: string): string => template.replace(/@example\.com/g, '@example.org');

  it('ships examples whose every value the import accepts', async () => {
    const template = await captureTemplate();
    await uploadCsv(asRealMembers(template));

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 10 members ready to import.');
    });
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(10));

    const sent = mockCreateMember.mock.calls.map(([payload]) => payload as Record<string, unknown>);
    // Every rank the uploader can give, and never the one they cannot.
    expect(new Set(sent.map((m) => m.rank).filter(Boolean))).toEqual(
      new Set(['captain', 'lieutenant', 'firefighter', 'emt'])
    );
    expect(new Set(sent.map((m) => m.member_class).filter(Boolean))).toEqual(
      new Set(['operational', 'administrative', 'social'])
    );
    expect(new Set(sent.map((m) => m.member_status).filter(Boolean))).toEqual(
      new Set(['regular', 'probationary', 'life', 'honorary', 'junior', 'senior'])
    );
    expect(new Set(sent.map((m) => m.station).filter(Boolean))).toEqual(new Set(['Headquarters', 'Riverside']));
    expect(new Set(sent.flatMap((m) => m.role_ids ?? []))).toEqual(new Set(['r-member', 'r-training', 'r-treasurer']));
  });

  // A renamed rank or tier can carry another one's code or a built-in status, and
  // the import reads that word as the other one.
  it('offers the code, not the name, where the name means something else', async () => {
    mockGetRankLadder.mockResolvedValue([rank('captain', 'Company Officer', 0), rank('lieutenant', 'Captain', 1)]);
    mockGetTierNames.mockResolvedValue([
      { id: '_volunteer', name: '_Volunteer' },
      { id: 'senior', name: 'Retired' },
    ]);
    const template = await captureTemplate();
    const values = (column: string) =>
      screen.getByRole('list', { name: new RegExp(`for ${column}$`), hidden: true }).textContent;
    expect(values('rank')).toBe('Company Officerlieutenant');
    expect(values('memberStatus')).toMatch(/juniorsenior$/);

    await uploadCsv(asRealMembers(template));
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(10));
    const sent = mockCreateMember.mock.calls.map(([payload]) => payload as Record<string, unknown>);
    expect(sent.find((m) => m.first_name === 'Ruth')?.rank).toBe('captain');
    expect(sent.find((m) => m.first_name === 'Sam')?.rank).toBe('lieutenant');
    expect(sent.find((m) => m.first_name === 'Derek')?.member_status).toBe('senior');
  });

  it('says where Retired is set instead of importing it', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,Retired');

    expect(await screen.findByText(/use life here, then mark them Retired/)).toBeInTheDocument();
  });

  it('refuses a tier whose id the server would not take', async () => {
    mockGetTierNames.mockResolvedValue([{ id: '_volunteer', name: '_Volunteer' }]);
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,_Volunteer');

    expect(await screen.findByText(/memberStatus “_Volunteer” is not a membership status or tier/)).toBeInTheDocument();
  });

  it('does not read a refused tier as the built-in status its name also spells', async () => {
    mockGetTierNames.mockResolvedValue([{ id: '_volunteer', name: 'Regular Member' }]);
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,Regular Member');

    expect(
      await screen.findByText(/memberStatus “Regular Member” is not a membership status or tier/)
    ).toBeInTheDocument();
  });

  it('still ships usable examples when no ranks, tiers or stations are set up', async () => {
    mockGetRankLadder.mockResolvedValue([]);
    mockGetTierNames.mockRejectedValue(new Error('down'));
    mockGetLocations.mockRejectedValue(new Error('down'));

    const template = await captureTemplate();
    await uploadCsv(asRealMembers(template));

    await waitFor(() => {
      expect(mockToastSuccess).toHaveBeenCalledWith('File checked: 10 members ready to import.');
    });
  });

  it('lists the ranks, roles, statuses and stations the columns take', async () => {
    renderWithRouter(<ImportMembers />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'What each column accepts' }));

    const valuesFor = (column: string) =>
      within(screen.getByRole('list', { name: new RegExp(`for ${column}$`) }))
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    await waitFor(() => expect(valuesFor('rank')).toEqual(['Captain', 'Lieutenant', 'Firefighter II', 'EMT']));
    expect(valuesFor('role')).toEqual(['Member', 'Training Officer', 'Treasurer']);
    expect(valuesFor('station')).toEqual(['Headquarters', 'Riverside']);
    expect(valuesFor('memberStatus')).toEqual([
      'prospective',
      'probationary',
      'regular',
      'life',
      'honorary',
      'junior',
      'Senior Member',
    ]);
  });

  it('says a list could not be loaded rather than that there is none', async () => {
    mockGetRankLadder.mockRejectedValue(new Error('down'));
    renderWithRouter(<ImportMembers />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'What each column accepts' }));

    expect(await screen.findByText(/One of the ranks below.*The list could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No ranks you can give/)).not.toBeInTheDocument();
  });

  it('refuses a rank the department does not have before the import, naming the ones it does', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,rank\nJohn,Doe,john@example.com,Captian');

    expect(
      await screen.findByText(
        "rank “Captian” is not one of this department's ranks — use one of: Captain, Lieutenant, Firefighter II, EMT"
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 0 Members/ })).toBeDisabled();
  });

  it('points a role typed in the rank column, and a rank typed in the role column, at the other', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,rank,role\n' +
        'John,Doe,john@example.com,Treasurer,Member\n' +
        'Jane,Roe,jane@example.com,EMT,Lieutenant'
    );

    expect(await screen.findByText(/rank “Treasurer” is a role — put it in the role column/)).toBeInTheDocument();
    expect(screen.getByText(/role “Lieutenant” is a rank — put it in the rank column/)).toBeInTheDocument();
  });

  it('names the roles that can be used when one is not recognized', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,role\nJohn,Doe,john@example.com,Engine Operator');

    expect(await screen.findByText(/Roles you can use: Member, Training Officer, Treasurer$/)).toBeInTheDocument();
  });

  it('takes a tier by the name the screens show and sends its id', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,memberStatus\n' +
        'John,Doe,john@example.com,Senior Member\n' +
        'Jane,Roe,jane@example.com,Active Member\n' +
        'Jim,Poe,jim@example.com,Life member'
    );
    await clickImport();

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(3));
    expect(
      mockCreateMember.mock.calls.map(([payload]) => (payload as { member_status?: string }).member_status)
    ).toEqual(['senior', 'regular', 'life']);
  });

  it('refuses a status the department does not have before the import, naming the ones it does', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,veteran');

    expect(
      await screen.findByText(
        /memberStatus “veteran” is not a membership status or tier here — use one of: prospective, .*, Senior Member$/
      )
    ).toBeInTheDocument();
  });

  it('fills in class and status together on every example that states either', async () => {
    const [header = '', ...rows] = (await captureTemplate()).trim().split(/\r?\n/);
    const columns = header.split(',');
    // The one quoted cell holds the only comma, and sits left of both columns.
    const pairs = rows.map((row) => {
      const cells = row.replace(/"[^"]*"/g, 'quoted').split(',');
      return [cells[columns.indexOf('memberClass')], cells[columns.indexOf('memberStatus')]];
    });

    expect(pairs).toEqual([
      ['operational', 'regular'],
      ['operational', 'regular'],
      ['operational', 'probationary'],
      ['operational', 'life'],
      ['administrative', 'regular'],
      ['administrative', 'life'],
      ['social', 'honorary'],
      ['operational', 'junior'],
      ['operational', 'Senior Member'],
      ['', ''],
    ]);
  });

  it('points a class typed as a status, and a status typed as a class, at the other column', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,memberClass,memberStatus\n' +
        'John,Doe,john@example.com,,Administrative\n' +
        'Jane,Roe,jane@example.com,Life,\n' +
        'Jim,Poe,jim@example.com,Senior Member,\n' +
        'Joe,Low,joe@example.com,rider,'
    );

    expect(
      await screen.findByText(
        'memberStatus “Administrative” is a member class — put it in the memberClass column instead'
      )
    ).toBeInTheDocument();
    for (const word of ['Life', 'Senior Member']) {
      expect(
        screen.getByText(`memberClass “${word}” is a membership status — put it in the memberStatus column instead`)
      ).toBeInTheDocument();
    }
    expect(
      screen.getByText('memberClass “rider” is not one of operational, administrative or social')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 0 Members/ })).toBeDisabled();
  });

  it('refuses a name two tiers share, and takes either by its id', async () => {
    mockGetTierNames.mockResolvedValue([
      { id: 'senior', name: 'Long Service' },
      { id: 'veteran', name: 'Long Service' },
    ]);
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,memberStatus\n' +
        'John,Doe,john@example.com,Long Service\n' +
        'Jane,Roe,jane@example.com,senior\n' +
        'Jim,Poe,jim@example.com,veteran'
    );

    expect(
      await screen.findByText(
        'memberStatus “Long Service” is the name of more than one tier — use the id of the one you mean: senior, veteran'
      )
    ).toBeInTheDocument();
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(2));
    expect(
      mockCreateMember.mock.calls.map(([payload]) => (payload as { member_status?: string }).member_status)
    ).toEqual(['senior', 'veteran']);
  });

  it('asks for the id when the name two tiers share is also a member class', async () => {
    mockGetTierNames.mockResolvedValue([
      { id: 'senior', name: 'Administrative' },
      { id: 'veteran', name: 'Administrative' },
    ]);
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,Administrative');

    expect(
      await screen.findByText(/memberStatus “Administrative” is the name of more than one tier .*: senior, veteran$/)
    ).toBeInTheDocument();
  });

  it('reads the two columns under the names the screens give them', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,Membership Class,Membership Status\nJohn,Doe,john@example.com,Administrative,Life'
    );
    await clickImport();

    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ member_class: 'administrative', member_status: 'life' })
      );
    });
    expect(mockToast).not.toHaveBeenCalledWith(expect.stringContaining('Ignoring'), expect.anything());
  });

  it('says which columns replace membershipType when a file still has it', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,membershipType\nJohn,Doe,john@example.com,life');

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.stringContaining('membershipType is an older column that memberClass and memberStatus replace'),
        { icon: '⚠️' }
      );
    });
    expect(mockToast).not.toHaveBeenCalledWith(expect.stringContaining('Ignoring'), expect.anything());
  });

  it('leaves an unknown tier id to the server when the tiers cannot be loaded', async () => {
    mockGetTierNames.mockRejectedValue(new Error('down'));
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,memberStatus\nJohn,Doe,john@example.com,veteran');

    await clickImport();
    await waitFor(() => {
      expect(mockCreateMember).toHaveBeenCalledWith(expect.objectContaining({ member_status: 'veteran' }));
    });
  });

  it('refuses a phone number the server would refuse, before the import', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,primaryPhone,emergencyName1,emergencyRelationship1,emergencyPhone1\n' +
        'John,Doe,john@example.com,call me maybe,Jane Doe,Spouse,555-01'
    );

    expect(await screen.findByText(/primaryPhone “call me maybe” is not a phone number/)).toBeInTheDocument();
    expect(screen.getByText(/emergencyPhone1 “555-01” is not a phone number/)).toBeInTheDocument();
  });
});

describe('ImportMembers — correcting refused rows on the page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRankLadder.mockReset();
    mockGetRankLadder.mockResolvedValue([
      { rank_code: 'captain', display_name: 'Captain', sort_order: 0 },
      { rank_code: 'firefighter', display_name: 'Firefighter', sort_order: 1 },
    ]);
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([
      { id: 'r-member', slug: 'member', name: 'Member' },
      { id: 'r-treasurer', slug: 'treasurer', name: 'Treasurer' },
    ]);
    mockGetTierNames.mockReset();
    mockGetTierNames.mockResolvedValue([{ id: 'senior', name: 'Senior Member' }]);
    mockGetLocations.mockReset();
    mockGetLocations.mockResolvedValue([]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([]);
    mockCreateMember.mockReset();
    mockCreateMember.mockResolvedValue({ id: 'u1' });
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  });

  const sent = () => mockCreateMember.mock.calls.map(([payload]) => payload as Record<string, unknown>);

  it('imports a row once its wrong cells are corrected', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,rank,joinDate\nAnn,Lee,ann@example.org,Captian,March 2nd');

    await user.selectOptions(await screen.findByLabelText('rank, line 2'), 'Captain');
    const joined = screen.getByLabelText('joinDate, line 2');
    await user.clear(joined);
    await user.type(joined, '3/2/2019');
    await user.click(screen.getByRole('button', { name: 'Check 2 Corrections' }));

    expect(screen.queryByText(/will not be imported/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Step 2: Preview Data' })).toHaveFocus();
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toEqual(expect.objectContaining({ rank: 'captain', hire_date: '2019-03-02' }));
  });

  it('keeps a row that is still wrong, with the new reason and what was typed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email\nAnn,Lee,ann@example.org\nBeth,Diaz,not-an-email\nCarl,Hall,still-not-one'
    );

    const beth = await screen.findByLabelText('email, line 3');
    await user.clear(beth);
    await user.type(beth, 'ann@example.org{Enter}');

    expect(screen.getByText('email “ann@example.org” is already used on line 2 of this file')).toBeInTheDocument();
    expect(screen.getByLabelText('email, line 3')).toHaveValue('ann@example.org');
    expect(screen.getByRole('heading', { name: '2 rows will not be imported' })).toHaveFocus();
    expect(mockToast).toHaveBeenCalledWith('2 rows still need a change.', { icon: '⚠️' });
  });

  it('applies one correction to every row with the same value', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,rank\n' +
        'Ann,Lee,ann@example.org,FF\nBeth,Diaz,beth@example.org,ff\nCarl,Hall,carl@example.org,FF\nDee,Fox,dee@example.org,CPT'
    );

    await user.selectOptions(await screen.findByLabelText('rank, line 2'), 'Firefighter');
    await user.click(screen.getByRole('button', { name: 'Do the same for 2 other rows with “FF”' }));
    await user.click(screen.getByRole('button', { name: 'Check 3 Corrections' }));

    expect(screen.getByRole('heading', { name: '1 row will not be imported' })).toBeInTheDocument();
    expect(mockToast).toHaveBeenCalledWith('3 rows fixed. 1 row still needs a change.', { icon: '⚠️' });
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(3));
    expect(sent().map((member) => member.rank)).toEqual(['firefighter', 'firefighter', 'firefighter']);
  });

  it('moves a rank out of the role column when the file has no rank column', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,role\nAnn,Lee,ann@example.org,Captain\nBeth,Diaz,beth@example.org,Member'
    );

    await user.selectOptions(await screen.findByLabelText('role, line 2'), 'Member');
    await user.selectOptions(screen.getByLabelText('rank, line 2'), 'Captain');
    await user.click(screen.getByRole('button', { name: 'Check 2 Corrections' }));
    await clickImport();

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(2));
    expect(sent()[0]).toEqual(expect.objectContaining({ first_name: 'Ann', rank: 'captain', role_ids: ['r-member'] }));
    expect(sent()[1]).toEqual(expect.objectContaining({ first_name: 'Beth', role_ids: ['r-member'] }));
    expect(sent()[1]).not.toHaveProperty('rank');
  });

  it('puts a street with an unquoted comma back together when asked, and not before', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,street,city,primaryPhone,email\n' +
        'Ann,Lee,123 Main St, Apt 4,Springfield,(555) 111-2222,ann@example.org\n' +
        // Two letters before the @: adds a username column while the row above is still shifted.
        'Bo,Diaz,9 Elm St,Springfield,(555) 111-3333,bo@example.org'
    );

    const join = await screen.findByRole('button', { name: 'street “123 Main St, Apt 4”, city “Springfield”' });
    expect(screen.queryByLabelText('email, line 2')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import 0 Members' })).toBeDisabled();

    await user.type(screen.getByLabelText('username, line 3'), 'bodiaz');
    await user.click(screen.getByRole('button', { name: 'Check 1 Correction' }));
    expect(screen.getByText(/so every column after the extra comma is shifted/)).toBeInTheDocument();
    expect(join).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'street “123 Main St, Apt 4”, city “Springfield”' }));
    await clickImport();
    await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(2));
    expect(sent()[0]).toEqual(
      expect.objectContaining({
        address_street: '123 Main St, Apt 4',
        address_city: 'Springfield',
        email: 'ann@example.org',
      })
    );
    expect(sent()[1]).toEqual(expect.objectContaining({ username: 'bodiaz', email: 'bo@example.org' }));
  });

  it('offers the street when the email comes before it and a later date gives the shift away', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,street,city,joinDate\nAnn,Lee,ann@example.org,123 Main St, Apt 4,Oakville,2020-01-15'
    );

    expect(
      await screen.findByRole('button', { name: 'street “123 Main St, Apt 4”, city “Oakville”' })
    ).toBeInTheDocument();
  });

  it('does not guess at a shifted row whose extra comma is not in the street', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,street,platoon\nAnn,Lee, Jr,ann@example.org,1 Elm St,A');

    expect(await screen.findByText(/so every column after the extra comma is shifted/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^street/ })).not.toBeInTheDocument();
  });

  it('lets a half-filled emergency contact be cleared as well as completed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,emergencyName1,emergencyRelationship1,emergencyPhone1\nAnn,Lee,ann@example.org,Jo Lee,,'
    );

    await user.clear(await screen.findByLabelText('emergencyName1, line 2'));
    await user.click(screen.getByRole('button', { name: 'Check 1 Correction' }));
    await clickImport();
    await waitFor(() => expect(sent()[0]).toEqual(expect.objectContaining({ emergency_contacts: [] })));
  });

  it('offers no fields for a template example row', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\nJohn,Doe,john.doe@example.com');

    expect(await screen.findByText(/This is the template's example row/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Correction/ })).not.toBeInTheDocument();
  });

  it('offers both readings when the comma could be in the street or the city', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,street,city,primaryPhone\nAnn,Lee,ann@example.org,123 Main St,Washington, DC,(555) 111-2222'
    );

    expect(
      await screen.findByRole('button', { name: 'street “123 Main St,Washington”, city “DC”' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'street “123 Main St”, city “Washington, DC”' }));
    await clickImport();
    await waitFor(() =>
      expect(sent()[0]).toEqual(
        expect.objectContaining({ address_street: '123 Main St', address_city: 'Washington, DC' })
      )
    );
  });

  it('leaves a row already changed by hand out of a bulk correction', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,rank\nAnn,Lee,ann@example.org,FF\nBea,Roy,bea@example.org,FF\nCal,Poe,cal@example.org,FF'
    );

    await user.selectOptions(await screen.findByLabelText('rank, line 3'), 'Captain');
    await user.selectOptions(screen.getByLabelText('rank, line 2'), 'Firefighter');
    // Lines 2 and 3 both offer it for line 4; the first is line 2's.
    const [line2Offer] = screen.getAllByRole('button', { name: 'Do the same for 1 other row with “FF”' });
    await user.click(line2Offer as HTMLElement);
    await user.click(screen.getByRole('button', { name: 'Check 3 Corrections' }));
    await clickImport();
    await waitFor(() => expect(sent().map((m) => m.rank)).toEqual(['firefighter', 'captain', 'firefighter']));
  });

  it('gives each of two ranks with the same name when it is picked', async () => {
    mockGetRankLadder.mockResolvedValue([
      { rank_code: 'captain', display_name: 'Company Officer', sort_order: 0 },
      { rank_code: 'engineer', display_name: 'Engineer', sort_order: 1 },
      { rank_code: 'lieutenant', display_name: 'Company Officer', sort_order: 2 },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email,rank\nAnn,Lee,ann@example.org,Officer\nBea,Roy,bea@example.org,Officer');

    await user.selectOptions(await screen.findByLabelText('rank, line 2'), 'captain');
    await user.selectOptions(screen.getByLabelText('rank, line 3'), 'Company Officer');
    await user.click(screen.getByRole('button', { name: 'Check 2 Corrections' }));
    await clickImport();
    await waitFor(() => expect(sent().map((m) => m.rank)).toEqual(['captain', 'lieutenant']));
  });

  it('keeps a row whose last value was cleared, asking for what is missing', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv('firstName,lastName,email\n,,not-an-email');

    await user.clear(await screen.findByLabelText('email, line 2'));
    await user.click(screen.getByRole('button', { name: 'Check 1 Correction' }));
    expect(await screen.findByText('Missing required fields: firstName, lastName, email')).toBeInTheDocument();
  });

  it('takes administrative typed as a status for the class, even when a tier has that name', async () => {
    mockGetTierNames.mockResolvedValue([{ id: 'senior', name: 'Administrative' }]);
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,memberStatus\nAnn,Lee,ann@example.org,administrative\nBea,Roy,bea@example.org,senior'
    );
    expect(await screen.findByText(/memberStatus “administrative” is a member class/)).toBeInTheDocument();
    await clickImport();
    await waitFor(() => expect(sent().map((m) => m.member_status)).toEqual(['senior']));
  });

  it('moves a class out of the status column, under the names the screens use', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,Membership Class,Membership Status\nAnn,Lee,ann@example.org,,Administrative'
    );

    await user.selectOptions(await screen.findByLabelText('memberClass, line 2'), 'administrative');
    await user.selectOptions(screen.getByLabelText('memberStatus, line 2'), 'life');
    await user.click(screen.getByRole('button', { name: 'Check 2 Corrections' }));

    await clickImport();
    await waitFor(() =>
      expect(mockCreateMember).toHaveBeenCalledWith(
        expect.objectContaining({ member_class: 'administrative', member_status: 'life' })
      )
    );
  });

  it('offers the street when a misplaced member class is the only sign the row shifted', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,email,street,city,memberClass,memberStatus\n' +
        'Ann,Lee,ann@example.org,123 Main St, Apt 4,Oakville,social,honorary'
    );

    await user.click(await screen.findByRole('button', { name: 'street “123 Main St, Apt 4”, city “Oakville”' }));
    await clickImport();
    await waitFor(() =>
      expect(sent()[0]).toEqual(
        expect.objectContaining({
          address_street: '123 Main St, Apt 4',
          address_city: 'Oakville',
          member_class: 'social',
          member_status: 'honorary',
        })
      )
    );
  });

  it('still offers the street when its row also has a phone number that needs fixing', async () => {
    renderWithRouter(<ImportMembers />);
    await uploadCsv(
      'firstName,lastName,street,primaryPhone,city,joinDate,email\n' +
        'Ann,Lee,123 Main St, Apt 4,(555) 111-2222 / (555) 333-4444,Oakville,2020-01-15,ann@example.org'
    );

    expect(
      await screen.findByRole('button', { name: 'street “123 Main St, Apt 4”, city “Oakville”' })
    ).toBeInTheDocument();
  });
});
