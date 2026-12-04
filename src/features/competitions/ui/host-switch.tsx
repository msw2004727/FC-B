// 「改成俱樂部主辦」區塊（設計 design-final.md §8.3、§8.4）。
// 顯示條件：個人主辦＋自己是這場主辦＋賽事未取消、未結束、未下架、未刪除；首場後停用。
// 資料層 feD 已加 env.actions.switchHostToClub；本檔只接線，不改 actions／cp-callables／screen-fixtures。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { Modal } from '@/ui/Modal';
import { Select } from '@/ui/Select';
import { toast } from '@/ui/Toast';
import { representativeClubs } from '../rep-clubs';
import type { CompetitionDoc } from '../data/types';
import type { CpInjectedEnv } from '../env';
import type { CompetitionsT } from '../i18n';
import type { EditSource } from '../pages/edit-competition';
import { errorOf, reasonText } from './feedback';

/** 顯示條件（§8.3）：全部成立才 return true；管理員若不是這場主辦也不顯示。 */
export function hostSwitchVisible(competition: CompetitionDoc, staffRoles: readonly string[]): boolean {
  if (competition.hostType !== 'personal') return false;
  if (!staffRoles.includes('host')) return false;
  if (competition.status === 'cancelled') return false;
  if (competition.endedAt != null) return false;
  if (competition.hidden) return false;
  if (competition.deletingAt != null) return false;
  return true;
}

/** 依後端錯誤碼挑顯示文字（§8.4 E1–E4；其他走 reason.* 共用文案）。 */
export function hostSwitchFailure(
  ct: CompetitionsT,
  failure: { reason: string; params?: Record<string, unknown> },
  selectedIsMyClub: boolean,
): string {
  if (failure.reason === 'NOT_PRIMARY_HOST') return ct('hostSwitchErrNotHost');
  if (failure.reason === 'COMPETITION_STARTED') return ct('hostSwitchErrStarted');
  if (failure.reason === 'NOT_CLUB_REP') {
    return selectedIsMyClub ? reasonText(ct, 'CLUB_SYNC_PENDING') : ct('hostSwitchErrNotRep');
  }
  if (failure.reason === 'COHOST_LIMIT' && failure.params?.reason === 'switchHost') {
    return ct('hostSwitchErrCohostFull');
  }
  return reasonText(ct, failure.reason, failure.params);
}

type State = 'idle' | 'picking' | 'confirming' | 'submitting';

export function HostSwitch(props: {
  env: CpInjectedEnv;
  ct: CompetitionsT;
  edit: EditSource;
  now: number;
  onSwitched: () => void;
}): JSX.Element | null {
  const { env, ct, edit, now, onSwitched } = props;
  const [state, setState] = useState<State>('idle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ reason: string; params: Record<string, unknown> } | null>(null);
  // 同步鎖：連按時第二下可能早於按鈕停用的重畫；照 NewCompetitionPage 的 inFlight 寫法。
  const inFlight = useRef(false);
  // 卸載後不再 setState／呼叫 onSwitched。
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const clubs = representativeClubs(env.actor);
  const chosenId = selectedId ?? clubs[0]?.id ?? '';

  // hooks 一定先跑：顯示判斷在 hook 之後。
  if (!hostSwitchVisible(edit.competition, edit.staffRoles ?? [])) return null;
  // repClubsPending 或 clubs 為空：不顯示任何東西（R-UI-026，不放說明句）。
  if (env.actor.repClubsPending === true) return null;
  if (clubs.length === 0) return null;

  const started = now >= edit.competition.firstMatchAt;
  const submitting = state === 'submitting';

  async function handleSubmit(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      setFailure(null);
      setState('submitting');
      await env.actions.switchHostToClub({ cid: edit.cid, hostTeamId: chosenId });
      if (!alive.current) return;
      toast.show({ message: ct('hostSwitchDone') });
      onSwitched();
    } catch (err) {
      if (!alive.current) return;
      setFailure(errorOf(err));
      setState('picking');
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <div class="cps-fields">
      {started ? (
        <>
          <Button variant="secondary" disabled>{ct('hostSwitchOpen')}</Button>
          <p class="cps-cap">{ct('hostSwitchStarted')}</p>
        </>
      ) : state === 'idle' ? (
        <Button variant="secondary" onClick={() => setState('picking')}>{ct('hostSwitchOpen')}</Button>
      ) : (
        <>
          <Select
            label={ct('club')}
            value={chosenId}
            onValueChange={(value) => { setSelectedId(value); setFailure(null); }}
            options={clubs.map((club) => ({ value: club.id, label: club.name }))}
          />
          <p class="cps-note cps-warn cps-warn--danger">{ct('hostSwitchWarn')}</p>
          {failure ? (
            <p class="cps-note cps-warn" role="alert">
              {hostSwitchFailure(ct, failure, clubs.some((club) => club.id === chosenId))}
            </p>
          ) : null}
          <div class="cps-actions">
            <Button
              variant="secondary"
              disabled={submitting}
              onClick={() => { setState('idle'); setFailure(null); }}
            >
              {ct('cancel')}
            </Button>
            <Button
              variant="danger"
              loading={submitting}
              disabled={submitting}
              onClick={() => setState('confirming')}
            >
              {ct('hostSwitchSubmit')}
            </Button>
          </div>
        </>
      )}
      <Modal
        open={state === 'confirming'}
        class="d2-panel"
        title={ct('hostSwitchConfirmTitle', { club: clubs.find((c) => c.id === chosenId)?.name ?? '' })}
        onClose={() => setState('picking')}
        footer={(
          <div class="cps-footer">
            <Button variant="secondary" onClick={() => setState('picking')}>{ct('cancel')}</Button>
            <Button variant="danger" onClick={() => { void handleSubmit(); }}>{ct('hostSwitchOk')}</Button>
          </div>
        )}
      >
        <ul class="cps-note cps-confirm-list">
          <li>{ct('hostSwitchConfirmP1')}</li>
          <li>{ct('hostSwitchConfirmP2')}</li>
          <li>{ct('hostSwitchConfirmP3')}</li>
        </ul>
        <p class="cps-note cps-warn cps-warn--danger">{ct('hostSwitchConfirmLast')}</p>
      </Modal>
    </div>
  );
}
