import { h, type FunctionComponent } from 'preact';
import { useState } from 'preact/hooks';
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useMultiDate } from './use-multi-date';

type Result = ReturnType<typeof useMultiDate>;

let current: Result | undefined;
let inputValue = '';

function Harness({ mode = 'create' }: { mode?: 'create' | 'edit' }) {
  const [dateVal, setDateVal] = useState('');
  inputValue = dateVal;
  current = useMultiDate({ mode, dateVal, onDateValChange: setDateVal });
  return null;
}
// PM 修正：h() 對選填 props 元件的型別推斷（weak type），改用明確型別。
const HarnessFC = Harness as FunctionComponent<{ mode?: 'create' | 'edit' }>;

function result(): Result {
  if (!current) throw new Error('Hook 尚未掛載');
  return current;
}

beforeEach(() => {
  document.documentElement.lang = 'zh-TW';
  current = undefined;
  inputValue = '';
});

afterEach(() => {
  cleanup();
});

describe('日期面板套用（站長 12-01：一次複選、按 ✓ 套用）', () => {
  it('套用 1 天＝單日：日期欄是那一天，不是多日期', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-03']));
    expect(result().dates).toEqual(['2030-05-03']);
    expect(inputValue).toBe('2030-05-03');
    expect(result().view.isMultiDate).toBe(false);
    expect(result().view.countText).toBe('');
  });

  it('套用多天：排序、去重、日期欄清空、顯示張數', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-19', '2030-05-05', '2030-05-12', '2030-05-05']));
    expect(result().dates).toEqual(['2030-05-05', '2030-05-12', '2030-05-19']);
    expect(inputValue).toBe('');
    expect(result().view.isMultiDate).toBe(true);
    expect(result().view.countText).toBe('已選 3 個日期（上限 30）');
  });

  it('再次套用是整組取代，不是累加', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-05', '2030-05-12']));
    act(() => result().apply(['2030-06-01']));
    expect(result().dates).toEqual(['2030-06-01']);
    expect(inputValue).toBe('2030-06-01');
  });

  it('套用空陣列＝清空', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-05', '2030-05-12']));
    act(() => result().apply([]));
    expect(result().dates).toEqual([]);
    expect(inputValue).toBe('');
  });

  it('超過 30 天只留前 30 天（面板已擋，這裡再保底）', () => {
    render(h(HarnessFC, {}));
    const many = Array.from({ length: 31 }, (_, i) => `2030-05-${String(i + 1).padStart(2, '0')}`);
    act(() => result().apply(many));
    expect(result().dates).toHaveLength(30);
    expect(result().dates[29]).toBe('2030-05-30');
  });

  it('膠囊移除：刪到剩一天恢復單日，刪光清空', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-03', '2030-05-01']));
    act(() => result().view.onRemove('2030-05-01'));
    expect(result().dates).toEqual(['2030-05-03']);
    expect(inputValue).toBe('2030-05-03');
    expect(result().view.isMultiDate).toBe(false);
    act(() => result().view.onRemove('2030-05-03'));
    expect(result().dates).toEqual([]);
    expect(inputValue).toBe('');
  });

  it('編輯模式不收多日期（編輯由表單直接寫日期欄）', () => {
    render(h(HarnessFC, { mode: 'edit' }));
    act(() => result().apply(['2030-05-01', '2030-05-02']));
    expect(result().dates).toEqual([]);
    expect(inputValue).toBe('');
    expect(result().view.isMultiDate).toBe(false);
  });

  it('reset 清空，之後可重新套用', () => {
    render(h(HarnessFC, {}));
    act(() => result().apply(['2030-05-01', '2030-05-02']));
    act(() => result().reset());
    expect(result().dates).toEqual([]);
    expect(inputValue).toBe('');
    act(() => result().apply(['2030-05-03']));
    expect(result().dates).toEqual(['2030-05-03']);
  });

  it('卸載後套用不更新', () => {
    const rendered = render(h(HarnessFC, {}));
    const apply = result().apply;
    rendered.unmount();
    act(() => apply(['2030-05-01']));
    expect(inputValue).toBe('');
  });
});
