// 權限管理頁的共用狀態：層級內容、草稿、確認視窗。草稿離開頁面後保留在記憶體，回來還在；重新整理才會消失。
import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '@/ui/Toast';
import { loadRoleCounts, loadRoles, saveRoles, type RolesLoad } from '../data/perm-api';
import { applyDraft, diffDraft, diffSize, grantOn, rolesOn, tidyDraft, type GrantView, type Diff, type Draft, type RoleDocs, type RoleView } from '../data/perm-model';
import type { PermissionRoleChange } from '@/data/contract/callables';
import type { Review, ReviewSend } from './ReviewDialog';

/** 「剛才有人改過」：別人的變更與我的變更。 */
export interface Conflict { who: string; theirs: Diff; mine: Diff; onDrop: () => void; onMerge: () => void }
export type RoleDrafts = Readonly<Record<string, Draft>>;
export interface GrantDraft { name: string; draft: Draft; days: 1 | 7 | 30 | null; renew: boolean; setEnabled?: boolean }

export type GrantDrafts = Readonly<Record<string, GrantDraft>>;
/** 真的有要改的才算；只選了期限不算。 */
export const isDirty = (item: GrantDraft): boolean => Object.keys(item.draft).length > 0 || item.renew || item.setEnabled !== undefined;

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
  const alive = useRef(true);
  const docsRef = useRef<RoleDocs>({});
  if (load) docsRef.current = load.docs;
  memory = { uid, roles: drafts, grants: grantDrafts };

  const reload = async (): Promise<RolesLoad> => {
    const next = await loadRoles();
    docsRef.current = next.docs;
    if (alive.current) {
      setLoad(next); setFailed(false);
      setDrafts(all => Object.fromEntries(Object.entries(all).map(([role, draft]) => [role, tidyDraft(rolesOn(role, next.docs[role]), draft)])));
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
  /** 重讀這位會員後，拿掉已經和最新內容相同的草稿。 */
  const tidyGrant = (grant: GrantView): void => setGrantDrafts(all => {
    const item = all[grant.uid];
    return item ? { ...all, [grant.uid]: { ...item, draft: tidyDraft(grantOn(grant), item.draft), renew: item.renew && Object.keys(grant.expiry).length > 0 } } : all;
  });
  const apply = (next: Record<string, RoleView>): void => {
    docsRef.current = { ...docsRef.current, ...next };
    if (alive.current) setLoad(prev => prev && ({ ...prev, docs: { ...prev.docs, ...next } }));
  };
  /** 送出層級變更並更新畫面。before 要給「確認當下看到的內容」，不能拿送出時的，否則後端比對不出別人的變更。重送時後端不回內容，改用重讀。 */
  const commit = async (changes: PermissionRoleChange[], input: Pick<ReviewSend, 'requestId' | 'reason'>,
    confirmed: { role: string; code: string }[], restoredFrom?: string): Promise<void> => {
    const saved = await saveRoles({
      requestId: input.requestId, confirmed, changes,
      ...(input.reason ? { reason: input.reason } : {}), ...(restoredFrom ? { restoredFrom } : {}),
    });
    if (saved) apply(saved);
    else await reload();
  };
  /** 重讀後說明發生什麼事；重讀也失敗就請使用者重試。 */
  const refresh = async (message: string): Promise<void> => {
    try { await reload(); toast.show({ message, tone: 'info' }); }
    catch { toast.show({ message: '讀取失敗，請再試一次', tone: 'error' }); }
  };
  return {
    docs, ready: load !== null, failed, start, reload, refresh, counts, alive,
    drafts, setDraft, grantDrafts, setGrantDraft, tidyGrant, review, setReview, conflict, setConflict, commit, docsRef,
    effective: (role: string) => applyDraft(rolesOn(role, docs[role]), drafts[role] ?? {}),
    pending: (role: string) => diffDraft(rolesOn(role, docs[role]), drafts[role] ?? {}),
  };
}
export type Perm = ReturnType<typeof usePerm>;
