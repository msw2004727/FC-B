import { fireEvent, render } from '@testing-library/preact';
import { describe, expect, it, vi } from 'vitest';
import { crestIndex } from '../data/present';
import type { EntryDoc } from '../data/types';
import { CheerBg, CheerButton, cheerPct } from './cheer';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
function en(id: string, dvId: string, status: EntryDoc['status'] = 'approved', teamLogo: string | null = null): EntryDoc {
  return { id, dvId, status, teamId: `club_${id}`, name: id, teamLogo } as unknown as EntryDoc;
}

describe('cheerPct', () => {
  const entries = [en('a', 'dv1'), en('b', 'dv1'), en('c', 'dv1', 'pending'), en('d', 'dv2')];
  it('分母只算同組別已核准的隊伍', () => {
    const counts = { a: 3, b: 1, c: 100, d: 50 };
    expect(cheerPct(entries[0]!, entries, counts)).toBe(75);
    expect(cheerPct(entries[1]!, entries, counts)).toBe(25);
    expect(cheerPct(entries[3]!, entries, counts)).toBe(100);
  });
  it('整組沒有票或沒有計數時是 0', () => {
    expect(cheerPct(entries[0]!, entries, {})).toBe(0);
    expect(cheerPct(entries[0]!, entries, { b: 2 })).toBe(0);
  });
  it('四捨五入', () => {
    expect(cheerPct(entries[0]!, entries, { a: 1, b: 2 })).toBe(33);
  });
});

describe('CheerBg', () => {
  const styleOf = (pct: number, entry = en('a', 'dv1', 'approved', PNG)) =>
    render(<CheerBg entry={entry} pct={pct} />).container.querySelector('.cpc-bg')?.getAttribute('style') ?? null;
  it('0% 不畫', () => {
    expect(styleOf(0)).toBeNull();
  });
  it('露出寬度跟支持% 成正比（遮罩起點＝1−支持%）', () => {
    const start = (pct: number) => /transparent calc\(([\d.]+) \* \(100% - 14px\)\)/.exec(styleOf(pct) ?? '')?.[1];
    expect(start(50)).toBe('0.5');
    expect(start(25)).toBe('0.75');
    expect(start(100)).toBe('0');
  });
  it('有隊徽圖用圖，沒有用隊徽底色；非允許網址不當背景', () => {
    expect(styleOf(40)).toContain(PNG);
    expect(styleOf(40, en('a', 'dv1'))).toContain(`var(--crest-${crestIndex('club_a')})`);
    expect(styleOf(40, en('a', 'dv1', 'approved', 'https://evil.example/x.png'))).not.toContain('evil');
  });
});

describe('CheerButton', () => {
  it('未支持按下會送出；鈕跟列連結是兄弟元素，不會觸發進入隊伍', () => {
    const onPress = vi.fn();
    const go = vi.fn();
    const view = render(<ul><li><a href="/x" onClick={(e) => { e.preventDefault(); go(); }}>隊名</a><CheerButton pct={12} state="off" label="支持" onPress={onPress} /></li></ul>);
    const btn = view.container.querySelector('button')!;
    expect(btn.closest('a')).toBeNull();
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.textContent).toBe('12%');
    const st = btn.getAttribute('style')?.replace(/\s/g, '') ?? '';
    expect(st).toContain('height:44px');
    expect(st).toContain('min-width:44px');
    fireEvent.click(btn);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
  });
  it('已支持再按會呼叫 onPress（收回）', () => {
    const onPress = vi.fn();
    const view = render(<CheerButton pct={60} state="on" label="支持" onPress={onPress} />);
    const btn = view.container.querySelector('button')!;
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(btn);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
  it('沒登入按下也會呼叫（由頁面開登入引導）', () => {
    const onPress = vi.fn();
    const view = render(<CheerButton pct={0} state="anon" label="支持" onPress={onPress} />);
    fireEvent.click(view.container.querySelector('button')!);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
  it('busy 時 button 有 aria-disabled=true、膠囊 opacity .55', () => {
    const onPress = vi.fn();
    const view = render(<CheerButton pct={20} state="off" busy={true} label="支持" onPress={onPress} />);
    const btn = view.container.querySelector('button')!;
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    const pill = btn.querySelector('span')!;
    const st = pill.getAttribute('style') ?? '';
    expect(pill.getAttribute('style') ?? '').toContain('--cpc-busy-op');
  });
});
