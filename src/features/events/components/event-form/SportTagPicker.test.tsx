// 開團的運動選單：畫面顯示外語名，選到的值仍是 sportTag。
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { SportTagPicker } from './SportTagPicker';

afterEach(async () => { cleanup(); await setLocale('zh-TW'); });

const options = (box: Element): string[] => [...box.querySelectorAll('.ce-sport-option > span:last-child')].map((el) => el.textContent ?? '');
const search = (box: Element, value: string) => fireEvent.input(box.querySelector('.ce-sport-search')!, { target: { value } });

it('英文：顯示外語名、可用外語名搜尋，選到的值是 sportTag', async () => {
  await setLocale('en');
  const onChange = vi.fn();
  const { container } = render(<SportTagPicker prefix="ce" value="" onChange={onChange} />);
  expect(options(container).join('')).not.toMatch(/[\u4e00-\u9fff]/);
  search(container, 'table');
  expect(options(container)).toEqual(['Table tennis']);
  fireEvent.click(container.querySelector('.ce-sport-option')!);
  expect(onChange).toHaveBeenCalledWith('table_tennis');
});

it('中文：名稱與搜尋照舊', () => {
  const { container } = render(<SportTagPicker prefix="ce" value="football" onChange={() => undefined} />);
  expect(container.querySelector('.ce-sport-value')!.textContent).toBe('足球');
  search(container, '球');
  expect(options(container)).toContain('美式躲避球');
  search(container, 'football');
  expect(options(container)).toEqual([]);
});
