// 純函式測試：倒數、到期格式、俱樂部名稱、身分、分享文字、暫存、深連結擷取、錯誤碼。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CallableError } from '@/data/callables';
import type { TeamDoc } from './types';
import type { SubgroupT } from '../subgroups-i18n';
import zh from '../locales-lazy/zh-TW.json';
import {
  PERMANENT_EXPIRES_MS,
  SGI_PENDING_KEY,
  SGI_PENDING_TTL_MS,
  buildInviteShareText,
  capturePendingSgiFromLocation,
  clearPendingSgi,
  clubLabelOf,
  formatExpiryText,
  formatRemaining,
  inviteErrorKey,
  inviterRoleLabel,
  readPendingSgi,
  writePendingSgi,
} from './subgroup-invites';

const SGI_OK = `${'A'.repeat(20)}.${'B'.repeat(22)}`;
const SGI_OK2 = `${'C'.repeat(20)}.${'D'.repeat(22)}`;

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out[key] = String(v);
  }
  return out;
}

const DICT = flatten(zh as Record<string, unknown>);
const st: SubgroupT = (key, params) => {
  const raw = DICT[key] ?? key;
  if (!params) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name) => (params[name] != null ? String(params[name]) : m));
};

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('formatRemaining', () => {
  it('永久 → forever', () => {
    expect(formatRemaining(st, PERMANENT_EXPIRES_MS, 0)).toBe('永久');
  });

  it('已過期 → expired', () => {
    expect(formatRemaining(st, 1000, 2000)).toBe('已過期');
    expect(formatRemaining(st, 1000, 1000)).toBe('已過期');
  });

  it('≥1 天只顯示天數（窄螢幕不截斷）', () => {
    const diff = 6 * 86400_000 + 21 * 3600_000 + 45 * 60_000;
    expect(formatRemaining(st, diff, 0)).toBe('剩 6 天');
    expect(formatRemaining(st, 86400_000, 0)).toBe('剩 1 天');
  });

  it('不足 1 天顯示小時、不足 1 小時顯示分鐘', () => {
    expect(formatRemaining(st, 3 * 3600_000 + 59 * 60_000, 0)).toBe('剩 3 小時');
    expect(formatRemaining(st, 23 * 3600_000 + 59 * 60_000, 0)).toBe('剩 23 小時');
    expect(formatRemaining(st, 59 * 60_000, 0)).toBe('剩 59 分鐘');
    expect(formatRemaining(st, 59 * 60_000 + 59_000, 0)).toBe('剩 59 分鐘');
  });

  it('不足 1 分鐘仍顯示 1 分鐘', () => {
    expect(formatRemaining(st, 30_000, 0)).toBe('剩 1 分鐘');
  });
});

describe('formatExpiryText', () => {
  it('固定 UTC+8', () => {
    expect(formatExpiryText(Date.UTC(2026, 0, 15, 4, 30))).toBe('2026/01/15 12:30');
  });

  it('深夜跨日', () => {
    expect(formatExpiryText(Date.UTC(2026, 0, 15, 20, 0))).toBe('2026/01/16 04:00');
  });
});

describe('clubLabelOf', () => {
  it('未結尾補俱樂部', () => {
    expect(clubLabelOf('雷霆')).toBe('雷霆俱樂部');
  });

  it('已結尾不重複補', () => {
    expect(clubLabelOf('雷霆俱樂部')).toBe('雷霆俱樂部');
  });

  it('尾端全形空白先移除', () => {
    expect(clubLabelOf('雷霆俱樂部\u3000')).toBe('雷霆俱樂部');
    expect(clubLabelOf('雷霆\u3000\u3000')).toBe('雷霆俱樂部');
  });

  it('一般尾端空白先移除', () => {
    expect(clubLabelOf('雷霆  ')).toBe('雷霆俱樂部');
  });
});

describe('inviterRoleLabel', () => {
  it('現任 captainUid 標主席，舊 leaderUid 標經理（職稱改名：兩者分開）', () => {
    const t: TeamDoc = { captainUid: 'c', creatorUid: 'c', ownerUid: 'c', leaderUid: 'li' };
    expect(inviterRoleLabel(t, 'c')).toBe('主席');
    expect(inviterRoleLabel(t, 'li')).toBe('經理');
  });

  it('建立者／擁有者 ≠ 現任主席時，建立者與擁有者不標主席（主席唯一）', () => {
    const t: TeamDoc = { captainUid: 'c', creatorUid: 'cr', ownerUid: 'o', leaderUids: ['o'] };
    expect(inviterRoleLabel(t, 'c')).toBe('主席');
    expect(inviterRoleLabel(t, 'cr')).toBe('');
    expect(inviterRoleLabel(t, 'o')).toBe('經理');
  });

  it('captainUid 為空時才退回建立者／擁有者標主席', () => {
    expect(inviterRoleLabel({ creatorUid: 'cr' }, 'cr')).toBe('主席');
    expect(inviterRoleLabel({ captainUid: '', ownerUid: 'o' }, 'o')).toBe('主席');
  });

  it('leaderUids 陣列命中 → 經理', () => {
    const t: TeamDoc = { leaderUids: ['l1', 'l2'] };
    expect(inviterRoleLabel(t, 'l2')).toBe('經理');
  });

  it('同時是主席與經理 → 主席優先；經理不會被標成主席', () => {
    const t: TeamDoc = { captainUid: 'both', leaderUids: ['both', 'l1'] };
    expect(inviterRoleLabel(t, 'both')).toBe('主席');
    expect(inviterRoleLabel(t, 'l1')).toBe('經理');
  });

  it('教練優先序較低', () => {
    const t: TeamDoc = { captainUid: 'both', coachUids: ['co1', 'both'] };
    expect(inviterRoleLabel(t, 'both')).toBe('主席');
    expect(inviterRoleLabel(t, 'co1')).toBe('教練');
  });

  it('經理兼教練 → 經理', () => {
    const t: TeamDoc = { leaderUids: ['lc'], coachUids: ['lc'] };
    expect(inviterRoleLabel(t, 'lc')).toBe('經理');
  });

  it('非名單回空字串', () => {
    const t: TeamDoc = { captainUid: 'a', leaderUids: ['b'], coachUids: ['c'] };
    expect(inviterRoleLabel(t, 'x')).toBe('');
    expect(inviterRoleLabel(t, '')).toBe('');
  });

  it('leaderUids / coachUids 非陣列時不拋', () => {
    const t = { leaderUids: 'oops', coachUids: 42 } as unknown as TeamDoc;
    expect(inviterRoleLabel(t, 'x')).toBe('');
  });
});

describe('buildInviteShareText', () => {
  it('有限期（帶人名）', () => {
    const text = buildInviteShareText({
      clubName: '雷霆',
      roleLabel: '經理',
      nickname: '王小明',
      sgName: 'A 隊',
      expiresAtMs: Date.UTC(2026, 0, 15, 4, 30),
      url: 'https://x/y',
    });
    expect(text).toBe('雷霆俱樂部｜經理王小明 邀請您加入「A 隊」小組，點連結確認加入（2026/01/15 12:30前有效）\nhttps://x/y');
  });

  it('永久（帶人名）', () => {
    const text = buildInviteShareText({
      clubName: '雷霆俱樂部',
      roleLabel: '教練',
      nickname: '陳教練',
      sgName: 'B 隊',
      expiresAtMs: PERMANENT_EXPIRES_MS,
      url: 'https://z',
    });
    expect(text).toBe('雷霆俱樂部｜教練陳教練 邀請您加入「B 隊」小組，點連結確認加入（永久有效）\nhttps://z');
  });

  it('nickname 空白 → 不帶人名版本二', () => {
    const text = buildInviteShareText({
      clubName: '雷霆',
      roleLabel: '經理',
      nickname: '   ',
      sgName: 'A 隊',
      expiresAtMs: Date.UTC(2026, 0, 15, 4, 30),
      url: 'https://x/y',
    });
    expect(text).toBe('雷霆俱樂部｜邀請您加入「A 隊」小組，點連結確認加入（2026/01/15 12:30前有效）\nhttps://x/y');
  });
});

describe('pending sgi', () => {
  it('寫入後可讀', () => {
    writePendingSgi('T', SGI_OK);
    expect(readPendingSgi('T')).toBe(SGI_OK);
  });

  it('teamId 不符 → null 並清除', () => {
    writePendingSgi('T', SGI_OK);
    expect(readPendingSgi('OTHER')).toBeNull();
    expect(window.sessionStorage.getItem(SGI_PENDING_KEY)).toBeNull();
  });

  it('超過 TTL → null 並清除', () => {
    const now = Date.now();
    writePendingSgi('T', SGI_OK, now);
    expect(readPendingSgi('T', now + SGI_PENDING_TTL_MS + 1)).toBeNull();
    expect(window.sessionStorage.getItem(SGI_PENDING_KEY)).toBeNull();
  });

  it('JSON 壞掉 → null 並清除', () => {
    window.sessionStorage.setItem(SGI_PENDING_KEY, 'not-json');
    expect(readPendingSgi('T')).toBeNull();
    expect(window.sessionStorage.getItem(SGI_PENDING_KEY)).toBeNull();
  });

  it('sessionStorage.getItem 丟錯 → 回 null', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      expect(readPendingSgi('T')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('sessionStorage.setItem 丟錯 → writePendingSgi 不拋', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      expect(() => writePendingSgi('T', SGI_OK)).not.toThrow();
    } finally {
      spy.mockRestore();
    }
  });

  it('clearPendingSgi 清空', () => {
    writePendingSgi('T', SGI_OK);
    clearPendingSgi();
    expect(window.sessionStorage.getItem(SGI_PENDING_KEY)).toBeNull();
  });
});

describe('capturePendingSgiFromLocation', () => {
  it('合格 sgi → 暫存並移除 sgi（保留其他 query 與 hash）', () => {
    window.history.replaceState(null, '', `/teams/T?sgi=${SGI_OK}&foo=bar#section`);
    expect(capturePendingSgiFromLocation('T')).toBe(true);
    expect(window.location.pathname).toBe('/teams/T');
    expect(window.location.search).toBe('?foo=bar');
    expect(window.location.hash).toBe('#section');
    expect(readPendingSgi('T')).toBe(SGI_OK);
  });

  it('只有 sgi → 網址乾淨但保留 hash', () => {
    window.history.replaceState(null, '', `/teams/T?sgi=${SGI_OK}#frag`);
    expect(capturePendingSgiFromLocation('T')).toBe(true);
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('#frag');
  });

  it('不合格 sgi → 不暫存但仍清掉', () => {
    window.history.replaceState(null, '', '/teams/T?sgi=short&x=1');
    expect(capturePendingSgiFromLocation('T')).toBe(false);
    expect(window.location.search).toBe('?x=1');
    expect(readPendingSgi('T')).toBeNull();
  });

  it('重複 sgi → 不暫存但仍清掉', () => {
    window.history.replaceState(null, '', `/teams/T?sgi=${SGI_OK}&sgi=${SGI_OK2}`);
    expect(capturePendingSgiFromLocation('T')).toBe(false);
    expect(window.location.search).toBe('');
    expect(readPendingSgi('T')).toBeNull();
  });

  it('沒有 sgi 參數 → 不動網址', () => {
    window.history.replaceState(null, '', '/teams/T?foo=bar');
    expect(capturePendingSgiFromLocation('T')).toBe(false);
    expect(window.location.search).toBe('?foo=bar');
  });
});

describe('inviteErrorKey', () => {
  it('對應伺服器錯誤碼', () => {
    expect(inviteErrorKey(new CallableError('', 'INVITE_LIMIT'))).toBe('subgroups.invite.limit');
    expect(inviteErrorKey(new CallableError('', 'CREATE_DAILY_LIMIT'))).toBe('subgroups.invite.dailyLimit');
    expect(inviteErrorKey(new CallableError('', 'SUBGROUP_FULL'))).toBe('subgroups.invite.full');
    expect(inviteErrorKey(new CallableError('', 'INVITE_REVOKED'))).toBe('subgroups.invite.revoked');
    expect(inviteErrorKey(new CallableError('', 'INVITE_INVALID'))).toBe('subgroups.invite.revoked');
    expect(inviteErrorKey(new CallableError('', 'INVITE_EXPIRED'))).toBe('subgroups.invite.expiredBody');
    expect(inviteErrorKey(new CallableError('', 'SUBGROUP_DELETED'))).toBe('subgroups.invite.deleted');
    expect(inviteErrorKey(new CallableError('', 'NOT_MEMBER'))).toBe('subgroups.invite.notMember');
  });

  it('一般物件也可解析', () => {
    expect(inviteErrorKey({ message: 'INVITE_LIMIT' })).toBe('subgroups.invite.limit');
  });

  it('未知錯誤走通用 key', () => {
    expect(inviteErrorKey(new Error('other'))).toBe('subgroups.invite.error');
    expect(inviteErrorKey(null)).toBe('subgroups.invite.error');
    expect(inviteErrorKey(undefined)).toBe('subgroups.invite.error');
  });
});
