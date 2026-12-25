// 公開文字送出前檢查：開關、暖機、逾時與失敗放行、七語文字。
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ call: vi.fn(), report: vi.fn(), tally: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: mock.call }));
vi.mock('@/core/tally', () => ({ tally: mock.tally }));
vi.mock('@/core/limit-report', () => ({ reportLimitOncePerDay: mock.report }));

import { isSubmitting, _resetSubmitGuardForTest } from '@/core/submit-guard';
import { setLocale } from '@/i18n/i18n';
import { LOCALES } from '@/i18n/locales';
import {
  _resetTextCheckForTest, findHeldField, isTextCheckActive, TEXT_CHECK_FLAG_TIMEOUT_MS, TEXT_CHECK_TIMEOUT_MS, TextHeldError,
  warmTextCheck, writeWithTextCheck, type TextHold, type TextHoldCode,
} from './gate';

const REPORT = ['public-text-check', 'check unavailable'];
const fetchMock = vi.fn();
const flag = (body: unknown, ok = true): void => { fetchMock.mockResolvedValue({ ok, json: async () => body }); };
const tick = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
/** 點進輸入框並等開關與暖機跑完。 */
async function focus(): Promise<void> {
  warmTextCheck();
  await tick();
  await vi.dynamicImportSettled();
  await tick();
}
const checks = () => mock.call.mock.calls.filter(([, req]) => !(req as { warm?: boolean }).warm);
const warms = () => mock.call.mock.calls.filter(([, req]) => (req as { warm?: boolean }).warm);
async function held(run: Promise<unknown>): Promise<TextHold> {
  const error = await run.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(TextHeldError);
  return (error as TextHeldError).hold;
}

beforeEach(async () => {
  await setLocale('zh-TW');
  _resetTextCheckForTest();
  _resetSubmitGuardForTest();
  mock.call.mockReset().mockResolvedValue({ ok: true });
  mock.report.mockReset();
  mock.tally.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('開關', () => {
  it.each([
    ['false', { textCheck: false }], ['沒有這個值', {}], ['字串 true', { textCheck: 'true' }], ['1', { textCheck: 1 }], ['空內容', null],
  ])('%s＝關：同一輪就寫入，不呼叫、不暖機', async (_name, body) => {
    flag(body);
    await focus();
    const write = vi.fn(async () => 'done');
    const result = writeWithTextCheck('comment', ['甲乙丙'], write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(isSubmitting()).toBe(false);
    await expect(result).resolves.toBe('done');
    expect(isTextCheckActive()).toBe(false);
    expect(mock.call).not.toHaveBeenCalled();
    expect(mock.report).not.toHaveBeenCalled();
    await focus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('沒點過輸入框就送出：先讀一次開關，關著照樣寫入；之後同一輪就寫入、不再讀', async () => {
    flag({ textCheck: false });
    const write = vi.fn(async () => 'done');
    const result = writeWithTextCheck('comment', ['甲乙丙'], write);
    expect(write).not.toHaveBeenCalled();
    expect(isSubmitting()).toBe(true);
    await expect(result).resolves.toBe('done');
    void writeWithTextCheck('comment', ['甲乙丙'], write);
    expect(write).toHaveBeenCalledTimes(2);
    expect(findHeldField('event', [{ field: 'title', text: '甲乙丙' }])).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mock.call).not.toHaveBeenCalled();
    expect(mock.report).not.toHaveBeenCalled();
  });

  it('沒點過輸入框就送出：開著就檢查', async () => {
    flag({ textCheck: true });
    mock.call.mockResolvedValue({ ok: false, code: 'CONTENT_REVISE' });
    const write = vi.fn();
    expect((await held(writeWithTextCheck('comment', ['戊己'], write))).code).toBe('revise');
    expect(write).not.toHaveBeenCalled();
    _resetTextCheckForTest();
    expect((await findHeldField('event', [{ field: 'title', text: '戊己' }]))?.field).toBe('title');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('沒有要檢查的字：不讀開關，同一輪就寫入', () => {
    const write = vi.fn(async () => undefined);
    void writeWithTextCheck('nickname', [' '], write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(findHeldField('event', [{ field: 'title', text: '' }])).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('上次讀失敗：送出時再讀，讀到開著就檢查', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await focus();
    flag({ textCheck: true });
    mock.call.mockResolvedValue({ ok: false, code: 'CONTENT_BLOCKED' });
    const write = vi.fn();
    expect((await held(writeWithTextCheck('comment', ['甲乙丙'], write))).code).toBe('blocked');
    expect(write).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['連不上', () => fetchMock.mockRejectedValueOnce(new Error('offline'))],
    ['不是 200', () => fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ textCheck: true }) })],
    ['內容壞掉', () => fetchMock.mockResolvedValueOnce({ ok: true, json: async () => { throw new Error('bad'); } })],
  ])('讀開關%s：送出時再讀一次，仍失敗就照樣寫入；下次點進輸入框再讀', async (_name, fail) => {
    fail();
    fail();
    await focus();
    const write = vi.fn(async () => undefined);
    await writeWithTextCheck('comment', ['甲乙丙'], write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(mock.call).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    flag({ textCheck: true });
    await focus();
    expect(warms()).toHaveLength(1);
  });

  it('開關還在讀就按送出：等讀完，開著照樣檢查', async () => {
    let answer!: (value: unknown) => void;
    fetchMock.mockReturnValue(new Promise((done) => { answer = done; }));
    warmTextCheck();
    const write = vi.fn(async () => undefined);
    const result = writeWithTextCheck('comment', ['戊己'], write);
    await tick();
    expect(write).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    mock.call.mockResolvedValue({ ok: false, code: 'CONTENT_REVISE' });
    answer({ ok: true, json: async () => ({ textCheck: true }) });
    expect((await held(result)).code).toBe('revise');
    expect(write).not.toHaveBeenCalled();
  });

  it('開關一直讀不到：到時間就放棄，照樣寫入', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_done, fail) => {
      signal.addEventListener('abort', () => fail(new Error('aborted')));
    }));
    warmTextCheck();
    const write = vi.fn(async () => undefined);
    const result = writeWithTextCheck('comment', ['甲乙丙'], write);
    await vi.advanceTimersByTimeAsync(TEXT_CHECK_FLAG_TIMEOUT_MS - 1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(write).toHaveBeenCalledTimes(1);
    expect(mock.call).not.toHaveBeenCalled();
  });
});

describe('暖機', () => {
  it('點進輸入框多次只暖機一次，不帶文字；失敗不理也不再試', async () => {
    flag({ textCheck: true });
    mock.call.mockRejectedValue(new Error('down'));
    warmTextCheck();
    warmTextCheck();
    await focus();
    await focus();
    expect(warms()).toEqual([['checkPublicText', { warm: true }]]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mock.report).not.toHaveBeenCalled();
  });
});

describe('檢查', () => {
  beforeEach(async () => {
    flag({ textCheck: true });
    await focus();
  });

  it('放行：先檢查再寫入一次，回傳寫入的結果；檢查到寫完都算送出中', async () => {
    const order: string[] = [];
    mock.call.mockImplementation(async () => { order.push(`check ${isSubmitting()}`); return { ok: true }; });
    const result = writeWithTextCheck('reply', ['週六見', '  '], async () => { order.push(`write ${isSubmitting()}`); return 7; });
    await expect(result).resolves.toBe(7);
    expect(order).toEqual(['check true', 'write true']);
    expect(checks()).toEqual([['checkPublicText', { kind: 'reply', texts: ['週六見'] }]]);
    expect(isSubmitting()).toBe(false);
  });

  it('沒有要檢查的字：不呼叫，直接寫入', async () => {
    const write = vi.fn(async () => undefined);
    await writeWithTextCheck('nickname', [], write);
    await writeWithTextCheck('comment', [' '], write);
    expect(write).toHaveBeenCalledTimes(2);
    expect(checks()).toEqual([]);
  });

  it.each([
    [{ ok: false, code: 'CONTENT_BLOCKED' }, 'blocked'],
    [{ ok: false, code: 'CONTENT_REVISE' }, 'revise'],
    [{ ok: false, code: 'NEW_CODE' }, 'blocked'],
  ])('%j：擋下，不寫入、不回報', async (answer, code) => {
    mock.call.mockResolvedValue(answer);
    const write = vi.fn();
    expect((await held(writeWithTextCheck('comment', ['甲乙丙'], write))).code).toBe(code);
    expect(write).not.toHaveBeenCalled();
    expect(mock.report).not.toHaveBeenCalled();
    expect(isSubmitting()).toBe(false);
  });

  it.each(['resource-exhausted', 'functions/resource-exhausted'])('太頻繁（%s）：擋下', async (code) => {
    mock.call.mockRejectedValue(Object.assign(new Error('RATE_LIMITED'), { code }));
    const write = vi.fn();
    expect((await held(writeWithTextCheck('comment', ['週六見'], write))).code).toBe('rate');
    expect(write).not.toHaveBeenCalled();
    expect(mock.report).not.toHaveBeenCalled();
  });

  it.each([
    ['未登入', () => mock.call.mockRejectedValue(Object.assign(new Error('sign in'), { code: 'functions/unauthenticated' }))],
    ['格式不對', () => mock.call.mockRejectedValue(Object.assign(new Error('bad'), { code: 'invalid-argument' }))],
    ['伺服器錯誤', () => mock.call.mockRejectedValue(new Error('內文 週六見'))],
    ['看不懂的回應', () => mock.call.mockResolvedValue(null)],
  ])('%s：放行並回報固定代碼，不帶內文', async (_name, fail) => {
    fail();
    const write = vi.fn(async () => undefined);
    await writeWithTextCheck('comment', ['週六見'], write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(mock.report.mock.calls).toEqual([REPORT]);
  });

  it('離線：不呼叫，放行並回報', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const write = vi.fn(async () => undefined);
    await writeWithTextCheck('comment', ['週六見'], write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(checks()).toEqual([]);
    expect(mock.report.mock.calls).toEqual([REPORT]);
  });

  it('9 秒沒回應：放行並回報；晚到的結果不影響', async () => {
    vi.useFakeTimers();
    let answer!: (value: unknown) => void;
    mock.call.mockReturnValue(new Promise((done) => { answer = done; }));
    const write = vi.fn(async () => undefined);
    const result = writeWithTextCheck('comment', ['甲乙丙'], write);
    expect(TEXT_CHECK_TIMEOUT_MS).toBe(9000);
    await vi.advanceTimersByTimeAsync(8999);
    expect(checks()).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await result;
    answer({ ok: false, code: 'CONTENT_BLOCKED' });
    await vi.advanceTimersByTimeAsync(0);
    expect(write).toHaveBeenCalledTimes(1);
    expect(mock.report.mock.calls).toEqual([REPORT]);
  });

  it('寫入自己失敗：原錯誤照丟，不重寫', async () => {
    const write = vi.fn(async () => { throw new Error('denied'); });
    await expect(writeWithTextCheck('comment', ['週六見'], write)).rejects.toThrow('denied');
    expect(write).toHaveBeenCalledTimes(1);
    expect(mock.report).not.toHaveBeenCalled();
  });
});

describe('文字', () => {
  const dict = (locale: string) => JSON.parse(readFileSync(resolve(__dirname, `locales-lazy/${locale}.json`), 'utf8')) as Record<TextHoldCode, string>;

  it('七語都有三句，外語不是繁中原文', () => {
    expect(readdirSync(resolve(__dirname, 'locales-lazy')).sort()).toEqual(LOCALES.map((l) => `${l}.json`).sort());
    const zh = dict('zh-TW');
    expect(zh).toEqual({ blocked: '這則內容無法送出。', revise: '內容含有不適當的字詞，請修改後再送出。', rate: '操作太頻繁，請稍後再試' });
    for (const locale of LOCALES.filter((l) => l !== 'zh-TW')) {
      for (const code of ['blocked', 'revise', 'rate'] as const) {
        expect(dict(locale)[code], `${locale} ${code}`).toBeTruthy();
        expect(dict(locale)[code], `${locale} ${code}`).not.toBe(zh[code]);
      }
    }
  });

  it('太頻繁沿用站上原有的句子', () => {
    for (const locale of ['en', 'ja', 'ko', 'th', 'vi']) {
      const legacy = JSON.parse(readFileSync(resolve(__dirname, `../../i18n/legacy/${locale}.json`), 'utf8')) as Record<string, string>;
      expect(dict(locale).rate, locale).toBe(legacy['操作太頻繁，請稍後再試']);
    }
  });

  it('錯誤文字是 alert；外語字典還沒到先留空白，到了換成該語言', async () => {
    flag({ textCheck: true });
    await focus();
    mock.call.mockResolvedValue({ ok: false, code: 'CONTENT_REVISE' });
    const { Note, code } = await held(writeWithTextCheck('comment', ['戊己'], vi.fn()));
    await act(async () => { await setLocale('vi'); });
    render(<Note id="n" code={code} />);
    const note = document.getElementById('n')!;
    expect(note.getAttribute('role')).toBe('alert');
    expect(note.textContent).toBe('\u00a0');
    await waitFor(() => expect(note.textContent).toBe(dict('vi').revise));
  });
});

describe('擋下的次數', () => {
  const answer = (code: string) => mock.call.mockResolvedValue({ ok: false, code });

  it.each(['comment', 'reply', 'nickname', 'event', 'team'] as const)('%s：擋一次記一次，只有種類', async (kind) => {
    flag({ textCheck: true });
    answer('CONTENT_REVISE');
    await held(writeWithTextCheck(kind, ['測試文字'], vi.fn()));
    expect(mock.tally.mock.calls).toEqual([[`tb_${kind}`]]);
  });

  it('多欄表單：再逐欄問是哪一欄，仍只記一次', async () => {
    flag({ textCheck: true });
    answer('CONTENT_BLOCKED');
    await findHeldField('event', [{ field: 'title', text: '測試文字' }, { field: 'note', text: '測試文字二' }]);
    expect(checks()).toHaveLength(3);
    expect(mock.tally.mock.calls).toEqual([['tb_event']]);
  });

  it('放行、檢查太頻繁、檢查失敗：不記', async () => {
    flag({ textCheck: true });
    await writeWithTextCheck('comment', ['測試文字'], async () => undefined);
    mock.call.mockRejectedValue(Object.assign(new Error('x'), { code: 'functions/resource-exhausted' }));
    await writeWithTextCheck('comment', ['測試文字'], async () => undefined).catch(() => undefined);
    await findHeldField('event', [{ field: 'title', text: '測試文字' }]);
    mock.call.mockRejectedValue(new Error('down'));
    await writeWithTextCheck('comment', ['測試文字'], async () => undefined);
    expect(mock.tally).not.toHaveBeenCalled();
  });
});
