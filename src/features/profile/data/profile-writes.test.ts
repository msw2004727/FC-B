import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/data/firebase', () => ({
  getFirebase: vi.fn(),
}));

vi.mock('@/data/callables', () => ({
  callFn: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db: unknown, ...segs: string[]) => ({ __doc: segs.join('/') })),
  getDoc: vi.fn(),
  updateDoc: vi.fn(),
  serverTimestamp: vi.fn(() => ({ __sv: 'SERVER_TIMESTAMP' })),
  writeBatch: vi.fn(),
}));

import { callFn } from '@/data/callables';
import { getFirebase } from '@/data/firebase';
import type { Firestore } from 'firebase/firestore';
import { doc, getDoc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';

import * as viewerModule from './viewer';
import {
  buildIdentitySettingsRequest,
  checkNickname,
  saveNickname,
  commitIdentitySettings,
  commitSecondaryIdentityAvatar,
  clearSocialLink,
  normalizeLineContactUrl,
  saveCompanions,
  saveEduChildren,
  saveFirstLoginProfile,
  saveSocialLink,
  updateProfileFields,
  type CommitIdentitySettingsInput,
  type FirstLoginInput,
} from './profile-writes';

const SERVER_TS = { __sv: 'SERVER_TIMESTAMP' };

type MockBatch = {
  update: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  commit: ReturnType<typeof vi.fn>;
};

let batch: MockBatch;

function firstLogin(overrides: Partial<FirstLoginInput> = {}): FirstLoginInput {
  return {
    gender: '女',
    birthday: '1990/01/01',
    region: 'TW',
    email: 'a@example.com',
    legalConsent: true,
    ...overrides,
  };
}

function expectNoDirectAccess(): void {
  expect(getFirebase).not.toHaveBeenCalled();
  expect(doc).not.toHaveBeenCalled();
  expect(getDoc).not.toHaveBeenCalled();
  expect(updateDoc).not.toHaveBeenCalled();
  expect(writeBatch).not.toHaveBeenCalled();
  expect(serverTimestamp).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(doc).mockImplementation(
    ((_db: unknown, ...segs: string[]) => ({
      __doc: segs.join('/'),
    })) as unknown as typeof doc,
  );
  vi.mocked(getFirebase).mockResolvedValue({ db: {} } as never);
  vi.mocked(updateDoc).mockResolvedValue(undefined);
  vi.mocked(serverTimestamp).mockReturnValue(SERVER_TS as never);
  vi.mocked(callFn).mockResolvedValue(undefined as never);
  batch = {
    update: vi.fn(),
    set: vi.fn(),
    commit: vi.fn().mockResolvedValue(undefined),
  };
  vi.mocked(writeBatch).mockReturnValue(batch as never);
});

describe('write guardrails', () => {
  it('updateProfileFields 拒絕未白名單欄位', async () => {
    await expect(
      updateProfileFields('u1', { gender: 'x', unknownField: 'y' }),
    ).rejects.toThrow(/未允許欄位/);
    expectNoDirectAccess();
  });

  it.each(['role', 'exp', 'current', 'waitlist', 'uid', 'legalConsent'])(
    'updateProfileFields 拒絕寫入 %s',
    async (field) => {
      await expect(
        updateProfileFields('u1', { [field]: 999 }),
      ).rejects.toThrow(/未允許欄位/);
      expectNoDirectAccess();
    },
  );

  it('衍生欄位另由 assertNoDerivedFields 阻擋', async () => {
    const { assertNoDerivedFields } = await import('@/data/write-guard');
    expect(() => assertNoDerivedFields({ participants: [] })).toThrow(/衍生欄位/);
    expect(() => assertNoDerivedFields({ waitlistNames: [] })).toThrow(/衍生欄位/);
    expect(() => assertNoDerivedFields({ realCurrent: 0 })).toThrow(/衍生欄位/);
  });

  it('會員資料讀取強化：saveCompanions 只寫私密，不 update 根文件', async () => {
    await saveCompanions('u1', [{ name: 'x' }]);
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [ref, setPayload, options] = batch.set.mock.calls[0]!;
    expect(ref).toEqual({ __doc: 'users/u1/profilePrivate/profile' });
    expect(setPayload).toEqual({ companions: [{ name: 'x' }], updatedAt: SERVER_TS });
    expect(options).toEqual({ merge: true });
    expect(batch.commit).toHaveBeenCalledTimes(1);
    expect(callFn).not.toHaveBeenCalled();
  });
});

describe('A29 updateProfileFields（golden payload）', () => {
  it('payload = {...patch, updatedAt: serverTimestamp}', async () => {
    await updateProfileFields('u1', { gender: 'male', region: 'TW' });
    expect(batch.update).toHaveBeenCalledTimes(1);
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        gender: 'male',
        region: 'TW',
        updatedAt: SERVER_TS,
      },
    );
    expect(batch.commit).toHaveBeenCalledTimes(1);
    expect(callFn).not.toHaveBeenCalled();
  });

  it('會員資料讀取強化：只有四欄時不 update 根文件，只寫私密子文件', async () => {
    await updateProfileFields('u1', { phone: '0912345678' });
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [ref, payload, options] = batch.set.mock.calls[0]!;
    expect(ref).toEqual({ __doc: 'users/u1/profilePrivate/profile' });
    expect(payload).toEqual({ phone: '0912345678', updatedAt: SERVER_TS });
    expect(options).toEqual({ merge: true });
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('改非四欄（gender）不呼叫 batch.set', async () => {
    await updateProfileFields('u1', { gender: 'male' });
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      { gender: 'male', updatedAt: SERVER_TS },
    );
    expect(batch.set).not.toHaveBeenCalled();
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('commit 失敗時 throw 原錯誤（不吞）', async () => {
    const error = new Error('permission-denied');
    batch.commit.mockRejectedValueOnce(error);
    await expect(updateProfileFields('u1', { gender: 'male' })).rejects.toBe(error);
  });

  it('不允許 patch 夾帶 updatedAt', async () => {
    await expect(
      updateProfileFields('u1', { gender: 'x', updatedAt: 123 }),
    ).rejects.toThrow(/未允許欄位/);
    expectNoDirectAccess();
  });
});

const NOW_ISO = '2026-10-19T00:00:00.000Z';
// A `_buildFirstLoginLegalUpdates('profile_completion_submit')`（profile-form.js）對尚未同意者的輸出。
const LEGAL_NEW = {
  termsVersion: '2026-05-19',
  privacyVersion: '2026-05-19',
  legalAcceptedSource: 'profile_completion_submit',
  termsAcceptedAt: NOW_ISO,
  privacyAcceptedAt: NOW_ISO,
};

function mockUserDoc(data: Record<string, unknown> | null): void {
  vi.mocked(getDoc).mockResolvedValue({
    exists: () => data !== null,
    data: () => data ?? undefined,
  } as never);
}

describe('A29 saveFirstLoginProfile（golden payload 照 A）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW_ISO));
    mockUserDoc({});
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('會員資料讀取強化：email 只寫私密，根文件不含 email；法務欄位與其餘欄位照寫根', async () => {
    await saveFirstLoginProfile('u1', firstLogin());
    expect(batch.update).toHaveBeenCalledTimes(1);
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        ...LEGAL_NEW,
        gender: '女',
        birthday: '1990/01/01',
        region: 'TW',
        updatedAt: SERVER_TS,
      },
    );
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [ref, setPayload, options] = batch.set.mock.calls[0]!;
    expect(ref).toEqual({ __doc: 'users/u1/profilePrivate/profile' });
    expect(setPayload).toEqual({ email: 'a@example.com', updatedAt: SERVER_TS });
    expect(options).toEqual({ merge: true });
    expect(batch.commit).toHaveBeenCalledTimes(1);
    expect(callFn).not.toHaveBeenCalled();
  });

  it.each(['', '   ', undefined])(
    'email 為 %s 時不寫 email 欄也不寫私密',
    async (email) => {
      const input = firstLogin();
      if (email === undefined) delete input.email;
      else input.email = email;

      await saveFirstLoginProfile('u1', input);
      expect(batch.update).toHaveBeenCalledTimes(1);
      expect(batch.update).toHaveBeenCalledWith(
        { __doc: 'users/u1' },
        {
          ...LEGAL_NEW,
          gender: '女',
          birthday: '1990/01/01',
          region: 'TW',
          updatedAt: SERVER_TS,
        },
      );
      expect(batch.set).not.toHaveBeenCalled();
      expect(batch.commit).toHaveBeenCalledTimes(1);
    },
  );

  it('會員資料讀取強化：只修剪 region；email 走私密，根文件不含 email', async () => {
    await saveFirstLoginProfile('u1', firstLogin({
      region: '  臺中市  ',
      email: '  a@example.com  ',
    }));
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        ...LEGAL_NEW,
        gender: '女',
        birthday: '1990/01/01',
        region: '臺中市',
        updatedAt: SERVER_TS,
      },
    );
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [, setPayload] = batch.set.mock.calls[0]!;
    expect(setPayload).toEqual({ email: 'a@example.com', updatedAt: SERVER_TS });
  });

  it('已同意當前版本時不覆蓋同意時間（照 A）', async () => {
    mockUserDoc({
      termsVersion: '2026-05-19',
      termsAcceptedAt: '2026-06-01T00:00:00.000Z',
      privacyVersion: '2026-05-19',
      privacyAcceptedAt: '2026-06-01T00:00:00.000Z',
    });
    await saveFirstLoginProfile('u1', firstLogin());
    const payload = batch.update.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(payload).toMatchObject({
      termsVersion: '2026-05-19',
      privacyVersion: '2026-05-19',
      legalAcceptedSource: 'profile_completion_submit',
    });
    expect(payload).not.toHaveProperty('termsAcceptedAt');
    expect(payload).not.toHaveProperty('privacyAcceptedAt');
  });

  it('舊版本同意時重寫同意時間；使用者文件不存在時視為未同意', async () => {
    mockUserDoc({ termsVersion: '2025-01-01', termsAcceptedAt: 'x', privacyVersion: '2026-05-19', privacyAcceptedAt: 'y' });
    await saveFirstLoginProfile('u1', firstLogin());
    let payload = batch.update.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(payload['termsAcceptedAt']).toBe(NOW_ISO);
    expect(payload).not.toHaveProperty('privacyAcceptedAt');

    vi.mocked(batch.update).mockClear();
    vi.mocked(batch.commit).mockClear();
    mockUserDoc(null);
    await saveFirstLoginProfile('u1', firstLogin());
    payload = batch.update.mock.calls[0]?.[1] as unknown as Record<string, unknown>;
    expect(payload).toMatchObject(LEGAL_NEW);
  });

  const CONSENTED = { termsAcceptedAt: '2026-06-01T00:00:00.000Z', privacyAcceptedAt: '2026-06-01T00:00:00.000Z' };
  it.each([
    ['沒有同意紀錄', {}],
    ['只有條款', { termsAcceptedAt: CONSENTED.termsAcceptedAt }],
    ['只有隱私權', { privacyAcceptedAt: CONSENTED.privacyAcceptedAt }],
    ['文件不存在', null],
  ])('這次沒勾同意、%s：不得寫入', async (_name, current) => {
    mockUserDoc(current);
    await expect(
      saveFirstLoginProfile('u1', { gender: '女', legalConsent: false }),
    ).rejects.toThrow(/legal consent/);
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });

  it('以前同意過、只補一欄：只寫那一欄，不動同意紀錄與其他欄', async () => {
    mockUserDoc({ ...CONSENTED, region: '台北市' });
    await expect(saveFirstLoginProfile('u1', { gender: '女', legalConsent: false })).resolves.toEqual(CONSENTED);
    expect(batch.update).toHaveBeenCalledWith({ __doc: 'users/u1' }, { gender: '女', updatedAt: SERVER_TS });
    expect(batch.set).not.toHaveBeenCalled();
  });

  it('只同意條款、三欄都不填：只寫同意紀錄，回傳同意時間', async () => {
    await expect(saveFirstLoginProfile('u1', { legalConsent: true }))
      .resolves.toEqual({ termsAcceptedAt: NOW_ISO, privacyAcceptedAt: NOW_ISO });
    expect(batch.update).toHaveBeenCalledWith({ __doc: 'users/u1' }, { ...LEGAL_NEW, updatedAt: SERVER_TS });
  });

  it('執行期缺少 legalConsent 也拒絕', async () => {
    const { legalConsent: _consent, ...input } = firstLogin();
    await expect(
      saveFirstLoginProfile('u1', input as FirstLoginInput),
    ).rejects.toThrow(/legal consent/);
    expectNoDirectAccess();
  });

  it.each(['role', 'exp', 'uid', 'updatedAt', 'unknownField', 'current'])(
    '首次輸入拒絕夾帶 %s，不靜默刪除後寫入',
    async (field) => {
      const input = { ...firstLogin(), [field]: 999 };
      await expect(saveFirstLoginProfile('u1', input)).rejects.toThrow(/未允許欄位/);
      expectNoDirectAccess();
    },
  );

  it.each(['female', 'male', '', 'invalid'])(
    '首次性別拒絕非 A 選項 %s',
    async (gender) => {
      await expect(
        saveFirstLoginProfile('u1', firstLogin({ gender })),
      ).rejects.toThrow(/invalid gender/);
      expectNoDirectAccess();
    },
  );

  it.each(['男', '女', '其他'])('接受 A 性別選項 %s', async (gender) => {
    await saveFirstLoginProfile('u1', firstLogin({ gender }));
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        ...LEGAL_NEW,
        gender,
        birthday: '1990/01/01',
        region: 'TW',
        updatedAt: SERVER_TS,
      },
    );
  });

  it.each(['1999-02-29', '2000-02-30', '2000-13-01', '1899-01-01', '2000-1-1'])(
    '拒絕無效生日 %s',
    async (birthday) => {
      await expect(
        saveFirstLoginProfile('u1', firstLogin({ birthday })),
      ).rejects.toThrow(/invalid birthday/);
      expectNoDirectAccess();
    },
  );

  it('接受有效閏日', async () => {
    await saveFirstLoginProfile('u1', firstLogin({ birthday: '2000/02/29' }));
    expect(batch.update).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        ...LEGAL_NEW,
        gender: '女',
        birthday: '2000/02/29',
        region: 'TW',
        updatedAt: SERVER_TS,
      },
    );
  });

  it('空白地區不得寫入', async () => {
    await expect(
      saveFirstLoginProfile('u1', firstLogin({ region: '   ' })),
    ).rejects.toThrow(/region is required/);
    expectNoDirectAccess();
  });

  it('無效 email 不得寫入', async () => {
    await expect(
      saveFirstLoginProfile('u1', firstLogin({ email: 'invalid' })),
    ).rejects.toThrow(/invalid email/);
    expectNoDirectAccess();
  });

  it('失敗原樣拒絕，保留輸入供重試', async () => {
    const input = firstLogin();
    const original = { ...input };
    const error = new Error('offline');
    batch.commit.mockRejectedValueOnce(error);

    await expect(saveFirstLoginProfile('u1', input)).rejects.toBe(error);
    expect(input).toEqual(original);

    await saveFirstLoginProfile('u1', input);
    expect(batch.update).toHaveBeenCalledTimes(2);
    expect(batch.update).toHaveBeenNthCalledWith(
      2,
      { __doc: 'users/u1' },
      {
        ...LEGAL_NEW,
        gender: '女',
        birthday: '1990/01/01',
        region: 'TW',
        updatedAt: SERVER_TS,
      },
    );
  });
});

describe('A31 saveCompanions / A32 saveEduChildren（會員資料讀取強化：只寫私密）', () => {
  it('companions 只寫私密，不 update 根文件', async () => {
    const companions = [{ name: 'A' }, { name: 'B' }];
    await saveCompanions('u1', companions);
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [ref, setPayload, options] = batch.set.mock.calls[0]!;
    expect(ref).toEqual({ __doc: 'users/u1/profilePrivate/profile' });
    expect(setPayload).toEqual({ companions, updatedAt: SERVER_TS });
    expect(options).toEqual({ merge: true });
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('saveCompanions([]) 私密寫 companions: []，不 update 根文件', async () => {
    await saveCompanions('u1', []);
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [, setPayload] = batch.set.mock.calls[0]!;
    expect(setPayload).toEqual({ companions: [], updatedAt: SERVER_TS });
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('eduChildren 只寫私密，不 update 根文件', async () => {
    const children = [{ name: 'K' }];
    await saveEduChildren('u1', children);
    expect(batch.update).not.toHaveBeenCalled();
    expect(batch.set).toHaveBeenCalledTimes(1);
    const [ref, setPayload, options] = batch.set.mock.calls[0]!;
    expect(ref).toEqual({ __doc: 'users/u1/profilePrivate/profile' });
    expect(setPayload).toEqual({ eduChildren: children, updatedAt: SERVER_TS });
    expect(options).toEqual({ merge: true });
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });
});

describe('社交連結正規化（A _normalizeLineContactUrl）', () => {
  it('https 與 line:// 原樣', () => {
    expect(normalizeLineContactUrl('https://example.com/x')).toBe('https://example.com/x');
    expect(normalizeLineContactUrl('line://ti/p/abc')).toBe('line://ti/p/abc');
  });

  it('空字串轉為空字串', () => {
    expect(normalizeLineContactUrl('')).toBe('');
    expect(normalizeLineContactUrl('   ')).toBe('');
  });

  it('@id 與純 id 轉為 line.me/ti/p/', () => {
    expect(normalizeLineContactUrl('@myid')).toBe('https://line.me/ti/p/myid');
    expect(normalizeLineContactUrl('myid')).toBe('https://line.me/ti/p/myid');
  });

  it('需要 URL-encode 的字元', () => {
    expect(normalizeLineContactUrl('id with space')).toBe(
      'https://line.me/ti/p/id%20with%20space',
    );
  });
});

describe('saveSocialLink / clearSocialLink（golden）', () => {
  beforeEach(() => {
    vi.mocked(getDoc).mockResolvedValue({
      exists: () => true,
      data: () => ({ socialLinks: { fb: 'https://fb.example/alice' } }),
    } as never);
  });

  it('saveSocialLink 保留其他平台並正規化 line', async () => {
    await saveSocialLink('u1', 'line', '@alice');
    expect(updateDoc).toHaveBeenCalledTimes(1);
    expect(updateDoc).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        socialLinks: {
          fb: 'https://fb.example/alice',
          line: 'https://line.me/ti/p/alice',
        },
        updatedAt: SERVER_TS,
      },
    );
    expect(writeBatch).not.toHaveBeenCalled();
  });

  it('clearSocialLink 覆寫為空字串', async () => {
    await clearSocialLink('u1', 'line');
    expect(updateDoc).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        socialLinks: {
          fb: 'https://fb.example/alice',
          line: '',
        },
        updatedAt: SERVER_TS,
      },
    );
  });

  it('非 line 平台不做 line 正規化', async () => {
    await saveSocialLink('u1', 'ig', 'alice');
    expect(updateDoc).toHaveBeenCalledWith(
      { __doc: 'users/u1' },
      {
        socialLinks: {
          fb: 'https://fb.example/alice',
          ig: 'alice',
        },
        updatedAt: SERVER_TS,
      },
    );
  });

  it('讀取失敗不得覆寫既有 socialLinks', async () => {
    const error = new Error('offline');
    vi.mocked(getDoc).mockRejectedValueOnce(error);
    await expect(saveSocialLink('u1', 'ig', 'alice')).rejects.toBe(error);
    expect(updateDoc).not.toHaveBeenCalled();
    expect(serverTimestamp).not.toHaveBeenCalled();
  });
});

describe('A30 Callable 走 callFn（不直寫）', () => {
  function wire(enabled: boolean, displayName: string) {
    return {
      profileActiveIdentityId: enabled ? 'secondary' : 'main',
      identities: {
        secondary: {
          identityId: 'secondary',
          enabled,
          displayName,
          displayRoleLabel: '一般用戶',
          isPrimary: false,
          editable: true,
        },
      },
    };
  }

  it('commitIdentitySettings 送出 A 的 wire payload', async () => {
    await commitIdentitySettings({
      secondaryEnabled: true,
      secondaryDisplayName: 'sec',
    });
    expect(callFn).toHaveBeenCalledTimes(1);
    expect(callFn).toHaveBeenCalledWith('commitIdentitySettings', wire(true, 'sec'));
    expectNoDirectAccess();
  });

  it('修剪次身分名稱', async () => {
    await commitIdentitySettings({
      secondaryEnabled: true,
      secondaryDisplayName: '  第二名字  ',
    });
    expect(callFn).toHaveBeenCalledWith('commitIdentitySettings', wire(true, '第二名字'));
    expectNoDirectAccess();
  });

  it('停用時切回主身分；空名稱照 A 補預設名稱', async () => {
    await commitIdentitySettings({
      secondaryEnabled: false,
      secondaryDisplayName: '',
    });
    expect(callFn).toHaveBeenCalledTimes(1);
    expect(callFn).toHaveBeenCalledWith('commitIdentitySettings', wire(false, '次身份'));
    expectNoDirectAccess();
  });

  it('wire payload 只含伺服器白名單欄位', () => {
    const req = buildIdentitySettingsRequest({ secondaryEnabled: true, secondaryDisplayName: 'x' });
    expect(Object.keys(req).sort()).toEqual(['identities', 'profileActiveIdentityId']);
    expect(Object.keys(req.identities)).toEqual(['secondary']);
    const allowed = ['identityId', 'enabled', 'displayName', 'displayRoleLabel', 'isPrimary', 'editable'];
    expect(Object.keys(req.identities.secondary).every((key) => allowed.includes(key))).toBe(true);
  });

  it.each(['role', 'uid', 'exp', 'updatedAt', 'enabled', 'displayName'])(
    '身分 input 拒絕額外欄位 %s',
    async (field) => {
      const input = {
        secondaryEnabled: true,
        secondaryDisplayName: 'sec',
        [field]: 'unexpected',
      };
      await expect(commitIdentitySettings(input)).rejects.toThrow(/未允許欄位/);
      expect(callFn).not.toHaveBeenCalled();
      expectNoDirectAccess();
    },
  );

  it('拒絕舊 enabled/displayName 格式', async () => {
    const legacy = { enabled: true, displayName: 'sec' };
    await expect(
      commitIdentitySettings(legacy as unknown as CommitIdentitySettingsInput),
    ).rejects.toThrow(/未允許欄位/);
    expect(callFn).not.toHaveBeenCalled();
    expectNoDirectAccess();
  });

  it.each(['', '   ', 'x'.repeat(41)])(
    '啟用時拒絕無效名稱 %s',
    async (secondaryDisplayName) => {
      await expect(commitIdentitySettings({
        secondaryEnabled: true,
        secondaryDisplayName,
      })).rejects.toThrow(/invalid identity settings/);
      expect(callFn).not.toHaveBeenCalled();
      expectNoDirectAccess();
    },
  );

  it('Callable 拒絕時不以直寫回退', async () => {
    const error = new Error('permission-denied');
    vi.mocked(callFn).mockRejectedValueOnce(error);
    await expect(commitIdentitySettings({
      secondaryEnabled: true,
      secondaryDisplayName: 'sec',
    })).rejects.toBe(error);
    expect(callFn).toHaveBeenCalledTimes(1);
    expectNoDirectAccess();
  });

  it('commitSecondaryIdentityAvatar 上傳 metadata', async () => {
    await commitSecondaryIdentityAvatar({
      avatarUrl: 'https://example.com/a.png',
      avatarStoragePath: 'users/u1/identities/secondary/avatar/a.png',
      avatarStorageBucket: 'bucket',
    });
    expect(callFn).toHaveBeenCalledTimes(1);
    expect(callFn).toHaveBeenCalledWith('commitSecondaryIdentityAvatar', {
      avatarUrl: 'https://example.com/a.png',
      avatarStoragePath: 'users/u1/identities/secondary/avatar/a.png',
      avatarStorageBucket: 'bucket',
    });
    expectNoDirectAccess();
  });

  it('commitSecondaryIdentityAvatar 清除', async () => {
    await commitSecondaryIdentityAvatar({ clear: true });
    expect(callFn).toHaveBeenCalledTimes(1);
    expect(callFn).toHaveBeenCalledWith('commitSecondaryIdentityAvatar', {
      clear: true,
    });
    expectNoDirectAccess();
  });

  it('次身分頭像拒絕額外欄位', async () => {
    const input = { clear: true as const, role: 'admin' };
    await expect(commitSecondaryIdentityAvatar(input)).rejects.toThrow(/未允許欄位/);
    expect(callFn).not.toHaveBeenCalled();
    expectNoDirectAccess();
  });
});

describe('主暱稱', () => {
  const emoji = String.fromCodePoint(0x1f600);
  const family = [0x1f468, 0x1f469, 0x1f467].map((c) => String.fromCodePoint(c)).join(String.fromCharCode(0x200d));

  it.each([
    ['  小  傑\n', '小 傑'],
    ['新會員小傑', '新會員小傑'],
    ['名'.repeat(41), '名'.repeat(40)],
    [emoji.repeat(21), emoji.repeat(20)],
    [family.repeat(6), family.repeat(5)],
    [`小傑${String.fromCharCode(0xd83d)}`, '小傑'],
  ])('整理 %j', (raw, name) => {
    expect(checkNickname(raw)).toEqual({ name });
    // Rules 的 size() 和 length 同一種算法，上限 80。
    expect(name.length).toBeLessThanOrEqual(40);
  });

  it.each(['', ' \n ', String.fromCharCode(0x200b), String.fromCharCode(0x3164), null, undefined, 5])('沒有看得見的字 %j：空白', (raw) => {
    expect(checkNickname(raw)).toEqual({ problem: 'empty' });
  });

  it.each(['新會員', ' 新 會員 ', `新${String.fromCharCode(0x200b)}會員`])('和預設暱稱相同 %j：不能用', (raw) => {
    expect(checkNickname(raw)).toEqual({ problem: 'reserved' });
  });

  it('改暱稱：只寫暱稱與更新時間，存好才換掉畫面上的名字', async () => {
    const rename = vi.spyOn(viewerModule, 'patchViewer').mockReturnValue(undefined);
    let commit!: () => void;
    vi.mocked(updateDoc).mockReturnValue(new Promise<void>((resolve) => { commit = resolve; }));
    const saving = saveNickname('u1', ' 小傑 ');
    await vi.waitFor(() => expect(updateDoc).toHaveBeenCalledWith({ __doc: 'users/u1' }, { displayName: '小傑', updatedAt: SERVER_TS }));
    expect(rename).not.toHaveBeenCalled();
    commit();
    await expect(saving).resolves.toBe('小傑');
    expect(rename).toHaveBeenCalledWith('u1', { displayName: '小傑' });
    rename.mockRestore();
  });

  it('不能用的暱稱：不寫入', async () => {
    await expect(saveNickname('u1', '新會員')).rejects.toThrow('invalid nickname');
    await expect(saveFirstLoginProfile('u1', firstLogin({ displayName: ' ' }))).rejects.toThrow('invalid nickname');
    expect(updateDoc).not.toHaveBeenCalled();
    expect(batch.commit).not.toHaveBeenCalled();
  });

  it('首次登入：暱稱和性別、生日同一筆；沒帶暱稱就完全不碰', async () => {
    const rename = vi.spyOn(viewerModule, 'patchViewer').mockReturnValue(undefined);
    mockUserDoc({});
    await saveFirstLoginProfile('u1', firstLogin({ displayName: ' 小傑 ' }));
    expect(batch.update.mock.calls[0]![1]).toMatchObject({ displayName: '小傑', gender: '女', birthday: '1990/01/01' });
    expect(rename).toHaveBeenCalledWith('u1', { displayName: '小傑' });
    rename.mockClear();
    batch.update.mockClear();
    await saveFirstLoginProfile('u1', firstLogin());
    expect(Object.keys(batch.update.mock.calls[0]![1])).not.toContain('displayName');
    expect(rename).not.toHaveBeenCalled();
    rename.mockRestore();
  });
});
