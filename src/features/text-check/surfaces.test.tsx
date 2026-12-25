// 公開文字送出前檢查接到畫面：留言、回覆、個人頁暱稱、首次登入暱稱。文字只用假詞。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  call: vi.fn(), load: vi.fn(), submit: vi.fn(), reply: vi.fn(), saveNickname: vi.fn(), saveFirst: vi.fn(),
}));
vi.mock('preact-iso', () => ({ useLocation: () => ({ route: vi.fn() }) }));
vi.mock('@/data/callables', async (original) => ({ ...(await original<object>()), callFn: mock.call }));
vi.mock('@/features/events/data/event-comments', async (original) => ({
  ...(await original<object>()), loadEventComments: mock.load, submitEventComment: mock.submit, submitEventCommentReply: mock.reply,
}));
vi.mock('@/features/profile/data/profile-writes', async (original) => ({
  ...(await original<object>()), saveNickname: mock.saveNickname, saveFirstLoginProfile: mock.saveFirst,
}));

import EventCommentsSection from '@/features/events/components/legacy/EventCommentsSection';
import { mapComment } from '@/features/events/data/event-comments';
import { LegacyFirstLoginModal } from '@/features/profile/components/legacy/LegacyFirstLoginModal';
import { NicknameCard } from '@/features/profile/components/legacy/NicknameCard';
import { setLocale } from '@/i18n/i18n';
import { getToasts, toast } from '@/ui/Toast';
import { _resetTextCheckForTest } from './gate';

const REVISE = '內容含有不適當的字詞，請修改後再送出。';
const BLOCKED = '這則內容無法送出。';
/** 假伺服器：甲乙丙＝一級、戊己＝二級。 */
const server = async (_name: string, req: { warm?: boolean; texts?: string[] }): Promise<unknown> => {
  if (req.warm) return { ok: true, warm: true };
  const all = req.texts!.join('\n');
  if (all.includes('甲乙丙')) return { ok: false, code: 'CONTENT_BLOCKED' };
  return all.includes('戊己') ? { ok: false, code: 'CONTENT_REVISE' } : { ok: true };
};
const checks = () => mock.call.mock.calls.map(([, req]) => req as { warm?: boolean; kind?: string; texts?: string[] }).filter((r) => !r.warm);
const pause = () => new Promise<void>((done) => { setTimeout(done, 20); });
/** 連延後載入的檢查模組一起等，機器忙時也不會太早斷言。 */
const settle = () => act(async () => { await pause(); await vi.dynamicImportSettled(); await pause(); });
type Flag = 'on' | 'off' | 'fail' | 'hang';
let mode: Flag = 'on';
/** hang：一直沒回應，直到 gate 的 3 秒上限中止。 */
const readConfig = (_url: string, init: { signal: AbortSignal }): Promise<unknown> => {
  if (mode === 'fail') return Promise.reject(new Error('offline'));
  if (mode === 'hang') return new Promise((_done, fail) => { init.signal.addEventListener('abort', () => fail(new Error('aborted'))); });
  return Promise.resolve({ ok: true, json: async () => ({ textCheck: mode === 'on' }) });
};
/** 沒點過輸入框就送出：按兩下，開關只讀一次；hang 時等滿 3 秒前不寫入。 */
async function pressTwice(press: () => void, write: { mock: { calls: unknown[][] } }): Promise<void> {
  expect(fetch).not.toHaveBeenCalled();
  if (mode !== 'hang') {
    press();
    press();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await settle();
  } else {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      press();
      // 表單送出前會等重新繪製，act 結束才會畫，多跑幾輪到開始讀開關。
      for (let i = 0; i < 5; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(fetch).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(2900); });
      press();
      expect(write.mock.calls).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    } finally {
      vi.useRealTimers();
    }
  }
  expect(fetch).toHaveBeenCalledTimes(1);
}
const MODES: Flag[] = ['on', 'off', 'fail', 'hang'];
function hold(): () => Promise<void> {
  let go!: () => void;
  const gate = new Promise<void>((done) => { go = done; });
  mock.call.mockImplementation(async (name: string, req: { warm?: boolean }) => { if (!req.warm) await gate; return server(name, req); });
  return () => act(async () => { go(); await pause(); await vi.dynamicImportSettled(); await pause(); });
}
async function type(field: HTMLElement, value: string): Promise<void> {
  act(() => { field.focus(); });
  fireEvent.input(field, { target: { value } });
  await settle();
}
async function expectHeld(field: HTMLInputElement | HTMLTextAreaElement, value: string, text: string): Promise<void> {
  const note = await screen.findByRole('alert');
  await waitFor(() => expect(document.activeElement).toBe(field));
  expect(note.textContent).toBe(text);
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(field.getAttribute('aria-describedby')!.split(' ')).toContain(note.id);
  expect(field.value).toBe(value);
  expect(field.disabled).toBe(false);
}
async function expectCleared(field: HTMLElement): Promise<void> {
  fireEvent.input(field, { target: { value: '改過' } });
  await settle();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(field.hasAttribute('aria-invalid')).toBe(false);
}

beforeEach(async () => {
  await setLocale('zh-TW');
  _resetTextCheckForTest();
  toast.clear();
  mode = 'on';
  mock.call.mockReset().mockImplementation(server);
  mock.load.mockReset().mockResolvedValue([mapComment('c1', { body: '週六見' }, ''), mapComment('c2', { body: '收到' }, '')]);
  mock.submit.mockReset().mockResolvedValue(undefined);
  mock.reply.mockReset().mockResolvedValue(undefined);
  mock.saveNickname.mockReset().mockImplementation(async (_uid: string, name: string) => name);
  mock.saveFirst.mockReset().mockResolvedValue({});
  vi.stubGlobal('fetch', vi.fn(readConfig));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('留言', () => {
  const props = {
    event: { id: 'event', creatorUid: 'host', date: '2099/01/01 10:00~11:00' },
    eventDocId: 'doc', viewer: { uid: 'member', displayName: '小明', roleLevel: 0 }, canLoad: true,
  };
  const box = () => document.getElementById('event-comment-input') as HTMLTextAreaElement;
  const send = () => { box().blur(); fireEvent.submit(box().closest('form')!); };
  const open = async () => { render(<EventCommentsSection {...props} />); await screen.findByText('週六見'); };
  const replyBox = (id: string) => document.querySelector<HTMLInputElement>(`#event-comment-reply-${id} input`)!;

  it('開關關著：同一輪就送出，沒有任何檢查呼叫，畫面屬性不變', async () => {
    mode = 'off';
    await open();
    const before = box().closest('form')!.outerHTML;
    await type(box(), '甲乙丙');
    send();
    expect(mock.submit).toHaveBeenCalledTimes(1);
    await settle();
    expect(mock.call).not.toHaveBeenCalled();
    expect(before).not.toMatch(/aria-|is-held/);
  });

  it.each([['甲乙丙', BLOCKED], ['裁判很戊己', REVISE]])('%s：不寫入、保留文字、紅框與提示；改字後消失', async (value, text) => {
    await open();
    await type(box(), value);
    send();
    await settle();
    expect(mock.submit).not.toHaveBeenCalled();
    await expectHeld(box(), value, text);
    expect(getToasts()).toEqual([]);
    await expectCleared(box());
  });

  it('放行：檢查與寫入是同一份文字，連按只送一次', async () => {
    const release = hold();
    await open();
    await type(box(), ' 下週見 ');
    send();
    send();
    await settle();
    expect(mock.submit).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>('.event-comment-submit')!.disabled).toBe(true);
    await release();
    expect(checks()).toEqual([{ kind: 'comment', texts: ['下週見'] }]);
    expect(mock.submit).toHaveBeenCalledTimes(1);
    expect(mock.submit.mock.calls[0]!.slice(1)).toEqual([' 下週見 ', false]);
    await waitFor(() => expect(box().value).toBe(''));
  });

  it('檢查期間改字：寫入按下當時那份，新打的字留著', async () => {
    const release = hold();
    await open();
    await type(box(), '第一則');
    send();
    await type(box(), '第一則還有');
    await release();
    expect(mock.submit.mock.calls[0]![1]).toBe('第一則');
    await waitFor(() => expect(box().value).toBe('第一則還有'));
  });

  it.each(MODES)('沒點過輸入框就送出，開關 %s：連按只送一次', async (state) => {
    mode = state;
    await open();
    fireEvent.input(box(), { target: { value: '甲乙丙' } });
    await pressTwice(() => { fireEvent.submit(box().closest('form')!); }, mock.submit);
    expect(checks()).toHaveLength(state === 'on' ? 1 : 0);
    expect(mock.submit).toHaveBeenCalledTimes(state === 'on' ? 0 : 1);
    if (state === 'on') await expectHeld(box(), '甲乙丙', BLOCKED);
    else await waitFor(() => expect(box().value).toBe(''));
  });

  it('等開關時改字：讀到關著，寫入按下那份，新打的字留著', async () => {
    mode = 'off';
    await open();
    fireEvent.input(box(), { target: { value: '第一則' } });
    fireEvent.submit(box().closest('form')!);
    fireEvent.input(box(), { target: { value: '第一則還有' } });
    await settle();
    expect(mock.submit.mock.calls[0]![1]).toBe('第一則');
    await waitFor(() => expect(getToasts().length).toBeGreaterThan(0));
    expect(box().value).toBe('第一則還有');
  });

  it('多次點進輸入框只暖機一次', async () => {
    await open();
    for (let i = 0; i < 3; i += 1) {
      act(() => { box().focus(); });
      await settle();
      act(() => { box().blur(); });
    }
    expect(mock.call.mock.calls).toEqual([['checkPublicText', { warm: true }]]);
  });

  it('未登入：沒有輸入框，不讀開關也不呼叫', async () => {
    render(<EventCommentsSection {...props} viewer={{ uid: null, roleLevel: 0 }} />);
    await settle();
    expect(box()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(mock.call).not.toHaveBeenCalled();
  });

  it('回覆擋下：只有那一則顯示提示，文字留著、不收起', async () => {
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: '回覆' })[0]!);
    await settle();
    await type(replyBox('c1'), '戊己');
    replyBox('c1').blur();
    fireEvent.submit(replyBox('c1').closest('form')!);
    await settle();
    expect(checks()).toEqual([{ kind: 'reply', texts: ['戊己'] }]);
    expect(mock.reply).not.toHaveBeenCalled();
    expect(replyBox('c1').closest('form')!.hidden).toBe(false);
    await expectHeld(replyBox('c1'), '戊己', REVISE);
    expect(replyBox('c2').hasAttribute('aria-invalid')).toBe(false);
    expect(box().hasAttribute('aria-invalid')).toBe(false);
    await expectCleared(replyBox('c1'));
  });

  it('回覆檢查期間改字：寫入舊的那份，框不收起、新字留著', async () => {
    const release = hold();
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: '回覆' })[0]!);
    await settle();
    await type(replyBox('c1'), '好');
    fireEvent.submit(replyBox('c1').closest('form')!);
    await type(replyBox('c1'), '好的');
    await release();
    await waitFor(() => expect(getToasts().length).toBe(1));
    expect(mock.reply.mock.calls[0]![2]).toBe('好');
    await waitFor(() => expect(replyBox('c1').value).toBe('好的'));
    expect(replyBox('c1').closest('form')!.hidden).toBe(false);
  });
});

describe('個人頁暱稱', () => {
  const box = () => document.querySelector<HTMLInputElement>('.nickname-input')!;
  const onSaved = vi.fn();
  const save = async (value: string) => {
    render(<NicknameCard uid="U" current="小傑" pictureUrl="" disabled={false} onSaved={onSaved} />);
    fireEvent.click(screen.getByText('編輯'));
    await settle();
    await type(box(), value);
    box().blur();
    fireEvent.submit(box().closest('form')!);
    await settle();
  };
  beforeEach(() => { onSaved.mockReset(); });

  it('擋下：不儲存、留在編輯', async () => {
    await save('甲乙丙');
    expect(checks()).toEqual([{ kind: 'nickname', texts: ['甲乙丙'] }]);
    expect(mock.saveNickname).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(getToasts()).toEqual([]);
    await expectHeld(box(), '甲乙丙', BLOCKED);
    await expectCleared(box());
  });

  it('放行：存整理過的字，檢查的也是同一份', async () => {
    await save(' 阿傑 ');
    expect(checks()).toEqual([{ kind: 'nickname', texts: ['阿傑'] }]);
    expect(mock.saveNickname).toHaveBeenCalledWith('U', '阿傑');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('沒有改：不檢查也不儲存', async () => {
    await save('小傑');
    expect(checks()).toEqual([]);
    expect(mock.saveNickname).not.toHaveBeenCalled();
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    mode = 'off';
    await save('甲乙丙');
    expect(mock.call).not.toHaveBeenCalled();
    expect(mock.saveNickname).toHaveBeenCalledWith('U', '甲乙丙');
  });
});

describe('首次登入暱稱', () => {
  const box = () => document.getElementById('fl-nickname') as HTMLInputElement;
  const onClose = vi.fn();
  const submit = async (value: string | null, initial = '小傑') => {
    render(
      <LegacyFirstLoginModal
        uid="U" initial={{ gender: '', birthday: '', region: '', email: '' }}
        nickname={{ initial, text: (key) => key }} onClose={onClose} onSaved={vi.fn()}
      />,
    );
    if (value !== null) await type(box(), value);
    fireEvent.click(document.getElementById('fl-legal-consent')!);
    await settle();
    box().blur();
    fireEvent.click(document.querySelector('.fl-submit-btn')!);
    await settle();
  };
  beforeEach(() => { onClose.mockReset(); });

  it('擋下：不儲存、不關窗，可以改了再送', async () => {
    await submit('戊己');
    expect(checks()).toEqual([{ kind: 'nickname', texts: ['戊己'] }]);
    expect(mock.saveFirst).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    await expectHeld(box(), '戊己', REVISE);
    expect(box().className).toBe('fl-field--error');
    expect(document.getElementById('fl-error-msg')!.textContent).toBe('');
    await expectCleared(box());
    expect(box().className).toBe('');
    fireEvent.click(document.querySelector('.fl-submit-btn')!);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mock.saveFirst.mock.calls[0]![1]).toMatchObject({ displayName: '改過' });
  });

  it.each(MODES)('沒點過輸入框就送出，開關 %s：連按只送一次', async (state) => {
    mode = state;
    render(
      <LegacyFirstLoginModal
        uid="U" initial={{ gender: '', birthday: '', region: '', email: '' }}
        nickname={{ initial: '小傑', text: (key) => key }} onClose={onClose} onSaved={vi.fn()}
      />,
    );
    fireEvent.input(box(), { target: { value: '甲乙丙' } });
    fireEvent.click(document.getElementById('fl-legal-consent')!);
    await settle();
    await pressTwice(() => { fireEvent.click(document.querySelector('.fl-submit-btn')!); }, mock.saveFirst);
    expect(checks()).toHaveLength(state === 'on' ? 1 : 0);
    expect(mock.saveFirst).toHaveBeenCalledTimes(state === 'on' ? 0 : 1);
    if (state === 'on') await expectHeld(box(), '甲乙丙', BLOCKED);
  });

  it.each([['沒動過', null], ['點進去但整理後相同', ' 小傑 ']])('暱稱%s：不檢查，照樣儲存', async (_name, value) => {
    await submit(value);
    expect(checks()).toEqual([]);
    expect(mock.saveFirst).toHaveBeenCalledTimes(1);
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    mode = 'off';
    await submit('甲乙丙');
    expect(mock.call).not.toHaveBeenCalled();
    expect(mock.saveFirst).toHaveBeenCalledTimes(1);
  });
});
