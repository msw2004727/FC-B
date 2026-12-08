import { useEffect, useState } from 'preact/hooks';

/**
 * 好友快取的延後載入（plan-v2 §12.1：不得在入口靜態 import friends-cache）。
 * 第一次用到才動態 import；之後同一份模組共用，並訂閱變動讓畫面跟著樂觀狀態更新。
 */
type FriendsModule = typeof import('./friends-cache');

let loaded: FriendsModule | null = null;
let loading: Promise<FriendsModule> | null = null;

export function loadFriendsModule(): Promise<FriendsModule> {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    loading = import('./friends-cache').then((m) => {
      loaded = m;
      return m;
    });
    loading.catch(() => {
      loading = null;
    });
  }
  return loading;
}

/** 回傳已載入的模組（未載入為 null），並在快取變動時重畫。owner 有值時順手讀 graph（每工作階段 1 次）。 */
export function useFriends(owner: string | null | undefined, options: { force?: boolean } = {}): FriendsModule | null {
  const [mod, setMod] = useState<FriendsModule | null>(loaded);
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | null = null;
    loadFriendsModule()
      .then((m) => {
        if (!alive) return;
        setMod(m);
        unsubscribe = m.subscribeFriends(() => setTick((n) => n + 1));
        if (owner) m.loadGraph(owner, { force: options.force }).catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      unsubscribe?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);
  return mod;
}
