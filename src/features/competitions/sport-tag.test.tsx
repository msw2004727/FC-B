// 站內賽事的運動標籤（站長 12-23）：讀取缺值規則、送出欄位、清單與快照、分享卡、建賽精靈的預設值與編輯。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPORTS } from '@/features/events/data/sports';
import type { CpHostCreateInput, CpHostUpdateInput } from './data/cp-callables';
import { competitionFromDoc, mineFromDoc } from './data/cp-repo';
import { buildCompetitionFlexMessage, competitionShareImage } from './data/competition-share';
import { assembleInAppCards } from './data/list-cards';
import { readCpListSnapshot, writeCpListSnapshot } from './data/list-snapshot';
import { sportTagOf } from './data/present';
import { CpEnvProvider, type CpInjectedEnv } from './env';
import { loadCompetitionsDict, makeCompetitionsT } from './i18n';
import NewCompetitionPage from './pages/NewCompetitionPage';
import { fieldSpot } from './pages/new-competition-check';
import { collectRepClubs } from './rep-clubs';
import { competition, editBundle, hostActor, idleActions, NOW, screenEnv, wizardSeed } from './testing/screen-fixtures';
import { createFakeCpRepo } from './testing/fake-cp-repo';

const cid = (s: string) => `cp_${s.padEnd(20, '0')}`;

beforeAll(async () => { await loadCompetitionsDict('zh-TW'); });
beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); localStorage.clear(); history.replaceState(null, '', '/'); });

describe('讀取', () => {
  it('缺值＝足球、不認得＝其他（與後端 sportTagOf 相同）', () => {
    expect([undefined, null, {}, { sportTag: null }, { sportTag: '' }].map((v) => sportTagOf(v))).toEqual(Array(5).fill('football'));
    expect(sportTagOf({ sportTag: 'basketball' })).toBe('basketball');
    expect(sportTagOf({ sportTag: 'quidditch' })).toBe('other');
    expect(sportTagOf({ sportTag: 7 })).toBe('other');
  });

  it('我的賽事索引帶標籤；舊索引沒有就不放這個鍵', () => {
    expect(mineFromDoc('m', { cid: 'c', roles: [], sportTag: 'tennis' })?.sportTag).toBe('tennis');
    expect(mineFromDoc('m', { cid: 'c', roles: [] })).not.toHaveProperty('sportTag');
  });

  it('格式不合的根文件照舊整筆不收，不因為多了標籤而放行', () => {
    expect(competitionFromDoc('c', { sport: 'basketball', sportTag: 'basketball' })).toBeNull();
  });

  it('代表俱樂部帶運動；沒填或不認得就不放', () => {
    const team = (id: string, sportTag?: string) => ({ id, data: { name: id, captainUid: 'u', ...(sportTag === undefined ? {} : { sportTag }) } });
    expect(collectRepClubs('u', [team('a', 'basketball'), team('b'), team('c', 'quidditch')])).toEqual([
      { id: 'a', name: 'a', sportTag: 'basketball' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' },
    ]);
  });
});

describe('清單與本機快照', () => {
  it('快照讀回後每張卡的運動與伺服器資料組出的一樣（含只有名稱的我的賽事）', () => {
    const input = {
      publicDocs: [competition({ id: cid('a'), name: '甲', sportTag: 'basketball' }), competition({ id: cid('b'), name: '乙' })],
      hosted: [],
      mine: [{ cid: cid('c'), name: '丙', category: 'cup' as const, sportTag: 'tennis', doc: null }],
    };
    const sports = (snap: Parameters<typeof assembleInAppCards>[0]) => Object.fromEntries(assembleInAppCards(snap).map((c) => [c.name, c.sport]));
    const want = { 甲: 'basketball', 乙: 'football', 丙: 'tennis' };
    expect(sports({ ...input, now: NOW })).toEqual(want);
    writeCpListSnapshot('u', 'public', input, NOW);
    expect(sports({ ...readCpListSnapshot('u', 'public', NOW)!, now: NOW })).toEqual(want);
  });
});

describe('分享卡', () => {
  const ct = makeCompetitionsT({ categoryCup: '盃賽' });
  const mark = (sportTag?: string) => JSON.stringify(buildCompetitionFlexMessage(competition({ id: cid('a'), category: 'cup', sportTag }), 'https://x.test', ct, NOW));
  it('分類前面是該運動的符號；舊賽事仍是足球；「其他」不放符號', () => {
    expect(mark()).toContain('"⚽ 盃賽"');
    expect(mark('basketball')).toContain('"🏀 盃賽"');
    expect(mark('other')).toContain('"盃賽"');
  });
  it('沒封面：有預設圖的運動用該運動的圖，沒有就不放圖', () => {
    expect(competitionShareImage(competition({ sportTag: 'basketball' }))?.url).toContain('/basketball.jpg');
    expect(competitionShareImage(competition({ sportTag: 'tennis' }))).toBeNull();
  });
});

describe('建賽精靈', () => {
  const select = () => document.getElementById('cpf-sport') as HTMLSelectElement;
  // 載入 preact/compat 後 fireEvent.change 會改發 input 事件，原生 select 收不到，所以自己發 change。
  const pick = async (id: string, value: string) => {
    const el = document.getElementById(id) as HTMLSelectElement;
    el.value = value;
    fireEvent(el, new Event('change', { bubbles: true }));
    await waitFor(() => expect((document.getElementById(id) as HTMLSelectElement).value).toBe(value));
  };
  const CLUBS = [{ id: 'club_a', name: '籃球隊', sportTag: 'basketball' }, { id: 'club_b', name: '網球隊', sportTag: 'tennis' }, { id: 'club_c', name: '沒填隊' }];

  function draw(opts: { club?: boolean; step?: 1 | 3 } = {}) {
    const create = vi.fn(async (_input: CpHostCreateInput) => ({ cid: cid('new'), dvIds: [] }));
    const base = screenEnv(opts.club ? 'wizard-1-club' : 'wizard-1', { ...idleActions(), create });
    const env: CpInjectedEnv = {
      ...base,
      actor: { ...base.actor, repClubs: CLUBS },
      preview: { ...base.preview, wizardStep: opts.step ?? 1 },
      wizardSeed: { ...wizardSeed(), hostType: opts.club ? 'club' : 'personal', hostTeamId: opts.club ? 'club_a' : '' },
    };
    render(<LocationProvider><CpEnvProvider value={env}><NewCompetitionPage /></CpEnvProvider></LocationProvider>);
    return create;
  }

  it('選單是全部 21 項；個人主辦預設足球', () => {
    draw();
    expect([...select().options].map((o) => o.value)).toEqual(SPORTS.map((s) => s.key));
    expect(select().value).toBe('football');
  });

  it('俱樂部主辦帶該俱樂部的運動，換俱樂部跟著換、沒填＝足球；自己選過就不再動', async () => {
    draw({ club: true });
    expect(select().value).toBe('basketball');
    await pick('cpf-club', 'club_b');
    expect(select().value).toBe('tennis');
    await pick('cpf-club', 'club_c');
    expect(select().value).toBe('football');
    await pick('cpf-sport', 'volleyball');
    await pick('cpf-club', 'club_a');
    expect(select().value).toBe('volleyball');
  });

  it('確認頁有運動一列；沒動過選單也送出畫面上的預設值', async () => {
    const create = draw({ club: true, step: 3 });
    const rows = [...document.querySelectorAll('.cps-rows > *')].map((el) => el.textContent);
    expect(rows.some((text) => text === '運動籃球')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '建立賽事' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toMatchObject({ sport: 'football', sportTag: 'basketball' });
  });

  async function edit(sportTag: string | undefined, next: string | null): Promise<CpHostUpdateInput[]> {
    history.replaceState(null, '', `/competitions/new?edit=${cid('A')}`);
    const calls: CpHostUpdateInput[] = [];
    const update = vi.fn(async (input: CpHostUpdateInput) => { calls.push(input); return { cid: input.cid }; });
    const bundle = editBundle({});
    const env: CpInjectedEnv = {
      actor: hostActor, repo: createFakeCpRepo(), actions: { ...idleActions(), update }, now: NOW,
      bundle: { ...bundle, competition: { ...bundle.competition!, sportTag } },
    };
    render(<LocationProvider><CpEnvProvider value={env}><NewCompetitionPage /></CpEnvProvider></LocationProvider>);
    await waitFor(() => expect(select()).toBeTruthy());
    expect(select().value).toBe(sportTag ?? 'football');
    if (next) await pick('cpf-sport', next);
    fireEvent.input(document.getElementById('cpf-name')!, { target: { value: '改名盃' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    return calls;
  }

  it('編輯：改了才送 sportTag', async () => {
    expect((await edit(undefined, 'basketball'))[0]).toEqual({ cid: cid('A'), name: '改名盃', sportTag: 'basketball' });
  });
  it('編輯：沒改不送（舊賽事顯示足球，不補寫）', async () => {
    expect((await edit(undefined, null))[0]).toEqual({ cid: cid('A'), name: '改名盃' });
  });

  it('後端退回運動欄位時，跳回第 1 步那一格', () => {
    expect(fieldSpot('sportTag')).toEqual({ step: 1, field: 'sportTag', id: 'cpf-sport' });
  });
});
