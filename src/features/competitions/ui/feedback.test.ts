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
    'competitions.subgroupNameBanned': '小組名稱含不當用字，請洽經理或領隊改名',
  };
  const t = (key: string) => dict[key] ?? key;
  it('field subgroupName 用小組名專用句，其他照原句', () => {
    expect(reasonText(t, 'BANNED_WORD', { field: 'subgroupName' })).toBe('小組名稱含不當用字，請洽經理或領隊改名');
    expect(reasonText(t, 'BANNED_WORD', { field: 'name' })).toBe('名稱包含不允許的字詞');
    expect(reasonText(t, 'BANNED_WORD')).toBe('名稱包含不允許的字詞');
  });
});
