import { describe, expect, it, vi } from 'vitest';

vi.mock('@/data/firebase', () => ({ getFirebase: vi.fn() }));
vi.mock('@/data/callables', () => ({ callFn: vi.fn() }));

import type { UserProfile } from '../data/profile-model';
import { needsFirstLogin } from './editors';

/**
 * 條款版本字串更換時，既有會員不會被要求重新同意（顧問 §3.2028／§3.2030）。
 * 首次登入視窗看有沒有同意過（或三欄舊資料齊全）；同意版本只在送出該視窗時寫入，不當成跳窗條件。
 */
const FILLED = { gender: 'male', birthday: '1990-01-01', region: '台中市' };

describe('同意版本更換不影響既有會員', () => {
  it.each([
    ['舊版本', { termsVersion: '2026-05-19', privacyVersion: '2026-05-19' }],
    ['新版本', { termsVersion: '2027-01-15', privacyVersion: '2027-01-15' }],
    ['從未記錄版本', {}],
  ])('基本資料已填、%s → 不跳首次登入視窗', (_name, legal) => {
    expect(needsFirstLogin({ ...FILLED, ...legal } as unknown as UserProfile)).toBe(false);
  });

  it('同意過舊版本、三欄都空 → 不跳視窗', () => {
    const legal = { termsVersion: '2026-05-19', privacyVersion: '2026-05-19', termsAcceptedAt: 't', privacyAcceptedAt: 'p' };
    expect(needsFirstLogin(legal as unknown as UserProfile)).toBe(false);
  });

  it('基本資料未填、沒有同意時間 → 不論版本都跳視窗', () => {
    expect(needsFirstLogin({ termsVersion: '2027-01-15', privacyVersion: '2027-01-15' } as unknown as UserProfile)).toBe(true);
  });

  it('正式程式碼只有寫入層與欄位清單提到同意版本，沒有其他地方拿來判斷', () => {
    const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const users = Object.entries(sources)
      .filter(([path, text]) => !/\.test\.tsx?$/.test(path) && /termsVersion|privacyVersion|LEGAL_(?:TERMS|PRIVACY)_VERSION/.test(text))
      .map(([path]) => path)
      .sort();
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    expect(users).toEqual(['/src/data/user-doc-payload.ts', '/src/features/profile/data/profile-writes.ts']);
  });
});
