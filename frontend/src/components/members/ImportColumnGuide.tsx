import React from 'react';
import { Collapsible } from '../ux';
import { importableRankNames, importableRoles, importableStatuses } from '../../utils/memberImportTemplate';
import type { ImportChoices } from '../../utils/memberImportTemplate';
import { countOf } from '../../utils/countOf';

interface ImportColumnGuideProps {
  /** null until the department's lists have been fetched. */
  choices: ImportChoices | null;
}

interface GuideEntry {
  columns: string;
  accepts: string;
  /** The department's own values for the column, when it has a fixed list. */
  values?: string[] | undefined;
}

const NOT_LOADED = 'The list could not be loaded. Reload the page to see it.';

/**
 * What each import column accepts, with this department's own ranks, roles,
 * statuses and stations written out, so a file can be filled in without
 * uploading it to find out what is refused.
 */
const ImportColumnGuide: React.FC<ImportColumnGuideProps> = ({ choices }) => {
  const listed = (values: string[] | null | undefined, some: string, none: string): Omit<GuideEntry, 'columns'> => {
    if (choices === null) return { accepts: 'Loading…' };
    if (!values) return { accepts: `${some} ${NOT_LOADED}` };
    return values.length > 0 ? { accepts: some, values } : { accepts: none };
  };

  const entries: GuideEntry[] = [
    { columns: 'firstName, lastName', accepts: 'Required on every row.' },
    { columns: 'email', accepts: 'Required on every row. Each member needs a different address.' },
    { columns: 'membershipNumber', accepts: 'Any text up to 50 characters. No two members can share one.' },
    {
      columns: 'username',
      accepts:
        'At least 3 characters, different for each member. Blank uses the part of the email before the @, with dots and dashes changed to underscores.',
    },
    { columns: 'dateOfBirth, joinDate', accepts: 'YYYY-MM-DD or MM/DD/YYYY, such as 2020-01-15 or 1/15/2020.' },
    {
      columns: 'primaryPhone, secondaryPhone',
      accepts:
        '7 to 15 digits, with spaces, dashes, dots or parentheses. An extension is written as in 555-222-0106 ext 4.',
    },
    {
      columns: 'membershipType',
      accepts:
        'A shortcut that sets memberClass and memberStatus together. Blank imports as regular. For anything else, use the next two columns.',
      values: ['probationary', 'regular', 'life', 'administrative'],
    },
    {
      columns: 'memberClass',
      accepts: 'Overrides membershipType when filled in.',
      values: ['operational', 'administrative', 'social'],
    },
    {
      columns: 'memberStatus',
      ...listed(
        choices?.tiers && importableStatuses(choices.tiers),
        'A membership status or one of your membership tiers. Overrides membershipType when filled in.',
        ''
      ),
    },
    {
      columns: 'rank',
      ...listed(
        choices?.ranks && importableRankNames(choices.ranks),
        'One of the ranks below. Leave it blank for an administrative member.',
        'No ranks you can give are set up, so leave this blank.'
      ),
    },
    {
      columns: 'role',
      ...listed(
        choices?.roles && importableRoles(choices.roles).map((role) => role.name),
        'One of the roles below. One role per row; add any others on the member afterwards.',
        'No roles you can give are set up, so leave this blank.'
      ),
    },
    {
      columns: 'station',
      ...listed(
        choices?.stations,
        'Imported as typed and not checked, so copy the name exactly.',
        'Any text up to 100 characters. No stations are set up yet.'
      ),
    },
    { columns: 'platoon', accepts: 'Any text up to 20 characters, such as A, B or C.' },
    {
      columns: 'emergencyName1, emergencyRelationship1, emergencyPhone1',
      accepts:
        'Fill in all three or leave all three blank. emergencyEmail1 is optional. The second contact works the same way.',
    },
    {
      columns: 'middleName, street, city, state, zipCode',
      accepts: 'Any text. Put double quotes around a value that has a comma in it.',
    },
  ];

  return (
    <Collapsible title="What each column accepts" className="bg-theme-surface mt-4">
      <dl className="divide-theme-surface-border divide-y text-sm">
        {entries.map(({ columns, accepts, values }) => (
          <div key={columns} className="grid gap-1 py-3 sm:grid-cols-3 sm:gap-4">
            <dt className="text-theme-text-primary font-medium wrap-anywhere">{columns}</dt>
            <dd className="text-theme-text-secondary sm:col-span-2">
              <p>{accepts}</p>
              {values && (
                <ul
                  className="mt-2 flex flex-wrap gap-2"
                  aria-label={`${countOf(values.length, 'value')} for ${columns}`}
                >
                  {values.map((value) => (
                    <li
                      key={value}
                      className="bg-theme-surface-secondary text-theme-text-primary border-theme-surface-border rounded-md border px-2 py-0.5"
                    >
                      {value}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Collapsible>
  );
};

export default ImportColumnGuide;
