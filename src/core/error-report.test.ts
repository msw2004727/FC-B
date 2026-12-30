import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setAppMetaForTest } from './app-meta';

interface FakeUser {
  uid: string;
  displayName: string | null;
}

const fakeDb = { kind: 'db' };
let currentUser: FakeUser | null = null;

vi.mock('firebase/firestore', () => ({
  addDoc: vi.fn(async () => ({ id: 'err-1' })),
  collection: vi.fn((db: unknown, name: string) => ({ db, name })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
}));

const scrub = vi.hoisted(() => ({ missing: false, order: [] as string[], broken: false }));
vi.mock('@/data/firebase', async () => ({
  // missing：模擬遮蔽段沒載到（舊檔、空值）。
  get scrubReport() {
    if (scrub.missing) return undefined;
    return (...args: Parameters<typeof realScrubReport>) => {
      if (scrub.broken) throw new Error('scrub failed');
      const clean = realScrubReport(...args);
      scrub.order.push('scrub');
      return clean;
    };
  },
  getFirebase: vi.fn(async () => ({
    auth: { currentUser },
    db: fakeDb,
  })),
}));

import { getFirebase } from '@/data/firebase';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';

import {
  _resetErrorReporterForTest,
  installErrorReporter,
  reportClientError,
} from './error-report';
import { redactHash, redactUrl, scrubReport as realScrubReport, scrubSecrets } from './error-scrub';
import { _resetLeavingForTest, markLeaving } from './leaving';
import { isModuleLoadFailure, moduleLoadFailedError } from './module-load-error';
import signupSource from '@/features/events/data/signup.ts?raw';

const mockAddDoc = vi.mocked(addDoc);
const mockCollection = vi.mocked(collection);
const mockServerTimestamp = vi.mocked(serverTimestamp);
const mockGetFirebase = vi.mocked(getFirebase);

const NOW = Date.parse('2026-11-07T16:05:00+08:00');

async function waitForWrites(count: number): Promise<void> {
  await vi.waitFor(() => expect(mockAddDoc).toHaveBeenCalledTimes(count));
}

async function drain(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('error-report', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    _resetErrorReporterForTest();
    scrub.missing = false;
    scrub.broken = false;
    scrub.order.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    currentUser = null;
    window.history.replaceState(null, '', '/');
    mockAddDoc.mockReset();
    mockAddDoc.mockResolvedValue({ id: 'err-1' } as never);
    mockCollection.mockClear();
    mockServerTimestamp.mockClear();
    mockGetFirebase.mockReset();
    mockGetFirebase.mockImplementation(async () => ({
      auth: { currentUser },
      db: fakeDb,
    }) as never);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    setAppMetaForTest({ version: 'from-meta' });
  });

  afterEach(() => {
    setAppMetaForTest(null);
    _resetErrorReporterForTest();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('未登入不寫', async () => {
    currentUser = null;
    reportClientError('boot', new Error('guest-boom'));
    await vi.waitFor(() => expect(mockGetFirebase).toHaveBeenCalled());
    await drain();
    expect(mockAddDoc).not.toHaveBeenCalled();
    expect(localStorage.getItem('fcb:errlog-budget')).toBeNull();
  });

  it('登入寫一次且欄位齊全', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    window.history.replaceState(null, '', '/activities#frag');
    const err = new Error('boom');
    err.stack = `stack-${'S'.repeat(2000)}`;
    (err as Error & { code: string }).code = 'permission-denied';

    reportClientError('render', err);
    await waitForWrites(1);

    expect(mockCollection).toHaveBeenCalledWith(fakeDb, 'errorLogs');
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toEqual({
      time: '2026/11/07 16:05',
      clientTimeIso: '2026-11-07T08:05:00.000Z',
      uid: 'u1',
      userName: '小明',
      role: '',
      context: 'render',
      errorCode: 'permission-denied',
      errorMessage: 'boom',
      errorStack: err.stack.slice(0, 1500),
      errorCategory: '',
      severityHint: '',
      noise: false,
      page: '/activities',
      appVersion: 'from-meta',
      url: location.href,
      hash: '#frag',
      userAgent: navigator.userAgent,
      createdAt: { __serverTimestamp: true },
      source: 'fcb',
    });
    expect(String(payload.errorStack).length).toBeLessThanOrEqual(1500);
    expect(mockServerTimestamp).toHaveBeenCalledTimes(1);
  });

  it('errorMessage 截到 1500 字', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    reportClientError('render', new Error('x'.repeat(5000)));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(String(payload.errorMessage)).toHaveLength(1500);
  });

  it('沒有 displayName 時 userName 用 uid', async () => {
    currentUser = { uid: 'u-only', displayName: null };
    reportClientError('boot', new Error('no-name'));
    await waitForWrites(1);
    expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ userName: 'u-only', uid: 'u-only' });
  });

  it('同訊息去重', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    const same = new Error('same-message');
    reportClientError('render', same);
    reportClientError('render', new Error('same-message'));
    reportClientError('boot', new Error('same-message'));
    await waitForWrites(2);
    await drain();
    expect(mockAddDoc).toHaveBeenCalledTimes(2);
    const contexts = mockAddDoc.mock.calls.map((call) => (call[1] as { context: string }).context);
    expect(contexts).toEqual(['render', 'boot']);
  });

  it('每小時上限 5', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    for (let i = 0; i < 5; i += 1) reportClientError('render', new Error(`budget-${i}`));
    await waitForWrites(5);
    reportClientError('render', new Error('budget-extra'));
    await drain();
    expect(mockAddDoc).toHaveBeenCalledTimes(5);
    expect(JSON.parse(localStorage.getItem('fcb:errlog-budget') || '[]')).toHaveLength(5);

    vi.spyOn(Date, 'now').mockReturnValue(NOW + 60 * 60 * 1000 + 1);
    reportClientError('render', new Error('budget-next-hour'));
    await waitForWrites(6);
    expect(JSON.parse(localStorage.getItem('fcb:errlog-budget') || '[]')).toEqual([NOW + 60 * 60 * 1000 + 1]);
  });

  it('雜訊略過', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    installErrorReporter();
    reportClientError('error', new Error('ResizeObserver loop limit exceeded'));
    reportClientError('error', 'ResizeObserver loop completed with undelivered notifications.');
    reportClientError('error', 'Script error.');
    reportClientError('error', new Error('Script error.'));
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    window.dispatchEvent(new Event('error'));
    await drain();
    expect(mockGetFirebase).not.toHaveBeenCalled();
    expect(mockAddDoc).not.toHaveBeenCalled();

    reportClientError('error', new Error('real-failure'));
    await waitForWrites(1);
  });

  it('寫入失敗不拋錯', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    mockAddDoc.mockImplementation(async () => {
      reportClientError('render', new Error('nested-from-write'));
      throw new Error('permission-denied');
    });
    expect(() => reportClientError('render', new Error('cannot-write'))).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    await drain();
    expect(mockAddDoc).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[error-report] 寫入失敗', expect.any(Error));
  });

  it('localStorage 壞掉時不拋錯也不寫', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(() => reportClientError('render', new Error('storage-down'))).not.toThrow();
    await drain();
    expect(mockAddDoc).not.toHaveBeenCalled();
    expect(mockGetFirebase).not.toHaveBeenCalled();
  });

  it('等 Auth 還原出 currentUser 才寫', async () => {
    let user: FakeUser | null = null;
    mockGetFirebase.mockImplementation(async () => ({
      auth: {
        get currentUser() {
          return user;
        },
        authStateReady: () => {
          user = { uid: 'late', displayName: '' };
          return Promise.resolve();
        },
      },
      db: fakeDb,
    }) as never);
    reportClientError('boot', new Error('late-user'));
    await waitForWrites(1);
    expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({
      context: 'boot',
      uid: 'late',
      userName: 'late',
      source: 'fcb',
    });
  });

  it('installErrorReporter 只註冊一次，並接上 error 與 unhandledrejection', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    const listen = vi.spyOn(window, 'addEventListener');
    installErrorReporter();
    installErrorReporter();
    expect(listen.mock.calls.filter((call) => call[0] === 'error')).toHaveLength(1);
    expect(listen.mock.calls.filter((call) => call[0] === 'unhandledrejection')).toHaveLength(1);

    window.dispatchEvent(new ErrorEvent('error', {
      message: 'from-window',
      error: new Error('from-window'),
    }));
    await waitForWrites(1);
    expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ context: 'error', errorMessage: 'from-window' });

    const rejected = Promise.reject(new Error('ignored'));
    rejected.catch(() => {});
    window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', {
      promise: rejected,
      reason: new Error('from-rejection'),
    }));
    await waitForWrites(2);
    expect(mockAddDoc.mock.calls[1]?.[1]).toMatchObject({
      context: 'unhandledrejection',
      errorMessage: 'from-rejection',
    });
  });

  it('LINE 開頁網址的憑證不寫入（片段全遮值、參數只遮憑證類）', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    window.history.replaceState(null, '', '/?code=SECRET_Q1&state=SECRET_Q2&tab=2#access_token=SECRET_H1&context_token=SECRET_H2&client_id=1');
    reportClientError('boot', new Error('boom'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.hash).toBe('#access_token=***&context_token=***&client_id=***');
    expect(payload.url).toBe(`${location.origin}/?code=***&state=***&tab=2#access_token=***&context_token=***&client_id=***`);
    expect(JSON.stringify(payload)).not.toContain('SECRET_');
    expect(payload).not.toHaveProperty('diag');
  });

  it('錯誤訊息文字裡的 ?fcbHandoff=abc 被遮', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    reportClientError('error', new Error('open ?fcbHandoff=abc now'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.errorMessage).toBe('open ?fcbHandoff=*** now');
    expect(JSON.stringify(payload)).not.toContain('fcbHandoff=abc');
  });

  it('errorMessage／errorStack 夾帶的憑證網址與 JWT 也遮掉', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    const err = new Error('failed at https://toosterx.com/?code=SECRET_M1 token eyJhbGciOiJIUzI1NiJ9.SECRET_JWT');
    err.stack = 'global code@https://toosterx.com/?state=SECRET_S1#access_token=SECRET_S2&x=1';
    reportClientError('error', err);
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(JSON.stringify(payload)).not.toContain('SECRET_');
    expect(payload.errorStack).toBe('global code@https://toosterx.com/?state=***#access_token=***&x=1');
  });

  describe.each([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id', 'fbclid', 'gclid', 'fcbAd',
  ])('廣告參數 %s 不留值', (key) => {
    it('網址欄與 hash', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      window.history.replaceState(null, '', `/?tab=2&${key}=ADVALUE_1#${key}=ADVALUE_2`);
      reportClientError('boot', new Error('boom'));
      await waitForWrites(1);
      const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.url).toBe(`${location.origin}/?tab=2&${key}=***#${key}=***`);
      expect(payload.hash).toBe(`#${key}=***`);
      expect(JSON.stringify(payload)).not.toContain('ADVALUE');
    });

    it('錯誤訊息、堆疊、物件與編碼過的網址', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      const err = new Error(`load https://toosterx.com/?${key}=ADVALUE_1&tab=2 failed`);
      err.stack = `at https://toosterx.com/?a=1&${key}=ADVALUE_2:3:4\nat x (https://toosterx.com/#${key}=ADVALUE_3)`;
      reportClientError('error', err);
      reportClientError('unhandledrejection', { [key]: 'ADVALUE_4', ok: 1 });
      const inner = encodeURIComponent(`https://toosterx.com/?a=1&${key}=ADVALUE_5`);
      reportClientError('error', new Error(`redirect ${inner} end`));
      reportClientError('error', new Error(`twice ${encodeURIComponent(inner)} end`));
      await waitForWrites(4);
      const written = JSON.stringify(mockAddDoc.mock.calls.map((call) => call[1]));
      expect(written).not.toContain('ADVALUE');
      expect(written).toContain(`load https://toosterx.com/?${key}=***&tab=2 failed`);
    });
  });

  describe('一串網址裡有好幾個要遮的參數', () => {
    const query = '?utm_source=VAL_1&utm_campaign=VAL_2&fbclid=VAL_3';
    const once = encodeURIComponent;
    it.each([
      ['沒編碼', query],
      ['一次編碼', once(query)],
      ['雙重編碼', once(once(query))],
      ['三重編碼', once(once(once(query)))],
      ['小寫的編碼', once(query).toLowerCase().replaceAll('val_', 'VAL_')],
      ['登入參數在前、廣告在後', once('https://a.test/?code=VAL_1&state=VAL_2&fcbAd=VAL_3')],
      ['廣告在前、登入參數在後', once('https://a.test/?fcbAd=VAL_1&tab=2&access_token=VAL_2')],
      ['一般參數夾在中間', once('?tab=2&utm_source=VAL_1&sport=x&gclid=VAL_2&page=3')],
      ['片段', once('https://a.test/#access_token=VAL_1&utm_term=VAL_2')],
      ['外層沒編碼、內層編碼', `https://a.test/?next=${once(query)}&code=VAL_4`],
      ['內層雙重編碼', `https://a.test/?tab=1&next=${once(once(query))}`],
      ['分號分隔', once('?utm_source=VAL_1;fbclid=VAL_2')],
      ['參數名含 -', '?utm_source-platform=VAL_1&utm_creative-format=VAL_2'],
      ['參數名含 -（編碼）', once('?utm_source-platform=VAL_1&utm_creative-format=VAL_2')],
      ['參數名被編碼', '?utm%5Fcampaign=VAL_1&%75tm_source=VAL_2&c%6Fde=VAL_3&fbcl%69d=VAL_4'],
      ['參數名被編碼兩次', '?utm%255Fcampaign=VAL_1&c%256Fde=VAL_2'],
      ['分隔符號與等號混用', '?a%3Dcode=VAL_1&b%26state=VAL_2&c=1%3Fkey%3DVAL_3'],
      ['JSON', JSON.stringify({ utm_source: 'VAL_1', 'utm_source-platform': 'VAL_2', url: once(query), code: 'VAL_4' })],
    ])('%s：每個值都不留', (_name, text) => {
      expect(text).toContain('VAL_1');
      expect(scrubSecrets(`open ${text} failed`)).not.toContain('VAL_');
      expect(redactUrl(`https://a.test/${text.startsWith('?') ? text : `?x=${text}`}`)).not.toContain('VAL_');
    });

    it('第一個要遮的參數之前照留，方便查問題', () => {
      expect(scrubSecrets(`open ${once('https://a.test/x?tab=2&code=VAL_1&state=VAL_2')} failed`))
        .toBe(`open ${once('https://a.test/x?tab=2&code=')}*** failed`);
    });
  });

  describe('值裡有括號、引號，或不是字串', () => {
    const once = encodeURIComponent;
    const url = `https://a.test/?tab=2&utm_campaign=${once("summer(TW)VAL_1 it's)VAL_2")}`;
    it.each([
      ['成對括號', '?utm_campaign=summer(TW)VAL_1'],
      ['整串編碼', once('?utm_campaign=summer(TW)VAL_1')],
      ['雙重編碼', once(once('?utm_campaign=a(b(c)VAL_1)VAL_2'))],
      ['只有右括號', '?utm_campaign=summer)VAL_1'],
      ['連續右括號', '?utm_campaign=:))VAL_1'],
      ['括號後接標點再接值', '?utm_campaign=a).VAL_1&code=b)-VAL_2'],
      ['單引號', "?utm_campaign=it'sVAL_1"],
      ['單引號開頭', "?utm_campaign='a'VAL_1&code=['b']VAL_2"],
      ['沒編碼的分號', '?utm_campaign=a;VAL_1&tab=2'],
      ['括號包住的網址', `(${url}:3:4)`],
      ['引號包住的值', `code='VAL_1 VAL_2' state="VAL_3 VAL_4"`],
      ['數字、布林、null', '{"utm_id":70011,"code":70012,"state":true,"key":-7.0013e5}'],
      ['巢狀物件與陣列', JSON.stringify({ utm_source: { a: ['VAL_1', { b: 'VAL_2]}' }], c: 'VAL_3' }, state: ['VAL_4', 70011] })],
      ['值裡有雙引號', JSON.stringify({ utm_campaign: 'a"VAL_1", "b":"VAL_2' })],
      ['值以反斜線結尾', JSON.stringify({ code: 'VAL_1\\', state: 'VAL_2' })],
      ['JSON 裡的 JSON', JSON.stringify({ body: JSON.stringify({ utm_id: 70011, code: 'a"VAL_1', state: ['VAL_2'] }) })],
      ['三層 JSON', JSON.stringify([JSON.stringify([JSON.stringify({ code: 'a"VAL_1', key: 'VAL_2' })])])],
      ['單引號的物件', "{ 'utm_source': 'it\\'s VAL_1', 'code': 70011 }"],
      ['沒加引號的廣告鍵', "{ utm_source: 'VAL_1', utm_id: 70011, fbclid: VAL_2, fcbAd: 'VAL_3' }"],
      ['有換行縮排的 JSON', JSON.stringify({ code: 'VAL_1', utm_id: 70011, key: { a: 'VAL_2' } }, null, 2)],
      ['被截斷的 JSON', '{"code":{"a":"VAL_1","b":["VAL_2'],
      ['引號裡以符號開頭', 'code="!VAL_1 VAL_2" and state="(VAL_3) VAL_4"'],
      ['引號裡以中文開頭', 'utm_content="台北 VAL_1"&utm_term="。VAL_2 x"'],
      ['引號裡以空白或標點開頭', `code=" VAL_1" key='. VAL_2'`],
      ['跳脫的引號、以符號開頭', JSON.stringify({ m: 'code="!VAL_1 VAL_2" x' })],
      ['前面有別的引號', `it's "ok" name="n" code="!VAL_1 VAL_2" key=", VAL_3"`],
      ['前面有落單的引號', 'say " (x) "https://a.test/?code=" password="VAL_1 VAL_2"'],
      ['前面有 JSON 字串', `${JSON.stringify('[{"n":1}]')} "https://a.test/?code=" password="VAL_1 VAL_2"`],
      ['連續兩個要遮的引號值', 'code="a!" state=", VAL_1" key=". VAL_2"'],
      ['括號後接冒號與數字', '?utm_campaign=summer):2026VAL_1&code=b):3VAL_2&key=c):3:4VAL_3'],
      ['括號後接兩段數字、後面還有', '?utm_campaign=a):20:30,VAL_1&code=b):1:2-VAL_2'],
      ['網址參數是沒關的 JSON，跨行', '?code={\n  "a": "VAL_1",\n  "b": ["VAL_2"'],
    ])('%s：值整個不留', (_name, text) => {
      expect(text).toMatch(/VAL_1|7001/);
      expect(scrubSecrets(`open ${text}`)).not.toMatch(/VAL_|7001|7\.001|true/);
    });

    it('物件鍵是要遮的：值不管型別都遮，其他鍵照留', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('unhandledrejection', { utm_id: 123, state: null, code: [1, { a: 'x"y' }], ok: 1, list: [2], name: 'n' });
      await waitForWrites(1);
      const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.errorMessage).toBe('{"utm_id":***,"state":***,"code":***,"ok":1,"list":[2],"name":"n"}');
    });

    it.each([
      [`at f (${url}:3:4)\nat g (https://a.test/x.js:1:2)`, 'at f (https://a.test/?tab=2&utm_campaign=***)\nat g (https://a.test/x.js:1:2)'],
      ['(https://a.test/?code=A):3:4 next', '(https://a.test/?code=***):3:4 next'],
      ['load(https://a.test/?code=A), then retry (2)', 'load(https://a.test/?code=***), then retry (2)'],
      ["fetch('https://a.test/?code=A') failed: x(1)", "fetch('https://a.test/?code=***') failed: x(1)"],
      ["open 'https://a.test/?code=' and 'b'", "open 'https://a.test/?code='***'"],
      ['see (https://a.test/?code=A).\nNext line', 'see (https://a.test/?code=***).\nNext line'],
      ["at f (https://a.test/?utm_campaign='26%20A:3:4)\nat g ('x')", "at f (https://a.test/?utm_campaign='***\nat g ('x')"],
      ["at f (https://a.test/?utm_campaign=[TW'26:3:4)\nat g (x.js:1:2)", 'at f (https://a.test/?utm_campaign=***\nat g (x.js:1:2)'],
      ['at f (https://a.test/?utm_campaign="26:3:4)\n    at g ("x")', 'at f (https://a.test/?utm_campaign="***\n    at g ("x")'],
      [JSON.stringify({ m: JSON.stringify({ code: 'a"b', ok: 1 }), n: 2 }), JSON.stringify({ m: JSON.stringify({ code: '***', ok: 1 }), n: 2 })],
      ['code=A; next statement', 'code=***; next statement'],
      ['open "https://a.test/?code=" and "b" (2)', 'open "https://a.test/?code="***" (2)'],
      ['{"url":"https://a.test/?code=","ok":1}', '{"url":"https://a.test/?code=***","ok":1}'],
      [JSON.stringify({ m: '{"url":"https://a.test/?code=","ok":1}' }), JSON.stringify({ m: '{"url":"https://a.test/?code=***","ok":1}' }).replace('***\\', '***')],
      ['password="!TEST" next (1)', 'password="***" next (1)'],
      ['utm_content="台北場" next', 'utm_content="***" next'],
      ['at f (https://a.test/?utm_campaign=[TW:3:4)\nat g (x.js:1:2)', 'at f (https://a.test/?utm_campaign=***\nat g (x.js:1:2)'],
      ['at f (https://a.test/?utm_campaign={TW:3:4)\n    at g (x.js:1:2)\n    at h', 'at f (https://a.test/?utm_campaign=***\n    at g (x.js:1:2)\n    at h'],
      ['status code: 500, state: open, key: x', 'status code: 500, state: open, key: x'],
      ['f(a) (b) [c] {d} it\'s "q" x;y', 'f(a) (b) [c] {d} it\'s "q" x;y'],
      ['{"code":"A","message":"f(a) failed","n":[1,2]}', '{"code":"***","message":"f(a) failed","n":[1,2]}'],
    ])('後面的一般文字照留：%s', (text, expected) => {
      expect(scrubSecrets(text)).toBe(expected);
    });
  });

  describe('每個要遮的欄位各自處理', () => {
    const AFTER = ['!', '?', '。', '，', '！', '」', '-', '/', '=', ' ', '.', '~', 'x'];
    it.each(AFTER)('空的網址參數、結尾引號後面接 %s，再接別的欄位', (next) => {
      for (const quote of ['"', "'"]) {
        const text = `open ${quote}https://a.test/?code=${quote}${next} login failed. access_token=${quote}VAL_1 VAL_2${quote}, state=${quote}VAL_3${quote}`;
        expect(scrubSecrets(text)).not.toContain('VAL_');
        expect(scrubSecrets(JSON.stringify({ m: text }))).not.toContain('VAL_');
      }
    });

    it.each([
      ['物件從引號中間開始', `code="! x. state={"a":"VAL_1 b","c":["VAL_2"]} end`],
      ['落單的引號把陣列切斷', `code=[it's state={"a":"it's] VAL_1","b":"VAL_2"} end`],
      ['參數值裡有雙引號', '?code=a"VAL_1&tab=2'],
      ['角括號', '?code=<VAL_1>&tab=2'],
      ['分號後面像另一個參數', '?code=a;VAL_1=b&tab=2'],
      ['結尾引號後面直接接字', '"code":"a"VAL_1"'],
      ['單引號、以空白開頭', "?code=' VAL_1'"],
      ['前面是斜線或逗號', '/x/code=VAL_1 a,code=VAL_2'],
      ['沒加引號的鍵', "{ access_token: 'VAL_1', password: VAL_2, code: 'VAL_3 b' }"],
      ['整段編碼過的 JSON', encodeURIComponent('{"tab":1,"code":"VAL_1","state":"VAL_2"}')],
      ['編碼過的 JSON 字串裡的 JSON', encodeURIComponent(JSON.stringify({ data: JSON.stringify({ access_token: 'VAL_1', code: 'VAL_2' }) }))],
      ['再編碼一次', encodeURIComponent(encodeURIComponent(JSON.stringify({ data: JSON.stringify({ state: 'VAL_1', sgi: 'VAL_2' }) })))],
      ['三層 JSON 再編碼', encodeURIComponent(JSON.stringify([JSON.stringify([JSON.stringify({ code: 'VAL_1', key: 'VAL_2' })])]))],
      ['俱樂部邀請', '/teams/t1?sgi=VAL_1.VAL_2 x'],
      ['要遮的物件裡還有要遮的鍵', '{"token":{"key":"a","b":"VAL_1"}}'],
      ['引號值裡的參數比整個值短', 'code="a?state=x&tab=VAL_1"'],
    ])('%s', (_name, text) => {
      expect(text).toContain('VAL_1');
      expect(scrubSecrets(text)).not.toContain('VAL_');
    });

    it('記分邀請：兩段一起才算，編碼過的也算；一般的 c= 與 i= 照留', () => {
      const code = 'VAL_1'.padEnd(22, '-x');
      const url = `https://a.test/competitions/c1/invite#i=iv_1&c=${code}`;
      const inner = encodeURIComponent(url);
      for (const text of [url, inner, encodeURIComponent(inner)]) {
        expect(scrubSecrets(`at f (${text}:3:4)`)).not.toContain('VAL_1');
        expect(scrubSecrets(`at f (${text}:3:4)`)).toMatch(/iv_1.*[*]{3}:3:4[)]$/);
      }
      expect(scrubSecrets('?i=5&c=red a c=3')).toBe('?i=5&c=red a c=3');
    });

    it.each(['#c=VAL_1&i=iv_1', '#i=iv_1&x=1&c=VAL_1', '#c=VAL_1&x=1&i=iv_1&tab=2', '?a=1&c=VAL_1;i=iv_1', '#i=iv_1&amp;c=VAL_1', '#i=iv_1&c=VAL_1&c=VAL_2'])('記分邀請換順序或夾別的參數：%s', (part) => {
      const url = `https://a.test/competitions/c1/invite${part}`;
      for (const text of [url, encodeURIComponent(url), encodeURIComponent(encodeURIComponent(url))]) {
        const clean = scrubSecrets(`open "${text}" c=3 end`);
        expect(clean).not.toContain('VAL_');
        expect(clean).toMatch(/iv_1.*" c=3 end$/);
      }
    });

    it('記分邀請緊接在別的值後面、或原文切在中間', () => {
      for (const text of ['"sgi":"VAL_1"https://a.test/x#i=iv_1&x=1&c=VAL_2', "token='VAL_1'https://a.test/x#i=iv_1&c=VAL_2&t=1", 'https://a.test/x#i=iv_1&c=VAL_1token="VAL_2"', 'https://a.test/x#i=iv_1&c=VAL_1eyJhbGciOiJ9.VAL_2.VAL_3']) expect(scrubSecrets(text)).not.toContain('VAL_');
      const url = 'https://a.test/x?a=1&c=VAL_1&x=1&i=iv_12345';
      for (let cut = url.indexOf('&x'); cut <= url.length; cut += 1) {
        const text = `code="${'a'.repeat(20_000 - 7 - cut)}" ${url}`.slice(0, 20_000);
        expect(realScrubReport(text, '').errorMessage).toMatch(/^code="\*\*\*" https:\/\/a\.test\/x\?a=1&c=\*\*\*/);
      }
    });

    it('不是同一個網址裡的 c= 照留，名字以 c 結尾的也照留', () => {
      const text = 'open https://a.test/invite#i=iv_1&abc=5&x-c=6 then ?c=red';
      expect(scrubSecrets(text)).toBe(text);
    });

    it('沒加引號的一般代碼與行號照留', () => {
      const text = 'status code: 500. code: permission-denied, state: open, key: x at main.key:3:4) code: MODULE_LOAD_FAILED';
      expect(scrubSecrets(text)).toBe(text);
    });

    it('隨機組合：輸出不含任何要遮的值', () => {
      const lead = ['', '!', ' ', '. ', '(', '[', '{', "'", '、', '。', ',', '):3', ':', ';', '-', '~', '<', '?', '「'];
      let seed = 11;
      const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
      const pick = <T>(list: readonly T[]): T => list[rnd(list.length)]!;
      const value = (): string => `${pick(lead)}VAL_1${pick(lead)}${rnd(2) ? 'VAL_1' : ''}`;
      /** 沒加引號的網址參數值：不能有空白與雙引號。 */
      const bare = (): string => value().replace(/[ "]/g, '');
      const quoted = (quote: string): string => `${quote}${value().replaceAll("'", '')}${quote}`;
      const json = (): string => JSON.stringify([{ code: value(), n: 1 }, { state: [`a"${value()}`], utm_id: value() }]);
      const key = (): string => pick(['code', 'state', 'access_token', 'utm_source', 'fbclid', 'sgi', 'password']);
      const parts = [
        () => `?${key()}=${bare()}&tab=2`, () => `${key()}=${quoted('"')}`, () => `${key()}=${quoted("'")}`,
        () => `"https://a.test/?${key()}=${encodeURIComponent(value())}"`, () => `(https://a.test/?${key()}=${bare()}:3:4)`,
        () => encodeURIComponent(`https://a.test/?${key()}=${bare()}&x=1`), json, () => JSON.stringify(json()), () => encodeURIComponent(json()),
        () => `"https://a.test/?${key()}="`, () => `'https://a.test/?${key()}='`,
        () => 'plain "q" text', () => "it's", () => 'say "', () => pick(['!', '?', '。', '，', '！', ', and ', ')', ']', '}', '\\', '\n', '\nat g (x.js:1:2)\n']),
      ];
      for (let i = 0; i < 20_000; i += 1) {
        const text = Array.from({ length: 1 + rnd(6) }, () => pick(parts)()).join(pick(['', ' ', '\n']));
        const clean = scrubSecrets(text);
        if (clean.includes('VAL_1')) expect({ text, clean }).toBeNull();
      }
    });
  });

  it('原本會遮的輸入結果一字不差', () => {
    // 改寫成逐欄掃描之前的寫法，當對照。
    const words = 'token|code|state|secret|challenge|client_id|password|key|handoff';
    const inText = new RegExp(String.raw`((?:^|[?&#;\s'"(])[\w.%-]*(?:${words})=)[^&#;\s'"<>)]*`, 'gi');
    const inJson = new RegExp(String.raw`("[\w.-]*(?:${words})"\s*:\s*")[^"]*`, 'gi');
    const before = (text: string): string =>
      text.replace(inText, '$1***').replace(inJson, '$1***').replace(/eyJ[\w-]{8,}\.[\w.-]+/g, '***');
    for (const text of [
      '', 'plain text', 'code=A', 'x code=A y', '?code=A&state=B&tab=2', "'key=A' (state=B) \"secret=C\"",
      '?code=A?b(c&x=1', '?code=&state=', '?CODE=A&Client_Id=B', 'at f (https://a.test/?code=A:3:4)\nat g (https://a.test/x.js:1:2)',
      '?x-code=A&my.token=B&oauth%20key=C', '?codec=h264&tokens=5&stateful=1&codes=2', 'keyboard=1 monkey=2',
      '?code=A%26b%3Dc', 'a = b, state = 3', '{"access_token":"A","api.key" : "B","ok":1}', '{"code":"b":"c"}', '{"a":"code":"x"}', '{"a":"b","code":"","c":"d"}',
      '{"msg":"say hi","key":"A"', '"code":  "A', 'eyJhbGciOiJIUzI1NiJ9.abc.def', '?t=eyJhbGciOiJIUzI1NiJ9.abc&code=A',
      '分類=中文&code=中文值 結束', 'https://a.test/events/abc?tab=2#top',
    ]) {
      expect(scrubSecrets(text)).toBe(before(text));
    }
  });

  it.each([
    ['編碼符號＋utm_', (n: number) => '%26'.repeat(n) + 'utm_'.repeat(n) + 'X'],
    ['只有 utm_', (n: number) => 'utm_'.repeat(2 * n)],
    ['引號內的 utm_', (n: number) => `"${'utm_'.repeat(2 * n)}"x`],
    ['重複的 %25', (n: number) => '%25'.repeat(2 * n)],
    ['沒有等號的欄位', (n: number) => '&utm_source'.repeat(n)],
    ['編碼過的一般參數', (n: number) => '%26a%3Db'.repeat(n)],
    ['引號與空白', (n: number) => `"a"${' '.repeat(6 * n)}`.repeat(1)],
    ['連續引號', (n: number) => '"code"'.repeat(n)],
    ['值裡很多右括號', (n: number) => `?code=${')'.repeat(6 * n)}x`],
    ['值裡很多分號', (n: number) => `?code=${';a'.repeat(3 * n)}`],
    ['值裡很多單引號', (n: number) => `?code=${"'".repeat(6 * n)}x`],
    ['很多反斜線', (n: number) => `"code":"${'\\'.repeat(6 * n)}`],
    ['反斜線接引號', (n: number) => '\\"'.repeat(3 * n)],
    ['沒有結尾的巢狀值', (n: number) => '"code":['.repeat(n)],
    ['很多沒結尾的值', (n: number) => '"code":"a\\'.repeat(n)],
    ['重複的憑證開頭', (n: number) => 'eyJ'.repeat(20 * n)],
    ['重複的憑證開頭與點', (n: number) => 'eyJ.'.repeat(20 * n)],
    ['很多點、憑證開頭在最後', (n: number) => `${'a.'.repeat(20 * n)}eyJ`],
    ['每行一個沒關的括號', (n: number) => '?code=[a\nat f '.repeat(n)],
    ['括號後很多數字', (n: number) => `?code=${'):1:2'.repeat(3 * n)}x`],
    ['很多連在一起的參數', (n: number) => 'code='.repeat(4 * n)],
    ['很多沒關的引號值', (n: number) => 'code="a '.repeat(2 * n)],
    ['很多不同層的引號', (n: number) => `code="a code='b code=${'\\'}"c `.repeat(n)],
    ['編碼過的反斜線', (n: number) => '%5C'.repeat(4 * n)],
    ['編碼過的反斜線與引號', (n: number) => '%5C%22'.repeat(2 * n)],
    ['邀請連結裡很多 c=', (n: number) => `i=iv_a${'&c=b'.repeat(3 * n)}`],
    ['邀請連結的開頭', (n: number) => 'i=iv_a&'.repeat(3 * n)],
    ['很多沒關的物件', (n: number) => 'code={"a '.repeat(2 * n)],
  ])('很長的字串也很快處理完：%s', (_name, make) => {
    // 約 1 萬多字；一次掃描不到幾毫秒，上限放寬到幾百倍，機器慢也不會誤判（重複回頭比對要幾十秒）。
    const text = make(2_000);
    const from = performance.now();
    scrubSecrets(text);
    expect(performance.now() - from).toBeLessThan(2_000);
  });

  describe('遮蔽在寫入前才做', () => {
    const everything = (): string => JSON.stringify([
      mockAddDoc.mock.calls, warn.mock.calls.map((call: unknown[]) => call.map(String)), { ...localStorage }, { ...sessionStorage },
    ]);

    it('遮蔽段沒載到：整筆不寫、不扣額度，原文不出現在 console 與本機儲存', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      scrub.missing = true;
      reportClientError('error', new Error('open ?code=RAW_VALUE'));
      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      await drain();
      expect(mockAddDoc).not.toHaveBeenCalled();
      expect(localStorage.getItem('fcb:errlog-budget')).toBeNull();
      expect(everything()).not.toContain('RAW_VALUE');

      scrub.missing = false;
      reportClientError('error', new Error('another ?code=RAW_VALUE'));
      await waitForWrites(1);
      expect(everything()).not.toContain('RAW_VALUE');
    });

    it('順序固定：遮蔽做完才扣額度，最後才寫入', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      const setItem = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function set(this: Storage, key: string, value: string) {
        scrub.order.push(key);
        setItem.call(this, key, value);
      });
      mockAddDoc.mockImplementation(async () => {
        scrub.order.push('write');
        return { id: 'err-1' } as never;
      });
      reportClientError('error', new Error('open ?code=RAW_VALUE'));
      await waitForWrites(1);
      expect(scrub.order).toEqual(['scrub', 'fcb:errlog-budget', 'write']);
    });

    it.each([
      ['遮蔽段沒載到', () => { scrub.missing = true; }],
      ['遮蔽途中出錯', () => { scrub.broken = true; }],
      ['資料庫載不到', () => { mockGetFirebase.mockRejectedValueOnce(new Error('chunk missing')); }],
    ])('%s：恢復後也不會補寫原文；同一則再發生，寫的也不是原文', async (_name, fail) => {
      currentUser = { uid: 'u1', displayName: '小明' };
      fail();
      reportClientError('error', new Error('open ?code=RAW_VALUE'));
      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      scrub.missing = scrub.broken = false;
      await drain();
      expect(mockAddDoc).not.toHaveBeenCalled();
      expect(localStorage.getItem('fcb:errlog-budget')).toBeNull();

      reportClientError('error', new Error('open ?code=RAW_VALUE'));
      reportClientError('boot', new Error('open ?code=RAW_VALUE'));
      await waitForWrites(2);
      await drain();
      expect(mockAddDoc.mock.calls.map((call) => (call[1] as { errorMessage: string }).errorMessage)).toEqual(['open ?code=***', 'open ?code=***']);
      expect(everything()).not.toContain('RAW_VALUE');
    });

    it('資料庫程式檔載不到：不寫、不扣額度，原文不外流', async () => {
      mockGetFirebase.mockRejectedValue(new Error('chunk missing'));
      reportClientError('error', new Error('open ?code=RAW_VALUE'));
      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      expect(mockAddDoc).not.toHaveBeenCalled();
      expect(localStorage.getItem('fcb:errlog-budget')).toBeNull();
      expect(everything()).not.toContain('RAW_VALUE');
    });

    it('先遮再截斷：值跨過 1,500 字也不留', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      const err = new Error(`${'a '.repeat(740)}?code=${'RAW_VALUE'.repeat(100)}&tab=2`);
      err.stack = `${'b '.repeat(740)}?state=${'RAW_VALUE'.repeat(100)}`;
      reportClientError('error', err);
      await waitForWrites(1);
      const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
      expect(payload.errorMessage).toBe(`${'a '.repeat(740)}?code=***&tab=2`);
      expect(everything()).not.toContain('RAW');
    });

    it('很長的原文只留前面一段，切在值中間也照遮', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      const text = `?code=${'RAW_VALUE'.repeat(2_000)}&x=${'y'.repeat(1_990)}&state=RAW_VALUE${'z'.repeat(1_000_000)}`;
      reportClientError('error', new Error(text));
      reportClientError('error', { code: 'big', message: JSON.stringify({ code: 'RAW_VALUE'.repeat(100_000) }) });
      await waitForWrites(2);
      expect(everything()).not.toContain('RAW');
    });

    it('很長的原文剛好切在憑證中間：最後那一截不留', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (const pad of [19_960, 19_970, 19_979]) {
        reportClientError(`cut-${pad}`, new Error(`?code=${'x'.repeat(pad)}&next=eyJRAWabcdefgh.RAW.RAW`));
      }
      await waitForWrites(3);
      expect(everything()).not.toMatch(/RAW|eyJ/);
    });

    it('同時很多則只差在被遮掉的值：不擠掉後面別的錯誤', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (let i = 0; i < 8; i += 1) reportClientError('error', new Error(`open ?code=RAW${i}`));
      reportClientError('error', new Error('other'));
      await waitForWrites(2);
      await drain();
      expect(mockAddDoc.mock.calls.map((call) => (call[1] as { errorMessage: string }).errorMessage)).toEqual(['open ?code=***', 'other']);
      expect(JSON.parse(localStorage.getItem('fcb:errlog-budget') || '[]')).toHaveLength(2);
    });

    it('一次湧入很多則：等待的有上限，寫入仍是每小時 5 筆', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (let i = 0; i < 500; i += 1) reportClientError('error', new Error(`burst-${i}`));
      await waitForWrites(5);
      await drain();
      expect(mockAddDoc).toHaveBeenCalledTimes(5);
      expect(scrub.order.length).toBeLessThanOrEqual(20);
    });

    it('一直載不到：同一頁試到上限就停', async () => {
      mockGetFirebase.mockRejectedValue(new Error('chunk missing'));
      for (let i = 0; i < 60; i += 1) {
        reportClientError('error', new Error('loop'));
        await drain();
      }
      expect(mockGetFirebase.mock.calls.length).toBeLessThanOrEqual(20);
    });

    it('寫成一筆後重新計算失敗次數', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      const fail = async (count: number): Promise<void> => {
        for (let i = 0; i < count; i += 1) {
          mockGetFirebase.mockRejectedValueOnce(new Error('chunk missing'));
          reportClientError('error', new Error('loop'));
          await drain();
        }
      };
      await fail(19);
      reportClientError('error', new Error('ok-1'));
      await waitForWrites(1);
      await drain();
      await fail(19);
      reportClientError('error', new Error('ok-2'));
      await waitForWrites(2);
      await drain();
      await fail(20);
      reportClientError('error', new Error('ok-3'));
      await drain();
      expect(mockAddDoc).toHaveBeenCalledTimes(2);
    });

    it('前面 1,500 字相同、後面不同：遮完不同就各寫一筆', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (const tab of [1, 2]) reportClientError('error', new Error(`?code=${'x'.repeat(1_500)}&tab=${tab}`));
      await waitForWrites(2);
      expect(mockAddDoc.mock.calls.map((call) => (call[1] as { errorMessage: string }).errorMessage)).toEqual(['?code=***&tab=1', '?code=***&tab=2']);
    });

    it('還沒登入時沒寫成的，登入後再發生就會寫', async () => {
      reportClientError('error', new Error('early'));
      await vi.waitFor(() => expect(mockGetFirebase).toHaveBeenCalled());
      await drain();
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('error', new Error('early'));
      await waitForWrites(1);
    });

    it.each([
      '', 'permission-denied', 'auth/popup-closed-by-user', 'functions/failed-precondition', 'MODULE_LOAD_FAILED', 'Already-Exists',
      'event.edit_all', 'L16', 'ERR_NETWORK', 'firestore-indexeddb-transient', 'ENOTFOUND', '500',
    ])('錯誤代碼「%s」原樣寫入', async (code) => {
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('error', { code, message: 'm' });
      await waitForWrites(1);
      expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ errorCode: code });
    });

    it('錯誤類別名原樣寫入：報名失敗會帶的每一種', async () => {
      const [, list = ''] = /ERROR_NAMES = new Set\(\[([^\]]*)\]/.exec(signupSource) ?? [];
      const names = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
      expect(names).toEqual(expect.arrayContaining(['Error', 'TypeError', 'FirebaseError', 'URIError', 'NetworkError', 'QuotaExceededError']));
      for (const name of names) expect(realScrubReport('', '', name).errorCode).toBe(name);
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('register-unknown', { code: 'TypeError', message: 'm' });
      await waitForWrites(1);
      expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ errorCode: 'TypeError' });
    });

    it('前端會帶的錯誤代碼原樣寫入', async () => {
      // 報名／取消對照表裡的伺服器代碼，與傳輸層代碼（含 functions/ 前綴），直接讀原始碼。
      const server = [...signupSource.matchAll(/^ {2}([A-Z][A-Z0-9_]+): 'event\./gm)].map((match) => match[1]!);
      const [, list = ''] = /TRANSPORT_CODES = new Set\(\[([^\]]*)\]/.exec(signupSource) ?? [];
      const transport = [...list.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
      expect(server).toEqual(expect.arrayContaining(['EVENT_NOT_FOUND', 'PERMISSION_DENIED', 'REQUEST_ID_CONFLICT']));
      expect(transport).toEqual(expect.arrayContaining(['permission-denied', 'unavailable', 'unknown', 'deadline-exceeded']));
      const codes = [
        ...server, ...transport, ...transport.map((code) => `functions/${code}`),
        // 本站自己的
        'EVENT_FULL', 'module-load-failed', 'MODULE_LOAD_FAILED', 'cp/first-load-timeout', 'CALLABLE_TIMEOUT', 'timeout', 'operation-failed', 'SCHEDULE_REPLACE_TOO_LARGE',
        // Firebase 登入、檔案、推播
        'auth/invalid-credential', 'auth/network-request-failed', 'auth/invalid-custom-token', 'auth/requires-recent-login', 'auth/too-many-requests',
        'auth/id-token-expired', 'auth/user-token-expired', 'app/no-app', 'firestore/failed-precondition', 'storage/unauthorized', 'storage/retry-limit-exceeded',
        'messaging/token-subscribe-failed', 'messaging/permission-blocked',
        // LINE
        'INIT_FAILED', 'INVALID_ARGUMENT', 'INVALID_CONFIG', 'INVALID_ID_TOKEN', 'UNAUTHORIZED', 'FORBIDDEN', 'EXCEPTION_IN_SUBWINDOW', 'CREATE_SUBWINDOW_FAILED',
        '400', '401', '-1', '',
      ];
      for (const code of codes) expect(realScrubReport('', '', code).errorCode).toBe(code);
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('unhandledrejection', { code: 'auth/invalid-credential', message: 'm' });
      await waitForWrites(1);
      expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ errorCode: 'auth/invalid-credential' });
    });

    it.each(['access_token=RAWError', 'RAW1xError', `${'RAW'.repeat(15)}Error`, 'RAW Error', 'access_token=RAW', 'RAW a b', 'https://a.test/?x=RAW', 'aB3dRAW9xYz2', `${'RAW'.repeat(40)}`, 'ce_1798513803352_RAW'])('不是代碼格式「%s」只留 ***', async (code) => {
      currentUser = { uid: 'u1', displayName: '小明' };
      reportClientError('error', { code, message: 'm' });
      await waitForWrites(1);
      expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ errorCode: '***' });
      expect(everything()).not.toContain('RAW');
    });

    it('頁面路徑裡編碼過的參數、俱樂部邀請與記分邀請網址', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (const path of ['/events/abc%3Fcode%3DRAW', '/teams/t1?sgi=RAW.RAW', '/competitions/c/invite#i=iv_1&c=RAWRAWRAWRAWRAWRAWRAWR']) {
        window.history.replaceState(null, '', path);
        reportClientError(path.slice(0, 6), new Error('boom'));
        await drain();
      }
      await waitForWrites(3);
      expect(mockAddDoc.mock.calls[0]?.[1]).toMatchObject({ page: '/events/abc%3Fcode%3D***' });
      expect(everything()).not.toContain('RAW');
    });

    it('載入診斷只留檔名，不留後面的參數', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
        { name: `${location.origin}/assets/a.js?code=RAW` }, { name: `${location.origin}/assets/b.css#RAW` },
      ] as unknown as PerformanceEntryList);
      reportClientError('error', new TypeError('Importing a module script failed.'));
      await waitForWrites(1);
      const { diag } = mockAddDoc.mock.calls[0]![1] as { diag: string };
      expect((JSON.parse(diag) as { assets: { f: string }[] }).assets.map((item) => item.f)).toEqual(['a.js', 'b.css']);
    });

    it('只差在被遮掉的值：遮完是同一則，只寫一次、只扣一次額度', async () => {
      currentUser = { uid: 'u1', displayName: '小明' };
      for (const value of ['A1', 'A2', 'A3']) reportClientError('error', new Error(`open ?code=${value}`));
      await waitForWrites(1);
      await drain();
      reportClientError('error', new Error('open ?code=***'));
      await drain();
      expect(mockAddDoc).toHaveBeenCalledTimes(1);
      expect(JSON.parse(localStorage.getItem('fcb:errlog-budget') || '[]')).toHaveLength(1);
    });
  });

  it('憑證形狀的字串：結果和原本的比對一字不差', () => {
    const parts = ['eyJ', 'eyJ', '.', '.', 'abcdefgh', 'a', '-', '_', ' ', '/', 'eyJhbGciOiJIUzI1NiJ9'];
    let seed = 7;
    const pick = (): string => parts[(seed = (seed * 48271) % 2147483647) % parts.length]!;
    for (let i = 0; i < 5_000; i += 1) {
      const text = Array.from({ length: 1 + (i % 12) }, pick).join('');
      expect(scrubSecrets(text)).toBe(text.replace(/eyJ[\w-]{8,}\.[\w.-]+/g, '***'));
    }
  });

  it('非 Error 的 rejection 物件與開頭就是憑證的字串也遮掉', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    reportClientError('unhandledrejection', { access_token: 'SECRET_J1', api_key: 'SECRET_J2', ok: 1 });
    reportClientError('unhandledrejection', 'access_token=SECRET_J3 failed');
    await waitForWrites(2);
    expect(JSON.stringify(mockAddDoc.mock.calls)).not.toContain('SECRET_');
  });

  it('從 bfcache 還原後不再標成離開中', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    installErrorReporter();
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    reportClientError('unhandledrejection', new TypeError('Importing a module script failed.'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(JSON.parse(String(payload.diag))).toMatchObject({ leaving: false });
  });

  it('程式檔載入失敗照常上報，errorCategory 標 network-load（顧問 §3.255 E）', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    installErrorReporter();
    reportClientError('unhandledrejection', new TypeError('Importing a module script failed.'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.errorCategory).toBe('network-load');
    expect(payload.noise).toBe(false);
  });

  it('正在離站時的載入失敗不上報，也不記成已報過；其他錯誤照報（顧問 §3.2078）', async () => {
    currentUser = { uid: 'u1', displayName: '甲' };
    markLeaving();
    reportClientError('route', new TypeError('Importing a module script failed.'));
    reportClientError('route', new Error('Unable to preload CSS for /assets/a.css'));
    reportClientError('route', moduleLoadFailedError('route'));
    await drain();
    expect(mockAddDoc).not.toHaveBeenCalled();
    reportClientError('route', new Error('boom'));
    await waitForWrites(1);
    _resetLeavingForTest();
    reportClientError('route', new TypeError('Importing a module script failed.'));
    await waitForWrites(2);
  });

  it('載入點回空值的 MODULE_LOAD_FAILED 標記錯誤：一樣歸 network-load 並附 diag（§3.260）', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    installErrorReporter();
    reportClientError('signup-module-load', moduleLoadFailedError('firebase/functions'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.errorCategory).toBe('network-load');
    expect(payload.errorCode).toBe('MODULE_LOAD_FAILED');
    expect(typeof payload.diag).toBe('string');
    expect(mockAddDoc).toHaveBeenCalledTimes(1);
  });

  it('isModuleLoadFailure：認標記與三種原生訊息，一般 TypeError 不算', () => {
    expect(isModuleLoadFailure(moduleLoadFailedError('x'))).toBe(true);
    expect(isModuleLoadFailure(Object.assign(new Error('wrapped'), { code: 'MODULE_LOAD_FAILED' }))).toBe(true);
    expect(isModuleLoadFailure(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isModuleLoadFailure(new TypeError('Failed to fetch dynamically imported module: https://x/a.js'))).toBe(true);
    expect(isModuleLoadFailure(new TypeError('error loading dynamically imported module: https://x/a.js'))).toBe(true);
    expect(isModuleLoadFailure(new TypeError("undefined is not an object (evaluating 'e.httpsCallable')"))).toBe(false);
    expect(isModuleLoadFailure(new TypeError("Cannot destructure property 'httpsCallable' of 'undefined'"))).toBe(false);
    expect(isModuleLoadFailure(undefined)).toBe(false);
  });

  it('程式檔載入失敗時附上診斷：只列同源 /assets，iOS 沒有 responseStatus 也照寫', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    sessionStorage.setItem('fcb:chunk-reload-at', String(NOW - 3000));
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { name: `${location.origin}/assets/index-ok.js`, decodedBodySize: 100, transferSize: 120, initiatorType: 'script' },
      { name: 'https://cdn.example.com/assets/other.js', decodedBodySize: 0, transferSize: 0, initiatorType: 'script' },
      { name: `${location.origin}/assets/HomePage-x.js`, decodedBodySize: 0, transferSize: 0, initiatorType: 'other' },
    ] as unknown as PerformanceEntryList);
    installErrorReporter();
    window.dispatchEvent(new Event('pagehide'));
    reportClientError('unhandledrejection', new TypeError('Importing a module script failed.'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    const diag = JSON.parse(String(payload.diag)) as Record<string, unknown>;
    expect(diag).toMatchObject({
      leaving: true,
      rl: 3000,
      n: 2,
      assets: [
        { f: 'index-ok.js', b: 100, ts: 120, it: 'script' },
        { f: 'HomePage-x.js', b: 0, ts: 0, it: 'other' },
      ],
    });
    expect(diag.sw).toEqual(expect.any(String));
  });

  it('Resource Timing 拋錯時仍寫入，診斷只少 assets', async () => {
    currentUser = { uid: 'u1', displayName: '小明' };
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => {
      throw new Error('no timing');
    });
    reportClientError('unhandledrejection', new TypeError('Failed to fetch dynamically imported module: x'));
    await waitForWrites(1);
    const payload = mockAddDoc.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(JSON.parse(String(payload.diag))).toMatchObject({ assets: [], leaving: false });
  });
});

describe('redactUrl／redactHash', () => {
  it('沒有參數與片段時原樣', () => {
    expect(redactUrl('https://toosterx.com/events/x')).toBe('https://toosterx.com/events/x');
    expect(redactHash('#frag')).toBe('#frag');
    expect(redactHash('')).toBe('');
  });

  it('分號分隔、編碼過的鍵、值裡夾帶的編碼網址都遮', () => {
    expect(redactUrl('https://a.test/?a=1;code=SECRET_1')).toBe('https://a.test/?a=1;code=***');
    expect(redactUrl('https://a.test/?access%5Ftoken=SECRET_2&p=1')).toBe('https://a.test/?access%5Ftoken=***&p=1');
    expect(redactUrl('https://a.test/?next=https%3A%2F%2Fb.test%2F%3Fcode%3DSECRET_3')).toBe('https://a.test/?next=***');
  });

  it('沒有 = 的長片段整段遮掉', () => {
    expect(redactHash('#eyJhbGciOiJIUzI1NiJ9.payload.sig')).toBe('#***');
  });

  it('一般參數與開團時間記號照留，不會多遮', () => {
    const url = 'https://a.test/?tab=2&sport=football&fcbCreate=1767000000000&event=abc';
    expect(redactUrl(url)).toBe(url);
    expect(scrubSecrets(`open ${url} utm source`)).toBe(`open ${url} utm source`);
  });

  it('fcbHandoff 遮成 ***', () => {
    expect(redactUrl('https://a.test/?fcbHandoff=abc123def&p=1')).toBe('https://a.test/?fcbHandoff=***&p=1');
  });
});
