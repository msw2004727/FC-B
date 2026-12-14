import { useEffect, useState } from 'preact/hooks';
import {
  ensureBlockList,
  getBlockedList,
  isBlockBusy,
  isBlocked,
  isBlockListLoaded,
  subscribeBlocks,
} from './block-store';
import type { BlockedPerson } from './block-store';

/** 訂閱封鎖名單；enabled 時觸發 ensureBlockList（每工作階段最多 1 讀）。回傳每次變動都是新物件。 */
export function useBlocks(enabled = true): {
  loaded: boolean;
  isBlocked: (uid: string) => boolean;
  list: BlockedPerson[];
  isBusy: (uid: string) => boolean;
} {
  const [, bump] = useState(0);

  useEffect(() => {
    const unsub = subscribeBlocks(() => bump((v) => v + 1));
    return unsub;
  }, []);

  useEffect(() => {
    if (enabled) ensureBlockList().catch(() => undefined);
  }, [enabled]);

  return {
    loaded: isBlockListLoaded(),
    isBlocked,
    list: getBlockedList(),
    isBusy: isBlockBusy,
  };
}
