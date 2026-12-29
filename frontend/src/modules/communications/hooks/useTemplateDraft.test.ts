import { useLayoutEffect } from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EmailTemplate } from '../types';
import { useTemplateDraft } from './useTemplateDraft';

const template = (over: Partial<EmailTemplate> = {}) =>
  ({ id: 'tmpl-1', subject: 'Reminder', html_body: '<p>Hi</p>', ...over }) as EmailTemplate;

describe('useTemplateDraft', () => {
  it('never puts the editor on screen without the template it opened', () => {
    const shown: string[] = [];
    const { rerender } = renderHook(
      ({ current }: { current: EmailTemplate | null }) => {
        const draft = useTemplateDraft(current);
        useLayoutEffect(() => {
          shown.push(draft.subject);
        });
        return draft;
      },
      { initialProps: { current: null as EmailTemplate | null } }
    );
    rerender({ current: template() });
    rerender({ current: template({ id: 'tmpl-2', subject: 'Welcome' }) });
    // Typing into a field that had not been filled yet was mixed into it.
    expect([...new Set(shown)]).toEqual(['', 'Reminder', 'Welcome']);
    expect(shown).toEqual(['', 'Reminder', 'Welcome']);
  });

  it('keeps what was typed when the same template comes back from a refetch', () => {
    const { result, rerender } = renderHook(({ current }) => useTemplateDraft(current), {
      initialProps: { current: template() },
    });
    act(() => result.current.setSubject('Tomorrow'));
    rerender({ current: template({ is_active: false }) });
    expect(result.current.subject).toBe('Tomorrow');
    rerender({ current: template({ subject: 'Saved' }) });
    expect(result.current.subject).toBe('Saved');
  });
});
