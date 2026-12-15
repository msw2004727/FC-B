import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamSelectUI, TeamSplitPanel } from './TeamSplitSection';
import type { OperateContext } from '../../data/operate-permissions';

vi.mock('@/i18n/i18n', async o => ({
  ...(await o<typeof import('@/i18n/i18n')>()),
  lt: (_key: string, fallback: string) => fallback,
}));

const event = {
  creatorUid: 'owner',
  max: 2,
  teamSplit: {
    enabled: true,
    mode: 'self-select',
    balanceCap: true,
    teams: [
      { key: 'A', color: '#EF4444', name: '紅隊' },
      { key: 'B', color: '#FFFFFF', name: '白隊' },
    ],
  },
};
const context: OperateContext = {
  uid: 'owner',
  role: 'user',
  rolePermissions: [],
  capabilities: ['user.activity.addons_use'],
  userGrants: null,
  customRoles: [],
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('M-092 legacy 分隊 UI', () => {
  it('分隊卡只計正取，超額警告、未分隊人數與球衣 DOM', () => {
    const { container } = render(<TeamSplitPanel event={event} context={context} onAction={() => {}} registrations={[
      { status: 'confirmed', teamKey: 'A' },
      { status: 'confirmed', teamKey: 'A' },
      { status: 'confirmed', teamKey: null },
      { status: 'confirmed', teamKey: 'Z' },
      { status: 'waitlisted', teamKey: 'B' },
    ]} />);
    expect(container.querySelectorAll('.team-stat-card')).toHaveLength(2);
    expect(container.querySelector('.team-stat-text')?.textContent).toBe('2/1 人');
    expect(container.querySelector('.team-stat-text')?.classList.contains('over')).toBe(true);
    // 正取裡沒隊與無效隊都算未分隊（與人數一樣只看正取；「補齊」另含候補），候補不算。
    expect(container.querySelector('.tsp-pending')?.textContent).toBe('未分隊 2');
    expect(container.querySelectorAll('.tsp-bar span')).toHaveLength(2);
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 32 28');
    expect(container.querySelector('.uc-team-jersey')?.getAttribute('aria-label')).toBe('紅隊');
  });

  it('代報夥伴是自己的報名文件，照樣算進各隊人數與未分隊（站長 12-14）', () => {
    const { container } = render(<TeamSplitPanel event={event} context={context} onAction={() => {}} registrations={[
      { status: 'confirmed', teamKey: 'A', participantType: 'self' },
      { status: 'confirmed', teamKey: 'A', participantType: 'companion' },
      { status: 'confirmed', teamKey: null, participantType: 'companion' },
    ] as never} />);
    expect(container.querySelector('.team-stat-text')?.textContent?.startsWith('2')).toBe(true);
    expect(container.querySelector('.tsp-pending')?.textContent).toContain('1');
  });

  it('訪客（showCounts=false）只顯示球衣與隊名，不顯示人數、未分隊與比例條', () => {
    const { container } = render(<TeamSplitPanel event={event} context={{ ...context, uid: 'other' }} onAction={() => {}}
      showCounts={false} registrations={[{ status: 'confirmed', teamKey: null }]} />);
    expect(container.querySelector('.team-stat-text')).toBeNull();
    expect([...container.querySelectorAll('.tsp-name')].map(el => el.textContent)).toEqual(['紅隊', '白隊']);
    expect(container.querySelector('.tsp-pending')).toBeNull();
    expect(container.querySelector('.tsp-bar')).toBeNull();
    expect(container.querySelector('.tsp-actions')).toBeNull();
  });

  it('寫入中三顆停用；整批那顆顯示處理中，名單單筆（pick）只停用不改字', () => {
    const view = render(<TeamSplitPanel event={event} registrations={[]} context={context} onAction={() => {}} busyAction="random" />);
    const buttons = () => [...view.container.querySelectorAll<HTMLButtonElement>('.tsp-btn')];
    expect(buttons().map(button => button.disabled)).toEqual([true, true, true]);
    expect(buttons().map(button => button.textContent)).toEqual(['處理中', '補齊', '重置']);
    expect(buttons()[0]?.getAttribute('aria-busy')).toBe('true');
    view.rerender(<TeamSplitPanel event={event} registrations={[]} context={context} onAction={() => {}} busyAction="pick" />);
    expect(buttons().map(button => button.disabled)).toEqual([true, true, true]);
    expect(buttons().map(button => button.textContent)).toEqual(['隨機', '補齊', '重置']);
  });

  it('滿隊點擊 shake 300ms，不改選隊；空隊可選，卸載清除 timer', () => {
    vi.useFakeTimers();
    const onSelect = vi.fn();
    const view = render(<TeamSelectUI
      event={event}
      registrations={[{ status: 'confirmed', teamKey: 'A' }]}
      selectedKey="B"
      onSelect={onSelect}
    />);
    const full = screen.getByText('紅隊').closest('.team-select-card')!;
    expect(full.classList.contains('full')).toBe(true);
    fireEvent.click(full);
    expect(full.classList.contains('shake')).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(300); });
    expect(full.classList.contains('shake')).toBe(false);

    const available = screen.getByText('白隊').closest('.team-select-card')!;
    expect(available.classList.contains('selected')).toBe(true);
    fireEvent.click(available);
    expect(onSelect).toHaveBeenCalledWith('B');

    fireEvent.click(full);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('批次鈕依具體權限 helper，三個 action 與 A 文字一致，重置另成一級', () => {
    const onAction = vi.fn();
    const view = render(<TeamSplitPanel event={event} registrations={[]} context={context} onAction={onAction} />);
    expect(screen.getByRole('button', { name: '隨機' }).classList.contains('tsp-btn--primary')).toBe(true);
    expect(screen.getByRole('button', { name: '重置' }).classList.contains('tsp-btn--danger')).toBe(true);
    fireEvent.click(screen.getByText('隨機'));
    fireEvent.click(screen.getByText('補齊'));
    fireEvent.click(screen.getByText('重置'));
    expect(onAction.mock.calls).toEqual([['random'], ['fill'], ['reset']]);
    view.rerender(<TeamSplitPanel
      event={event}
      registrations={[]}
      context={{ ...context, uid: 'other' }}
      onAction={onAction}
    />);
    expect(screen.queryByText('隨機')).toBeNull();
  });

  it('停用時沒有分隊卡或選隊區', () => {
    const disabled = { ...event, teamSplit: { ...event.teamSplit, enabled: false } };
    const { container } = render(<>
      <TeamSplitPanel event={disabled} registrations={[]} context={context} onAction={() => {}} />
      <TeamSelectUI event={disabled} registrations={[]} selectedKey={null} onSelect={() => {}} />
    </>);
    expect(container.childElementCount).toBe(0);
  });
});
