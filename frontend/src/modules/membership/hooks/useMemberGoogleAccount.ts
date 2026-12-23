import { useCallback, useEffect, useRef, useState } from 'react';
import { googleAccountService } from '../services/googleAccountService';
import type { GoogleAccount } from '../types/googleAccount';

interface MemberGoogleAccountState {
  account: GoogleAccount | null;
  setAccount: (account: GoogleAccount | null) => void;
  reload: () => Promise<void>;
}

/**
 * The member's account, fetched once by the page so its layout can tell
 * whether there is anything to show before reserving a column for it.
 * Failures read as "no account": this panel is optional and must never block
 * the profile.
 */
export function useMemberGoogleAccount(userId: string | undefined, enabled: boolean): MemberGoogleAccountState {
  const [account, setAccount] = useState<GoogleAccount | null>(null);

  // Only the latest request may answer: moving to another member's profile
  // while one is in flight showed the previous member's account on it.
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const request = ++requestRef.current;
    if (!userId || !enabled) {
      setAccount(null);
      return;
    }
    try {
      const data = await googleAccountService.get(userId);
      if (request === requestRef.current) setAccount(data.account);
    } catch {
      if (request === requestRef.current) setAccount(null);
    }
  }, [userId, enabled]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { account, setAccount, reload };
}
