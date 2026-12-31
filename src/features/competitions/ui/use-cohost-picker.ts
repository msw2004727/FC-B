import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  getUserDirectory,
  loadUserDirectory,
  onUserDirectoryChange,
  searchUserDirectory,
  verifyUserDirectorySelection,
} from '@/features/events/data/user-directory';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import { isDirectoryCapped, isDirectoryLimited } from '@/features/events/data/directory-scope-text';
import { useViewer } from '@/features/profile/data/viewer';
import { COHOST_MAX } from '../data/cohost';

export interface PickedUser { uid: string; name: string }

export interface CoHostPickerApi {
  query: string;
  setQuery(q: string): void;
  /** query 去空白後非空才有；排除 excludeUids 與已選的人；最多 5 筆。 */
  suggestions: readonly DirectoryUser[];
  /** 目錄載入狀態：enabled 為 false、或還沒輸入過搜尋字時是 'idle'。 */
  dirState: 'idle' | 'loading' | 'ready' | 'failed';
  /** 只能找好友與關注。 */
  limited: boolean;
  /** 受限名單超過上限。 */
  truncated: boolean;
  /** 搜尋欄取得焦點：載入過才重新確認範圍。 */
  onFocus(): void;
  picked: readonly PickedUser[];
  /** 驗證後加入已選；回 true 才算加入。已滿（remaining 0）、已排除、已選、驗證失敗、回應過期都回 false。成功後清空 query。 */
  pick(uid: string): Promise<boolean>;
  unpick(uid: string): void;
  /** 清空已選與 query，並作廢進行中的驗證。 */
  reset(): void;
  verifying: boolean;
  /** 最近一次驗證失敗（下次 pick 或 setQuery 時清掉）。 */
  verifyFailed: boolean;
  /** max - existingCount - picked.length，最小 0。 */
  remaining: number;
}

export function useCoHostPicker(opts: {
  enabled: boolean;
  excludeUids: readonly string[];
  existingCount: number;
  max?: number;
  /** 建立表單用（第 1.5 批）：換步驟時元件會卸載，已選的人由父層保存；掛載時用它當初值，之後每次變動回報。 */
  initialPicked?: readonly PickedUser[];
  onPickedChange?: (picked: readonly PickedUser[]) => void;
  /** 驗證中開始／結束時同步回報（與 verifying 同一批更新；用 effect 會晚一拍，協辦人 1.5 批延後項）。 */
  onVerifyingChange?: (verifying: boolean) => void;
}): CoHostPickerApi {
  const max = opts.max ?? COHOST_MAX;
  const viewer = useViewer();
  /** 每次重試或重新確認 +1。 */
  const [attempt, setAttempt] = useState(0);
  const [query, setQueryState] = useState('');
  const [picked, setPicked] = useState<readonly PickedUser[]>(() => opts.initialPicked ?? []);
  const [dirState, setDirState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [users, setUsers] = useState<readonly DirectoryUser[]>([]);
  const [verifying, setVerifying] = useState(false);
  const [verifyFailed, setVerifyFailed] = useState(false);
  // 第一次輸入搜尋字才載入會員目錄（listUserDirectory）：主辦沒用到選人時不多打一次 Callable（建立成功頁、人員頁都一樣）。
  const [armed, setArmed] = useState(false);

  // session 計數：pick 開始、reset、unpick、卸載都 +1；驗證回來時計數不同就丟棄。
  const sessionRef = useRef(0);
  const mountedRef = useRef(true);
  const inflightRef = useRef(false);
  const latestRef = useRef({ opts, max, picked });
  latestRef.current = { opts, max, picked };
  const markVerifying = (value: boolean): void => {
    setVerifying(value);
    latestRef.current.opts.onVerifyingChange?.(value);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
    };
  }, []);

  // 名單清掉就立刻丟掉手上這份；新名單回來（或失敗）再換上。
  const watching = useRef(false);
  watching.current = opts.enabled && armed;
  useLayoutEffect(() => onUserDirectoryChange((change) => {
    if (!watching.current) return;
    setUsers(change === 'cleared' ? [] : getUserDirectory());
    setDirState(change === 'cleared' ? 'loading' : change === 'loaded' ? 'ready' : 'failed');
  }), []);

  useEffect(() => {
    if (!opts.enabled || !armed) {
      setDirState('idle');
      return;
    }
    let alive = true;
    setDirState(previous => previous === 'ready' ? previous : 'loading');
    const load = async (): Promise<void> => {
      let ok = false;
      try {
        ok = await loadUserDirectory({ recheck: true });
      } catch {
        ok = false;
      }
      if (!alive) return;
      if (!ok) {
        setUsers(getUserDirectory());
        setDirState('failed');
        return;
      }
      setUsers(getUserDirectory());
      setDirState('ready');
    };
    // load 已自行處理拒絕；保留最後防線，避免事件外未處理拒絕。
    load().catch(() => undefined);
    return () => { alive = false; };
  }, [opts.enabled, armed, attempt]);

  const setQuery = (q: string): void => {
    setQueryState(q);
    setVerifyFailed(false);
    if (!q.trim()) return;
    if (!armed) setArmed(true);
    else if (dirState === 'failed') setAttempt(value => value + 1);
  };

  const onFocus = (): void => {
    if (armed) setAttempt(value => value + 1);
  };

  const pick = async (rawUid: string): Promise<boolean> => {
    const uid = String(rawUid || '').trim();
    if (!uid) return false;
    const latest = latestRef.current;
    if (!latest.opts.enabled) return false;
    if (inflightRef.current) return false;
    if (latest.opts.excludeUids.includes(uid)) return false;
    if (latest.picked.some(p => p.uid === uid)) return false;
    const remainingNow = latest.max - latest.opts.existingCount - latest.picked.length;
    if (remainingNow <= 0) return false;

    const session = ++sessionRef.current;
    inflightRef.current = true;
    setVerifyFailed(false);
    markVerifying(true);
    try {
      const result = await verifyUserDirectorySelection([uid]);
      if (!mountedRef.current || session !== sessionRef.current) return false;
      const user = result.users.find(u => u.uid === uid);
      if (!result.ok || !user) {
        setVerifyFailed(true);
        return false;
      }
      const now = latestRef.current;
      const remainingAfter = now.max - now.opts.existingCount - now.picked.length;
      if (remainingAfter <= 0) return false;
      if (now.opts.excludeUids.includes(uid)) return false;
      if (now.picked.some(p => p.uid === uid)) return false;
      // 同一批更新裡回報父層（不用 effect：effect 晚一拍，使用者緊接著按「建立」會拿到舊名單）
      const next = [...now.picked, { uid, name: user.name || user.displayName }];
      latestRef.current = { ...now, picked: next };
      setPicked(next);
      now.opts.onPickedChange?.(next);
      setQueryState('');
      return true;
    } catch {
      if (mountedRef.current && session === sessionRef.current) setVerifyFailed(true);
      return false;
    } finally {
      if (mountedRef.current && session === sessionRef.current) {
        markVerifying(false);
        inflightRef.current = false;
      }
    }
  };

  const unpick = (uid: string): void => {
    sessionRef.current += 1;
    inflightRef.current = false;
    const next = latestRef.current.picked.filter(p => p.uid !== uid);
    latestRef.current = { ...latestRef.current, picked: next };
    setPicked(next);
    latestRef.current.opts.onPickedChange?.(next);
    setVerifyFailed(false);
    markVerifying(false);
  };

  const reset = (): void => {
    sessionRef.current += 1;
    inflightRef.current = false;
    latestRef.current = { ...latestRef.current, picked: [] };
    setPicked([]);
    latestRef.current.opts.onPickedChange?.([]);
    setQueryState('');
    setVerifyFailed(false);
    markVerifying(false);
  };

  const suggestions = useMemo<readonly DirectoryUser[]>(() => {
    if (!opts.enabled) return [];
    const q = query.trim();
    if (!q) return [];
    const excluded = new Set<string>();
    for (const u of opts.excludeUids) excluded.add(u);
    for (const p of picked) excluded.add(p.uid);
    return searchUserDirectory(users, q, [...excluded]);
  }, [opts.enabled, query, users, opts.excludeUids, picked]);

  const remaining = Math.max(0, max - opts.existingCount - picked.length);

  return {
    query,
    setQuery,
    suggestions,
    dirState,
    limited: isDirectoryLimited(viewer),
    truncated: isDirectoryCapped(viewer.uid),
    onFocus,
    picked,
    pick,
    unpick,
    reset,
    verifying,
    verifyFailed,
    remaining,
  };
}
