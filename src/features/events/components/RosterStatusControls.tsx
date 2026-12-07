import type { JSX } from 'preact';
import { useT } from '@/i18n/i18n';
import { ROSTER_STATUS_CALLABLES_DEPLOYED } from '@/data/roster-status-deployed';
import type { RosterEventInput, RosterRegistrationInput } from '../data/attendance-roster-model';
import { isRosterStatusCourseEvent, isRosterStatusCourseTarget, type RosterStatusAction } from '../data/roster-status-policy';

export function RosterStatusCourseNote({ event, editing }: {
  event: RosterEventInput; editing: boolean;
}): JSX.Element | null {
  const t = useT();
  if (!ROSTER_STATUS_CALLABLES_DEPLOYED || !editing || !isRosterStatusCourseEvent(event)) return null;
  // 舊站下線後不再導去舊版：只留一行說明、不帶連結；課程連動的保護邏輯（isRosterStatusCourseTarget）不動。
  return <div role="note"
    style="margin:.25rem 0 .45rem;padding:.25rem .5rem;border-radius:var(--radius-sm);background:rgba(245,158,11,.14);color:var(--text-primary);font-size:.75rem;line-height:1.4">
    {t('events.roster.courseLocked')}
  </div>;
}
export function RosterStatusCell({ action, userId, name, registrations, empty, submitting, pending, onClick }: {
  action: RosterStatusAction; userId: string; name: string;
  registrations: readonly RosterRegistrationInput[];
  empty?: boolean; submitting?: boolean; pending?: boolean; onClick: () => void;
}): JSX.Element {
  const t = useT();
  const demote = action === 'demote';
  if (empty || !userId) return <td style={demote ? 'padding:.35rem .2rem' : undefined} />;
  const blocked = isRosterStatusCourseTarget(action, registrations, userId);
  const disabled = !!(submitting || pending);
  const style = (demote
    ? 'font-size:.7rem;padding:.2rem .4rem;border:1px solid #8b5cf6;color:#8b5cf6;background:transparent;border-radius:var(--radius-sm);cursor:pointer;white-space:nowrap'
    : 'font-size:.72rem;padding:.2rem .45rem;background:#8b5cf6;color:#fff;border:none;border-radius:var(--radius-sm);cursor:pointer')
    + (disabled ? ';opacity:.65;cursor:not-allowed' : '');
  return <td style={demote ? 'padding:.35rem .2rem;text-align:center' : 'padding:.35rem .3rem;text-align:center;width:3rem'}>
    {blocked ? <span style="font-size:.7rem;color:var(--text-muted);white-space:nowrap"
      title={t('events.roster.courseLocked')} aria-label={t('events.roster.courseLocked')}>
      {t('events.roster.courseTag')}
    </span> : <button type="button" style={style} disabled={disabled}
      aria-label={t('events.roster.' + action + 'Aria', { name })}
      data-roster-action={action} onClick={() => { if (!disabled) onClick(); }}>
      {t('events.roster.' + action + (pending ? 'Pending' : 'Button'))}
    </button>}
  </td>;
}
