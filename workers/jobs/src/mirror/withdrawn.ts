// The last message of a session its candidate withdrew from during the test (specs/m3b-candidate-experience.md §3.6, W0-10,
// W0-24). Stream D3 replaces this stub. Until then it fails, so a message is retried and then dead-lettered, never acked
// without its withdrawal.
import type { SessionWithdrawnMessage } from '@trace/shared/contracts/candidate';
import type { SqlTx } from '@trace/shared/jobs';

export const runWithdrawn = (
  message: SessionWithdrawnMessage,
  deps: { tx: SqlTx },
): Promise<void> => {
  void message;
  void deps;
  return Promise.reject(new Error('withdrawn_not_implemented'));
};
