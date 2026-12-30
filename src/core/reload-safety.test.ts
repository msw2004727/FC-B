import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getByRole, queryByRole } from '@testing-library/preact';
import { _setDictLoaderForTest, setLocale } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import {
  UPDATE_PROMPT_OPEN_CLASS,
  _resetReloadSafetyForTest,
  dismissForcedUpdatePrompt,
  canReloadAfterChunkFailure,
  evaluateReloadSafety,
  showChunkFailurePrompt,
  showSwReloadPrompt,
} from './reload-safety';
import { _resetSubmitGuardForTest, beginSubmitting } from './submit-guard';
import { ROUTE_LOAD_PENDING_MAX_AGE_MS, _resetRouteLoadPendingForTest, beginRouteLoad } from './route-load-pending';

// UPD-3P：提示框文字改走 t()，測試先載入 zh-TW 字典（測試同步更新）。
beforeAll(async () => {
  await setLocale('zh-TW');
});

afterAll(() => {
  localStorage.removeItem('toosterx:locale');
});

describe('reload-safety（M-052 新版本安全重載）', () => {
  afterEach(() => {
    _resetReloadSafetyForTest();
    document.body.innerHTML = '';
  });

  it('首頁、無彈窗、無編輯時可直接重載', () => {
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: true });
    expect(evaluateReloadSafety({ currentPath: '/activities' })).toEqual({ safe: true });
  });

  it('只有 data-submitting、沒有 aria-busy，也算寫入中；data-form-dirty 仍算', () => {
    document.body.innerHTML = '<div data-submitting="true"></div>';
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: false, reason: 'write-pending' });
    document.body.innerHTML = '<form data-form-dirty="true"></form>';
    expect(evaluateReloadSafety({ currentPath: '/' }).reason).toBe('write-pending');
  });

  it('彈窗開著或非安全頁時不安全（SW 更新路徑：活動詳情仍不自動重載）', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(evaluateReloadSafety({ currentPath: '/' }).reason).toBe('modal-open');
    document.body.innerHTML = '';
    expect(evaluateReloadSafety({ currentPath: '/events/e1' })).toEqual({ safe: false, reason: 'unsafe-page' });
  });

  it('確認框（alertdialog）開著也不重載；外層收起時不算開著', () => {
    document.body.innerHTML = '<div role="alertdialog" aria-modal="true"></div>';
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: false, reason: 'modal-open' });
    document.body.innerHTML = '<div aria-hidden="true"><div role="alertdialog" aria-modal="true"></div></div>';
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: true });
  });

  it('常駐但已收合的面板不算彈窗；打開的、只有遮罩標隱藏的照舊擋下', () => {
    const panel = (hidden: boolean): string => `<div aria-hidden="${hidden}"><aside role="dialog" aria-modal="true"></aside></div>`;
    document.body.innerHTML = panel(true);
    expect(evaluateReloadSafety({ currentPath: '/' }).safe).toBe(true);
    document.body.innerHTML = panel(false);
    expect(evaluateReloadSafety({ currentPath: '/' }).reason).toBe('modal-open');
    document.body.innerHTML = `${panel(true)}<div class="modal-overlay open" aria-hidden="true"></div>`;
    expect(evaluateReloadSafety({ currentPath: '/' }).reason).toBe('modal-open');
  });
});

describe('chunk 載入失敗路徑（顧問 §3.255 C′；以下皆在路由載入中）', () => {
  beforeEach(() => {
    beginRouteLoad();
  });

  afterEach(() => {
    _resetReloadSafetyForTest();
    _resetSubmitGuardForTest();
    _resetRouteLoadPendingForTest();
    document.body.innerHTML = '';
  });

  it('/events/<id> 在沒有彈窗、沒有輸入、沒有送出時可自動重載；SW 路徑同一頁仍不行', () => {
    expect(canReloadAfterChunkFailure({ currentPath: '/events/abc_DEF-1' })).toEqual({ safe: true });
    expect(canReloadAfterChunkFailure({ currentPath: '/' })).toEqual({ safe: true });
    expect(evaluateReloadSafety({ currentPath: '/events/abc_DEF-1' }).safe).toBe(false);
  });

  it('活動詳情只放行本頁：編輯、子路徑、其他詳情頁仍不自動重載', () => {
    for (const path of ['/events/e1/edit', '/events/', '/events/a.b', '/teams/t1', '/admin/logs', `/events/${'a'.repeat(121)}`]) {
      expect(canReloadAfterChunkFailure({ currentPath: path }), path).toEqual({ safe: false, reason: 'unsafe-page' });
    }
  });

  const PAGES = ['/tournaments', '/my-activities', '/inbox', '/profile/qr', '/team-manage', '/admin/roles'];

  it('逐頁列出的六頁：路由載入中可自動重載；新版更新的安全頁清單不變', () => {
    for (const path of PAGES) {
      expect(canReloadAfterChunkFailure({ currentPath: path }), path).toEqual({ safe: true });
      expect(evaluateReloadSafety({ currentPath: path }), path).toEqual({ safe: false, reason: 'unsafe-page' });
    }
  });

  it('六頁：已經開好（路由沒在載入）、離線、輸入中、未儲存、彈窗、送出中都不重載', () => {
    const reasons = (): Array<string | undefined> => PAGES.map((path) => canReloadAfterChunkFailure({ currentPath: path }).reason);
    const all = (reason: string): string[] => PAGES.map(() => reason);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(reasons()).toEqual(all('offline'));
    online.mockRestore();
    document.body.innerHTML = '<input id="q" />';
    document.getElementById('q')!.focus();
    expect(reasons()).toEqual(all('form-editing'));
    document.body.innerHTML = '<div data-form-dirty="true"></div>';
    expect(reasons()).toEqual(all('write-pending'));
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(reasons()).toEqual(all('modal-open'));
    document.body.innerHTML = '';
    const end = beginSubmitting('signup');
    expect(reasons()).toEqual(all('write-pending'));
    end();
    _resetRouteLoadPendingForTest();
    expect(reasons()).toEqual(all('background-load'));
  });

  it('完整比對：子路徑、相近網址、簽到、刪除帳號、登入與其他後台頁都不放行', () => {
    for (const path of ['/tournaments/x', '/tournaments/', '/tournamentsx', '/x/inbox', '/profile/qr/x', '/team-manage/t1', '/admin', '/admin/roles/x', '/admin/users', '/checkin', '/account/delete', '/login', '/clubs']) {
      expect(canReloadAfterChunkFailure({ currentPath: path }), path).toEqual({ safe: false, reason: 'unsafe-page' });
    }
  });

  it('/events/<id> 送出中（isSubmitting）不重載', () => {
    const end = beginSubmitting('signup');
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' })).toEqual({ safe: false, reason: 'write-pending' });
    end();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).safe).toBe(true);
  });

  it('/events/<id> 彈窗開著或輸入中不重載', () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).reason).toBe('modal-open');
    document.body.innerHTML = '<input id="q" />';
    (document.getElementById('q') as HTMLInputElement).focus();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).reason).toBe('form-editing');
  });

  it('中性提示：「載入失敗｜重新載入」，不說有新版本；按下才重載', () => {
    const reload = vi.fn();
    showChunkFailurePrompt(reload, 'chunk-load');
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBe('chunk');
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('載入失敗');
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('重新載入');
    expect(prompt.textContent).not.toContain('有新版本');
    expect(reload).not.toHaveBeenCalled();
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
  });

  it('已有「有新版本」提示時，載入失敗不換掉它的文案與 SW 重載函式', () => {
    const swReload = vi.fn();
    const chunkReload = vi.fn();
    showSwReloadPrompt(swReload, 'sw-waiting');
    showChunkFailurePrompt(chunkReload);
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('有新版本可用');
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swReload).toHaveBeenCalledTimes(1);
    expect(chunkReload).not.toHaveBeenCalled();
  });

  it('載入失敗提示顯示中，SW 有新版：換成「有新版本可用／現在更新」並改用 SW 函式', () => {
    const swReload = vi.fn();
    const chunkReload = vi.fn();
    showChunkFailurePrompt(chunkReload);
    showSwReloadPrompt(swReload, 'sw-waiting');
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('有新版本可用');
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('現在更新');
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swReload).toHaveBeenCalledTimes(1);
    expect(chunkReload).not.toHaveBeenCalled();
  });

  it('載入失敗提示升強制：強制文案、沒有稍後；收掉強制框不還原成「有新版本」', () => {
    showChunkFailurePrompt(vi.fn());
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBe('forced');
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('現在更新');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
    dismissForcedUpdatePrompt();
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
  });
});

describe('詳情頁只在路由載入中、且不是離線時放行（顧問 §3.263 甲）', () => {
  afterEach(() => {
    _resetRouteLoadPendingForTest();
    vi.restoreAllMocks();
  });

  it('沒有路由在載入（背景預載或其他動態載入失敗）：不放行；安全頁與 SW 路徑不變', () => {
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' })).toEqual({ safe: false, reason: 'background-load' });
    expect(canReloadAfterChunkFailure({ currentPath: '/' })).toEqual({ safe: true });
    expect(evaluateReloadSafety({ currentPath: '/events/e1' })).toEqual({ safe: false, reason: 'unsafe-page' });
  });

  it('路由載入中才放行；load 落定（成功或失敗都呼叫同一個 settled）之後立即不再放行', () => {
    const settled = beginRouteLoad();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' })).toEqual({ safe: true });
    settled();
    settled();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).reason).toBe('background-load');
  });

  it('旗標殘留（load 超過時效沒落定）：背景失敗不放行', () => {
    beginRouteLoad(Date.now() - ROUTE_LOAD_PENDING_MAX_AGE_MS - 1);
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).reason).toBe('background-load');
  });

  it('換頁：舊路由 load 落定不影響新路由載入中的判斷', () => {
    const oldSettled = beginRouteLoad();
    const newSettled = beginRouteLoad();
    oldSettled();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).safe).toBe(true);
    newSettled();
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' }).safe).toBe(false);
  });

  it('navigator.onLine 為 false：路由載入中也不放行；為 true 照其他條件判斷；安全頁離線不受影響', () => {
    beginRouteLoad();
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' })).toEqual({ safe: false, reason: 'offline' });
    expect(canReloadAfterChunkFailure({ currentPath: '/' })).toEqual({ safe: true });
    spy.mockReturnValue(true);
    expect(canReloadAfterChunkFailure({ currentPath: '/events/e1' })).toEqual({ safe: true });
  });
});

function promptEl(): HTMLElement {
  const el = document.getElementById('sw-reload-deferred-prompt');
  if (!el) throw new Error('缺少更新提示框');
  return el;
}

async function shownPrompt(
  reload: () => void,
  reason = 'unsafe-page',
  opts?: { forced?: boolean },
): Promise<HTMLElement> {
  showSwReloadPrompt(reload, reason, opts);
  const prompt = promptEl();
  Object.defineProperty(prompt, 'offsetWidth', { configurable: true, value: 360 });
  Object.defineProperty(prompt, 'offsetHeight', { configurable: true, value: 140 });
  await vi.waitFor(() => {
    expect(prompt.querySelectorAll('svg.orbit rect')).toHaveLength(4);
    expect(prompt.style.opacity).toBe('1');
  });
  return prompt;
}

describe('showSwReloadPrompt 銅金光軌', () => {
  afterEach(() => {
    _resetReloadSafetyForTest();
    _resetSubmitGuardForTest();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-submitting');
  });

  it('import 完成後有光軌、星芒與靜態樣式，文案與屬性不變', async () => {
    const prompt = await shownPrompt(vi.fn(), 'unsafe-page');
    expect(prompt.getAttribute('role')).toBe('status');
    expect(prompt.getAttribute('aria-live')).toBe('polite');
    expect(prompt.dataset.reason).toBe('unsafe-page');
    expect(prompt.textContent).toContain('有新版本可用');
    // UPD-3P：說明行拿掉（測試同步更新）
    expect(prompt.textContent).not.toContain('完成目前操作後會自動更新');
    expect(prompt.querySelector('.t2')).toBeNull();
    expect(prompt.querySelector('.t1')?.textContent).toBe('有新版本可用');
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('現在更新');
    expect(prompt.querySelector('[data-sw-reload-later]')?.textContent).toBe('稍後');

    const rects = [...prompt.querySelectorAll('svg.orbit rect')];
    expect(rects.map((rect) => rect.getAttribute('class'))).toEqual(['base', 'tail', 'mid', 'head']);
    expect(rects.every((rect) => rect.getAttribute('pathLength') === '100')).toBe(true);
    expect(prompt.querySelector('.burst svg')).toBeTruthy();
    expect(prompt.querySelector('.ico svg')).toBeTruthy();

    const staticStyle = document.getElementById('sw-reload-prompt-fx-style');
    expect(staticStyle?.textContent).toContain('prefers-reduced-motion');
    expect(staticStyle?.textContent).toContain('-webkit-backdrop-filter');
    expect(staticStyle?.textContent).toContain('@supports not');
    expect(document.querySelectorAll('#sw-reload-prompt-fx-style')).toHaveLength(1);
    expect(document.querySelector('style[data-sw-reload-fx-instance]')).toBeTruthy();
    expect(rects[0]?.getAttribute('width')).toBe(String(360 - 1));
  });

  it('特效套上後「載入中…」換成「載入失敗」：只換標題，圖示、光軌與按鈕都在', async () => {
    showChunkFailurePrompt(vi.fn(), 'chunk-load', 'common.loading');
    const prompt = promptEl();
    await vi.waitFor(() => expect(prompt.querySelector('.t1')).toBeTruthy());
    expect(prompt.querySelector('.t1')?.textContent).toBe('載入中…');
    const before = prompt.querySelectorAll('*').length;
    showChunkFailurePrompt(vi.fn(), 'chunk-load');
    expect(prompt.querySelector('.t1')?.textContent).toBe('載入失敗');
    expect(prompt.querySelectorAll('*')).toHaveLength(before);
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('重新載入');
    expect(prompt.querySelector('[data-sw-reload-later]')?.textContent).toBe('稍後');
  });

  it.each([
    ['有新版本可用', false],
    ['請更新到新版', true],
  ])('「%s」開著時，載入中與載入失敗都不改它的文字', (text, forced) => {
    showSwReloadPrompt(vi.fn(), 'other', { forced });
    for (const titleKey of ['common.loading', undefined]) {
      showChunkFailurePrompt(vi.fn(), 'chunk-load', titleKey);
      expect(promptEl().querySelector('[data-sw-reload-title]')?.textContent).toBe(text);
    }
  });

  it('點「稍後」移除提示框與該實例的 style，靜態樣式留著', async () => {
    const prompt = await shownPrompt(vi.fn());
    (prompt.querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
    expect(document.querySelector('svg.orbit')).toBeNull();
    expect(document.querySelector('style[data-sw-reload-fx-instance]')).toBeNull();
    expect(document.getElementById('sw-reload-prompt-fx-style')).toBeTruthy();
  });

  it('點「現在更新」呼叫重載，並清掉實例 style 與 DOM', async () => {
    const reload = vi.fn();
    const prompt = await shownPrompt(reload);
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
    expect(document.querySelector('style[data-sw-reload-fx-instance]')).toBeNull();
  });

  it('重複呼叫不產生第二個提示框，但改掛最新的重載函式', () => {
    const first = vi.fn();
    const second = vi.fn();
    showSwReloadPrompt(first, 'unsafe-page');
    showSwReloadPrompt(second, 'modal-open');
    expect(document.querySelectorAll('#sw-reload-deferred-prompt')).toHaveLength(1);
    expect(promptEl().dataset.reason).toBe('unsafe-page');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('寫入尚未完成時點「現在更新」只跳 toast，不重載、不關閉', () => {
    document.body.innerHTML = '<form data-submitting="true"></form>';
    const reload = vi.fn();
    const spy = vi.spyOn(toast, 'show');
    showSwReloadPrompt(reload, 'write-pending');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(reload).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith({ message: '目前操作尚未完成，稍後再更新', duration: 3000 });
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeTruthy();
    spy.mockRestore();
  });

  it('T12 先一般再強制：稍後被移除，改掛新的重載函式', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const prompt = await shownPrompt(first, 'sw-waiting');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    showSwReloadPrompt(second, 'min-build', { forced: true });
    expect(prompt.dataset.mode).toBe('forced');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
    expect(prompt.querySelector('[data-sw-reload-now]')).toBeTruthy();
    // UPD-3P：升級成強制時標題改成強制版（測試同步更新）
    expect(prompt.querySelector('.t1')?.textContent).toBe('請更新到新版');
    expect(prompt.textContent).not.toContain('有新版本可用');
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('T12 先強制再一般：光軌載入後仍沒有稍後', async () => {
    const prompt = await shownPrompt(vi.fn(), 'min-build', { forced: true });
    expect(prompt.dataset.mode).toBe('forced');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
    expect(prompt.querySelector('svg.orbit')).toBeTruthy();
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(prompt.dataset.mode).toBe('forced');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
    expect(prompt.querySelector('[data-sw-reload-now]')?.textContent).toBe('現在更新');
  });

  it('isSubmitting 為真時點現在更新不重載，即使沒有 data-submitting 標記', () => {
    const release = beginSubmitting('event-save');
    document.documentElement.removeAttribute('data-submitting');
    const reload = vi.fn();
    const spy = vi.spyOn(toast, 'show');
    showSwReloadPrompt(reload, 'write-pending');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(reload).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith({ message: '目前操作尚未完成，稍後再更新', duration: 3000 });
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeTruthy();
    release();
    spy.mockRestore();
  });

  it('靜態樣式只注入一次', async () => {
    const first = await shownPrompt(vi.fn());
    const style = document.getElementById('sw-reload-prompt-fx-style');
    (first.querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    const second = await shownPrompt(vi.fn(), 'modal-open');
    expect(second).toBeTruthy();
    expect(document.querySelectorAll('#sw-reload-prompt-fx-style')).toHaveLength(1);
    expect(document.getElementById('sw-reload-prompt-fx-style')).toBe(style);
  });

  it('強制提示框已顯示時，SW 等待中的一般呼叫不得換掉強制路徑的重載函式', () => {
    const forcedFn = vi.fn();
    const swFn = vi.fn();
    showSwReloadPrompt(forcedFn, 'min-build', { forced: true });
    showSwReloadPrompt(swFn, 'sw-waiting');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(forcedFn).toHaveBeenCalledTimes(1);
    expect(swFn).not.toHaveBeenCalled();
  });

  it('minBuild 改回 0 收掉強制框時，等待中的 SW 一般提示還原（有「稍後」、用 SW 函式）', () => {
    const forcedFn = vi.fn();
    const swFn = vi.fn();
    showSwReloadPrompt(forcedFn, 'min-build', { forced: true });
    showSwReloadPrompt(swFn, 'sw-waiting');
    dismissForcedUpdatePrompt();
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swFn).toHaveBeenCalledTimes(1);
    expect(forcedFn).not.toHaveBeenCalled();
  });

  it('沒有等待中的 SW 提示時，收掉強制框後不留任何提示', () => {
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    dismissForcedUpdatePrompt();
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
  });

  it('一般提示先出再升強制，收掉強制框時還原一般提示（有「稍後」、用 SW 函式）', () => {
    const swFn = vi.fn();
    const forcedFn = vi.fn();
    showSwReloadPrompt(swFn, 'sw-waiting');
    showSwReloadPrompt(forcedFn, 'min-build', { forced: true });
    expect(promptEl().dataset.mode).toBe('forced');
    dismissForcedUpdatePrompt();
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swFn).toHaveBeenCalledTimes(1);
    expect(forcedFn).not.toHaveBeenCalled();
  });

  it('強制框按現在更新後真的重載：不留任何提示框', () => {
    const swFn = vi.fn();
    const forcedFn = vi.fn();
    showSwReloadPrompt(forcedFn, 'min-build', { forced: true });
    showSwReloadPrompt(swFn, 'sw-waiting');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(forcedFn).toHaveBeenCalledTimes(1);
    expect(document.getElementById('sw-reload-deferred-prompt')).toBeNull();
  });

  it('強制框按現在更新但沒進入重載而重顯強制框：之後收掉強制框仍還原 SW 一般提示', () => {
    const swFn = vi.fn();
    const retryFn = vi.fn();
    showSwReloadPrompt(swFn, 'sw-waiting');
    showSwReloadPrompt(() => {
      showSwReloadPrompt(retryFn, 'min-build', { forced: true });
    }, 'min-build', { forced: true });
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(promptEl().dataset.mode).toBe('forced');
    dismissForcedUpdatePrompt();
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swFn).toHaveBeenCalledTimes(1);
    expect(retryFn).not.toHaveBeenCalled();
  });

  it('強制框按現在更新但沒進入重載而改延後收框：立即還原 SW 一般提示', () => {
    const swFn = vi.fn();
    showSwReloadPrompt(swFn, 'sw-waiting');
    showSwReloadPrompt(() => {
      dismissForcedUpdatePrompt();
    }, 'min-build', { forced: true });
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swFn).toHaveBeenCalledTimes(1);
  });
});

describe('UPD-3P 單行提示框（方案乙）', () => {
  afterEach(() => {
    _resetReloadSafetyForTest();
    _resetSubmitGuardForTest();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  const bodyOpen = (): boolean => document.body.classList.contains(UPDATE_PROMPT_OPEN_CLASS);

  it('一般版：標題、現在更新、稍後，沒有說明行；按鈕有可讀名稱', async () => {
    const prompt = await shownPrompt(vi.fn(), 'sw-waiting');
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('有新版本可用');
    expect(prompt.textContent).not.toContain('完成目前操作後會自動更新');
    expect(prompt.querySelectorAll('.t2, .acts, .txt')).toHaveLength(0);
    expect(getByRole(prompt, 'button', { name: '現在更新' })).toBe(prompt.querySelector('[data-sw-reload-now]'));
    expect(getByRole(prompt, 'button', { name: '稍後' })).toBe(prompt.querySelector('[data-sw-reload-later]'));
    // 單行：圖示、標題、按鈕都在同一列
    const row = prompt.querySelector('.row');
    expect([...(row?.children ?? [])].map((el) => el.className.split(' ')[0])).toEqual(['ico', 't1', 'go', 'later']);
  });

  it('強制版：標題「請更新到新版」，只有現在更新、沒有稍後', async () => {
    const prompt = await shownPrompt(vi.fn(), 'min-build', { forced: true });
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
    expect(getByRole(prompt, 'button', { name: '現在更新' })).toBeTruthy();
    expect(queryByRole(prompt, 'button', { name: '稍後' })).toBeNull();
    expect(prompt.querySelectorAll('button')).toHaveLength(1);
  });

  it('強制優先：強制顯示中再來一般呼叫，標題與按鈕維持強制版', async () => {
    const prompt = await shownPrompt(vi.fn(), 'min-build', { forced: true });
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(prompt.dataset.mode).toBe('forced');
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
  });

  it('特效載入前就升級成強制：套特效後仍是強制標題、沒有稍後', async () => {
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    const prompt = promptEl();
    await vi.waitFor(() => {
      expect(prompt.classList.contains('sw-reload-fx')).toBe(true);
    });
    expect(prompt.querySelector('.t1')?.textContent).toBe('請更新到新版');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeNull();
  });

  it('一般升強制、收掉強制後還原一般：標題換回、稍後回來，body class 一直在', () => {
    const swFn = vi.fn();
    showSwReloadPrompt(swFn, 'sw-waiting');
    expect(bodyOpen()).toBe(true);
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    expect(promptEl().querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
    dismissForcedUpdatePrompt();
    const prompt = promptEl();
    expect(prompt.dataset.mode).toBeUndefined();
    expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('有新版本可用');
    expect(prompt.querySelector('[data-sw-reload-later]')).toBeTruthy();
    expect(bodyOpen()).toBe(true);
    (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(swFn).toHaveBeenCalledTimes(1);
  });

  it('body class：顯示時加上，按稍後、按現在更新、收掉強制框都移除', () => {
    expect(bodyOpen()).toBe(false);
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(bodyOpen()).toBe(true);
    (promptEl().querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(bodyOpen()).toBe(false);

    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(bodyOpen()).toBe(false);

    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    expect(bodyOpen()).toBe(true);
    dismissForcedUpdatePrompt();
    expect(bodyOpen()).toBe(false);
  });

  it('寫入中按現在更新：提示框與 body class 都留著', () => {
    const release = beginSubmitting('event-save');
    showSwReloadPrompt(vi.fn(), 'write-pending');
    (promptEl().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(bodyOpen()).toBe(true);
    release();
  });

  it('有底部導覽時停在導覽列上方；沒有 #bottom-tabs 時標 data-dock=bare', () => {
    document.body.innerHTML = '<nav id="bottom-tabs"></nav>';
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(promptEl().dataset.dock).toBeUndefined();
    _resetReloadSafetyForTest();
    document.body.innerHTML = '';
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(promptEl().dataset.dock).toBe('bare');
  });

  it('提示框本身不會讓 evaluateReloadSafety 判定彈窗開著（備用外觀與特效都一樣）', async () => {
    showSwReloadPrompt(vi.fn(), 'sw-waiting');
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: true });
    await vi.waitFor(() => {
      expect(promptEl().classList.contains('sw-reload-fx')).toBe(true);
    });
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: true });
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    expect(evaluateReloadSafety({ currentPath: '/' })).toEqual({ safe: true });
    expect(promptEl().getAttribute('role')).toBe('status');
    expect(promptEl().getAttribute('aria-modal')).toBeNull();
  });

  it('不搶焦點：顯示後焦點留在原處；按鈕是原生 button，可用 Tab 到達', async () => {
    document.body.innerHTML = '<a href="#x" id="anchor">x</a>';
    const anchor = document.getElementById('anchor') as HTMLAnchorElement;
    anchor.focus();
    const prompt = await shownPrompt(vi.fn(), 'sw-waiting');
    expect(document.activeElement).toBe(anchor);
    for (const button of prompt.querySelectorAll('button')) {
      expect(button.tabIndex).toBe(0);
      expect(button.disabled).toBe(false);
    }
  });

  it('prefers-reduced-motion：淡入不用動畫，靜態樣式停掉所有動畫', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const prompt = await shownPrompt(vi.fn(), 'sw-waiting');
    expect(prompt.style.transition).toBe('');
    expect(prompt.style.opacity).toBe('1');
    const css = document.getElementById('sw-reload-prompt-fx-style')?.textContent ?? '';
    const reduce = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    for (const sel of ['.orbit .tail', '.orbit .mid', '.orbit .head', '.burst', '.ico svg', '.go::after']) {
      expect(reduce).toContain(`#sw-reload-deferred-prompt.sw-reload-fx ${sel}`);
    }
    expect(reduce).toContain('animation: none !important');
  });

  it('字典沒載入（t() 回傳鍵名）時改用 zh-TW 原文：標題、強制標題、按鈕、吐司', async () => {
    _setDictLoaderForTest(async () => ({}));
    await setLocale('en');
    const spy = vi.spyOn(toast, 'show');
    const release = beginSubmitting('event-save');
    try {
      showSwReloadPrompt(vi.fn(), 'sw-waiting');
      const prompt = promptEl();
      expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('有新版本可用');
      expect(getByRole(prompt, 'button', { name: '現在更新' })).toBeTruthy();
      expect(getByRole(prompt, 'button', { name: '稍後' })).toBeTruthy();
      expect(prompt.textContent).not.toContain('swUpdate.');
      (prompt.querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
      expect(spy).toHaveBeenCalledWith({ message: '目前操作尚未完成，稍後再更新', duration: 3000 });
      showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
      expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
      _resetReloadSafetyForTest();
      showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
      expect(promptEl().querySelector('[data-sw-reload-title]')?.textContent).toBe('請更新到新版');
      _resetReloadSafetyForTest();
      showChunkFailurePrompt(vi.fn(), 'chunk-load', 'common.loading');
      expect(promptEl().querySelector('[data-sw-reload-title]')?.textContent).toBe('載入失敗');
    } finally {
      release();
      spy.mockRestore();
      _setDictLoaderForTest(null);
      await setLocale('zh-TW');
    }
  });

  it('語系切換後新開的提示框用該語系文字', async () => {
    await setLocale('en');
    try {
      showSwReloadPrompt(vi.fn(), 'sw-waiting');
      const prompt = promptEl();
      expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('New version');
      expect(getByRole(prompt, 'button', { name: 'Update now' })).toBeTruthy();
      expect(getByRole(prompt, 'button', { name: 'Later' })).toBeTruthy();
      showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
      expect(prompt.querySelector('[data-sw-reload-title]')?.textContent).toBe('Please update');
    } finally {
      await setLocale('zh-TW');
    }
  });
});

describe('「稍後」回呼（R-UPD-043）', () => {
  afterEach(() => {
    _resetReloadSafetyForTest();
    document.body.innerHTML = '';
  });

  const prompt = (): HTMLElement => document.getElementById('sw-reload-deferred-prompt') as HTMLElement;

  it('一般提示按「稍後」呼叫 onLater 一次；按「現在更新」不呼叫', () => {
    const onLater = vi.fn();
    showSwReloadPrompt(vi.fn(), 'sw-waiting', { onLater });
    (prompt().querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(onLater).toHaveBeenCalledTimes(1);

    const later2 = vi.fn();
    const reload = vi.fn();
    showSwReloadPrompt(reload, 'sw-waiting', { onLater: later2 });
    (prompt().querySelector('[data-sw-reload-now]') as HTMLButtonElement).click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(later2).not.toHaveBeenCalled();
  });

  it('強制框顯示期間來的一般提示：強制框收掉還原後，按「稍後」仍呼叫它的 onLater', () => {
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    const onLater = vi.fn();
    showSwReloadPrompt(vi.fn(), 'sw-waiting', { onLater });
    dismissForcedUpdatePrompt();
    expect(prompt().dataset.reason).toBe('sw-waiting');
    (prompt().querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('一般提示被升級成強制再收掉：還原後按「稍後」仍呼叫原 onLater', () => {
    const onLater = vi.fn();
    showSwReloadPrompt(vi.fn(), 'sw-waiting', { onLater });
    showSwReloadPrompt(vi.fn(), 'min-build', { forced: true });
    expect(prompt().querySelector('[data-sw-reload-later]')).toBeNull();
    dismissForcedUpdatePrompt();
    expect(prompt().dataset.reason).toBe('sw-waiting');
    (prompt().querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(onLater).toHaveBeenCalledTimes(1);
  });

  it('載入失敗提示被一般提示接手後，按「稍後」呼叫接手者的 onLater', () => {
    showChunkFailurePrompt(vi.fn(), 'chunk');
    const onLater = vi.fn();
    showSwReloadPrompt(vi.fn(), 'sw-waiting', { onLater });
    (prompt().querySelector('[data-sw-reload-later]') as HTMLButtonElement).click();
    expect(onLater).toHaveBeenCalledTimes(1);
  });
});
