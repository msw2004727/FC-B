// @vitest-environment node
/**
 * 「活動公開」開關：前端 canSaveEventPublic 與未修改的 Firestore Rules 逐格對照（顧問 2026-12-28 裁定）。
 * 每一格都真的在模擬器把 isPublic 改一次，除 OVER_BUDGET 逐格列出的已知例外，前端判斷與 Rules 結果必須相同。
 * 執行：npm run test:rules（未設 RUN_FIRESTORE_RULES_TESTS 時整組 skip）；下半部的指名情況在一般 unit 也會跑。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { canSaveEventPublic } from './event-public-access';
import type { OperateContext } from './operate-permissions';

vi.mock('@/data/firebase', () => ({ getFirebase: () => { throw new Error('Only emulator contexts are allowed'); } }));
interface RulesContext { firestore(): Firestore }
interface RulesEnvironment {
  authenticatedContext(uid: string, claims: Record<string, unknown>): RulesContext;
  withSecurityRulesDisabled(run: (context: RulesContext) => Promise<void>): Promise<void>;
  clearFirestore(): Promise<void>;
  cleanup(): Promise<void>;
}
interface RulesTesting {
  initializeTestEnvironment(config: {
    projectId: string; firestore: { host: string; port: number; rules: string };
  }): Promise<RulesEnvironment>;
}

const UID = 'me';
const ADDONS = 'user.activity.addons_use';
const ROLES = ['user', 'coach', 'captain', 'venue_owner', 'custom_1', 'admin', 'super_admin'] as const;
const CODES = ['activity.manage.entry', 'team.toggle_event_visibility', 'team.create_event', 'event.edit_self', 'event.edit_all'] as const;
const RELATIONS = {
  主辦: { creatorUid: UID, delegateUids: [] },
  委託人: { creatorUid: 'boss', delegateUids: [UID] },
  其他人: { creatorUid: 'boss', delegateUids: [] },
} as const;
const EVENTS: Record<string, Record<string, unknown>> = {
  俱樂部限定: { teamOnly: true },
  俱樂部限定且私密: { teamOnly: true, privateEvent: true },
  課程連結: { teamOnly: true, courseLinked: true, courseLinkId: 'c1' },
  只有課程連結代號: { teamOnly: true, courseLinkId: 'c1' },
  非俱樂部限定: { teamOnly: false },
};
/** 權限來源：null＝文件不存在；[]＝文件存在但全關。 */
interface Perms { role: string[] | null; grant: string[] | null; grantEnabled?: boolean; caps: string[] | null }

function eventDoc(kind: string, relation: keyof typeof RELATIONS): Record<string, unknown> {
  return {
    id: 'ev', type: 'play', status: 'open', title: '活動', creator: '主辦', delegates: [], location: '球場',
    date: '2026/12/30 09:00~11:00', sportTag: 'football', max: 20, current: 0, waitlist: 0, privateEvent: false,
    creatorTeamId: 't1', creatorTeamIds: ['t1'], isPublic: false, ...EVENTS[kind], ...RELATIONS[relation],
  };
}
function contextOf(role: string, p: Perms): OperateContext {
  return {
    uid: UID, role, rolePermissions: role === 'user' ? null : p.role, customRoles: [],
    userGrants: p.grant ? { uid: UID, enabled: p.grantEnabled ?? true, permissions: p.grant } : null,
    capabilities: role === 'user' ? p.caps ?? [] : [],
  };
}

/**
 * 已知例外：權限條件允許，但 Rules 在模擬器超過單次 1000 個運算式而拒絕（顧問 2026-12-28 裁定：前端照條件顯示，Rules 另案）。
 * 逐格列出：角色｜權限組合｜活動｜身分。每格都要真的是超過運算上限；多一格或少一格都算失敗。
 */
const OVER_BUDGET = [
  'user｜個別授權 event.edit_self｜非俱樂部限定｜主辦',
  'user｜個別授權 event.edit_all｜俱樂部限定｜主辦',
  'user｜個別授權 event.edit_all｜俱樂部限定｜委託人',
  'user｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'user｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'coach｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'coach｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'coach｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'captain｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'captain｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'captain｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'venue_owner｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'venue_owner｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'venue_owner｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'admin｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'admin｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'admin｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'custom_1｜角色 event.edit_self｜非俱樂部限定｜主辦',
  'custom_1｜個別授權 event.edit_self｜非俱樂部限定｜主辦',
  'custom_1｜角色 event.edit_all｜俱樂部限定｜主辦',
  'custom_1｜角色 event.edit_all｜俱樂部限定｜委託人',
  'custom_1｜角色 event.edit_all｜俱樂部限定且私密｜主辦',
  'custom_1｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'custom_1｜個別授權 event.edit_all｜俱樂部限定｜主辦',
  'custom_1｜個別授權 event.edit_all｜俱樂部限定｜委託人',
  'custom_1｜個別授權 event.edit_all｜俱樂部限定且私密｜主辦',
  'custom_1｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'custom_1｜個別授權 event.edit_all｜非俱樂部限定｜主辦',
  'custom_1｜個別授權 event.edit_all｜非俱樂部限定｜委託人',
  'super_admin｜全關｜俱樂部限定且私密｜委託人',
  'super_admin｜文件都不存在｜俱樂部限定且私密｜委託人',
  'super_admin｜前台加值能力｜俱樂部限定且私密｜委託人',
  'super_admin｜停用的個別授權 activity.manage.entry｜俱樂部限定且私密｜委託人',
  'super_admin｜停用的個別授權 team.toggle_event_visibility｜俱樂部限定且私密｜委託人',
  'super_admin｜角色 team.create_event｜俱樂部限定且私密｜委託人',
  'super_admin｜個別授權 team.create_event｜俱樂部限定且私密｜委託人',
  'super_admin｜停用的個別授權 team.create_event｜俱樂部限定且私密｜委託人',
  'super_admin｜角色 event.edit_self｜俱樂部限定且私密｜委託人',
  'super_admin｜個別授權 event.edit_self｜俱樂部限定且私密｜委託人',
  'super_admin｜停用的個別授權 event.edit_self｜俱樂部限定且私密｜委託人',
  'super_admin｜角色 event.edit_all｜俱樂部限定且私密｜委託人',
  'super_admin｜個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
  'super_admin｜停用的個別授權 event.edit_all｜俱樂部限定且私密｜委託人',
];

const enabled = process.env.RUN_FIRESTORE_RULES_TESTS === '1';
// emulators:exec 會自動設 FIRESTORE_EMULATOR_HOST：模擬器開著卻沒啟用對照＝整組被默默略過，要算失敗。
it('模擬器開著時，對照一定要真的執行', () => {
  expect(!!process.env.FIRESTORE_EMULATOR_HOST && !enabled).toBe(false);
});
describe.skipIf(!enabled)('活動公開：前端判斷 × 未修改的 Rules', () => {
  let env: RulesEnvironment;
  let sdk: typeof import('firebase/firestore');
  let cellsRun = 0;
  beforeAll(async () => {
    const address = process.env.FIRESTORE_EMULATOR_HOST || '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(address)) throw new Error('FIRESTORE_EMULATOR_HOST must explicitly target localhost');
    const [host, port] = address.split(':');
    const require = createRequire(resolve('package.json'));
    const modulePath = require.resolve('@firebase/rules-unit-testing', { paths: [process.cwd()] });
    sdk = createRequire(modulePath)('firebase/firestore') as typeof sdk;
    env = await (require(modulePath) as RulesTesting).initializeTestEnvironment({
      projectId: 'demo-fcb-public-toggle',
      firestore: { host: host!, port: Number(port), rules: readFileSync(resolve('emulator/firestore.rules'), 'utf8') },
    });
  });
  afterAll(async () => { await env?.cleanup(); });

  // 權限組合：全關、文件缺失、每個代碼各自放在角色／個別授權／停用的個別授權，以及一般用戶的前台能力。
  const perms: Array<[string, Perms]> = [
    ['全關', { role: [], grant: null, caps: [] }],
    ['文件都不存在', { role: null, grant: null, caps: null }],
    ['前台加值能力', { role: [], grant: null, caps: [ADDONS] }],
    ...CODES.flatMap((c): Array<[string, Perms]> => [
      [`角色 ${c}`, { role: [c], grant: null, caps: [] }],
      [`個別授權 ${c}`, { role: [], grant: [c], caps: [] }],
      [`停用的個別授權 ${c}`, { role: [], grant: [c], grantEnabled: false, caps: [] }],
    ]),
  ];

  it.each(ROLES)('角色 %s：除已知超限清單外，每一格結果相同', async (role) => {
    const diff: string[] = [];
    const over: string[] = [];
    let allowed = 0;
    let denied = 0;
    for (const [name, p] of perms) {
      await env.clearFirestore();
      const cells = Object.keys(EVENTS).flatMap((kind) => (Object.keys(RELATIONS) as Array<keyof typeof RELATIONS>)
        .map((relation, i) => ({ kind, relation, id: `ev_${Object.keys(EVENTS).indexOf(kind)}_${i}` })));
      await env.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();
        const batch = sdk.writeBatch(db);
        batch.set(sdk.doc(db, 'users', UID), { uid: UID, role, name: UID });
        if (p.role) batch.set(sdk.doc(db, 'rolePermissions', role), { permissions: p.role });
        if (p.grant) batch.set(sdk.doc(db, 'userPermissionGrants', UID), { uid: UID, permissions: p.grant, enabled: p.grantEnabled ?? true });
        if (p.caps) batch.set(sdk.doc(db, 'roleActivityCapabilities', 'user'), { catalogVersion: 1, capabilities: p.caps });
        for (const c of cells) batch.set(sdk.doc(db, 'events', c.id), { ...eventDoc(c.kind, c.relation), id: c.id });
        await batch.commit();
      });
      const db = env.authenticatedContext(UID, { role }).firestore();
      await Promise.all(cells.map(async (c) => {
        let overBudget = false;
        const rules = await sdk.updateDoc(sdk.doc(db, 'events', c.id), { isPublic: true, updatedAt: sdk.serverTimestamp() })
          .then(() => true, (e: { code?: string; message?: string }) => {
            if (e.code !== 'permission-denied') throw e;
            overBudget = String(e.message).includes('maximum of 1000 expressions');
            return false;
          });
        const front = canSaveEventPublic(contextOf(role, p), eventDoc(c.kind, c.relation));
        if (rules) allowed += 1; else denied += 1;
        const cell = `${role}｜${name}｜${c.kind}｜${c.relation}`;
        if (front && !rules && overBudget && OVER_BUDGET.includes(cell)) over.push(cell);
        else if (rules !== front) diff.push(`${cell}：Rules ${rules}、前端 ${front}${overBudget ? '（超過運算上限）' : ''}`);
      }));
    }
    cellsRun += allowed + denied;
    expect(diff.join('\n')).toBe('');
    expect(over.sort()).toEqual(OVER_BUDGET.filter((cell) => cell.startsWith(`${role}｜`)).sort());
    expect(allowed).toBeGreaterThan(0);
    expect(denied).toBeGreaterThan(0);
    expect(allowed + denied).toBe(perms.length * 15);
  }, 120_000);

  it('實際寫入 1890 格', () => { expect(cellsRun).toBe(1890); });
});

describe('活動公開：指名情況（一般 unit 也會跑）', () => {
  const none: Perms = { role: [], grant: null, caps: [] };
  const cases: Array<[string, string, Perms, string, keyof typeof RELATIONS, boolean]> = [
    ['教練主辦、權限全關', 'coach', none, '俱樂部限定', '主辦', false],
    ['教練主辦、角色權限文件不存在或還沒讀到', 'coach', { ...none, role: null }, '俱樂部限定', '主辦', false],
    ['教練只有個別授權', 'coach', { ...none, grant: ['activity.manage.entry'] }, '俱樂部限定', '主辦', true],
    ['個別授權已停用', 'coach', { ...none, grant: ['activity.manage.entry'], grantEnabled: false }, '俱樂部限定', '主辦', false],
    ['委託人只有建立俱樂部活動', 'coach', { ...none, role: ['team.create_event'] }, '俱樂部限定', '委託人', false],
    ['主辦人只有建立俱樂部活動', 'coach', { ...none, role: ['team.create_event'] }, '俱樂部限定', '主辦', true],
    ['課程連結代號＋只有編輯自己的活動', 'coach', { ...none, role: ['event.edit_self'] }, '只有課程連結代號', '主辦', false],
    ['自訂層級、課程連結、只有編輯自己的活動', 'custom_1', { ...none, role: ['event.edit_self'] }, '課程連結', '主辦', false],
    ['教練、課程連結、權限全關（Rules 這條有層級後備）', 'coach', none, '課程連結', '主辦', true],
    ['一般用戶主辦、有加值能力', 'user', { ...none, caps: [ADDONS] }, '俱樂部限定', '主辦', true],
    ['一般用戶主辦、沒有加值能力', 'user', none, '俱樂部限定', '主辦', false],
    ['非主辦、可編輯全部活動', 'coach', { ...none, role: ['event.edit_all'] }, '俱樂部限定', '其他人', true],
    ['總管、什麼都沒設', 'super_admin', { ...none, role: null }, '俱樂部限定', '其他人', true],
    ['管理員、權限全關', 'admin', none, '俱樂部限定', '其他人', false],
  ];
  it.each(cases)('%s', (_name, role, p, kind, relation, want) => {
    expect(canSaveEventPublic(contextOf(role, p), eventDoc(kind, relation))).toBe(want);
  });
  it('未登入、沒有活動一律不放行', () => {
    expect(canSaveEventPublic({ ...contextOf('super_admin', none), uid: null }, eventDoc('俱樂部限定', '主辦'))).toBe(false);
    expect(canSaveEventPublic({ ...contextOf('super_admin', none), role: null }, eventDoc('俱樂部限定', '主辦'))).toBe(false);
    expect(canSaveEventPublic(contextOf('super_admin', none), null)).toBe(false);
  });
});
