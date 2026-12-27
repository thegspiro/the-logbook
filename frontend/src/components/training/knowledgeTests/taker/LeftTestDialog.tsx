import { Modal } from '@/components/Modal';
import type { KnowledgeAttempt } from '@/types/knowledgeTest';
import { leaveWarning, type useStayInTest } from './useStayInTest';

const stayOpen = () => undefined;

/** Covers an open test until the member who left it says they are back. */
export function LeftTestDialog({
  attempt,
  stay,
}: {
  attempt: KnowledgeAttempt;
  stay: ReturnType<typeof useStayInTest>;
}) {
  const left = stay.hold === 'left';
  const count = attempt.leave_count;
  return (
    <Modal
      isOpen
      size="md"
      title={left ? 'You left the test' : 'Return to full screen'}
      onClose={stayOpen}
      closeOnEscape={false}
      showCloseButton={false}
      footer={
        <div className="flex justify-end">
          <button type="button" className="btn-primary" disabled={stay.returning} onClick={() => void stay.comeBack()}>
            {stay.returning ? 'Returning…' : 'Return to the test'}
          </button>
        </div>
      }
    >
      <div className="text-theme-text-secondary space-y-3">
        {left ? (
          <>
            {stay.counted && (
              <p className="text-theme-text-primary font-semibold">
                You have left this test {count === 1 ? 'once' : `${count} times`}.
              </p>
            )}
            <p>
              {stay.counted
                ? leaveWarning(count, attempt.leave_limit)
                : 'Switching to another tab, app or window counts as leaving.'}
            </p>
            {attempt.expires_at && <p>The clock keeps running while you are away.</p>}
          </>
        ) : (
          <p>Choosing a file ended full screen. This does not count as leaving.</p>
        )}
        {stay.error && (
          <p className="text-theme-alert-danger-text text-sm" role="alert">
            {stay.error}
          </p>
        )}
      </div>
    </Modal>
  );
}
