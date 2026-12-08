import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { HostTeamReservationList } from './HostTeamReservationList';
import type { NormalizedTeamReservationSummary } from '../../data/signup-restrictions';

const teams: NormalizedTeamReservationSummary[] = [
  { teamId: 't1', teamName: '一隊', reservedSlots: 3, usedSlots: 1, remainingSlots: 2 },
  { teamId: 't2', teamName: '二隊', reservedSlots: 5, usedSlots: 5, remainingSlots: 0 },
];

afterEach(cleanup);

describe('HostTeamReservationList', () => {
  it('空陣列不渲染', () => {
    const { container } = render(<HostTeamReservationList teams={[]} disabled={false} onRelease={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('渲染兩隊保留資訊與釋出按鈕', () => {
    render(<HostTeamReservationList teams={teams} disabled={false} onRelease={() => {}} />);
    expect(screen.getByText('保留 3 · 已報 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: '釋出 2' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '釋出 0' })).toBeTruthy();
  });

  it('點按鈕呼叫 onRelease(teamId)', () => {
    const onRelease = vi.fn();
    render(<HostTeamReservationList teams={teams} disabled={false} onRelease={onRelease} />);
    fireEvent.click(screen.getByRole('button', { name: '釋出 2' }));
    expect(onRelease).toHaveBeenCalledWith('t1');
  });

  it('disabled 時按鈕停用', () => {
    render(<HostTeamReservationList teams={teams} disabled onRelease={() => {}} />);
    expect((screen.getByRole('button', { name: '釋出 2' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '釋出 0' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
