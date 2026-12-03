// 俱樂部小組面板（2026-12-02，照站長已確認的預覽）：小組管理（新增、改名、刪除）、改名、替成員勾選小組。
// 只負責畫面與輸入；讀寫、權限與錯誤提示由 LegacyTeamMembersCard 處理。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { COACH_SUBGROUP_ENTRY_ENABLED } from '@/features/competitions/coach-entry-flag';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { SUBGROUP_LIMIT, SUBGROUP_NAME_MAX, type TeamSubgroup } from '../../data/subgroups';
import type { SubgroupT } from '../../subgroups-i18n';
import '../../subgroup-sheets.css';

/** 「3／20 個小組」只在快滿時顯示（站長預覽第 9 題）。 */
const COUNT_META_FROM = 15;

export interface TeamSubgroupManageSheetProps {
  st: SubgroupT;
  groups: readonly TeamSubgroup[];
  /** 目前成員的 uid；人數只算還在俱樂部的人。 */
  rosterUids: ReadonlySet<string>;
  busy: boolean;
  /** 正在刪除的小組 id：只讓那一列的「刪除」轉圈（busy 只負責停用）。 */
  deletingId?: string | null;
  onAdd: (name: string) => Promise<boolean>;
  onRename: (group: TeamSubgroup) => void;
  /** 開邀請連結彈窗（經理、領隊、教練都能開）。 */
  onInvites: (group: TeamSubgroup) => void;
  onDelete: (group: TeamSubgroup) => void;
  onClose: () => void;
  /** 教練：只開邀請連結，不顯示新增、改名、刪除。 */
  inviteOnly?: boolean;
}

export function TeamSubgroupManageSheet({
  st,
  groups,
  rosterUids,
  busy,
  deletingId = null,
  onAdd,
  onRename,
  onInvites,
  onDelete,
  onClose,
  inviteOnly = false,
}: TeamSubgroupManageSheetProps): JSX.Element {
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const full = groups.length >= SUBGROUP_LIMIT;
  const submit = async (): Promise<void> => {
    if (busy || full || !name.trim()) return;
    setAdding(true);
    try {
      if (await onAdd(name)) setName('');
    } finally {
      setAdding(false);
    }
  };
  return (
    <BottomSheet
      open
      class="sg-panel"
      title={st('subgroups.manageTitle')}
      onClose={onClose}
      footer={(
        <div class="sg-footer">
          <Button variant="secondary" onClick={onClose}>{st('subgroups.close')}</Button>
        </div>
      )}
    >
      <div class="sg-body">
        {groups.length > 0 && (
          <ul class="sg-list">
            {groups.map((g) => (
              <li class="sg-row" key={g.id} data-subgroup-id={g.id}>
                <span class="sg-row-name">{g.name}</span>
                <span class="sg-row-count">
                  {st('subgroups.memberCount', { count: g.memberUids.filter((uid) => rosterUids.has(uid)).length })}
                </span>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => onInvites(g)}>
                  {st('subgroups.invite.button')}
                </Button>
                {!inviteOnly && (
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => onRename(g)}>
                    {st('subgroups.rename')}
                  </Button>
                )}
                {!inviteOnly && (
                  <Button variant="danger" size="sm" disabled={busy} loading={deletingId === g.id} onClick={() => onDelete(g)}>
                    {st('subgroups.delete')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!full && !inviteOnly && (
          <div class="sg-add">
            <Input
              label={st('subgroups.addLabel')}
              value={name}
              maxLength={SUBGROUP_NAME_MAX}
              placeholder={st('subgroups.addPlaceholder')}
              disabled={busy}
              onValueChange={setName}
            />
            <Button variant="primary" disabled={busy || !name.trim()} loading={adding} onClick={() => { void submit(); }}>
              {st('subgroups.add')}
            </Button>
          </div>
        )}
        {groups.length >= COUNT_META_FROM && (
          <p class="sg-meta">{st('subgroups.countMeta', { count: groups.length })}</p>
        )}
      </div>
    </BottomSheet>
  );
}

export interface TeamSubgroupRenameSheetProps {
  st: SubgroupT;
  group: TeamSubgroup;
  busy: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}

export function TeamSubgroupRenameSheet({ st, group, busy, onSave, onCancel }: TeamSubgroupRenameSheetProps): JSX.Element {
  const [name, setName] = useState(group.name);
  return (
    <BottomSheet
      open
      class="sg-panel"
      title={st('subgroups.renameTitle')}
      onClose={onCancel}
      footer={(
        <div class="sg-footer">
          <Button variant="secondary" onClick={onCancel}>{st('subgroups.cancel')}</Button>
          <Button variant="primary" disabled={busy || !name.trim()} loading={busy} onClick={() => onSave(name)}>
            {st('subgroups.save')}
          </Button>
        </div>
      )}
    >
      <div class="sg-body">
        <Input
          label={st('subgroups.nameLabel')}
          value={name}
          maxLength={SUBGROUP_NAME_MAX}
          disabled={busy}
          onValueChange={setName}
        />
        <p class="sg-meta">{st('subgroups.renameNote')}</p>
      </div>
    </BottomSheet>
  );
}

export interface TeamSubgroupTagSheetProps {
  st: SubgroupT;
  memberName: string;
  isSelf: boolean;
  groups: readonly TeamSubgroup[];
  initialIds: ReadonlySet<string>;
  busy: boolean;
  onSave: (ids: ReadonlySet<string>) => void;
  onCancel: () => void;
}

export function TeamSubgroupTagSheet({
  st,
  memberName,
  isSelf,
  groups,
  initialIds,
  busy,
  onSave,
  onCancel,
}: TeamSubgroupTagSheetProps): JSX.Element {
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set(initialIds));
  const toggle = (id: string, on: boolean): void => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  return (
    <BottomSheet
      open
      class="sg-panel"
      title={st(isSelf ? 'subgroups.tagTitleSelf' : 'subgroups.tagTitle', { name: memberName })}
      onClose={onCancel}
      footer={(
        <div class="sg-footer">
          <Button variant="secondary" onClick={onCancel}>{st('subgroups.cancel')}</Button>
          <Button variant="primary" disabled={busy} loading={busy} onClick={() => onSave(checked)}>{st('subgroups.save')}</Button>
        </div>
      )}
    >
      <div class="sg-body">
        <div class="sg-checks">
          {groups.map((g) => (
            <Checkbox
              key={g.id}
              label={g.name}
              checked={checked.has(g.id)}
              disabled={busy}
              onCheckedChange={(on) => toggle(g.id, on)}
            />
          ))}
        </div>
        <p class="sg-meta">{st('subgroups.tagNote')}</p>
      </div>
    </BottomSheet>
  );
}

export interface TeamSubgroupDeleteConfirmProps {
  st: SubgroupT;
  name: string;
  onSettle: (ok: boolean) => void;
}

/**
 * 刪除小組確認框（顧問 §3.1196）：問句當標題、後果說明放內文（一般字重）、確認鈕紅色。
 * 外觀沿用全站 AppConfirm 的 .app-confirm-*（入口已載入）＋ .late-cancel-confirm-sub；紅色確認鈕寫在 subgroup-sheets.css（俱樂部頁 chunk），
 * 共用 AppConfirm 不動，入口 0 B。行為同 AppConfirm：焦點先放「取消」、Esc 與實體返回鍵視為取消。
 */
export function TeamSubgroupDeleteConfirm({ st, name, onSettle }: TeamSubgroupDeleteConfirmProps): JSX.Element | null {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;

  useLayoutEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      settleRef.current(false);
    };
    const releaseBack = pushOverlay(() => {
      settleRef.current(false);
      return true;
    });
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      releaseBack();
    };
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div id="sg-delete-confirm" class="app-confirm-overlay open">
      <div class="app-confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="sg-delete-title" aria-describedby="sg-delete-note">
        <div class="app-confirm-msg">
          <span id="sg-delete-title">{st('subgroups.deleteConfirm', { name })}</span>
          {/* 教練總開關開啟後，報名的教練也能登錄名單（第二段 canManageEntry），說明句跟著換。 */}
          <span class="late-cancel-confirm-sub" id="sg-delete-note">{st(COACH_SUBGROUP_ENTRY_ENABLED ? 'subgroups.deleteNoteCoach' : 'subgroups.deleteNote')}</span>
        </div>
        <div class="app-confirm-btns">
          <button type="button" class="app-confirm-cancel" ref={cancelRef} onClick={() => settleRef.current(false)}>
            {st('subgroups.cancel')}
          </button>
          <button type="button" class="app-confirm-ok" onClick={() => settleRef.current(true)}>
            {st('subgroups.delete')}
          </button>
        </div>
      </div>
    </div>,
    portalTarget(),
  );
}

/** 同 AppConfirm（M-040）：小組面板是 showModal 開的 dialog，確認框要掛進最上層 dialog 才不會被蓋住。 */
function portalTarget(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return (dialogs.length > 0 ? dialogs[dialogs.length - 1] : null) ?? document.body;
}
