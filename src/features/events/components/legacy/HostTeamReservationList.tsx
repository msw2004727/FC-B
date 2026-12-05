import type { JSX } from 'preact';
import type { NormalizedTeamReservationSummary } from '../../data/signup-restrictions';

export function HostTeamReservationList({ teams, disabled, onRelease }: {
  teams: NormalizedTeamReservationSummary[];
  disabled: boolean;
  onRelease: (teamId: string) => void;
}): JSX.Element | null {
  if (teams.length === 0) return null;
  return (
    <ul class="evd-teamres-host" aria-label="團隊保留名額">
      {teams.map(team => (
        <li key={team.teamId} class="evd-teamres-host-row">
          <span class="evd-teamres-host-name">{team.teamName}</span>
          <span class="evd-teamres-host-meta">{`保留 ${team.reservedSlots} · 已報 ${team.usedSlots}`}</span>
          <button type="button" class="evd-teamres-host-btn" disabled={disabled}
            onClick={() => onRelease(team.teamId)}>{`釋出 ${team.remainingSlots}`}</button>
        </li>
      ))}
    </ul>
  );
}
