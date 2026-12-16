import { describe, expect, it } from 'vitest';

import type { AccountDeletionListRow } from '@/data/contract/callables';

import zhTW from '../locales/zh-TW.json';

import {
  CANCEL_REASONS,
  CURSORS,
  DAY_MS,
  RESUME_REASONS,
  callErrorCode,
  canResume,
  cancelDisabledReason,
  cancelErrorKind,
  cancelHint,
  cursorOf,
  deadlineParts,
  execStarted,
  lateStep,
  manualNote,
  resumeAllowedWhenOff,
  resumeEnabled,
  resumeErrorKind,
  stuckStep,
} from './model';

function row(patch: Partial<AccountDeletionListRow> = {}): AccountDeletionListRow {
  return {
    caseId: 'DR-TEST',
    state: 'cooling_off',
    manualFrom: null,
    execCursor: null,
    requestedAt: 0,
    cancelBlockedReason: null,
    hasValidSnapshot: false,
    cancellable: true,
    deadlineAt: null,
    dayN: null,
    confirmationExpired: false,
    manualStep: null,
    displayName: '王示範',
    ...patch,
  };
}

describe('常數', () => {
  it('游標清單、原因清單與 DAY_MS', () => {
    expect(CURSORS).toEqual(['step1_lockout', 'step2_wait', 'step3_ready']);
    expect(CANCEL_REASONS).toEqual([
      'user_request_via_support',
      'duplicate_case',
      'identity_unverified',
      'legal_obligation',
      'system_error',
      'other',
    ]);
    expect(RESUME_REASONS).toEqual(['system_error', 'other']);
    expect(DAY_MS).toBe(86_400_000);
  });
});

describe('cursorOf', () => {
  it('null 或缺失視為 step1_lockout', () => {
    expect(cursorOf(row({ execCursor: null }))).toBe('step1_lockout');
    const missing = { ...row(), execCursor: undefined } as unknown as AccountDeletionListRow;
    expect(cursorOf(missing)).toBe('step1_lockout');
  });

  it('三個合法值原樣回傳', () => {
    expect(cursorOf(row({ execCursor: 'step1_lockout' }))).toBe('step1_lockout');
    expect(cursorOf(row({ execCursor: 'step2_wait' }))).toBe('step2_wait');
    expect(cursorOf(row({ execCursor: 'step3_ready' }))).toBe('step3_ready');
  });

  it('其他字串視為不合法回 null', () => {
    expect(cursorOf(row({ execCursor: 'step4_made_up' }))).toBeNull();
    expect(cursorOf(row({ execCursor: '' }))).toBeNull();
  });
});

describe('execStarted 與 lateStep', () => {
  it('state 與 manualFrom 的各種組合', () => {
    expect(execStarted(row({ state: 'executing' }))).toBe(true);
    expect(execStarted(row({ state: 'executing', manualFrom: 'pending_duties' }))).toBe(true);
    expect(execStarted(row({ state: 'manual_review', manualFrom: 'executing' }))).toBe(true);
    expect(execStarted(row({ state: 'manual_review', manualFrom: 'pending_duties' }))).toBe(false);
    expect(execStarted(row({ state: 'manual_review' }))).toBe(false);
    expect(execStarted(row({ state: 'cooling_off' }))).toBe(false);
    expect(execStarted(row({ state: 'pending_duties' }))).toBe(false);
    expect(execStarted(row({ state: 'awaiting_confirmation' }))).toBe(false);
    expect(execStarted(row({ state: null }))).toBe(false);
  });

  it('lateStep 只在執行開始後、游標不是①②時為 true（含不合法游標）', () => {
    expect(lateStep(row({ state: 'executing', execCursor: 'step1_lockout' }))).toBe(false);
    expect(lateStep(row({ state: 'executing', execCursor: 'step2_wait' }))).toBe(false);
    expect(lateStep(row({ state: 'executing', execCursor: 'step3_ready' }))).toBe(true);
    expect(lateStep(row({ state: 'executing', execCursor: null }))).toBe(false);
    expect(lateStep(row({ state: 'manual_review', manualFrom: 'executing', execCursor: 'step3_ready' }))).toBe(true);
    expect(lateStep(row({ state: 'manual_review', manualFrom: 'executing', execCursor: 'weird' }))).toBe(true);
    expect(lateStep(row({ state: 'manual_review', manualFrom: 'pending_duties', execCursor: 'step3_ready' }))).toBe(false);
    expect(lateStep(row({ state: 'cooling_off', execCursor: 'step3_ready' }))).toBe(false);
  });
});

describe('canResume、resumeAllowedWhenOff 與 resumeEnabled', () => {
  it('canResume 只在需人工且來自執行中為 true', () => {
    expect(canResume(row({ state: 'manual_review', manualFrom: 'executing' }))).toBe(true);
    expect(canResume(row({ state: 'manual_review', manualFrom: 'pending_duties' }))).toBe(false);
    expect(canResume(row({ state: 'manual_review', manualFrom: null }))).toBe(false);
    expect(canResume(row({ state: 'executing', manualFrom: 'executing' }))).toBe(false);
  });

  it('resumeAllowedWhenOff 只在步驟①且沒有有效快照時為 true', () => {
    expect(resumeAllowedWhenOff(row({ execCursor: 'step1_lockout', hasValidSnapshot: false }))).toBe(true);
    expect(resumeAllowedWhenOff(row({ execCursor: null, hasValidSnapshot: false }))).toBe(true);
    expect(resumeAllowedWhenOff(row({ execCursor: 'step1_lockout', hasValidSnapshot: true }))).toBe(false);
    expect(resumeAllowedWhenOff(row({ execCursor: 'step2_wait', hasValidSnapshot: false }))).toBe(false);
  });

  it('resumeEnabled 依總開關與關閉時的例外', () => {
    const noSnapshot = row({
      state: 'manual_review',
      manualFrom: 'executing',
      execCursor: 'step1_lockout',
      hasValidSnapshot: false,
    });
    expect(resumeEnabled(noSnapshot, true)).toBe(true);
    expect(resumeEnabled(noSnapshot, false)).toBe(true);

    const withSnapshot = row({
      state: 'manual_review',
      manualFrom: 'executing',
      execCursor: 'step1_lockout',
      hasValidSnapshot: true,
    });
    expect(resumeEnabled(withSnapshot, true)).toBe(true);
    expect(resumeEnabled(withSnapshot, false)).toBe(false);

    const step2 = row({
      state: 'manual_review',
      manualFrom: 'executing',
      execCursor: 'step2_wait',
      hasValidSnapshot: false,
    });
    expect(resumeEnabled(step2, true)).toBe(true);
    expect(resumeEnabled(step2, false)).toBe(false);

    expect(resumeEnabled(row({ state: 'cooling_off' }), true)).toBe(false);
  });
});

describe('cancelDisabledReason', () => {
  it('cancellable 為 true 回 null', () => {
    expect(cancelDisabledReason(row({ cancellable: true, hasValidSnapshot: false }))).toBeNull();
  });

  it('無有效快照且 cancelBlockedReason 為 restore_snapshot_invalid → snapshotInvalid', () => {
    expect(
      cancelDisabledReason(
        row({ cancellable: false, hasValidSnapshot: false, cancelBlockedReason: 'restore_snapshot_invalid' }),
      ),
    ).toBe('snapshotInvalid');
  });

  it('沒有有效快照 → noSnapshot', () => {
    expect(cancelDisabledReason(row({ cancellable: false, hasValidSnapshot: false, cancelBlockedReason: null }))).toBe(
      'noSnapshot',
    );
    expect(
      cancelDisabledReason(row({ cancellable: false, hasValidSnapshot: false, cancelBlockedReason: 'something_else' })),
    ).toBe('noSnapshot');
  });

  it('其他 → recordInvalid', () => {
    expect(cancelDisabledReason(row({ cancellable: false, hasValidSnapshot: true }))).toBe('recordInvalid');
  });
});

describe('deadlineParts', () => {
  it('null 回 null', () => {
    expect(deadlineParts(null, 0)).toBeNull();
  });

  it('台北時間換日：UTC 17:00 是台北隔天', () => {
    const at = Date.UTC(2027, 0, 11, 17, 0);
    expect(deadlineParts(at, at - 5 * DAY_MS)?.date).toBe('01/12');
  });

  it('月、日補零', () => {
    const at = Date.UTC(2027, 0, 4, 17, 0); // 台北 01/05
    expect(deadlineParts(at, at)?.date).toBe('01/05');
  });

  it('剩餘天數採 ceil 並判斷逾期', () => {
    const at = Date.UTC(2027, 0, 11, 17, 0);
    const future = deadlineParts(at, at - DAY_MS - 1);
    expect(future?.days).toBe(2);
    expect(future?.overdue).toBe(false);

    const exact = deadlineParts(at, at);
    expect(exact?.days).toBe(0);
    expect(exact?.overdue).toBe(true);

    const past = deadlineParts(at, at + DAY_MS);
    expect(past?.days).toBe(-1);
    expect(past?.overdue).toBe(true);
  });
});

describe('cancelErrorKind', () => {
  it('所有代碼對應與未知代碼', () => {
    expect(cancelErrorKind('CANCEL_LEASED')).toBe('leased');
    expect(cancelErrorKind('CANCEL_NO_SNAPSHOT')).toBe('noSnapshot');
    expect(cancelErrorKind('CANCEL_TOO_LATE')).toBe('tooLate');
    expect(cancelErrorKind('CANCEL_NOT_ALLOWED')).toBe('cancelNotAllowed');
    expect(cancelErrorKind('REQUEST_CLOSED')).toBe('cancelNotAllowed');
    expect(cancelErrorKind('OWNER_ONLY')).toBe('ownerOnly');
    expect(cancelErrorKind('ADMIN_ONLY')).toBe('ownerOnly');
    expect(cancelErrorKind('SOMETHING_NEW')).toBe('cancelFailed');
    expect(cancelErrorKind('')).toBe('cancelFailed');
  });
});

describe('resumeErrorKind', () => {
  it('所有代碼對應與未知代碼', () => {
    expect(resumeErrorKind('RESUME_LEASED')).toBe('leased');
    expect(resumeErrorKind('RESUME_NOT_ALLOWED')).toBe('resumeNotAllowed');
    expect(resumeErrorKind('ACCOUNT_DELETION_DISABLED')).toBe('resumeDisabled');
    expect(resumeErrorKind('OWNER_ONLY')).toBe('ownerOnly');
    expect(resumeErrorKind('ADMIN_ONLY')).toBe('ownerOnly');
    expect(resumeErrorKind('SOMETHING_NEW')).toBe('resumeFailed');
    expect(resumeErrorKind('')).toBe('resumeFailed');
  });
});

describe('callErrorCode', () => {
  it('只取 error.message 字串，其餘回空字串', () => {
    expect(callErrorCode({ message: 'CANCEL_LEASED' })).toBe('CANCEL_LEASED');
    expect(callErrorCode(new Error('BOOM'))).toBe('BOOM');
    expect(callErrorCode({ message: 123 })).toBe('');
    expect(callErrorCode(null)).toBe('');
    expect(callErrorCode(undefined)).toBe('');
    expect(callErrorCode('text')).toBe('');
  });
});

// 後端出處：FC functions/account-deletion-execute.js MANUAL_STEP_CODES :31-40（EXEC_STEPS :16-29）
const BACKEND_MANUAL_STEP_CODES = [
  'step1_lockout',
  'step2_wait',
  'cursor',
  'auth_recheck',
  'cancel_future',
  'transfer_ownership',
  'cp_removal',
  'deidentify',
  'delete_in_shared',
  'delete_uid_keyed',
  'delete_user_subcollections',
  'delete_user_doc',
  'storage',
  'recompute',
  'residual_scan',
  'auth',
  'finalize',
  'unknown',
];
// 後端出處：admin.js RELOCK_REWAIT_REASONS :80、:533；execute.js CANCEL_INTERRUPTED_CODE :54
const BACKEND_BLOCKED_CODES = ['cancel_interrupted', 'restore_failed', 'cancel_commit_failed', 'restore_snapshot_invalid'];

function zhTwHas(key: string): boolean {
  // 字典檔最上層就是 admin-users 命名空間
  const parts = key.replace(/^admin-users\./, '').split('.');
  let node: unknown = zhTW;
  for (const p of parts) {
    if (!node || typeof node !== 'object') return false;
    node = (node as Record<string, unknown>)[p];
  }
  return typeof node === 'string' && node.length > 0;
}

const manualExec = (patch: Partial<AccountDeletionListRow> = {}): AccountDeletionListRow =>
  row({ state: 'manual_review', manualFrom: 'executing', cancellable: false, ...patch });

describe('manualNote', () => {
  it('lockUncertain 最優先、紅字；restoreStuck 次之、紅字', () => {
    expect(manualNote(manualExec({ lockUncertain: true, restoreStuck: true, cancelBlockedReason: 'restore_failed' })))
      .toEqual({ key: 'admin-users.deletion.manualNote.lockUncertain', tone: 'danger' });
    expect(manualNote(row({ state: 'withdrawn', restoreStuck: true })))
      .toEqual({ key: 'admin-users.deletion.manualNote.restoreStuck', tone: 'danger' });
  });

  it('cancelBlockedReason 每個後端碼都有白話，優先於 manualStep', () => {
    for (const code of BACKEND_BLOCKED_CODES) {
      const note = manualNote(manualExec({ cancelBlockedReason: code, manualStep: 'step2_wait' }));
      expect(note).toEqual({ key: `admin-users.deletion.manualNote.${code}`, tone: 'warning' });
      expect(zhTwHas(note!.key)).toBe(true);
    }
  });

  it('manualStep 每個後端碼都有白話（前四碼與 unknown 專句，其餘續跑重試）', () => {
    for (const code of BACKEND_MANUAL_STEP_CODES) {
      const note = manualNote(manualExec({ manualStep: code }));
      const special = ['step1_lockout', 'step2_wait', 'auth_recheck', 'cursor', 'unknown'].includes(code);
      expect(note?.key).toBe(`admin-users.deletion.manualNote.${special ? code : 'retry'}`);
      expect(note?.tone).toBe('warning');
      expect(zhTwHas(note!.key)).toBe(true);
    }
  });

  it('沒有對照的代碼顯示原因代碼', () => {
    expect(manualNote(manualExec({ cancelBlockedReason: 'brand_new' }))).toEqual({
      key: 'admin-users.deletion.manualNote.unknownCode',
      params: { code: 'brand_new' },
      tone: 'warning',
    });
    expect(manualNote(manualExec({ manualStep: 'brand_new_step' }))?.params).toEqual({ code: 'brand_new_step' });
  });

  it('職務逾期轉人工有白話；一般狀態與沒帶原因的需人工回 null', () => {
    expect(manualNote(row({ state: 'manual_review', manualFrom: 'pending_duties' }))?.key).toBe(
      'admin-users.deletion.manualNote.pending_duties',
    );
    expect(manualNote(row())).toBeNull();
    expect(manualNote(row({ state: 'executing', manualStep: 'storage' }))).toBeNull();
    expect(manualNote(manualExec())).toBeNull();
  });
});

describe('stuckStep', () => {
  it('需人工且過步驟 ③：依 manualStep 顯示卡在哪一步', () => {
    for (const code of BACKEND_MANUAL_STEP_CODES) {
      const s = stuckStep(manualExec({ execCursor: 'step3_ready', manualStep: code }));
      expect(s).toEqual({ kind: 'stuck', textKey: `admin-users.deletion.stuckStep.${code}` });
      expect(zhTwHas((s as { textKey: string }).textKey)).toBe(true);
    }
  });

  it('沒有 manualStep 或代碼不明：步驟不明；步驟 ①② 與非需人工回 null', () => {
    expect(stuckStep(manualExec({ execCursor: 'step3_ready' }))).toEqual({ kind: 'unknown' });
    expect(stuckStep(manualExec({ execCursor: 'step3_ready', manualStep: 'zzz' }))).toEqual({ kind: 'unknown' });
    expect(stuckStep(manualExec({ execCursor: 'step2_wait', manualStep: 'step2_wait' }))).toBeNull();
    expect(stuckStep(row({ state: 'executing', execCursor: 'step3_ready', manualStep: 'storage' }))).toBeNull();
  });
});

describe('cancelHint', () => {
  it('restoreStuck 不出現「先續跑再取消」', () => {
    expect(cancelHint(row({ state: 'withdrawn', cancellable: false, restoreStuck: true }))).toBeNull();
    expect(cancelHint(row({ state: 'withdrawn', cancellable: false }))).toBe('noSnapshot');
  });

  it('快照不合法由原因行顯示；lockUncertain 佔了原因行時留在停用說明', () => {
    const base = { cancellable: false, hasValidSnapshot: false, cancelBlockedReason: 'restore_snapshot_invalid' };
    expect(cancelHint(manualExec(base))).toBeNull();
    expect(cancelHint(manualExec({ ...base, lockUncertain: true }))).toBe('snapshotInvalid');
  });
});
