import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  forgetInviteCode,
  inviteCodeMatchesHash,
  pruneInviteCodes,
  recallInviteCode,
  rememberInviteCode,
  savedInviteCodes,
} from './invite-code-store';

const CODE = 'AbCdEfGhIjKlMnOpQrStUv';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('邀請代碼本機記憶（12-08）', () => {
  it('記住、讀回、刪除；形狀不對不寫', () => {
    rememberInviteCode('cup', 'iv_1', CODE, 2000);
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_1')).toBe(JSON.stringify({ c: CODE, e: 2000 }));
    expect(recallInviteCode('cup', 'iv_1', 1000)).toBe(CODE);
    forgetInviteCode('cup', 'iv_1');
    expect(recallInviteCode('cup', 'iv_1', 1000)).toBeNull();
    rememberInviteCode('cup', 'iv_2', 'short', 2000);
    rememberInviteCode('', 'iv_3', CODE, 2000);
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('到期（含剛好到期）或壞資料：讀取時當沒有並刪掉；沒有到期值當不過期', () => {
    rememberInviteCode('cup', 'iv_1', CODE, 1000);
    expect(recallInviteCode('cup', 'iv_1', 1000)).toBeNull();
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_1')).toBeNull();
    localStorage.setItem('fcb:cpInvite:cup:iv_2', JSON.stringify({ c: 'x' }));
    expect(recallInviteCode('cup', 'iv_2', 0)).toBeNull();
    expect(localStorage.getItem('fcb:cpInvite:cup:iv_2')).toBeNull();
    rememberInviteCode('cup', 'iv_3', CODE, null);
    expect(recallInviteCode('cup', 'iv_3', 9e15)).toBe(CODE);
  });

  it('清理：本場不在 open 清單的刪；別場只刪過期與壞的；非本功能的鍵不碰', () => {
    rememberInviteCode('cup', 'iv_open', CODE, 5000);
    rememberInviteCode('cup', 'iv_gone', CODE, 5000);
    rememberInviteCode('cupX', 'iv_a', CODE, 5000);
    rememberInviteCode('other', 'iv_old', CODE, 100);
    localStorage.setItem('fcb:cpInvite:other:iv_bad', 'nope');
    localStorage.setItem('fcb:theme', 'dark');
    pruneInviteCodes('cup', new Set(['iv_open']), 1000);
    expect(Object.keys(localStorage).sort()).toEqual(['fcb:cpInvite:cup:iv_open', 'fcb:cpInvite:cupX:iv_a', 'fcb:theme']);
  });

  it('雜湊比對：相符 true、不符 false、沒有或格式錯 null', async () => {
    expect(await inviteCodeMatchesHash(CODE, sha(CODE))).toBe(true);
    expect(await inviteCodeMatchesHash(CODE, sha('other'))).toBe(false);
    expect(await inviteCodeMatchesHash(CODE, null)).toBeNull();
    expect(await inviteCodeMatchesHash(CODE, 'ABC')).toBeNull();
  });

  it('savedInviteCodes：只回 open 且雜湊不衝突的；不符的刪掉', async () => {
    rememberInviteCode('cup', 'iv_a', CODE, 5000);
    rememberInviteCode('cup', 'iv_b', CODE, 5000);
    rememberInviteCode('cup', 'iv_c', CODE, 5000);
    const out = await savedInviteCodes('cup', [
      { id: 'iv_a', status: 'open', codeHash: sha(CODE) },
      { id: 'iv_b', status: 'open', codeHash: sha('rotated elsewhere') },
      { id: 'iv_c', status: 'used', codeHash: null },
      { id: 'iv_d', status: 'open' },
    ], 1000);
    expect([...out.entries()]).toEqual([['iv_a', CODE]]);
    expect(Object.keys(localStorage)).toEqual(['fcb:cpInvite:cup:iv_a']);
  });

  it('localStorage 丟錯：一律安靜當沒有', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(() => rememberInviteCode('cup', 'iv_1', CODE, 5000)).not.toThrow();
    expect(recallInviteCode('cup', 'iv_1', 0)).toBeNull();
    expect(await savedInviteCodes('cup', [{ id: 'iv_1', status: 'open' }], 0)).toEqual(new Map());
  });
});
