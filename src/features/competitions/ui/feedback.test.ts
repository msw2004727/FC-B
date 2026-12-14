import { describe, expect, it } from 'vitest';
import { CP_REASON_FALLBACK_KEY } from '../data/reasons';
import { reasonText } from './feedback';

describe('reasonText', () => {
  it('未知 reason 一定是通用失敗文案，不露出代碼', () => {
    const dict: Record<string, string> = {
      [CP_REASON_FALLBACK_KEY]: '操作失敗，請稍後再試',
      'competitions.reason.FIELD_REQUIRED': '還有必填項目沒填',
    };
    const t = (key: string) => dict[key] ?? key;
    expect(reasonText(t, 'FIELD_REQUIRED')).toBe('還有必填項目沒填');
    const unknown = reasonText(t, 'NOT_A_REAL_CODE');
    expect(unknown).toBe('操作失敗，請稍後再試');
    expect(unknown).not.toContain('NOT_A_REAL_CODE');
    const missing = reasonText((key) => key, 'LEAKED_CODE');
    expect(missing).toBe('操作失敗，請稍後再試');
    expect(missing).not.toContain('LEAKED_CODE');
  });
});

describe('BANNED_WORD 在小組名（俱樂部小組第二段 field subgroupName）', () => {
  const dict: Record<string, string> = {
    'competitions.reason.BANNED_WORD': '名稱包含不允許的字詞',
    'competitions.subgroupNameBanned': '小組名稱含不當用字，請洽主席或經理改名',
  };
  const t = (key: string) => dict[key] ?? key;
  it('field subgroupName 用小組名專用句，其他照原句', () => {
    expect(reasonText(t, 'BANNED_WORD', { field: 'subgroupName' })).toBe('小組名稱含不當用字，請洽主席或經理改名');
    expect(reasonText(t, 'BANNED_WORD', { field: 'name' })).toBe('名稱包含不允許的字詞');
    expect(reasonText(t, 'BANNED_WORD')).toBe('名稱包含不允許的字詞');
  });
});

describe('組別規則補充說明的 BANNED_WORD 與 FIELD_LENGTH', () => {
  const dict: Record<string, string> = {
    'competitions.reason.BANNED_WORD': '名稱包含不允許的字詞',
    'competitions.noteBanned': '補充說明包含不允許的字詞',
    'competitions.reasonBanned': '原因包含不允許的字詞',
    'competitions.reason.FIELD_LENGTH': '字數須介於 {min} 與 {max} 之間',
  };
  const t = (key: string, params?: Record<string, string | number>) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));
  it('field 是 xxx.note 用補充說明句；名稱欄照原句', () => {
    expect(reasonText(t, 'BANNED_WORD', { field: 'late.note' })).toBe('補充說明包含不允許的字詞');
    expect(reasonText(t, 'BANNED_WORD', { field: 'name' })).toBe('名稱包含不允許的字詞');
  });
  it('field 是 reason 用原因句', () => {
    expect(reasonText(t, 'BANNED_WORD', { field: 'reason' })).toBe('原因包含不允許的字詞');
  });
  it('後端帶 min／max 時字數句寫出上下限', () => {
    expect(reasonText(t, 'FIELD_LENGTH', { field: 'squad.note', min: 0, max: 200 })).toBe('字數須介於 0 與 200 之間');
  });
});
