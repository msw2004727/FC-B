// 權限管理頁的共用狀態：層級內容、草稿、確認視窗。草稿離開頁面後保留在記憶體，回來還在；重新整理才會消失。
import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '@/ui/Toast';
import { isUnsure, loadGrants, loadRoleCounts, loadRoles, saveGrant, saveRoles, type GrantSave, type RolesLoad } from '../data/perm-api';
import { applyDraft, diffDraft, diffSize, grantOn, rolesOn, tidyDraft, type GrantView, type Diff, type Draft, type RoleDocs, type RoleView } from '../data/perm-model';
import type { PermissionRoleChange } from '@/data/contract/callables';
import type { Review, ReviewSend } from './ReviewDialog';

/** 「剛才有人改過」：別人的變更與我的變更；notes 是開關以外的變更。 */
export interface Conflict {
  who: string; theirs: Diff; mine: Diff; theirNotes: string[]; mineNotes: string[]; onDrop: () => void; onMerge: () => void;
}
export type RoleDrafts = Readonly<Record<string, Draft>>;
export interface GrantDraft { name: string; draft: Draft; days: 1 | 7 | 30 | null; renew: boolean }

export type GrantDrafts = Readonly<Record<string, GrantDraft>>;
/** 真的有要改的才算；只選了期限不算。 */
export const isDirty = (item: GrantDraft): boolean => Object.keys(item.draft).length > 0 || item.renew;

interface Memory { uid: string; roles: RoleDrafts; grants: GrantDrafts }
let memory: Memory | null = null;
export const forgetDrafts = (): void => { memory = null; };

export function usePerm(uid: string) {
  if (memory?.uid !== uid) memory = { uid, roles: {}, grants: {} };
  const [load, setLoad] = useState<RolesLoad | null>(null);
  const [failed, setFailed] = useState(false);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [drafts, setDrafts] = useState<RoleDrafts>(memory!.roles);
  const [grantDrafts, setGrantDrafts] = useState<GrantDrafts>(memory!.grants);
  const [review, setReview] = useState<Review | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  /** 每送出一次存檔（成功或結果不明）加一。 */
  const [saves, setSaves] = useState(0);
  const alive = useRef(true);
  const docsRef = useRef<RoleDocs>({});
  if (load) docsRef.current = load.docs;
  memory = { uid, roles: drafts, grants: grantDrafts };

  const tidyRoles = (next: RoleDocs): void => setDrafts(all =>
    Object.fromEntries(Object.entries(all).map(([role, draft]) => [role, tidyDraft(rolesOn(role, next[role]), draft)])));
  const reload = async (): Promise<RolesLoad> => {
    const next = await loadRoles();
    docsRef.current = next.docs;
    if (alive.current) {
      setLoad(next); setFailed(false);
      tidyRoles(next.docs);
    }
    return next;
  };
  const start = (): void => {
    setFailed(false);
    reload().catch(() => { if (alive.current) setFailed(true); });
  };
  const pendingOf = (docs: RoleDocs, all: RoleDrafts): number =>
    Object.entries(all).reduce((sum, [role, draft]) => sum + diffSize(diffDraft(rolesOn(role, docs[role]), draft)), 0);
  const leave = useRef(() => {});
  leave.current = () => {
    const left = pendingOf(docsRef.current, drafts) + Object.values(grantDrafts).filter(isDirty).length;
    if (left) toast.show({ message: '有變更還沒儲存，回到這頁可以繼續', tone: 'info' });
  };
  useEffect(() => {
    alive.current = true;
    start();
    // 人數讀不到不影響調整權限，只是不顯示人數。
    loadRoleCounts().then(value => { if (alive.current) setCounts(value); }, () => undefined);
    return () => { alive.current = false; leave.current(); };
  }, []);

  const docs = load?.docs ?? {};
  const setDraft = (role: string, draft: Draft): void => setDrafts(all => ({ ...all, [role]: draft }));
  const setGrantDraft = (target: string, draft: GrantDraft | null): void => setGrantDrafts(all => {
    const { [target]: _, ...rest } = all;
    return draft ? { ...rest, [target]: draft } : rest;
  });
  /** 重讀這位會員後，拿掉已經和最新內容相同的草稿；暫停或刪除申請中只留要關的。saved＝剛剛是自己存好的。 */
  const tidyGrant = (grant: GrantView, saved = false): void => setGrantDrafts(all => {
    const item = all[grant.uid];
    if (!item) return all;
    const closeOnly = !grant.enabled || grant.deleting;
    const draft = closeOnly ? Object.fromEntries(Object.entries(item.draft).filter(([, value]) => !value)) : item.draft;
    return {
      ...all, [grant.uid]: {
        ...item, draft: tidyDraft(grantOn(grant), draft), days: saved ? null : item.days,
        renew: !saved && !closeOnly && item.renew && Object.keys(grant.expiry).length > 0,
      },
    };
  });
  const apply = (next: Record<string, RoleView>): void => {
    docsRef.current = { ...docsRef.current, ...next };
    if (!alive.current) return;
    setLoad(prev => prev && ({ ...prev, docs: { ...prev.docs, ...next } }));
    tidyRoles(docsRef.current);
  };
  const counted = async <T,>(job: Promise<T>): Promise<T> => {
    try {
      const result = await job;
      setSaves(n => n + 1);
      return result;
    } catch (error) {
      if (isUnsure(error)) setSaves(n => n + 1);
      throw error;
    }
  };
  /**
   * 送出層級變更並更新畫面。before 要給「確認當下看到的內容」，不能拿送出時的，否則後端比對不出別人的變更。
   * 重送時後端不回內容，改用重讀；回 false＝已經存好，但重讀失敗，畫面改成讀取失敗。
   */
  const commit = async (changes: PermissionRoleChange[], input: Pick<ReviewSend, 'requestId' | 'reason'>,
    confirmed: { role: string; code: string }[], restoredFrom?: string): Promise<boolean> => {
    const saved = await counted(saveRoles({
      requestId: input.requestId, confirmed, changes,
      ...(input.reason ? { reason: input.reason } : {}), ...(restoredFrom ? { restoredFrom } : {}),
    }));
    if (saved) { apply(saved); return true; }
    try { await reload(); return true; } catch {
      if (alive.current) { setLoad(null); setFailed(true); }
      return false;
    }
  };
  /** 送出個別授權並整理草稿；回最新內容，重讀失敗回 null（已經存好）。 */
  const commitGrant = async (input: GrantSave, base: GrantView): Promise<GrantView | null> => {
    const saved = await counted(saveGrant(input));
    const latest = saved ? { ...base, ...saved }
      : await loadGrants(input.uid).then(res => res.items[0] ?? null, () => null);
    if (latest) tidyGrant(latest, true);
    else setGrantDrafts(all => (all[input.uid] ? { ...all, [input.uid]: { ...all[input.uid]!, renew: false, days: null } } : all));
    return latest;
  };
  /** 重讀後說明發生什麼事；重讀也失敗就請使用者重試。 */
  const refresh = async (message: string): Promise<void> => {
    try { await reload(); toast.show({ message, tone: 'info' }); }
    catch { toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }); }
  };
  return {
    docs, ready: load !== null, failed, start, reload, refresh, counts, alive, saves,
    drafts, setDraft, grantDrafts, setGrantDraft, tidyGrant, review, setReview, conflict, setConflict, commit, commitGrant, docsRef,
    effective: (role: string) => applyDraft(rolesOn(role, docs[role]), drafts[role] ?? {}),
    pending: (role: string) => diffDraft(rolesOn(role, docs[role]), drafts[role] ?? {}),
  };
}
export type Perm = ReturnType<typeof usePerm>;
