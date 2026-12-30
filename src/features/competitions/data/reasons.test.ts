import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CP_REASON_CODES, CP_REASON_FALLBACK_KEY, cpReasonKey } from './reasons';

const LOCALES = ['zh-TW', 'zh-CN', 'en', 'ja', 'vi', 'th', 'ko'] as const;

function readLocale(locale: string): string {
  return readFileSync(resolve(__dirname, `../locales-lazy/${locale}.json`), 'utf8');
}

/** 清單篩選列、讀取失敗與空狀態：英日韓越泰另有翻譯，其餘仍與繁中逐字相同。 */
const LIST_KEYS = ['filterAll', 'statusLabel', 'statusLive', 'statusUpcoming', 'statusDone', 'cancelled', 'onlyMine', 'loadFailed', 'retry', 'listEmpty', 'listEmptyFiltered'];

describe('cpReasonKey（契約 §5 全覆蓋）', () => {
  it('每個已知 reason 對到自己的鍵，未知回通用失敗鍵', () => {
    for (const code of CP_REASON_CODES) {
      expect(cpReasonKey(code)).toBe(`competitions.reason.${code}`);
    }
    expect(cpReasonKey('UNKNOWN')).toBe(CP_REASON_FALLBACK_KEY);
    expect(cpReasonKey('UNKNOWN_FIELD')).toBe(CP_REASON_FALLBACK_KEY);
    expect(cpReasonKey('')).toBe(CP_REASON_FALLBACK_KEY);
    expect(cpReasonKey('not-a-code')).toBe(CP_REASON_FALLBACK_KEY);
  });

  it('七語都是同一份繁中（刪除賽事兩句與清單篩選列另有翻譯），而且每個 reason 都有非空文案', () => {
    const base = readLocale('zh-TW');
    const parsed = JSON.parse(base) as { reason: Record<string, string> };
    for (const locale of LOCALES) {
      // 顧問 §3.444：只有「比賽已開始無法刪除」「刪除沒有完成」兩句七語各自翻譯（指向首頁右下角信封聯繫站長），其餘仍須逐字相同。
      const other = JSON.parse(readLocale(locale)) as { reason: Record<string, string>; deleteStuckAdmin?: string };
      expect(other.reason.DELETE_AFTER_START?.trim().length, locale).toBeGreaterThan(0);
      expect(other.deleteStuckAdmin?.trim().length, locale).toBeGreaterThan(0);
      const strip = (dict: { reason: Record<string, string>; deleteStuckAdmin?: string }) => {
        const { DELETE_AFTER_START: _a, ...reason } = dict.reason;
        const { deleteStuckAdmin: _b, ...rest } = dict;
        return { ...Object.fromEntries(Object.entries(rest).filter(([key]) => !LIST_KEYS.includes(key))), reason };
      };
      expect(strip(other), locale).toEqual(strip(parsed));
    }
    for (const code of CP_REASON_CODES) {
      expect(parsed.reason[code], code).toEqual(expect.any(String));
      expect(parsed.reason[code]?.trim().length).toBeGreaterThan(0);
    }
    expect(parsed.reason.UNKNOWN).toBe('操作失敗，請稍後再試');
    expect(parsed.reason.CLUB_SYNC_PENDING).toBe('俱樂部資料同步中');
    expect(parsed.reason.BANNED_WORD).toBe('名稱包含不允許的字詞');
    expect(parsed.reason.ROSTERS_LOCKED).toBe('名單已鎖定，不能再修改');
    expect(parsed.reason.BIRTHDAY_REQUIRED).toBe('請先補上生日');
  });

  it('指派錯誤沿用既有句子或新規格句子', () => {
    const parsed = JSON.parse(readLocale('zh-TW')) as { reason: Record<string, string> };
    expect(parsed.reason.STAFF_NOT_FOUND).toBe('找不到這位成員');
    expect(parsed.reason.STAFF_PROTECTED).toBe('主辦不能被移除');
    expect(parsed.reason.FORBIDDEN).toBe('你沒有權限調整這位成員');
    expect(parsed.reason.COMPETITION_CLOSED).toBe('賽事目前的狀態不能修改，請重新整理');
    expect(parsed.reason.COMPETITION_ENDED).toBe('賽事已結束，不能再修改');
    expect(parsed.reason.COMPETITION_HIDDEN).toBe('這場賽事目前不公開');
    for (const code of ['STAFF_NOT_FOUND', 'STAFF_PROTECTED', 'FORBIDDEN', 'COMPETITION_CLOSED']) {
      expect(CP_REASON_CODES, code).toContain(code);
      expect(cpReasonKey(code)).toBe(`competitions.reason.${code}`);
    }
  });

  it('賽程彈性與公告的錯誤代碼都有對照', () => {
    const expected: Record<string, string> = {
      SCHEDULE_CONFLICT: '這個時間與其他場次撞期',
      SCHEDULE_DAY_TOO_LARGE: '這一天的場次太多，無法檢查撞期',
      NOTHING_TO_SHIFT: '這一天沒有可以順延的場次',
      NOTICE_LIMIT: '公告已達 {max} 則上限',
      NOTICE_NOT_FOUND: '找不到這則公告',
      FIELD_TYPE: '資料格式不正確，請重新整理後再試',
    };
    const parsed = JSON.parse(readLocale('zh-TW')) as { reason: Record<string, string> };
    for (const [code, text] of Object.entries(expected)) {
      expect(CP_REASON_CODES, code).toContain(code);
      expect(cpReasonKey(code)).toBe(`competitions.reason.${code}`);
      expect(parsed.reason[code], code).toBe(text);
    }
  });

  it('match-host 每個錯誤代碼都有對照', () => {
    const expected: Record<string, string> = {
      RESULTS_EXIST: '已有比賽結果，不能重排賽程',
      ROSTERS_NOT_LOCKED: '名單還沒鎖定，請先到報隊管理鎖定名單',
      MATCH_STATE: '這場比賽的狀態已改變，請重新整理',
      MATCH_NOT_STARTED: '比賽還沒開始',
      MATCH_NOT_SCHEDULED: '這場比賽還沒排定',
      // 籤位模型 S2：籤位數＝報隊上限（不再看核准數）
      TEAMS_RANGE: '報隊上限要在 {min}～{max} 隊才能排賽程',
      TOO_MANY_MATCHES: '場次太多，請調整賽制',
      SCHEDULE_OUT_OF_RANGE: '時間要在賽事期間內',
      NOTHING_TO_RESET: '沒有可以重置的比分',
      SCHEDULE_REQUIRED: '請先排賽程',
      STATUS_NOT_EDITABLE: '賽事要先發布才能做這個動作；已取消或已結束的賽事不能再修改',
      MATCH_NOT_FOUND: '找不到這場比賽',
      DIVISION_NOT_FOUND: '找不到這個組別',
      // 籤位模型 S1：主辦賽程管理頁「抽籤後才能記錄」同一句
      TEAMS_PENDING: '抽籤後才能記錄',
      // 籤位模型 S2：鎖定＝抽籤補位、編輯賽事擋有賽程的組（SLOTS_UNFILLED 的 name 由前端補上組別名稱）
      ENTRIES_PENDING: '還有隊伍待審，請先到「待審」處理',
      SLOTS_UNFILLED: '{name} {approved}／{slots}，報滿 {slots} 隊才能鎖定',
      DIVISION_SCHEDULED: '已排賽程，改隊數要先清空這組賽程',
    };
    const parsed = JSON.parse(readLocale('zh-TW')) as { reason: Record<string, string> };
    for (const [code, text] of Object.entries(expected)) {
      expect(CP_REASON_CODES, code).toContain(code);
      expect(cpReasonKey(code)).toBe(`competitions.reason.${code}`);
      expect(parsed.reason[code], code).toBe(text);
    }
  });

  it('站長已同意的文案逐字存在，禁用字錯誤不寫死任何字', () => {
    const text = readLocale('zh-TW');
    const exact = [
      '建立後是草稿，發布後才會公開招募',
      '繳費由主辦與參賽隊伍自行處理',
      '本站不經手款項',
      '未成年球員公開時會遮住名字第一個字，\\n例：王O明。', // 檔案原文是跳脫的換行
      '真實姓名僅供主辦核對資格，不會公開。',
      '我已取得監護人同意',
      '我了解名單會公開顯示暱稱與背號',
      '我了解名單會公開遮字後的姓名與背號',
      '我了解名單會公開我的顯示名稱與背號',
      '我了解名單會公開所填的名字與背號',
      '生日（選填，未滿 18 歲請填）',
      '真實姓名／暱稱',
      '公開顯示：{name}',
      '只用來判斷年齡，不會儲存',
      '還需 {n} 人才能確認（最少 {min} 人）',
      '還有 {n} 隊尚未確認名單。鎖定後所有隊伍都不能再改名單，確定鎖定？',
      '名單已鎖定，不能再修改',
      '名稱包含不允許的字詞',
      '每隊報名費',
      '免費',
      '線上支付',
      '即將推出',
    ];
    for (const line of exact) expect(text).toContain(line);
    for (const label of ['無', '守門員', '後衛', '中場', '前鋒', '自訂']) {
      expect(text).toContain(label);
    }
    expect(text).not.toMatch(/官方|協會|协会|聯盟|联盟|fifa|FIFA/);
  });
});
