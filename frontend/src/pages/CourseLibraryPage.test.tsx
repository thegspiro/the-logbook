/**
 * The Course Library is readable by anyone with the training module, but every
 * write behind it — create, update (which is how "Deactivate" is implemented)
 * and the syllabus builder — requires `training.manage` on the backend. The
 * page used to render Add / Manage classes / Edit / Delete unconditionally, so
 * a regular member saw four controls that could only ever answer 403.
 *
 * The standalone page at `/training/courses` is read-only for everyone, a
 * training officer included, who gets a link to the hub (owner decision,
 * 2026-12-30). The same component is mounted `embedded` inside
 * TrainingAdminPage, and only there does the permission show the controls.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { TrainingCourse } from '../types/training';

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

let hasManagePermission = false;
let hasMembersManage = false;
let station: { id: string } | null = null;

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean; user: unknown }) => unknown) =>
    selector({
      user: { station },
      checkPermission: (p: string) =>
        p === 'training.manage' ? hasManagePermission : p === 'members.manage' ? hasMembersManage : false,
    }),
}));

const mockGetCourses = vi.fn();
const mockGetCategories = vi.fn();
const mockUpdateCourse = vi.fn();
const mockGetCatalogue = vi.fn();

vi.mock('../services/api', () => ({
  trainingService: {
    getCourses: (...args: unknown[]) => mockGetCourses(...args) as unknown,
    getCategories: (...args: unknown[]) => mockGetCategories(...args) as unknown,
    updateCourse: (...args: unknown[]) => mockUpdateCourse(...args) as unknown,
    createCourse: vi.fn(),
  },
  qualificationCatalogueService: { get: (...args: unknown[]) => mockGetCatalogue(...args) as unknown },
}));

vi.mock('../services/trainingServices', () => ({
  courseSyllabusService: { getClasses: () => Promise.resolve([]) },
}));

import CourseLibraryPage from './CourseLibraryPage';

const course: TrainingCourse = {
  id: 'course-1',
  organization_id: 'org-1',
  name: 'Fire Officer I',
  code: 'FO-1',
  description: 'Company officer fundamentals',
  training_type: 'certification',
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const renderPage = async () => {
  renderWithRouter(<CourseLibraryPage embedded />);
  expect(await screen.findByText('Fire Officer I')).toBeInTheDocument();
};

describe('CourseLibraryPage management controls', () => {
  beforeEach(() => {
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue([course]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetCatalogue.mockReset();
    mockGetCatalogue.mockResolvedValue({ built_in: [], department: [] });
    hasMembersManage = false;
    station = null;
    mockUpdateCourse.mockReset();
    mockUpdateCourse.mockResolvedValue(course);
    hasManagePermission = false;
  });

  it('is read-only at a shared station, where a course could be made to certify', async () => {
    hasManagePermission = true;
    station = { id: 's1' };
    await renderPage();
    expect(screen.queryByRole('button', { name: /add course/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Fire Officer I' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage classes for Fire Officer I' })).not.toBeInTheDocument();
  });

  it('does not send an officer at a shared station to manage courses', async () => {
    hasManagePermission = true;
    station = { id: 's1' };
    renderWithRouter(<CourseLibraryPage />);
    expect(await screen.findByText('Fire Officer I')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Manage courses' })).not.toBeInTheDocument();
  });

  describe('without training.manage', () => {
    beforeEach(() => {
      hasManagePermission = false;
    });

    it('still lists the catalog', async () => {
      await renderPage();
      expect(screen.getByText('FO-1')).toBeInTheDocument();
    });

    it('hides Add Course', async () => {
      await renderPage();
      expect(screen.queryByRole('button', { name: /add course/i })).not.toBeInTheDocument();
    });

    it('hides the per-course edit, delete and manage-classes actions', async () => {
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Edit Fire Officer I' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Deactivate Fire Officer I' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Manage classes for Fire Officer I' })).not.toBeInTheDocument();
    });

    it('explains the empty catalog without the call to action', async () => {
      mockGetCourses.mockResolvedValue([]);
      renderWithRouter(<CourseLibraryPage embedded />);
      expect(await screen.findByText('Your department has not added any courses yet')).toBeInTheDocument();
      expect(screen.getByText(/Once a training officer adds them/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /add your first course/i })).not.toBeInTheDocument();
    });

    it('never reaches the write endpoint', async () => {
      await renderPage();
      await waitFor(() => {
        expect(mockGetCourses).toHaveBeenCalled();
      });
      expect(mockUpdateCourse).not.toHaveBeenCalled();
    });
  });

  describe('with training.manage', () => {
    beforeEach(() => {
      hasManagePermission = true;
    });

    it('shows Add Course and the per-course actions', async () => {
      await renderPage();
      expect(screen.getByRole('button', { name: /add course/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Edit Fire Officer I' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Deactivate Fire Officer I' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Manage classes for Fire Officer I' })).toBeInTheDocument();
    });

    it('shows the empty-state call to action when the catalog is empty', async () => {
      mockGetCourses.mockResolvedValue([]);
      renderWithRouter(<CourseLibraryPage embedded />);
      expect(await screen.findByRole('button', { name: /add your first course/i })).toBeInTheDocument();
    });

    // W25-4: a deactivated course left the library with no way back.
    it('lists inactive courses on request and reactivates one', async () => {
      const user = userEvent.setup();
      const inactive: TrainingCourse = { ...course, id: 'course-2', name: 'Hazmat Ops', code: 'HM-1', active: false };
      await renderPage();
      expect(mockGetCourses).toHaveBeenLastCalledWith(true);

      mockGetCourses.mockResolvedValue([course, inactive]);
      await user.click(screen.getByRole('button', { name: /filters/i }));
      await user.click(screen.getByRole('checkbox', { name: 'Show inactive courses' }));

      await waitFor(() => expect(mockGetCourses).toHaveBeenLastCalledWith(false));
      expect(await screen.findByText('Hazmat Ops')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Deactivate Hazmat Ops' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Reactivate Hazmat Ops' }));
      expect(mockUpdateCourse).toHaveBeenCalledWith('course-2', { active: true });
    });
  });

  describe('on the Training menu’s own page', () => {
    it('gives a training officer the member view and a link to manage courses', async () => {
      hasManagePermission = true;
      renderWithRouter(<CourseLibraryPage />);
      expect(await screen.findByText('Fire Officer I')).toBeInTheDocument();

      expect(screen.getByRole('link', { name: 'Manage courses' })).toHaveAttribute(
        'href',
        '/training/admin?page=curriculum&tab=courses'
      );
      expect(screen.queryByRole('button', { name: /add course/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Edit Fire Officer I' })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: /filters/i }));
      expect(screen.queryByRole('checkbox', { name: 'Show inactive courses' })).not.toBeInTheDocument();
    });

    it('offers a member no link to manage courses', async () => {
      renderWithRouter(<CourseLibraryPage />);
      expect(await screen.findByText('Fire Officer I')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Manage courses' })).not.toBeInTheDocument();
    });
  });

  describe('inactive courses without training.manage', () => {
    it('are not offered', async () => {
      const user = userEvent.setup();
      hasManagePermission = false;
      await renderPage();
      await user.click(screen.getByRole('button', { name: /filters/i }));
      expect(screen.queryByRole('checkbox', { name: 'Show inactive courses' })).not.toBeInTheDocument();
      expect(mockGetCourses).toHaveBeenCalledWith(true);
    });
  });
});

describe('CourseLibraryPage course form', () => {
  beforeEach(() => {
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue([
      { ...course, instructor: 'Capt. Lee', expiration_months: 24, category_ids: ['cat-1'] },
    ]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetCatalogue.mockReset();
    mockGetCatalogue.mockResolvedValue({ built_in: [], department: [] });
    hasMembersManage = false;
    mockUpdateCourse.mockReset();
    mockUpdateCourse.mockResolvedValue(course);
    hasManagePermission = true;
  });

  it('names every field by its label', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Fire Officer I' }));

    for (const label of [
      /^Course Name/,
      /^Course Code$/,
      /^Description$/,
      /^Training Type \*$/,
      /^Duration \(hours\)$/,
      /^Credit Hours$/,
      /^Instructor$/,
      /^Max Participants$/,
      /^Expires After \(months\)$/,
      /^Materials Required/,
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('keeps showing a category that has been retired since it was chosen', async () => {
    mockGetCategories.mockResolvedValue([
      { id: 'cat-1', name: 'Wildland', active: false },
      { id: 'cat-2', name: 'Rescue', active: false },
      { id: 'cat-3', name: 'EMS', active: true },
    ]);
    const user = userEvent.setup();
    await renderPage();
    expect(await screen.findByText('Wildland')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Edit Fire Officer I' }));

    expect(screen.getByRole('button', { name: 'Wildland (retired)', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'EMS', pressed: false })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rescue/ })).not.toBeInTheDocument();
  });

  it('says how Duration and Credit Hours differ', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Fire Officer I' }));

    expect(screen.getByLabelText(/^Duration \(hours\)$/)).toHaveAccessibleDescription('How long the class runs.');
    expect(screen.getByLabelText(/^Credit Hours$/)).toHaveAccessibleDescription(
      'The training hours a member is credited with, by a session of this course or by a mapped provider completion that reports no hours. Left blank, the course credits its duration.'
    );
  });

  it('sends a cleared field as null on an edit, so the clear is saved', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Fire Officer I' }));

    await user.clear(screen.getByLabelText('Instructor'));
    await user.clear(screen.getByLabelText('Expires After (months)'));
    await user.click(screen.getByRole('button', { name: 'Update Course' }));

    await waitFor(() => expect(mockUpdateCourse).toHaveBeenCalled());
    expect(mockUpdateCourse).toHaveBeenCalledWith(
      'course-1',
      expect.objectContaining({ instructor: null, expiration_months: null, code: 'FO-1', category_ids: ['cat-1'] })
    );
  });
});

describe('CourseLibraryPage syllabus builder', () => {
  beforeEach(() => {
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue([course]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetCatalogue.mockReset();
    mockGetCatalogue.mockResolvedValue({ built_in: [], department: [] });
    hasMembersManage = false;
    hasManagePermission = true;
  });

  it('opens "Create a new course" above the syllabus, where it can be used', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Manage classes for Fire Officer I' }));
    await user.click(await screen.findByRole('button', { name: 'Add class' }));
    await user.click(await screen.findByRole('button', { name: 'Create a new course' }));

    // Both overlays share one z-index, so the one later in the document is
    // the one on top and the one that receives clicks.
    const dialogs = await screen.findAllByRole('dialog');
    expect(dialogs[dialogs.length - 1]).toHaveTextContent('Add New Course');
  });
});

// Naming a qualification on a course grants it to everyone who completes it.
// The server lets training.manage alone point a course only at one the
// department defined; a built-in one needs members.manage as well.
describe('CourseLibraryPage Certifies field', () => {
  const SWIMMER = {
    id: 'd1',
    code: 'dept_rescue_swimmer',
    label: 'Rescue Swimmer',
    description: null,
    holders: 0,
    seats: [],
    courses: [],
  };

  const openEdit = async (saved: Partial<TrainingCourse> = {}) => {
    mockGetCourses.mockResolvedValue([{ ...course, ...saved }]);
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Fire Officer I' }));
    return user;
  };

  const option = (name: string) => screen.getByRole<HTMLOptionElement>('option', { name });

  beforeEach(() => {
    mockGetCourses.mockReset();
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockUpdateCourse.mockReset();
    mockUpdateCourse.mockResolvedValue(course);
    mockGetCatalogue.mockReset();
    mockGetCatalogue.mockResolvedValue({ built_in: [], department: [SWIMMER] });
    hasManagePermission = true;
    hasMembersManage = false;
  });

  it('offers the department’s own beside the built-in ones', async () => {
    hasMembersManage = true;
    await openEdit();

    expect(await screen.findByRole('group', { name: 'This department’s own' })).toBeInTheDocument();
    expect(option('Rescue Swimmer')).toBeEnabled();
    expect(option('EMT')).toBeEnabled();
  });

  it('lets a training officer without Manage members pick only the department’s own, and says why', async () => {
    await openEdit();

    await waitFor(() => expect(option('Rescue Swimmer')).toBeEnabled());
    expect(option('EMT')).toBeDisabled();
    expect(option('Paramedic')).toBeDisabled();
    expect(screen.getByLabelText('Certifies')).toHaveAccessibleDescription(/needs the Manage members permission/);
  });

  it('sends the department’s code when one is picked', async () => {
    const user = await openEdit();

    await waitFor(() => expect(option('Rescue Swimmer')).toBeEnabled());
    await user.selectOptions(screen.getByLabelText('Certifies'), 'Rescue Swimmer');
    await user.click(screen.getByRole('button', { name: /update course/i }));

    await waitFor(() => expect(mockUpdateCourse).toHaveBeenCalled());
    expect(mockUpdateCourse.mock.calls[0]?.[1]).toMatchObject({ grants_qualification: 'dept_rescue_swimmer' });
  });

  it('holds a built-in one already on the course in place for that officer', async () => {
    await openEdit({ grants_qualification: 'emt' });

    // The saved one stays selectable so the rest of the form can be saved;
    // nothing else is, because any change would take EMT off the course.
    await waitFor(() => expect(option('Rescue Swimmer')).toBeDisabled());
    expect(screen.getByLabelText('Certifies')).toHaveValue('emt');
    expect(option('EMT')).toBeEnabled();
    expect(option('Paramedic')).toBeDisabled();
    expect(option('Nothing — this course certifies no qualification')).toBeDisabled();
  });

  it('names a department qualification on the course card', async () => {
    mockGetCourses.mockResolvedValue([{ ...course, grants_qualification: 'dept_rescue_swimmer' }]);
    await renderPage();

    expect(await screen.findByText('Certifies: Rescue Swimmer')).toBeInTheDocument();
  });

  it('does not print the code at a member who cannot read the department’s list', async () => {
    hasManagePermission = false;
    mockGetCourses.mockResolvedValue([{ ...course, grants_qualification: 'dept_rescue_swimmer' }]);
    await renderPage();

    expect(screen.getByText('Certifies: a department qualification')).toBeInTheDocument();
    expect(screen.queryByText(/dept_rescue_swimmer/)).not.toBeInTheDocument();
    expect(mockGetCatalogue).not.toHaveBeenCalled();
  });

  it('keeps a saved one selected when the department’s list cannot be read', async () => {
    mockGetCatalogue.mockRejectedValue(new Error('offline'));
    await openEdit({ grants_qualification: 'dept_rescue_swimmer' });

    expect(screen.getByLabelText('Certifies')).toHaveValue('dept_rescue_swimmer');
  });
});

describe('CourseLibraryPage cards and loads', () => {
  beforeEach(() => {
    hasManagePermission = true;
    hasMembersManage = false;
    mockGetCourses.mockReset();
    mockGetCourses.mockResolvedValue([course]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
    mockGetCatalogue.mockReset();
    mockGetCatalogue.mockResolvedValue({ qualifications: [] });
  });

  it('prints no stray 0 for a course that never expires', async () => {
    mockGetCourses.mockResolvedValue([{ ...course, duration_hours: 4, credit_hours: 1, expiration_months: 0 }]);
    await renderPage();

    expect(screen.queryByText('0')).not.toBeInTheDocument();
    expect(screen.getByText('4h')).toBeInTheDocument();
    expect(screen.getByText('1 credit hour')).toBeInTheDocument();
  });

  it('says the courses could not be loaded, not that there are none', async () => {
    mockGetCourses.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<CourseLibraryPage embedded />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('No courses in your library yet')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Fire Officer I')).toBeInTheDocument();
  });

  it('reloads after the classes dialog is closed with Escape, as with its X', async () => {
    const user = userEvent.setup();
    await renderPage();
    await user.click(screen.getByRole('button', { name: /classes/i }));
    await screen.findByRole('dialog', { name: 'Classes for Fire Officer I' });
    const before = mockGetCourses.mock.calls.length;

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockGetCourses.mock.calls.length).toBe(before + 1);
  });
});
