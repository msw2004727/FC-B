// 伺服器寫入時擋下的文字：只認 details.code、七語文字、字典載不到或太慢用繁中。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ mode: 'ok' as 'ok' | 'fail' | 'hang' }));
vi.mock('./dict', async (load) => {
  const real = await load<typeof import('./dict')>();
  return {
    ...real,
    loadDict: (locale: Parameters<typeof real.loadDict>[0]) => {
      if (state.mode === 'fail') return Promise.reject(new Error('chunk'));
      return state.mode === 'hang' ? new Promise(() => undefined) : real.loadDict(locale);
    },
  };
});

import { setLocale } from '@/i18n/i18n';
import { LOCALES } from '@/i18n/locales';
import { _resetTextHoldDictForTest } from './dict';
import { SERVER_HOLD_TEXT_TIMEOUT_MS, ServerHoldText, serverHoldCode, serverHoldText } from './server-hold';

const BLOCKED = '這則內容無法送出。';
const REVISE = '內容含有不適當的字詞，請修改後再送出。';
const dictOf = (locale: string) => JSON.parse(readFileSync(resolve(`src/features/text-check/locales-lazy/${locale}.json`), 'utf8')) as Record<string, string>;

beforeEach(async () => {
  state.mode = 'ok';
  _resetTextHoldDictForTest();
  await setLocale('zh-TW');
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await setLocale('zh-TW');
});

describe('只看 details.code', () => {
  it.each([
    ['blocked', { code: 'failed-precondition', details: { code: 'CONTENT_BLOCKED' } }],
    ['revise', { code: 'failed-precondition', details: { code: 'CONTENT_REVISE' } }],
    [null, new Error('CONTENT_BLOCKED')],
    [null, Object.assign(new Error(BLOCKED), { code: 'failed-precondition' })],
    [null, { code: 'CONTENT_BLOCKED' }],
    [null, { details: { code: 'RESTRICTED' } }],
    [null, { details: null }],
    [null, { details: 'CONTENT_BLOCKED' }],
    [null, null],
    [null, undefined],
  ])('%s ← %j', (expected, error) => {
    expect(serverHoldCode(error)).toBe(expected);
  });
});

describe('文字', () => {
  it.each(LOCALES)('%s：兩句都用該語言', async (locale) => {
    await setLocale(locale);
    expect(await serverHoldText('blocked')).toBe(dictOf(locale)['blocked']);
    expect(await serverHoldText('revise')).toBe(dictOf(locale)['revise']);
  });

  it('字典載不到：用繁中；之後載得到就換回該語言', async () => {
    await setLocale('vi');
    state.mode = 'fail';
    expect(await serverHoldText('blocked')).toBe(BLOCKED);
    expect(await serverHoldText('revise')).toBe(REVISE);
    state.mode = 'ok';
    expect(await serverHoldText('blocked')).toBe(dictOf('vi')['blocked']);
  });

  it('字典一直沒回來：到上限用繁中', async () => {
    await setLocale('vi');
    state.mode = 'hang';
    vi.useFakeTimers();
    let text = '';
    void serverHoldText('revise').then((next) => { text = next; });
    await vi.advanceTimersByTimeAsync(SERVER_HOLD_TEXT_TIMEOUT_MS - 1);
    expect(text).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(text).toBe(REVISE);
  });

  it('失敗泡泡的字：字典載不到顯示繁中，換語言跟著換', async () => {
    await setLocale('vi');
    state.mode = 'fail';
    const { container } = render(<ServerHoldText code="blocked" />);
    await waitFor(() => expect(container.textContent).toBe(BLOCKED));
    state.mode = 'ok';
    await act(async () => { await setLocale('en'); });
    await waitFor(() => expect(container.textContent).toBe(dictOf('en')['blocked']));
  });
});
