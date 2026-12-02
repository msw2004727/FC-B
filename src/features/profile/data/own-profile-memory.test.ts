import { beforeEach, describe, expect, it } from 'vitest';

import { emit } from '@/core/events';
import type { UserProfile } from './profile-model';
import { claimOwn, clearOwnProfileMemory, peekOwn, rememberOwn } from './own-profile-memory';

const p = (name: string): UserProfile => ({ name } as unknown as UserProfile);

describe('own-profile-memory 擁有者規則（Flash 外審 P1）', () => {
  beforeEach(() => clearOwnProfileMemory());

  it('沒有擁有者時不寫入，任何 uid 都不能靠寫入取得擁有者', () => {
    rememberOwn('U1', 'profile', p('甲'));
    expect(peekOwn('U1', 'profile')).toBeUndefined();
  });

  it('擁有者是 U2 時，U1 晚到的寫入被丟棄，不清 U2、不改擁有者', () => {
    claimOwn('U2');
    rememberOwn('U2', 'profile', p('乙'));
    rememberOwn('U1', 'profile', p('甲'));
    expect(peekOwn('U2', 'profile')?.value).toEqual(p('乙'));
    expect(peekOwn('U1', 'profile')).toBeUndefined();
  });

  it('auth:changed 換人：清空並改擁有者；之後舊 uid 寫入被丟棄', () => {
    claimOwn('U1');
    rememberOwn('U1', 'profile', p('甲'));
    emit('auth:changed', { uid: 'U2' });
    expect(peekOwn('U1', 'profile')).toBeUndefined();
    rememberOwn('U1', 'profile', p('甲'));
    rememberOwn('U2', 'profile', p('乙'));
    expect(peekOwn('U2', 'profile')?.value).toEqual(p('乙'));
  });

  it('登出（auth:changed null）後，舊請求晚到不能取得擁有者', () => {
    claimOwn('U1');
    emit('auth:changed', { uid: null });
    rememberOwn('U1', 'summary', { uid: 'U1' } as never);
    claimOwn('U1');
    expect(peekOwn('U1', 'summary')).toBeUndefined();
  });

  it('同一人 claim／auth:changed 不清', () => {
    claimOwn('U1');
    rememberOwn('U1', 'profile', p('甲'));
    claimOwn('U1');
    emit('auth:changed', { uid: 'U1' });
    expect(peekOwn('U1', 'profile')?.value).toEqual(p('甲'));
  });
});
