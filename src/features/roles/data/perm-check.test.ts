import { describe, expect, it } from 'vitest';
import { CallableError } from '@/data/callables';
import { errorText, isUnsure, type LogEntry } from './perm-api';
import { WITHOUT_ENTRY, entryText, explain, oldDetail, planRestoreGrant, planRestoreRole, runChecks, type CheckInput } from './perm-check';
import { CATALOG, DAY_MS, EDITABLE_ROLES, viewRoleDoc, type GrantView, type RoleDocs } from './perm-model';

const NOW = Date.parse('2026-12-26T12:00:00+08:00');
const COACH = ['activity.manage.entry', 'event.create', 'event.scan'];
const docs = (patch: RoleDocs = {}): RoleDocs => ({
  ...Object.fromEntries(EDITABLE_ROLES.map(role => [role, viewRoleDoc(role, role === 'user' ? { capabilities: [] } : { permissions: COACH })])), ...patch,
});
const grant = (patch: Partial<GrantView> = {}): GrantView =>
  ({ uid: 'm1', name: '小明', role: 'coach', deleting: false, codes: [], enabled: true, expiry: {}, ...patch });
const check = (patch: Partial<CheckInput> = {}) => runChecks({
  docs: docs(), strangers: [], customRoles: 0, grants: [], grantsMore: false, log: [], now: NOW, version: '0.1',
  catalog: CATALOG.map(item => `${item.code}|${item.status}|${item.risk ? 1 : 0}`), ...patch,
});
const titles = (rows: { title: string }[]) => rows.map(row => row.title);
const roleEntry = (data: Record<string, unknown>): LogEntry => ({ id: 'h1', kind: 'role', target: 'coach', name: '', actorUid: 'a', at: NOW, reason: '', data });
const grantEntry = (data: Record<string, unknown>): LogEntry => ({ ...roleEntry(data), kind: 'grant', target: 'm1', name: '小明' });

describe('系統檢查', () => {
  it('正常時沒有要處理的', () => {
    const report = check();
    expect(report.bad).toEqual([]);
    expect(titles(report.ok)).toEqual(['畫面和後端的權限清單一致', '權限資料格式正確']);
  });
  it('清單不同、缺資料、停用清單壞掉都要處理', () => {
    const report = check({
      catalog: [],
      docs: docs({
        captain: viewRoleDoc('captain', null), venue_owner: viewRoleDoc('venue_owner', { permissions: COACH, disabledCodes: 'x' }),
        coach: viewRoleDoc('coach', { permissions: ['admin.users.edit_profile'] }),
      }),
    });
    expect(titles(report.bad)).toEqual(['畫面和後端的權限清單不同', '主席缺少權限資料', '場主的開關設定壞了']);
    expect(report.bad[2]!.detail).toEqual(['主辦賽事和搜尋會員都當成關閉', '把要用的重開就會修好']);
    expect(titles(report.ok)).toEqual([]);
  });
  it('入口沒開只是提醒，逐項寫哪裡還能用、哪些要先開入口', () => {
    const report = check({
      docs: docs({
        captain: viewRoleDoc('captain', { permissions: [...COACH, 'team.create', 'team.assign_coach', 'team.create_event', 'team.toggle_event_visibility'] }),
        admin: viewRoleDoc('admin', { permissions: [...COACH, 'admin.users.restrict', 'admin.notif.toggle', 'admin.repair.team_join_repair', 'admin.repair.no_show_adjust'] }),
      }),
      grants: [grant({ codes: ['team.create'] })],
    });
    expect(report.bad).toEqual([]);
    const detail = (title: string) => report.warn.find(row => row.title === title)?.detail;
    expect(detail('主席的俱樂部管理入口沒開')).toEqual([
      '選單看不到，但還能用：', '建立俱樂部活動：自己當幹部的俱樂部頁', '切換活動公開：活動頁', '指派教練：自己俱樂部的設定', '建立俱樂部：俱樂部頁',
    ]);
    expect(detail('管理員的用戶管理入口沒開')).toEqual(['要先開入口才能用：', '停權與解除']);
    expect(detail('管理員的推播設定入口沒開')).toEqual(['要先開入口才能用：', '修改推播開關']);
    expect(detail('管理員的用戶補正入口沒開')).toEqual(['開了入口也用不到：', '補正入隊紀錄：新站沒有這個畫面', '修改放鴿子次數：要開用戶管理入口']);
    expect(detail('小明的俱樂部管理入口沒開')).toEqual(['選單看不到，但還能用：', '建立俱樂部：俱樂部頁']);
  });
  it('選單其實看得到的，不提醒入口沒開', () => {
    const entry = (report: ReturnType<typeof check>) => titles(report.warn).filter(title => title.endsWith('入口沒開'));
    // 層級固定看得到活動管理。
    expect(entry(check({ docs: docs({ coach: viewRoleDoc('coach', { permissions: ['event.scan'] }) }), grants: [grant({ codes: ['event.edit_self'] })] }))).toEqual([]);
    // 一般用戶靠自己的權限看得到選單。
    const user = (capabilities: string[]) => entry(check({
      docs: docs({ user: viewRoleDoc('user', { capabilities }) }), grants: [grant({ role: 'user', codes: ['event.scan', 'team.create_event'] })],
    }));
    expect(user(['user.activity.own_manage_entry', 'user.activity.team_create'])).toEqual([]);
    expect(user([])).toEqual(['小明的活動管理入口沒開', '小明的俱樂部管理入口沒開']);
  });
  it('放鴿子次數在用戶管理解除臨取；活動黑名單個別授權用不到', () => {
    const report = check({
      docs: docs({ admin: viewRoleDoc('admin', { permissions: [...COACH, 'admin.users.entry', 'admin.repair.no_show_adjust', 'admin.repair.event_blocklist'] }) }),
      grants: [grant({ codes: ['admin.repair.event_blocklist'] })],
    });
    expect(report.warn.find(row => row.title === '管理員的用戶補正入口沒開')?.detail)
      .toEqual(['選單看不到，但還能用：', '修改放鴿子次數：用戶管理的解除臨取', '要先開入口才能用：', '活動黑名單']);
    expect(report.warn.find(row => row.title === '小明的用戶補正入口沒開')?.detail).toEqual(['開了入口也用不到：', '活動黑名單：要由層級開']);
  });
  it('每個有入口的權限都寫了去處', () => {
    expect(CATALOG.filter(item => item.entry && !(item.code in WITHOUT_ENTRY)).map(item => item.code)).toEqual([]);
  });
  it('舊名稱不提醒，看不懂的項目保留', () => {
    const base = check().warn.length;
    const report = check({ docs: docs({ coach: viewRoleDoc('coach', { permissions: [...COACH, 'event.scan_qr', 'x.unknown'] }) }) });
    expect(titles(report.warn)).toContain('教練有 1 個看不懂的項目');
    expect(report.warn).toHaveLength(base + 1);
  });
  it('審核入隊寫明已改看俱樂部職務，其他舊功能照舊', () => {
    expect(oldDetail(['team.review_join'])).toEqual(['審核入隊已改看俱樂部職務', '這個開關不再需要']);
    expect(oldDetail(['admin.seo.entry', 'admin.shop.entry'])).toEqual(['2 項舊功能，新站沒有畫面', '但權限還開著']);
    expect(oldDetail(['team.review_join', 'admin.seo.entry'])).toEqual(['審核入隊已改看俱樂部職務', '這個開關不再需要', '另外 1 項舊功能，新站沒有畫面', '但權限還開著']);
  });
  it('到期 2 小時內是正常收回中，超過就要處理', () => {
    const at = (hours: number) => check({ grants: [grant({ codes: ['event.edit_all'], expiry: { 'event.edit_all': NOW - hours * 3_600_000 } })] }).bad;
    expect(at(1.9)).toEqual([]);
    expect(titles(at(2.1))).toEqual(['小明的授權到期沒收回']);
  });
  it('低層級開著高風險、個別授權重複、舊功能還開著都會提醒', () => {
    const report = check({
      docs: docs({ coach: viewRoleDoc('coach', { permissions: [...COACH, 'event.edit_all'] }), admin: viewRoleDoc('admin', { permissions: [...COACH, 'event.edit_all', 'admin.seo.entry'] }) }),
      grants: [grant({ codes: ['event.scan'] })],
    });
    expect(titles(report.warn)).toEqual(expect.arrayContaining(['教練開著高風險', '個別授權重複了']));
    expect(titles(report.warn)).not.toContain('管理員開著高風險');
    expect(report.old).toEqual([{ target: 'role', id: 'admin', name: '管理員', codes: ['admin.seo.entry'] }]);
  });
  it('管理員的舊功能關掉後仍可用要說明；總管或刪除中的會員不給關閉按鈕', () => {
    const codes = ['admin.seo.entry'];
    const report = check({ docs: docs({ admin: viewRoleDoc('admin', { permissions: COACH }) }), grants: [
      grant({ codes, role: 'super_admin' }), grant({ uid: 'm2', codes, deleting: true }), grant({ uid: 'm3', codes })] });
    expect(report.warn.find(row => row.title === '管理員關了仍可用')?.detail).toContain('SEO 儀表板');
    expect(report.old.map(row => row.id)).toEqual(['m3']);
  });
  it('和最後一筆紀錄不同時提醒被其他地方改過', () => {
    const same = viewRoleDoc('coach', { permissions: COACH });
    expect(titles(check({ log: [roleEntry({ after: same })] }).warn)).not.toContain('教練被其他地方改過');
    expect(titles(check({ log: [roleEntry({ after: { ...same, codes: [] } })] }).warn)).toContain('教練被其他地方改過');
  });
});

describe('查權限', () => {
  const names = (groups: { rows: { name: string; why: string }[] }[]) => Object.fromEntries(groups.flatMap(g => g.rows).map(row => [row.name, row.why]));
  it('寫出是層級、個別授權（含期限）還是固定可用', () => {
    const report = explain('coach', docs({ coach: viewRoleDoc('coach', { permissions: ['event.scan'] }) }),
      grant({ codes: ['admin.dashboard.entry'], expiry: { 'admin.dashboard.entry': NOW + 3 * DAY_MS } }), { clubs: [{ name: 'A 隊', duty: '經理' }], events: ['夜踢'], more: false }, NOW);
    const can = names(report.can);
    expect(can['掃碼簽到']).toBe('層級：教練');
    expect(can['數據儀表板']).toBe('個別授權，剩 3 天');
    expect(can['建立活動']).toBe('層級固定可用，按鈕已藏起');
    expect(can['「A 隊」']).toContain('俱樂部經理');
    expect(can['「夜踢」現場簽到']).toBe('活動委託人');
    expect(names(report.cannot)['編輯所有活動']).toContain('沒有個別授權');
  });
  it('授權暫停時不能做，並說明原因', () => {
    const report = explain('coach', docs(), grant({ codes: ['admin.dashboard.entry'], enabled: false }), null, NOW);
    expect(names(report.cannot)['數據儀表板']).toBe('個別授權已暫停');
  });
  it('缺權限資料：教練以上不套用畫面預設，一般用戶用內建預設', () => {
    const coach = explain('coach', docs({ coach: viewRoleDoc('coach', null) }), null, null, NOW);
    expect(names(coach.cannot)['看放鴿子次數']).toBe('教練缺少權限資料');
    expect(names(coach.can)['掃碼簽到']).toBe('層級固定可用，按鈕已藏起');
    expect(Object.values(names(coach.can)).some(why => why.includes('個別授權'))).toBe(false);
    const user = explain('user', docs({ user: viewRoleDoc('user', null) }), null, null, NOW);
    expect(Object.values(names(user.can))).toContain('缺少權限資料，用程式內建的預設');
  });
  it('一般用戶的搜尋所有會員不寫只限自己的；關閉時列在不可以', () => {
    const rows = (disabledCodes: string[], side: 'can' | 'cannot') => explain('user', docs({
      user: viewRoleDoc('user', { capabilities: [], disabledCodes }),
    }), null, null, NOW)[side].flatMap(group => group.rows).filter(row => row.name === '搜尋所有會員');
    expect(rows([], 'can')).toEqual([{ name: '搜尋所有會員', why: '一般用戶' }]);
    expect(rows([], 'cannot')).toEqual([]);
    expect(rows(['user.member.search_all'], 'can')).toEqual([]);
    expect(rows(['user.member.search_all'], 'cannot')).toEqual([{ name: '搜尋所有會員', why: '一般用戶沒開' }]);
  });
  it('總管全部可以', () => { expect(explain('super_admin', docs(), null, null, NOW).cannot).toEqual([]); });
});

describe('還原', () => {
  it('層級回到那次之前，基本款有改才一起還原，舊功能不重開', () => {
    const current = viewRoleDoc('coach', { permissions: ['event.scan'], defaultPermissions: ['event.scan'] });
    const before = viewRoleDoc('coach', { permissions: ['event.scan', 'event.create', 'admin.seo.entry'], defaultPermissions: [] });
    expect(planRestoreRole(roleEntry({ before, baselineChanged: true }), current)).toEqual({
      diff: { on: ['event.create'], off: [] }, baseline: true, notes: ['1 項舊功能不能重開', '基本款也會一起還原'],
    });
    expect(planRestoreRole(roleEntry({ before }), current)!.baseline).toBe(false);
  });
  it('補上資料那一筆不能還原', () => {
    expect(planRestoreRole(roleEntry({ before: viewRoleDoc('coach', null) }), viewRoleDoc('coach', { permissions: [] }))).toBeNull();
  });
  it('個別授權：已到期的不帶回，沒到期的照原期限；舊頁面沒期限只能收回；到期收回不能還原', () => {
    const base = { previousPermissions: ['event.scan', 'event.edit_all'], permissions: [], previousEnabled: true, enabled: true };
    const plan = planRestoreGrant(grantEntry({ ...base, previousExpiry: { 'event.scan': NOW - 1, 'event.edit_all': NOW + DAY_MS } }), grant(), NOW)!;
    expect(plan.diff.on).toEqual(['event.edit_all']);
    expect(plan.notes).toEqual(['1 項已經到期，不會帶回', '沒到期的照原本期限']);
    expect(planRestoreGrant(grantEntry(base), grant(), NOW)!.diff.on).toEqual([]);
    expect(planRestoreGrant(grantEntry({ ...base, action: 'expire' }), grant(), NOW)).toBeNull();
  });
  it('個別授權的期限後來改過：說明不會還原', () => {
    const entry = grantEntry({ previousPermissions: ['event.scan'], permissions: ['event.scan', 'event.edit_all'], previousExpiry: { 'event.scan': NOW + DAY_MS }, previousEnabled: true, enabled: true });
    expect(planRestoreGrant(entry, grant({ codes: ['event.scan'] }), NOW)!.notes).toEqual(['1 項的期限不會還原，維持現在的']);
  });
  it('紀錄摘要', () => {
    expect(entryText(roleEntry({ before: { codes: [] }, enabled: ['event.scan'], disabled: [], baselineChanged: true }))).toBe('開啟 掃碼簽到、更新基本款');
    expect(entryText(grantEntry({ action: 'expire', previousPermissions: ['event.scan'], permissions: [] }))).toBe('到期收回 掃碼簽到');
    expect(entryText(grantEntry({ previousPermissions: ['event.scan'], permissions: ['event.scan'] }))).toBe('調整期限');
  });
});

describe('暫停與申請刪除中', () => {
  it('紀錄摘要用暫停與恢復', () => {
    const entry = (enabled: boolean) => grantEntry({ previousPermissions: ['event.scan'], permissions: ['event.scan'], previousEnabled: !enabled, enabled });
    expect(entryText(entry(false))).toBe('暫停授權');
    expect(entryText(entry(true))).toBe('恢復授權');
  });
  it('可關閉的會員，舊功能照樣列出可關', () => {
    const report = check({ grants: [grant({ codes: ['admin.seo.entry'], deleting: true, canClose: true })] });
    expect(report.old.map(row => row.id)).toEqual(['m1']);
  });
  it('只能收回的錯誤有自己的說明', () => {
    expect(errorText(new CallableError('functions/failed-precondition', 'TARGET_CLOSE_ONLY'))).toBe('申請刪除帳號中，只能收回');
  });
});

describe('結果不明的錯誤', () => {
  it('伺服器明確拒絕之外都算不明', () => {
    for (const code of ['invalid-argument', 'failed-precondition', 'permission-denied', 'unauthenticated', 'not-found', 'resource-exhausted']) {
      expect(isUnsure(new CallableError(`functions/${code}`, 'x')), code).toBe(false);
    }
    for (const code of ['internal', 'unavailable', 'deadline-exceeded', 'unknown']) {
      expect(isUnsure(new CallableError(`functions/${code}`, 'x')), code).toBe(true);
    }
    expect(isUnsure(new Error('network'))).toBe(true);
  });
});
