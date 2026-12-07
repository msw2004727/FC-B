import { describe, expect, it } from 'vitest';
import type { CompetitionDoc, DivisionDoc } from './data/types';
import { canDeleteDivision, divisionDraft, editLocks, isDivisionRemoving, type EditSource } from './pages/edit-competition';
import { step2Problem, type CheckForm } from './pages/new-competition-check';
import {
  buildAddInput,
  buildCreateInput,
  buildUpdateInput,
  type DivisionDraft,
  type EditDraft,
  type WizardDraft,
} from './payload';
import { runWithdrawProgress, WITHDRAW_AUTO_GAP_MS, WITHDRAW_AUTO_MAX } from './ui/withdraw-progress';

const CID = 'cp_abcdefghij0123456789';

function baseDivision(overrides: Partial<DivisionDraft> = {}): DivisionDraft {
  return {
    name: '公開組',
    playersOnField: 5,
    maxTeams: 8,
    rosterMin: 7,
    rosterMax: 12,
    limitAge: true,
    minAge: 6,
    maxAge: 12,
    requireRealName: false,
    allowDupJersey: false,
    feePerTeam: 0,
    ...overrides,
  };
}

const wizardBase: WizardDraft = {
  name: '示範盃',
  category: 'league',
  hostType: 'club',
  hostTeamId: 'club_x',
  hostDisplay: '',
  feeNote: '',
  regOpenAt: 1,
  regCloseAt: 2,
  firstMatchAt: 3,
  lastMatchAt: 4,
  venues: [{ name: '球場', address: '' }],
  divisions: [],
};

function createFirstDivision(div: DivisionDraft) {
  return buildCreateInput({ ...wizardBase, divisions: [div] }).divisions[0]!;
}

function editDraft(divisions: DivisionDraft[]): EditDraft {
  return {
    name: '示範盃',
    category: 'league',
    hostType: 'club',
    hostDisplay: '',
    feeNote: '',
    contactNote: '',
    regOpen: '2025-01-01T00:00',
    regClose: '2025-01-02T00:00',
    firstMatch: '2025-01-03T00:00',
    lastMatch: '2025-01-04T00:00',
    venues: [{ name: '球場', address: '' }],
    divisions,
    cover: null,
  };
}

function checkForm(divisions: DivisionDraft[]): CheckForm {
  return {
    name: '示範盃',
    hostType: 'club',
    hostTeamId: 'club_x',
    feeNote: '',
    contactNote: '',
    regOpen: '2025-01-01T00:00',
    regClose: '2025-01-02T00:00',
    firstMatch: '2025-01-03T00:00',
    lastMatch: '2025-01-04T00:00',
    venues: [{ name: '球場', address: '' }],
    divisions,
  };
}

function divisionDoc(overrides: Partial<DivisionDoc> = {}): DivisionDoc {
  return {
    dvId: 'dv_a',
    name: '公開組',
    playersOnField: 5,
    maxTeams: 8,
    rosterMin: 7,
    rosterMax: 12,
    minAge: null,
    maxAge: null,
    requireRealName: false,
    allowDupJersey: false,
    feePerTeam: 0,
    entryCount: 0,
    approvedCount: 0,
    order: 0,
    ranking: null,
    ...overrides,
  };
}

function editSource(opts: {
  isAdmin?: boolean;
  hostType?: 'personal' | 'club';
  hostTeamId?: string | null;
  staffRoles?: readonly string[];
  firstMatchAt?: number;
  rostersLockedAt?: number | null;
  divisions?: DivisionDoc[];
} = {}): EditSource {
  const competition = {
    id: CID,
    hostType: opts.hostType ?? 'personal',
    hostTeamId: opts.hostTeamId ?? null,
    firstMatchAt: opts.firstMatchAt ?? 1_000_000,
    rostersLockedAt: opts.rostersLockedAt ?? null,
  } as unknown as CompetitionDoc;
  return {
    cid: CID,
    isAdmin: opts.isAdmin ?? false,
    staffRoles: opts.staffRoles ?? [],
    divisions: opts.divisions ?? [],
    competition,
  };
}

describe('(U8) divisionOf 三模式', () => {
  it('max 只送 maxAge', () => {
    const row = createFirstDivision(baseDivision({ ageMode: 'max', minAge: 6, maxAge: 12 }));
    expect(row).not.toHaveProperty('minAge');
    expect(row.maxAge).toBe(12);
  });

  it('min 只送 minAge', () => {
    const row = createFirstDivision(baseDivision({ ageMode: 'min', minAge: 6, maxAge: 12 }));
    expect(row.minAge).toBe(6);
    expect(row).not.toHaveProperty('maxAge');
  });

  it('range 兩者都送', () => {
    const row = createFirstDivision(baseDivision({ ageMode: 'range', minAge: 6, maxAge: 12 }));
    expect(row.minAge).toBe(6);
    expect(row.maxAge).toBe(12);
  });

  it('limitAge:false 都不送', () => {
    const row = createFirstDivision(baseDivision({ limitAge: false, ageMode: 'range', minAge: 6, maxAge: 12 }));
    expect(row).not.toHaveProperty('minAge');
    expect(row).not.toHaveProperty('maxAge');
  });

  it('沒給 ageMode 等同 range', () => {
    const row = createFirstDivision(baseDivision({ limitAge: true }));
    expect(row.minAge).toBe(6);
    expect(row.maxAge).toBe(12);
  });
});

describe('(U8) divisionDraft 反推 ageMode', () => {
  it('只有 max → max', () => {
    expect(divisionDraft(divisionDoc({ minAge: null, maxAge: 12 })).ageMode).toBe('max');
    expect(divisionDraft(divisionDoc({ minAge: null, maxAge: 12 })).limitAge).toBe(true);
  });

  it('只有 min → min', () => {
    expect(divisionDraft(divisionDoc({ minAge: 6, maxAge: null })).ageMode).toBe('min');
    expect(divisionDraft(divisionDoc({ minAge: 6, maxAge: null })).limitAge).toBe(true);
  });

  it('兩者 → range', () => {
    expect(divisionDraft(divisionDoc({ minAge: 6, maxAge: 12 })).ageMode).toBe('range');
  });

  it('都沒有 → max（預設，limitAge:false）', () => {
    const out = divisionDraft(divisionDoc({ minAge: null, maxAge: null }));
    expect(out.ageMode).toBe('max');
    expect(out.limitAge).toBe(false);
  });
});

describe('(U9) step2Problem 只在 range 檢查 min>max', () => {
  it('max 模式 minAge:15、maxAge:12 通過', () => {
    const problem = step2Problem(checkForm([baseDivision({ ageMode: 'max', minAge: 15, maxAge: 12 })]));
    expect(problem).toBeNull();
  });

  it('range 模式同值回 FIELD_RANGE（落在 maxAge）', () => {
    const problem = step2Problem(checkForm([baseDivision({ ageMode: 'range', minAge: 15, maxAge: 12 })]));
    expect(problem?.reason).toBe('FIELD_RANGE');
    expect(problem?.field).toBe('divisions.0.maxAge');
  });

  it('min 模式只檢查 minAge 範圍', () => {
    const problem = step2Problem(checkForm([baseDivision({ ageMode: 'min', minAge: 100, maxAge: 12 })]));
    expect(problem?.field).toBe('divisions.0.minAge');
    expect(problem?.reason).toBe('FIELD_RANGE');
  });
});

describe('buildUpdateInput opts', () => {
  it('dryRun／ackAffected 只在有 divisions 時出現', () => {
    const before = editDraft([baseDivision()]);
    const after = editDraft([baseDivision({ name: '改名' })]);
    const out = buildUpdateInput(CID, before, after, { dryRun: true, ackAffected: true });
    expect(out?.dryRun).toBe(true);
    expect(out?.ackAffected).toBe(true);
    expect(out?.divisions).toBeDefined();
  });

  it('沒有 divisions 變更時不加 dryRun／ackAffected', () => {
    const before = editDraft([baseDivision()]);
    const after = editDraft([baseDivision()]);
    after.name = '改名';
    const out = buildUpdateInput(CID, before, after, { dryRun: true, ackAffected: true });
    expect(out?.dryRun).toBeUndefined();
    expect(out?.ackAffected).toBeUndefined();
    expect(out?.name).toBe('改名');
  });

  it('完全沒變回 null，不受 opts 影響', () => {
    const before = editDraft([baseDivision()]);
    const after = editDraft([baseDivision()]);
    expect(buildUpdateInput(CID, before, after, { dryRun: true, ackAffected: true })).toBeNull();
  });
});

describe('canDeleteDivision', () => {
  it('管理員 true', () => {
    expect(canDeleteDivision(editSource({ isAdmin: true }), [])).toBe(true);
  });

  it('個人主辦 host true', () => {
    const src = editSource({ hostType: 'personal', staffRoles: ['host'] });
    expect(canDeleteDivision(src, [])).toBe(true);
  });

  it('個人協辦 false', () => {
    const src = editSource({ hostType: 'personal', staffRoles: ['co_host'] });
    expect(canDeleteDivision(src, [])).toBe(false);
  });

  it('俱樂部代表 true', () => {
    const src = editSource({ hostType: 'club', hostTeamId: 'club_a' });
    expect(canDeleteDivision(src, ['club_a'])).toBe(true);
  });

  it('俱樂部協辦 false', () => {
    const src = editSource({ hostType: 'club', hostTeamId: 'club_a' });
    expect(canDeleteDivision(src, ['club_b'])).toBe(false);
  });
});

describe('editLocks.started', () => {
  it('首場過（非管理員）true', () => {
    const src = editSource({ firstMatchAt: 1000 });
    expect(editLocks(src, 2000).started).toBe(true);
  });

  it('首場過（管理員）也 true', () => {
    const src = editSource({ isAdmin: true, firstMatchAt: 1000 });
    expect(editLocks(src, 2000).started).toBe(true);
  });

  it('首場還沒到 false', () => {
    const src = editSource({ firstMatchAt: 5000 });
    expect(editLocks(src, 2000).started).toBe(false);
  });
});

describe('isDivisionRemoving', () => {
  it('removingAt true 才是 true；找不到或 undefined 是 false', () => {
    const src = editSource({ divisions: [divisionDoc({ dvId: 'dv_a', removingAt: true })] });
    expect(isDivisionRemoving(src, 'dv_a')).toBe(true);
    expect(isDivisionRemoving(src, 'dv_b')).toBe(false);
    expect(isDivisionRemoving(src, undefined)).toBe(false);
  });
});

describe('runWithdrawProgress', () => {
  it('first.done 為真不呼叫 call', async () => {
    let called = 0;
    const result = await runWithdrawProgress(CID, { done: true }, async () => {
      called++;
      return { done: true };
    }, { sleep: async () => {} });
    expect(result).toEqual({ done: true, attempts: 0 });
    expect(called).toBe(0);
  });

  it('第 3 次成功回 attempts 3', async () => {
    let n = 0;
    const result = await runWithdrawProgress(CID, { done: false }, async () => {
      n++;
      return { done: n === 3 };
    }, { sleep: async () => {} });
    expect(result).toEqual({ done: true, attempts: 3 });
  });

  it('5 次都沒好回 done:false attempts:5', async () => {
    const result = await runWithdrawProgress(CID, { done: false }, async () => ({ done: false }), { sleep: async () => {} });
    expect(result).toEqual({ done: false, attempts: WITHDRAW_AUTO_MAX });
  });

  it('call 丟錯回 done:false（不往外丟）', async () => {
    const result = await runWithdrawProgress(CID, { done: false }, async () => {
      throw new Error('boom');
    }, { sleep: async () => {} });
    expect(result).toEqual({ done: false, attempts: 1 });
  });

  it('isCancelled 後回 done:false，attempts 為已完成次數', async () => {
    const noop = async () => ({ done: false });
    const result = await runWithdrawProgress(CID, { done: false }, noop, {
      sleep: async () => {},
      isCancelled: () => true,
    });
    expect(result).toEqual({ done: false, attempts: 0 });
  });

  it('用假 sleep，不真等；間隔為 WITHDRAW_AUTO_GAP_MS', async () => {
    const seen: number[] = [];
    const start = Date.now();
    const result = await runWithdrawProgress(CID, { done: false }, async () => ({ done: true }), {
      sleep: async (ms) => { seen.push(ms); },
    });
    expect(result.done).toBe(true);
    expect(seen).toEqual([WITHDRAW_AUTO_GAP_MS]);
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('buildAddInput 空生日不送 birthday 鍵', () => {
  const base = {
    cid: CID,
    enId: 'en_x',
    number: 10,
    position: 'none' as const,
    positionText: '',
    minor: false,
    nickname: '',
    realName: '',
    guardianConsent: false,
    birthday: '',
  };

  it('生日空字串 → 不送 birthday', () => {
    expect(buildAddInput(base)).not.toHaveProperty('birthday');
  });

  it('生日有值 → 送 birthday', () => {
    const out = buildAddInput({ ...base, birthday: '2010-05-01' });
    expect(out.birthday).toBe('2010-05-01');
  });
});
