import { useState } from 'react';
import { Modal } from '@/components/Modal';
import type { KnowledgeTest } from '@/types/knowledgeTest';
import { canUseFullScreen } from './fullScreen';

/** The rules, agreed to before the paper is drawn and the clock starts. */
export function StartTestDialog({
  test,
  starting,
  onStart,
  onClose,
}: {
  test: KnowledgeTest;
  starting: boolean;
  onStart: () => void;
  onClose: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const limit = test.leave_limit;
  return (
    <Modal
      isOpen
      size="md"
      title={`Before you start: ${test.name}`}
      onClose={() => {
        if (!starting) onClose();
      }}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={starting} onClick={onClose}>
            Not now
          </button>
          <button type="button" className="btn-primary" disabled={!agreed || starting} onClick={onStart}>
            {starting ? 'Starting…' : 'Start the test'}
          </button>
        </div>
      }
    >
      <div className="text-theme-text-secondary space-y-3">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            {test.active_question_count} question{test.active_question_count === 1 ? '' : 's'}. You need{' '}
            {test.effective_passing_score}% to pass.
          </li>
          <li>
            {test.time_limit_minutes
              ? `You have ${test.time_limit_minutes} minute${test.time_limit_minutes === 1 ? '' : 's'}. The clock keeps running if you leave.`
              : 'There is no time limit.'}
          </li>
          {canUseFullScreen() && <li>The test opens in full screen. Stay in full screen until you submit.</li>}
          <li>Switching to another tab, app or window, reloading, or going back counts as leaving the test.</li>
          <li>
            {limit === null
              ? 'Each time you leave is recorded, and your training officer can see it.'
              : limit === 1
                ? 'If you leave, your test is submitted as it stands.'
                : `Each time you leave is recorded. Leaving ${limit} times submits your test as it stands.`}
          </li>
          <li>Copy and paste are off.</li>
        </ul>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="form-checkbox mt-1"
            checked={agreed}
            disabled={starting}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          <span>I am ready to finish this test in one sitting.</span>
        </label>
      </div>
    </Modal>
  );
}
