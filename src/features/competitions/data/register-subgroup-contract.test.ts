// 俱樂部小組第三段 × 第二段 API 契約（s2-design.md §2.1）：registerEntry 的送出欄位。
// 後端 onlyKeys 白名單：action、cid、dvId、teamId、teamName、subgroupId、subgroupGen、contactName、contactPhone；多一鍵回 UNKNOWN_FIELD。
// 小組報名：subgroupId＋subgroupGen 一起帶、不得帶 teamName；俱樂部報名不帶小組欄位。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as { name: string; data: Record<string, unknown> }[],
}));

vi.mock('firebase/functions', () => ({
  httpsCallable: (_functions: unknown, name: string) => async (data: Record<string, unknown>) => {
    h.calls.push({ name, data });
    return { data: { cid: 'cp_x', enId: 'en_x', status: 'pending', name: '雷霆 FC A 隊' } };
  },
}));

vi.mock('./cp-firebase', () => ({
  getCpFirebase: async () => ({ functions: { region: 'asia-east1' } }),
}));

import { cpEntryRegister } from './cp-callables';
import { buildRegisterInput } from '../payload';
import { CP_REASON_CODES } from './reasons';

const ONLY_KEYS = ['action', 'cid', 'dvId', 'teamId', 'teamName', 'subgroupId', 'subgroupGen', 'contactName', 'contactPhone'];
const SUBGROUP_ID_RE = /^sg(0[1-9]|1[0-9]|20)$/;
const CID = `cp_${'a'.repeat(20)}`;
const DV = `dv_${'b'.repeat(20)}`;

describe('registerEntry 送出欄位（第二段契約 §2.1）', () => {
  beforeEach(() => {
    h.calls.length = 0;
  });

  it('俱樂部報名：只送 cid、dvId、teamId，沒有小組欄位', async () => {
    await cpEntryRegister(buildRegisterInput({ cid: CID, dvId: DV, teamId: 'tm_club' }));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.name).toBe('cpEntry');
    expect(h.calls[0]?.data).toEqual({ action: 'registerEntry', cid: CID, dvId: DV, teamId: 'tm_club' });
  });

  it('小組報名：subgroupId＋subgroupGen 一起送、不送 teamName，每個鍵都在後端白名單內', async () => {
    const gen = 1764662400123;
    await cpEntryRegister(buildRegisterInput({ cid: CID, dvId: DV, teamId: 'tm_club', subgroup: { id: 'sg02', gen } }));
    const data = h.calls[0]?.data ?? {};
    expect(data).toEqual({ action: 'registerEntry', cid: CID, dvId: DV, teamId: 'tm_club', subgroupId: 'sg02', subgroupGen: gen });
    expect('teamName' in data).toBe(false);
    for (const key of Object.keys(data)) expect(ONLY_KEYS, key).toContain(key);
    expect(data.subgroupId).toMatch(SUBGROUP_ID_RE);
    expect(Number.isSafeInteger(data.subgroupGen) && (data.subgroupGen as number) > 0).toBe(true);
  });

  it('subgroup 為 null 時等同俱樂部報名（不會只帶一個小組欄位）', () => {
    const out = buildRegisterInput({ cid: CID, dvId: DV, teamId: 'tm_club', subgroup: null });
    expect(Object.keys(out).sort()).toEqual(['cid', 'dvId', 'teamId']);
  });

  it('第二段新增與沿用的錯誤碼：七語檔都有 reason.<CODE> 文案（Opus 審 P3-5）', () => {
    const codes = ['SUBGROUP_NOT_FOUND', 'NOT_SUBGROUP_MEMBER', 'NOT_CLUB_STAFF', 'SUBGROUP_REMOVED', 'NOT_ENTRY_MANAGER', 'MAIN_DB_UNAVAILABLE', 'ENTRY_SCAN_LIMIT', 'CLUB_SYNC_PENDING', 'NOT_CLUB_REP'];
    for (const locale of ['zh-TW', 'zh-CN', 'en', 'ja', 'vi', 'th', 'ko']) {
      const dict = JSON.parse(readFileSync(resolve(__dirname, `../locales-lazy/${locale}.json`), 'utf8')) as { reason: Record<string, unknown> };
      for (const code of codes) {
        expect(CP_REASON_CODES as readonly string[], code).toContain(code);
        const text = dict.reason[code];
        expect(typeof text === 'string' && text.trim().length > 0, `${locale} reason.${code}`).toBe(true);
      }
    }
  });
});
