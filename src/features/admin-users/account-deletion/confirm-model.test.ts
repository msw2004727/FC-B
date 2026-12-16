import { describe, expect, it } from 'vitest';

import type { AccountDeletionDryRunResponse } from '@/data/contract/callables';

import {
  CATEGORIES,
  blockers,
  categoryTotal,
  confirmBlock,
  confirmErrorKind,
  confirmOutcome,
  dryRunErrorKind,
  serverTimes,
  taipeiTime,
  validHours,
  type Trial,
} from './confirm-model';

const HOUR = 3_600_000;
const ISSUED = Date.UTC(2027, 0, 1, 4, 0);

function dry(patch: Partial<AccountDeletionDryRunResponse> = {}): AccountDeletionDryRunResponse {
  return {
    caseId: 'DR-2F7K9Q',
    state: 'awaiting_confirmation',
    executable: true,
    blockingReasons: [],
    issued: true,
    summaryHash: 'a'.repeat(64),
    notIssuedReason: null,
    estimatedWrites: 10,
    writeLimit: 5000,
    writeLimitExceeded: false,
    summary: {
      totalsByAction: {
        remove_reference: 1,
        delete_owned_docs: 2,
        delete_uid_keyed: 3,
        delete_user_subcollection: 4,
        delete_user_doc: 1,
        delete_storage: 5,
        deidentify_placeholder: 7,
        anonymize_author: 8,
        transfer_host_or_cancel: 2,
        transfer_group_owner: 1,
        cancel_via_core: 6,
        recompute_derived: 99,
      },
      pendingDecisions: [],
      manualOutOfScope: [],
    },
    reviewCounts: { restricted: false, blockedByCount: 0, openReportCount: 0, eventBlacklistCount: 0 },
    delegatedLocationIds: [],
    cappedLocationIds: [],
    summaryIssuedAtMs: ISSUED,
    summaryExpiresAtMs: ISSUED + 72 * HOUR,
    ...patch,
  };
}

function trial(res: AccountDeletionDryRunResponse, patch: Partial<Trial> = {}): Trial {
  return { res, receivedAt: 1_000, stale: null, ...patch };
}

describe('四類歸類', () => {
  it('照 §3.1827 第 5 點加總，recompute_derived 不列', () => {
    const res = dry();
    const totals = Object.fromEntries(CATEGORIES.map(([key, actions]) => [key, categoryTotal(res, actions)]));
    expect(totals).toEqual({ delete: 16, anonymize: 15, hostEvents: 3, cancel: 6 });
    expect(CATEGORIES.some(([, actions]) => actions.includes('recompute_derived'))).toBe(false);
  });

  it('缺的動作算 0，負數與非數字不加', () => {
    const res = dry({
      summary: {
        totalsByAction: { delete_user_doc: 1, delete_storage: -3, remove_reference: Number.NaN },
        pendingDecisions: [],
        manualOutOfScope: [],
      },
    });
    expect(categoryTotal(res, CATEGORIES[0]?.[1] ?? [])).toBe(1);
  });
});

describe('阻擋項', () => {
  it('四種阻擋各自列出', () => {
    const res = dry({
      blockingReasons: ['pending_decision', 'duty_unresolved'],
      writeLimitExceeded: true,
      estimatedWrites: 6000,
      cappedLocationIds: ['a', 'b'],
      summary: {
        totalsByAction: { blocking_duty: 2 },
        pendingDecisions: [{ locationId: 'x', count: 1 }],
        manualOutOfScope: [],
      },
    });
    expect(blockers(res)).toEqual([
      { kind: 'pendingDecision', n: 1 },
      { kind: 'dutyUnresolved', n: 2 },
      { kind: 'writeLimit', n: 6000 },
      { kind: 'countCapped', n: 2 },
    ]);
  });
});

describe('伺服器時間', () => {
  it('兩欄齊全才回時間', () => {
    expect(serverTimes(dry())).toEqual({ issuedAtMs: ISSUED, expiresAtMs: ISSUED + 72 * HOUR });
    expect(validHours(serverTimes(dry())!)).toBe(72);
  });

  it.each([
    ['缺產生時間', { summaryIssuedAtMs: undefined }],
    ['缺到期時間', { summaryExpiresAtMs: undefined }],
    ['產生時間 null', { summaryIssuedAtMs: null }],
    ['到期時間是字串', { summaryExpiresAtMs: '2027-01-04' as unknown as number }],
    ['到期早於產生', { summaryExpiresAtMs: ISSUED - 1 }],
    ['小數', { summaryIssuedAtMs: ISSUED + 0.5 }],
    ['到期超過日期可表示範圍', { summaryIssuedAtMs: 9e15 - HOUR, summaryExpiresAtMs: 9e15 }],
  ])('%s → null', (_label, patch) => {
    expect(serverTimes(dry(patch as Partial<AccountDeletionDryRunResponse>))).toBeNull();
  });

  it('台北時間格式', () => {
    expect(taipeiTime(ISSUED)).toBe('01/01 12:00');
  });
});

describe('confirmBlock：確認刪除可按條件', () => {
  it('全部條件都過才回 null', () => {
    expect(confirmBlock(trial(dry()), true, 1_000)).toBeNull();
  });

  it('總開關關閉優先', () => {
    expect(confirmBlock(trial(dry()), false, 1_000)).toBe('switchOff');
  });

  it('伺服器作廢後停用', () => {
    expect(confirmBlock(trial(dry(), { stale: 'changed' }), true, 1_000)).toBe('changed');
    expect(confirmBlock(trial(dry(), { stale: 'expired' }), true, 1_000)).toBe('expired');
  });

  it('有阻擋項', () => {
    expect(
      confirmBlock(trial(dry({ blockingReasons: ['duty_unresolved'], issued: false, summaryHash: null })), true, 1_000),
    ).toBe('blocked');
  });

  it('沒簽發摘要', () => {
    expect(confirmBlock(trial(dry({ issued: false, summaryHash: null })), true, 1_000)).toBe('notIssued');
  });

  it('伺服器標示不可執行時，即使有確認碼也停用', () => {
    expect(confirmBlock(trial(dry({ executable: false })), true, 1_000)).toBe('notIssued');
  });

  it('缺伺服器時間欄位一律停用，不退回本機時間', () => {
    expect(confirmBlock(trial(dry({ summaryIssuedAtMs: undefined })), true, 1_000)).toBe('incomplete');
    expect(confirmBlock(trial(dry({ summaryExpiresAtMs: null })), true, 1_000)).toBe('incomplete');
  });

  it('過期以伺服器有效長度計：收到後滿 72 小時停用，差 1 毫秒還可按', () => {
    const tr = trial(dry());
    expect(confirmBlock(tr, true, 1_000 + 72 * HOUR - 1)).toBeNull();
    expect(confirmBlock(tr, true, 1_000 + 72 * HOUR)).toBe('expired');
  });

  it('伺服器給的有效長度較短時照伺服器', () => {
    const tr = trial(dry({ summaryExpiresAtMs: ISSUED + 2 * HOUR }));
    expect(confirmBlock(tr, true, 1_000 + 2 * HOUR)).toBe('expired');
  });
});

describe('confirm 回應與錯誤碼', () => {
  it('confirmed:false＋reason 不是錯誤碼', () => {
    expect(confirmOutcome({ confirmed: true, reason: null })).toEqual({ kind: 'confirmed' });
    expect(confirmOutcome({ confirmed: false, reason: 'summary_voided_hash_mismatch' })).toEqual({
      kind: 'voided',
      stale: 'changed',
      text: 'hashMismatch',
    });
    expect(confirmOutcome({ confirmed: false, reason: 'summary_voided_expired' })).toEqual({
      kind: 'voided',
      stale: 'expired',
      text: 'expired',
    });
    expect(confirmOutcome({ confirmed: false, reason: 'request_changed' })).toEqual({ kind: 'changed' });
  });

  it('只有 OWNER_ONLY／ADMIN_ONLY 對應白名單文字', () => {
    expect(confirmErrorKind('OWNER_ONLY')).toBe('ownerOnly');
    expect(confirmErrorKind('ADMIN_ONLY')).toBe('ownerOnly');
    expect(confirmErrorKind('ACCOUNT_DELETION_DISABLED')).toBe('switchOff');
    expect(confirmErrorKind('CONFIRM_FAILED')).toBe('confirmFailed');
    expect(confirmErrorKind('SUMMARY_HASH_INVALID')).toBe('hashInvalid');
    expect(dryRunErrorKind('ACCOUNT_DELETION_DISABLED')).toBe('switchOff');
    expect(dryRunErrorKind('SNAPSHOT_FAILED')).toBe('dryRunFailed');
  });
});
