// 俱樂部小組面板（2026-12-02，照站長已確認的預覽）：小組管理（新增、改名、刪除）、改名、替成員勾選小組。
// 只負責畫面與輸入；讀寫、權限與錯誤提示由 LegacyTeamMembersCard 處理。
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { BottomSheet } from '@/ui/BottomSheet';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Input } from '@/ui/Input';
import { SUBGROUP_LIMIT, SUBGROUP_NAME_MAX, type TeamSubgroup } from '../../data/subgroups';
import type { SubgroupT } from '../../subgroups-i18n';
import './team-subgroups.css';

/** 「3／20 個小組」只在快滿時顯示（站長預覽第 9 題）。 */
const COUNT_META_FROM = 15;

export interface TeamSubgroupManageSheetProps {
  st: SubgroupT;
  groups: readonly TeamSubgroup[];
  /** 目前成員的 uid；人數只算還在俱樂部的人。 */
  rosterUids: ReadonlySet<string>;
  busy: boolean;
  onAdd: (name: string) => Promise<boolean>;
  onRename: (group: TeamSubgroup) => void;
  onDelete: (group: TeamSubgroup) => void;
  onClose: () => void;
}

export function TeamSubgroupManageSheet({
  st,
  groups,
  rosterUids,
  busy,
  onAdd,
  onRename,
  onDelete,
  onClose,
}: TeamSubgroupManageSheetProps): JSX.Element {
  const [name, setName] = useState('');
  const full = groups.length >= SUBGROUP_LIMIT;
  const submit = async (): Promise<void> => {
    if (busy || full || !name.trim()) return;
    if (await onAdd(name)) setName('');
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
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => onRename(g)}>
                  {st('subgroups.rename')}
                </Button>
                <Button variant="danger" size="sm" disabled={busy} onClick={() => onDelete(g)}>
                  {st('subgroups.delete')}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {!full && (
          <div class="sg-add">
            <Input
              label={st('subgroups.addLabel')}
              value={name}
              maxLength={SUBGROUP_NAME_MAX}
              placeholder={st('subgroups.addPlaceholder')}
              disabled={busy}
              onValueChange={setName}
            />
            <Button variant="primary" disabled={busy || !name.trim()} onClick={() => { void submit(); }}>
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
          <Button variant="primary" disabled={busy || !name.trim()} onClick={() => onSave(name)}>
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
          <Button variant="primary" disabled={busy} onClick={() => onSave(checked)}>{st('subgroups.save')}</Button>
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
