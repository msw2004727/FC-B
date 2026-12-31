import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  getUserDirectory,
  getUserDirectoryOwner,
  getUserDirectoryScope,
  loadUserDirectory,
  onUserDirectoryChange,
  searchUserDirectory,
  verifyUserDirectorySelection,
} from '@/features/events/data/user-directory';
import type { DirectoryUser } from '@/features/events/data/user-directory';
import type { MemberSearchScope } from '@/features/profile/data/member-search-scope';
import { directoryLoadFailedText } from '@/features/events/data/directory-scope-text';
import { toast } from '@/ui/Toast';

export interface StaffPickerApi {
  query: string;
  setQuery(q: string): void;
  suggestions: DirectoryUser[];
  pick(uid: string): Promise<{ uid: string; name: string } | null>;
  verifying: boolean;
  /** 搜尋欄取得焦點：重新確認名單範圍，載入失敗時重試。 */
  onFocus?(): void;
}

interface StaffPickerOptions {
  excludeUids: string[];
  enabled: boolean;
  /** T-090：有值時只能從這些 UID 中選（自建俱樂部只能選現有成員）；null／未給＝不限。 */
  allowUids?: readonly string[] | null;
  /** 名錄以外的候選（已載入的俱樂部成員）；同一人以名錄那筆為準。 */
  extraUsers?: readonly DirectoryUser[];
}

export function mergeStaffUsers(
  users: readonly DirectoryUser[],
  extra: readonly DirectoryUser[],
): readonly DirectoryUser[] {
  if (extra.length === 0) return users;
  const known = new Set(users.map(user => user.uid));
  return [...users, ...extra.filter(user => !known.has(user.uid))];
}

/**
 * 一次表單開啟共用一個 scope，避免三個 picker 各自載入及重複提示。
 * scope 身分改變後，舊載入／驗證結果不得提交。
 */
export interface StaffDirectoryScope {
  active: boolean;
  users: readonly DirectoryUser[];
  ready: boolean;
  /** 最近一次成功載入的名單範圍。 */
  listScope: MemberSearchScope | null;
  failed: boolean;
  /** 本次開啟後名單成功載入過。 */
  succeeded: boolean;
  /** silent：打字時的重試，失敗不重複跳提示。 */
  refresh(silent?: boolean): void;
}

/** 每個 scope 的第一次載入；不放進公開型別。 */
const initialLoads = new WeakMap<StaffDirectoryScope, () => Promise<void>>();
const watchers = new WeakMap<StaffDirectoryScope, () => () => void>();

export function useStaffDirectory(
  enabled: boolean,
  identity: string,
  uid?: string | null,
): StaffDirectoryScope {
  const [, redraw] = useState(0);
  const scope = useMemo<StaffDirectoryScope>(() => {
    let loading = false;
    const value: StaffDirectoryScope = {
      active: false,
      // 別的帳號載入的名單不拿來用。
      users: enabled && uid && getUserDirectoryOwner() === uid ? getUserDirectory() : [],
      ready: false,
      listScope: null,
      failed: false,
      succeeded: false,
      refresh(silent) {
        if (!value.active || loading) return;
        // load 已自行處理 loader 的拒絕；保留最後防線，避免事件外未處理拒絕。
        run({ recheck: true }, silent).catch(() => undefined);
      },
    };
    const run = async (options?: { recheck: boolean }, silent?: boolean): Promise<void> => {
      loading = true;
      let loaded = false;
      try {
        loaded = await (options ? loadUserDirectory(options) : loadUserDirectory());
      } catch {
        loaded = false;
      }
      loading = false;
      if (!value.active) return;
      value.users = getUserDirectory();
      value.ready = true;
      value.failed = !loaded;
      if (loaded) {
        value.listScope = getUserDirectoryScope() ?? null;
        value.succeeded = true;
      } else if (!silent) toast.show({ message: directoryLoadFailedText(), tone: 'error' });
      redraw(count => count + 1);
    };
    initialLoads.set(value, () => run());
    watchers.set(value, () => onUserDirectoryChange((change) => {
      if (!value.active) return;
      value.users = change === 'cleared' ? [] : getUserDirectory();
      if (change === 'loaded') {
        value.listScope = getUserDirectoryScope() ?? null;
        value.succeeded = true;
      }
      if (change !== 'cleared') value.failed = change === 'failed';
      redraw(count => count + 1);
    }));
    return value;
  }, [enabled, identity]);

  useLayoutEffect(() => {
    scope.active = enabled;
    if (!enabled) return;
    const unwatch = watchers.get(scope)?.();
    initialLoads.get(scope)?.().catch(() => undefined);

    return () => {
      unwatch?.();
      scope.active = false;
    };
  }, [enabled, scope]);

  return scope;
}

/** 表單內部共用目錄；公開獨立 picker 請使用 useStaffPicker。 */
export function useScopedStaffPicker(
  opts: StaffPickerOptions,
  scope: StaffDirectoryScope,
): StaffPickerApi {
  const [query, setQueryState] = useState('');
  const [verifying, setVerifying] = useState(false);
  const sequence = useRef(0);
  const mounted = useRef(false);
  const latest = useRef({ opts, scope });
  latest.current = { opts, scope };

  useLayoutEffect(() => {
    mounted.current = true;
    sequence.current += 1;
    setQueryState('');
    setVerifying(false);
    return () => {
      mounted.current = false;
      sequence.current += 1;
    };
  }, [scope, opts.enabled]);

  const setQuery = (value: string): void => {
    if (!mounted.current || !scope.active) return;
    setQueryState(value);
    if (value.trim() && scope.failed) scope.refresh(true);
  };

  const pick = async (rawUid: string): Promise<{ uid: string; name: string } | null> => {
    const uid = rawUid.trim();
    const allow = latest.current.opts.allowUids;
    if (
      !uid || !mounted.current || !scope.active || !latest.current.opts.enabled
      || latest.current.scope !== scope || latest.current.opts.excludeUids.includes(uid)
      || (allow && !allow.includes(uid))
    ) return null;

    const request = ++sequence.current;
    const current = (): boolean =>
      mounted.current
      && scope.active
      && latest.current.scope === scope
      && latest.current.opts.enabled
      && request === sequence.current;

    setVerifying(true);
    try {
      const result = await verifyUserDirectorySelection([uid]);
      if (!current()) return null;
      const user = result.users.find(item => item.uid === uid);
      if (!result.ok || result.missingUids.includes(uid) || !user) {
        toast.show({
          message: '無法確認此使用者，請重新搜尋後再試',
          tone: 'error',
        });
        return null;
      }
      if (latest.current.opts.excludeUids.includes(uid)) return null;
      scope.users = getUserDirectory();
      return { uid, name: user.name || user.displayName };
    } catch {
      if (current()) {
        toast.show({
          message: '無法確認此使用者，請重新搜尋後再試',
          tone: 'error',
        });
      }
      return null;
    } finally {
      if (current()) setVerifying(false);
    }
  };

  const normalizedQuery = query.trim().toLowerCase();
  // B searchUserDirectory 另比對 displayName，比 A 寬；先依 A 過濾，
  // 再交由 B 截取前五筆，避免 displayName-only 命中吃掉五筆名額。
  const allowUids = opts.allowUids;
  const candidates = mergeStaffUsers(scope.users, opts.extraUsers ?? []).filter(user =>
    (!allowUids || allowUids.includes(user.uid))
    && (user.name.toLowerCase().includes(normalizedQuery)
      || user.uid.toLowerCase().includes(normalizedQuery)
      // 只限現有成員時（自建俱樂部）名單顯示 LINE 名稱，也要用它搜得到；候選已限成員，不會被非成員吃名額。
      || (!!allowUids && user.displayName.toLowerCase().includes(normalizedQuery))),
  );

  return {
    query,
    setQuery,
    suggestions: opts.enabled && normalizedQuery
      ? searchUserDirectory(candidates, normalizedQuery, opts.excludeUids)
      : [],
    pick,
    verifying,
    onFocus: () => scope.refresh(),
  };
}

export function useStaffPicker(opts: {
  excludeUids: string[];
  enabled: boolean;
}): StaffPickerApi {
  const scope = useStaffDirectory(opts.enabled, 'standalone');
  return useScopedStaffPicker(opts, scope);
}
