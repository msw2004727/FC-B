import { useEffect, useRef, useState } from 'preact/hooks';
import type { MemberSearchScope } from '@/features/profile/data/member-search-scope';
import { isValidBlocklistUid, type BlocklistUser } from './event-blocklist-model';

type Status = 'idle' | 'loading' | 'ready' | 'error';

/**
 * 黑名單頁的會員資料。範圍是「全部」時挑人與顯示名字共用同一份名單；
 * 受限時挑人只有好友與關注，名單上的名字另外依代號讀、分開存。
 */
export function useBlocklistUsers(role: string, ownerUid: string) {
  const [users, setUsers] = useState<BlocklistUser[]>([]);
  const [names, setNames] = useState<BlocklistUser[]>([]);
  const [status, setStatus] = useState<Status>('idle');
  const [partial, setPartial] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [scope, setScope] = useState<MemberSearchScope | null>(null);
  const [scopeFailed, setScopeFailed] = useState(false);
  const [namesFailed, setNamesFailed] = useState(false);
  /** 範圍改變就加一：頁面要丟掉已選的人並重讀名字。 */
  const [epoch, setEpoch] = useState(0);
  const [nameRetry, setNameRetry] = useState(0);
  const scopeRef = useRef<MemberSearchScope | null>(null);
  const checking = useRef<Promise<MemberSearchScope | null> | null>(null);
  const generation = useRef(0);
  const pending = useRef<Promise<BlocklistUser[]> | null>(null);
  const loaded = useRef<BlocklistUser[] | null>(null);
  /** 挑人名單被要過：清掉之後重新確認時要補讀。 */
  const wanted = useRef(false);
  const nameCache = useRef(new Map<string, BlocklistUser>());
  const nameRead = useRef(new Set<string>());
  const namesFailedRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const markNames = (failed: boolean): void => {
    namesFailedRef.current = failed;
    setNamesFailed(failed);
  };

  const reset = (): void => {
    generation.current += 1;
    pending.current = null;
    loaded.current = null;
    nameCache.current.clear();
    nameRead.current.clear();
    setUsers([]);
    setNames([]);
    setPartial(false);
    setTruncated(false);
    markNames(false);
    setStatus('idle');
    setEpoch(value => value + 1);
  };

  /** 重新讀開關；和上次不同或讀不到就整份清掉。讀不到回 null。 */
  const readScope = (): Promise<MemberSearchScope | null> => {
    if (checking.current) return checking.current;
    const read = async (): Promise<MemberSearchScope> => (await import('@/features/profile/data/member-search-scope')).readMemberSearchScope(role);
    const run = read().then(next => {
      if (!alive.current) return next;
      if (scopeRef.current !== null && scopeRef.current !== next) reset();
      scopeRef.current = next;
      setScope(next);
      setScopeFailed(false);
      return next;
    }, () => {
      if (!alive.current) return null;
      if (scopeRef.current !== null) reset();
      scopeRef.current = null;
      setScope(null);
      setScopeFailed(true);
      return null;
    }).finally(() => { checking.current = null; });
    checking.current = run;
    return run;
  };

  const readList = async (): Promise<BlocklistUser[]> => {
    const current = scopeRef.current ?? await readScope();
    if (current === null) return [];
    const at = generation.current;
    try {
      let list: BlocklistUser[];
      let isPartial = false;
      let isTruncated = false;
      if (current === 'connections') {
        const { loadConnections } = await import('@/features/profile/data/member-search-scope');
        const { loadAdminUsersByIds } = await import('@/features/admin-users/data/admin-users');
        const connections = await loadConnections(ownerUid);
        list = (await loadAdminUsersByIds(connections.uids)).map(({ uid, name, lineUserId }) => ({ uid, name, lineUserId }));
        isTruncated = connections.truncated;
      } else {
        const { loadAdminUsers } = await import('@/features/admin-users/data/admin-users');
        const result = await loadAdminUsers();
        list = result.users.map(({ uid, name, lineUserId }) => ({ uid, name, lineUserId }));
        isPartial = result.partial;
      }
      if (!alive.current || at !== generation.current) return [];
      setUsers(list);
      setPartial(isPartial);
      setTruncated(isTruncated);
      loaded.current = list;
      setStatus('ready');
      return list;
    } catch {
      if (alive.current && at === generation.current) setStatus('error');
      return [];
    }
  };

  const load = (): Promise<BlocklistUser[]> => {
    wanted.current = true;
    if (namesFailedRef.current) { markNames(false); setNameRetry(value => value + 1); }
    if (loaded.current) return Promise.resolve(loaded.current);
    if (pending.current) return pending.current;
    setStatus('loading');
    const tracked: Promise<BlocklistUser[]> = readList().finally(() => {
      if (pending.current === tracked) pending.current = null;
    });
    pending.current = tracked;
    return tracked;
  };

  /** 名單上的人與加入者的名字。讀不到回 null。 */
  const namesFor = async (ids: readonly string[]): Promise<BlocklistUser[] | null> => {
    const current = scopeRef.current ?? await readScope();
    if (current === null) return null;
    if (current === 'all') return load();
    const at = generation.current;
    // 不是正常代號的不拿去查（照舊顯示代號），免得整批讀取失敗。
    const missing = ids.filter(id => isValidBlocklistUid(id) && !nameRead.current.has(id));
    if (missing.length) {
      try {
        const { loadAdminUsersByIds } = await import('@/features/admin-users/data/admin-users');
        const found = await loadAdminUsersByIds(missing);
        if (!alive.current || at !== generation.current) return null;
        for (const id of missing) nameRead.current.add(id);
        for (const { uid, name, lineUserId } of found) nameCache.current.set(uid, { uid, name, lineUserId });
        setNames([...nameCache.current.values()]);
        markNames(false);
      } catch {
        if (alive.current && at === generation.current) markNames(true);
        return null;
      }
    }
    return [...nameCache.current.values()];
  };

  /** 點進搜尋欄：重新確認範圍；名字或名單之前沒讀到就再讀一次。 */
  const recheck = async (): Promise<void> => {
    if (await readScope() === null || !alive.current) return;
    if (namesFailedRef.current) { markNames(false); setNameRetry(value => value + 1); }
    if (wanted.current && !loaded.current) await load();
  };

  return {
    users,
    names: scope === 'connections' ? names : users,
    status: scopeFailed ? 'error' as const : status,
    partial,
    truncated: scope === 'connections' && truncated,
    scope,
    /** 範圍讀不到，或受限時名字讀不到：現有名單不顯示。 */
    listFailed: scopeFailed || (scope === 'connections' && namesFailed),
    epoch,
    nameRetry,
    readScope,
    load,
    namesFor,
    recheck,
  };
}
