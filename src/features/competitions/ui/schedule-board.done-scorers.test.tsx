// 站長 11-30 回報賽事第 8 項：已結束階段的射手榜展開後收不起來（顧問 §3.995）。
// 修正前應失敗的理由：按鈕 onClick 每次都 setDoneScorers(true)，第二下不會收起，aria-expanded 也不存在。
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DivisionDoc } from '../data/types';
import type { CompetitionsT } from '../i18n';
import { DetailPhaseBody } from './schedule-board';

const ct: CompetitionsT = (key) => key;

afterEach(cleanup);

function renderDone(onOpenScorers = vi.fn()) {
  const divisions = [{ dvId: 'dv1', name: '成人組' }] as unknown as DivisionDoc[];
  render(
    <DetailPhaseBody
      ct={ct}
      phase="done"
      divisions={divisions}
      crests={[]}
      summary={[]}
      standings={[]}
      now={0}
      fullSchedule={null}
      onRequestFull={() => true}
      scorerState={{ dvId: 'dv1', tables: { scorers: [], cards: [], empty: true, capped: false, stalled: false } }}
      onOpenScorers={onOpenScorers}
    />,
  );
  return onOpenScorers;
}

describe('已結束階段射手榜：可展開也可收起', () => {
  it('第一下展開並讀資料、第二下收起不再讀、第三下再展開', () => {
    const onOpen = renderDone();
    const button = screen.getByRole('button', { name: 'tabScorers' });
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenLastCalledWith('dv1');

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(onOpen).toHaveBeenCalledTimes(1);

    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(onOpen).toHaveBeenCalledTimes(2);
  });
});
