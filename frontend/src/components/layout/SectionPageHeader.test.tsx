import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { CalendarX, FileText } from 'lucide-react';
import SectionPageHeader from './SectionPageHeader';
import type { SectionNavItem } from './sectionNavigation';

const sections: SectionNavItem[] = [
  { label: 'Minutes', path: '/minutes', icon: FileText },
  { label: 'Waiver Requests', path: '/meetings/waiver-requests', icon: CalendarX },
];

const trailAt = (url: string, parentCrumbs: { label: string; path: string }[]) => {
  render(
    <MemoryRouter initialEntries={[url]}>
      <SectionPageHeader
        sections={sections}
        stripLabel="Governance sections"
        icon={CalendarX}
        title="Attendance waiver request"
        parentCrumbs={parentCrumbs}
      />
    </MemoryRouter>
  );
  const trail = screen.getByRole('navigation', { name: /breadcrumb/i });
  return within(trail)
    .getAllByRole('listitem')
    .map((item) => item.textContent?.trim());
};

describe('SectionPageHeader trail', () => {
  it('names the section once when the parent crumb is the section itself', () => {
    const crumbs = trailAt('/meetings/waiver-requests/req-1', [
      { label: 'Waiver requests', path: '/meetings/waiver-requests' },
    ]);

    expect(crumbs.filter((c) => /waiver requests/i.test(c ?? ''))).toHaveLength(1);
    expect(crumbs[crumbs.length - 1] ?? '').toContain('Attendance waiver request');
  });

  it('keeps a parent crumb that sits below the section', () => {
    const crumbs = trailAt('/meetings/waiver-requests/req-1/edit', [
      { label: 'The request', path: '/meetings/waiver-requests/req-1' },
    ]);

    expect(crumbs.some((c) => c?.includes('Waiver Requests'))).toBe(true);
    expect(crumbs.some((c) => c?.includes('The request'))).toBe(true);
  });
});
