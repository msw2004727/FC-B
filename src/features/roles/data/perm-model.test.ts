import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getUserPermissionGrantAllowedCodes } from '@/features/profile/data/permissions';
import {
  CATALOG, DAY_MS, EDITABLE_ROLES, GRANT_ITEMS, PACKS, PERM_ROWS, ROLES, applyDraft, baselineOn, canGrantTo, closeAll, codeFor, diffDraft, diffSets,
  expiryLabel, fillCodes, grantAll, isFixedFor, itemOf, itemsOf, openAll, orphans, rolesOn, tidyDraft, toggleCode, viewRoleDoc, type GrantView,
  grantOutcome, reviveSplit, roleOutcome,
} from './perm-model';

const none = new Set<string>();
const coach = (codes: string[], extra = {}) => viewRoleDoc('coach', { permissions: codes, ...extra });

describe('權限清單', () => {
  it('和後端清單逐字相同（改清單要兩邊一起改，再更新這個雜湊）', () => {
    const text = readFileSync(resolve(__dirname, 'permission-catalog.json'), 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe('a0ec0a065c34bed6108ce5247fb8bf887fcaa2eb54118c5d7ed844f0a16c8fd1');
  });
  it('可以個別授權的項目和前端判斷用的清單相同', () => {
    const catalog = CATALOG.filter(item => item.grantable).map(item => item.code).sort();
    expect(catalog).toEqual([...getUserPermissionGrantAllowedCodes()].sort());
  });
  it('常用組合只放可以個別授權的項目', () => {
    const allowed = new Set(GRANT_ITEMS.map(item => item.code));
    for (const pack of PACKS) for (const code of pack.codes) expect(allowed.has(code), code).toBe(true);
  });
  it('依權限的每一列都對得到層級代碼，一般用戶專用的只給一般用戶', () => {
    for (const row of PERM_ROWS) for (const { key } of ROLES) {
      const code = codeFor(row, key);
      if (row.only) expect(code === null).toBe(key !== 'user');
      if (code) expect(itemsOf(key).some(item => item.code === code)).toBe(true);
    }
  });
  it('可調整的層級不含總管', () => { expect(EDITABLE_ROLES).toEqual(['user', 'coach', 'captain', 'venue_owner', 'admin']); });
});

describe('草稿', () => {
  it('一鍵開啟不會打開高風險，並回報略過幾項；已開的高風險不動', () => {
    const items = itemsOf('admin');
    const risky = items.filter(item => item.risk);
    const { draft, skipped } = openAll(none, {}, items);
    expect(skipped).toBe(risky.length);
    expect(Object.keys(draft).some(code => itemOf(code)!.risk)).toBe(false);
    expect(openAll(new Set([risky[0]!.code]), {}, items).skipped).toBe(risky.length - 1);
  });
  it('一鍵關閉後再一鍵開啟，原本開著的高風險不會被悄悄打開', () => {
    const items = itemsOf('admin');
    const risky = items.find(item => item.risk)!;
    const closed = closeAll(new Set([risky.code]), {}, items);
    const next = openAll(new Set([risky.code]), closed, items);
    expect(applyDraft(new Set([risky.code]), next.draft).has(risky.code)).toBe(false);
  });
  it('打開功能會帶上入口，層級已經有入口就不帶', () => {
    expect(toggleCode(none, {}, 'admin.users.edit_profile')).toEqual({ 'admin.users.edit_profile': true, 'admin.users.entry': true });
    expect(toggleCode(none, {}, 'admin.users.edit_profile', new Set(['admin.users.entry']))).toEqual({ 'admin.users.edit_profile': true });
  });
  it('別人先改過時，草稿疊在最新內容上，不會蓋掉別人的變更', () => {
    const draft = toggleCode(new Set(['event.scan']), {}, 'activity.view_noshow');
    const latest = new Set(['admin.dashboard.entry']);
    const after = applyDraft(latest, draft);
    expect(after.has('event.scan')).toBe(false);
    expect(after.has('admin.dashboard.entry')).toBe(true);
    expect(diffDraft(latest, draft).on).toContain('activity.view_noshow');
  });
  it('改了又改回來不算變更', () => {
    const on = new Set(['activity.manage.entry', 'event.scan']);
    expect(diffDraft(on, toggleCode(on, toggleCode(on, {}, 'event.scan'), 'event.scan'))).toEqual({ on: [], off: [] });
  });
  it('撥過去又撥回來不留草稿：別人之後改同一項，不會被當成我想改回去', () => {
    const on = new Set(['activity.manage.entry', 'event.scan']);
    expect(toggleCode(on, toggleCode(on, {}, 'event.scan'), 'event.scan')).toEqual({});
    expect(toggleCode(none, toggleCode(none, {}, 'activity.view_noshow'), 'activity.view_noshow')['activity.view_noshow']).toBeUndefined();
    const closed = itemsOf('coach').filter(item => !on.has(item.code));
    expect(closeAll(on, {}, closed)).toEqual({});
    expect(tidyDraft(new Set(['a']), { a: true, b: true, c: false })).toEqual({ b: true });
  });
  it('入口關了但功能開著會被找出來', () => {
    expect(orphans(new Set(['admin.users.edit_profile']))).toEqual([{ entry: 'admin.users.entry', codes: ['admin.users.edit_profile'] }]);
  });
});

describe('層級文件', () => {
  it('新舊名稱視為同一項', () => {
    expect(rolesOn('coach', coach(['event.scan_qr']))).toEqual(rolesOn('coach', coach(['event.scan'])));
    expect(rolesOn('coach', coach(['event.scan_qr'])).has('event.scan')).toBe(true);
  });
  it('總管固定全部擁有，沒資料的層級是空的', () => {
    expect(rolesOn('super_admin', undefined).size).toBe(itemsOf('super_admin').length);
    expect(rolesOn('coach', undefined).size).toBe(0);
  });
  it('主辦賽事沒有設定就是開，停用清單壞掉當成關', () => {
    expect(rolesOn('coach', coach([])).has('competition.host')).toBe(true);
    expect(rolesOn('coach', coach([], { disabledCodes: ['competition.host'] })).has('competition.host')).toBe(false);
    expect(rolesOn('coach', coach([], { disabledCodes: 'x' })).has('competition.host')).toBe(false);
  });
  it('沒存過基本款回 null；補資料時優先用基本款，沒有才用內建預設', () => {
    expect(baselineOn('coach', coach([]))).toBeNull();
    const based = viewRoleDoc('coach', { defaultPermissions: ['event.scan'] });
    expect(based.codes).toBeNull();
    expect(fillCodes('coach', based)).toEqual(['event.scan']);
    expect(fillCodes('coach', viewRoleDoc('coach', null)).length).toBeGreaterThan(1);
  });
  it('教練的活動入口與建立活動關了仍可用', () => {
    expect(isFixedFor('activity.manage.entry', 'coach')).toBe(true);
    expect(isFixedFor('activity.manage.entry', 'user')).toBe(false);
  });
  it('數據儀表板看開關，管理員關了就不能用', () => {
    expect(isFixedFor('admin.dashboard.entry', 'admin')).toBe(false);
  });
  it('比較只列不同的', () => { expect(diffSets(new Set(['event.scan']), new Set(['event.scan']))).toEqual({ on: [], off: [] }); });
});

describe('個別授權', () => {
  it('期限標籤：剛到期還沒收回時標「已到期，收回中」', () => {
    const now = 1_800_000_000_000;
    expect(expiryLabel(undefined, now)).toBeNull();
    expect(expiryLabel(now, now)).toBe('已到期，收回中');
    expect(expiryLabel(now - 1, now)).toBe('已到期，收回中');
    expect(expiryLabel(now + 1, now)).toBe('剩 1 小時');
    expect(expiryLabel(now + DAY_MS, now)).toBe('剩 1 天');
    expect(expiryLabel(now + 6.5 * DAY_MS, now)).toBe('剩 7 天');
  });
  it('全部收回也包含沒有入口的舊項目', () => {
    const grant: GrantView = { uid: 'u', name: '', role: 'coach', deleting: false, codes: ['event.scan_qr', 'admin.seo.entry'], enabled: true, expiry: {} };
    expect(CATALOG.find(item => item.code === 'admin.seo.entry')!.status).not.toBe('live');
    expect(grantAll(grant)).toEqual(expect.arrayContaining(['event.scan', 'admin.seo.entry']));
  });
  it('總管、審查帳號、找不到的會員不能調整', () => {
    expect(['super_admin', 'reviewer', null].map(canGrantTo)).toEqual([false, false, false]);
    expect(canGrantTo('user')).toBe(true);
  });
});

describe('恢復時帶回哪些（規則和後端相同）', () => {
  const now = 1_800_000_000_000;
  const grant = (codes: string[], expiry: Record<string, number> = {}): GrantView =>
    ({ uid: 'u', name: '', role: 'coach', deleting: false, codes, enabled: false, expiry });
  it('已到期、沒入口或沒作用的不帶回', () => {
    expect(reviveSplit(grant(['event.scan', 'event.edit_all', 'admin.seo.entry'], { 'event.edit_all': now }), now))
      .toEqual({ back: ['event.scan'], lost: ['event.edit_all', 'admin.seo.entry'] });
  });
  it('未到期、不認得的與沒有期限的舊名稱照帶回', () => {
    expect(reviveSplit(grant(['event.scan', 'event.scan_qr', 'x.unknown'], { 'event.scan': now - 1, 'x.unknown': now + 1 }), now))
      .toEqual({ back: ['event.scan_qr', 'x.unknown'], lost: ['event.scan'] });
  });
});

describe('結果不明時的比對', () => {
  const before = viewRoleDoc('coach', { permissions: ['event.scan_qr', 'admin.seo.entry'], defaultPermissions: ['event.scan'] });
  const now = (permissions: string[], extra = {}) => ({ coach: viewRoleDoc('coach', { permissions, defaultPermissions: ['event.scan'], ...extra }) });
  const role = (patch: object) => [{ role: 'coach', before, ...patch }];
  it('層級：沒變、存到了、變成別的', () => {
    const change = role({ enable: ['event.create'], disable: ['event.scan'] });
    expect(roleOutcome(change, now(['event.scan_qr', 'admin.seo.entry']))).toBe('none');
    expect(roleOutcome(change, now(['admin.seo.entry', 'event.create']))).toBe('saved');
    expect(roleOutcome(change, now(['event.scan_qr', 'event.create']))).toBe('other');
    expect(roleOutcome(role({ disable: ['admin.seo.entry'] }), now(['event.scan_qr']))).toBe('saved');
    expect(roleOutcome(role({ disable: ['competition.host'] }), now(before.codes!, { disabledCodes: ['competition.host'] }))).toBe('saved');
  });
  it('層級：基本款', () => {
    expect(roleOutcome(role({ saveBaseline: true }), now(before.codes!, { defaultPermissions: ['event.scan'] }))).toBe('none');
    expect(roleOutcome(role({ saveBaseline: true }), now(['event.create'], { defaultPermissions: ['event.create'] }))).toBe('saved');
    expect(roleOutcome(role({ saveBaseline: true }), now(['event.create']))).toBe('other');
    expect(roleOutcome(role({ restoreBaseline: true }), now(before.codes!, { defaultPermissions: [] }))).toBe('saved');
  });
  const grant = (codes: string[], enabled = true, expiry: Record<string, number> = {}): GrantView =>
    ({ uid: 'u', name: '', role: 'coach', deleting: false, codes, enabled, expiry });
  it('個別授權：沒變、存到了、變成別的', () => {
    const input = { before: grant(['event.scan'], true, { 'event.scan': 5 }), enable: ['event.create'], disable: [], renew: ['event.scan'] };
    expect(grantOutcome(input, grant(['event.scan'], true, { 'event.scan': 5 }))).toBe('none');
    expect(grantOutcome(input, grant(['event.scan', 'event.create']))).toBe('saved');
    expect(grantOutcome(input, grant(['event.scan', 'event.create'], true, { 'event.scan': 5 }))).toBe('other');
    const pause = { before: grant(['event.scan']), enable: [], disable: [], setEnabled: false };
    expect(grantOutcome(pause, grant(['event.scan'], false))).toBe('saved');
  });
});
