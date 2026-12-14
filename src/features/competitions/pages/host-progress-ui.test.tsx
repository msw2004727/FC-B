// 主辦卡開賽前四步（籤位模型 S0，顧問 §3.1111／§3.1114；站長 12-09 拿掉進度列，改成 1～4 號圓圈填滿）接在詳情頁：只畫給主辦、只在開賽前；
// 記分員那項有賽程才讀 staff 清單與全部摘要片各一次，非主辦、已開賽 0 讀；頁面讀過全部賽程就共用；讀不到不打勾。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LocationProvider } from 'preact-iso';
import type { CompetitionDoc, DivisionDoc, StaffAssignment, SummaryEntry } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor, adultDivision, clubRepActor, coHostActor, FIRST_MATCH, hostActor, memberActor, screenEnv, youthDivision,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
});

const COVER = { url: 'https://example.test/c.jpg', thumb: 'https://example.test/t.jpg' };
const MATCH_IDS = ['mt_a0', 'mt_a1', 'mt_a2', 'mt_y0', 'mt_y1'];
const SHARDS = ['d20270109', 'd20270110'];

function entry(id: string, i: number): SummaryEntry {
  return {
    id, dv: id.startsWith('mt_a') ? 'dv_adult' : 'dv_u12', r: 1, no: i + 1, k: FIRST_MATCH + i * 3_600_000, v: '1號場',
    h: { id: 'en_h', n: '海風隊' }, a: { id: 'en_a', n: '山貓隊' }, s: [0, 0], st: 'scheduled', wo: null,
  };
}

interface Opts {
  actor?: CpActor;
  roles?: ('host' | 'coHost')[];
  scheduled?: boolean;
  scorerIds?: string[];
  screen?: 'real-recruit' | 'real-warm' | 'real-live';
  comp?: Partial<CompetitionDoc>;
  failStaff?: boolean;
  failSummary?: boolean;
}

function setup(opts: Opts): { env: CpInjectedEnv; repo: FakeCpRepo } {
  const base = screenEnv(opts.screen ?? 'real-recruit');
  const bundle = base.bundle;
  if (!bundle?.competition) throw new Error('fixture');
  const divisions: DivisionDoc[] = [
    { ...adultDivision, approvedCount: 8, entryCount: 8, scheduledMatches: opts.scheduled ? 3 : 0 },
    { ...youthDivision, maxTeams: 4, approvedCount: 4, entryCount: 4, scheduledMatches: opts.scheduled ? 2 : 0 },
  ];
  const assignments: StaffAssignment[] = [
    { uid: 'uid_host', roles: ['host'], matchIds: [], expiresAt: null },
    ...(opts.scorerIds ? [{ uid: 'uid_s1', roles: ['scorer'] as StaffAssignment['roles'], matchIds: opts.scorerIds, expiresAt: null }] : []),
  ];
  const entries = MATCH_IDS.map(entry);
  const repo = createFakeCpRepo({
    assignments: { cup: assignments },
    summary: opts.scheduled ? { cup: [{ id: SHARDS[0]!, entries: entries.slice(0, 3) }, { id: SHARDS[1]!, entries: entries.slice(3) }] } : {},
  });
  if (opts.failStaff) repo.listStaff = async () => { throw new Error('offline'); };
  if (opts.failSummary) repo.listSummary = async () => { throw new Error('offline'); };
  const roles = opts.roles ?? ['host'];
  return {
    repo,
    env: {
      ...base,
      actor: opts.actor ?? hostActor,
      repo,
      route: { cid: 'cup' },
      // 不注入賽程：讓進度列走 repo（量讀數）。首屏摘要照 bundle 走，不打網路。
      schedule: undefined,
      bundle: {
        ...bundle,
        divisions,
        staff: roles.length > 0 ? { uid: 'uid_host', roles } : null,
        competition: { ...bundle.competition, cover: COVER, hostType: 'personal', hostTeamId: null, ...opts.comp },
      },
    },
  };
}

function draw(env: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}><CompetitionDetailPage /></CpEnvProvider>
    </LocationProvider>,
  );
}

// 每個號碼圓圈那一列：「列名：讀屏狀態」；圓圈填滿（is-done）必須跟讀屏狀態一致
const rows = () => [...document.querySelectorAll<HTMLElement>('nav.d2-manage .cph-no')].map((no) => {
  const row = no.closest('button')!;
  const state = (row.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)).find((n) => n?.hidden)?.textContent;
  expect(no.classList.contains('is-done')).toBe(state === '已完成');
  return `${row.getAttribute('aria-label')}：${state}`;
});
const hint = (name: string) => {
  const row = screen.getByRole('button', { name });
  return document.getElementById((row.getAttribute('aria-describedby') ?? '').split(' ').at(-1)!)?.textContent;
};
const count = (repo: FakeCpRepo, name: string) => repo.calls().filter((c) => c === name).length;
const LOCKED = { rostersLockedAt: 1 };

describe('主辦卡進度列', () => {
  it('主辦、招募中、還沒排賽程：卡頂不再有進度列，1～4 號圓圈依完成條件填滿；未完成的列說明換成「還差：…」；0 讀', async () => {
    const { env, repo } = setup({});
    draw(env);
    await screen.findByText('主辦專用');
    expect(document.querySelector('ol.d2-prog')).toBeNull();
    expect([...document.querySelectorAll('nav.d2-manage .cph-no')].map((n) => n.textContent)).toEqual(['1', '2', '3', '4']);
    expect(hint('編輯賽事')).toBe('名稱・日期・場地・組別・封面');
    // 站長 12-09 三題：鎖定歸 ② 報隊管理，③ 只看產生賽程
    expect(hint('報隊管理')).toBe('還差：鎖定名單');
    expect(hint('排賽程')).toBe('還差：產生賽程');
    expect(hint('指派工作人員')).toBe('還差：每場都排記分員');
    // 站長 12-09 選 A：只有「還差：…」的說明帶 .cph-need（淡琥珀色膠囊），已完成的維持一般小字
    expect([...document.querySelectorAll('nav.d2-manage .cph-need')].map((n) => n.textContent)).toEqual(['還差：鎖定名單', '還差：產生賽程', '還差：每場都排記分員']);
    expect(rows()).toEqual([
      '編輯賽事：已完成',
      '報隊管理：尚未完成',
      '排賽程：尚未完成',
      '指派工作人員：尚未完成',
    ]);
    expect(repo.calls()).toEqual([]);
  });

  it('已排、已鎖、記分員排滿：staff 與摘要片各讀 1 次（讀數＝staff 2 筆＋1、摘要 2 片＋1），四項全完成', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    expect(rows().every((r) => r?.endsWith('：已完成'))).toBe(true);
    expect(repo.calls()).toEqual(['listStaff', 'listSummary']);
    expect(repo.readCount()).toBe(3 + 3); // 假 repo 查詢＝文件數＋1
  });

  it('記分員排滿後少一場（部分覆蓋）：未完成——確認讀到的資料有套用', async () => {
    const full = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(full.env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    cleanup();
    const part = setup({ scheduled: true, scorerIds: MATCH_IDS.slice(0, 4), comp: LOCKED });
    draw(part.env);
    await waitFor(() => expect(count(part.repo, 'listSummary')).toBe(1));
    await screen.findByText('主辦專用');
    expect(rows()[3]).toBe('指派工作人員：尚未完成');
  });

  it('重新產生賽程後 staff 留著舊場次 id：數量夠也不打勾', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: ['mt_old0', 'mt_old1', 'mt_old2', 'mt_old3', 'mt_old4', 'mt_old5'], comp: LOCKED });
    draw(env);
    await waitFor(() => expect(count(repo, 'listSummary')).toBe(1));
    await waitFor(() => expect(rows()[2]).toBe('排賽程：已完成'));
    expect(rows()[3]).toBe('指派工作人員：尚未完成');
  });

  it('staff 讀不到、或摘要讀不到：記分員那項未完成（讀取失敗不能打勾），其他項照常', async () => {
    for (const fail of [{ failStaff: true }, { failSummary: true }]) {
      const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED, ...fail });
      draw(env);
      await screen.findByText('主辦專用');
      // 另一邊照常有讀（失敗的那支換成丟錯的函式，不記 calls）
      await waitFor(() => expect(repo.calls()).toEqual([fail.failStaff ? 'listSummary' : 'listStaff']));
      await new Promise((r) => setTimeout(r, 30));
      expect(rows()[2]).toBe('排賽程：已完成');
      expect(rows()[3]).toBe('指派工作人員：尚未完成');
      cleanup();
    }
  });

  it('預熱中、進度列讀過全部摘要後按「全部賽程」：共用那份，不重讀', async () => {
    const { env, repo } = setup({ screen: 'real-warm', scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    const fullBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('全部賽程'));
    expect(fullBtn).toBeTruthy();
    fireEvent.click(fullBtn!);
    await new Promise((r) => setTimeout(r, 30));
    expect(count(repo, 'listSummary')).toBe(1);
  });

  it.each([
    ['共同主辦', { actor: coHostActor, roles: ['coHost'] as ('host' | 'coHost')[] }],
    ['管理員', { actor: adminActor, roles: [] as ('host' | 'coHost')[] }],
    ['俱樂部目前代表', { actor: clubRepActor, roles: [] as ('host' | 'coHost')[], comp: { ...LOCKED, hostType: 'club' as const, hostTeamId: 'club_host' } }],
  ])('%s：會畫，記分員那項各讀 1 次', async (_name, extra) => {
    const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED, ...extra });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    expect(count(repo, 'listStaff')).toBe(1);
    expect(count(repo, 'listSummary')).toBe(1);
  });

  it('非主辦：不畫、0 讀（即使已排賽程）', async () => {
    const { env, repo } = setup({ actor: memberActor, roles: [], scheduled: true, scorerIds: MATCH_IDS });
    draw(env);
    await screen.findAllByText('示範盃');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('nav.d2-manage .cph-no')).toBeNull();
    expect(repo.calls()).toEqual([]);
  });

  it('已開賽（進行中）：不畫、0 讀', async () => {
    const { env, repo } = setup({ screen: 'real-live', scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await screen.findByText('主辦專用');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('nav.d2-manage .cph-no')).toBeNull();
    expect(document.querySelector('nav.d2-manage [hidden]')).toBeNull();
    expect(count(repo, 'listStaff')).toBe(0);
    expect(count(repo, 'listSummary')).toBe(0);
  });

  it('賽事規則不在主辦卡（站長 12-09，資訊卡已有入口）：開賽前沒有子列；開賽後「賽前設定」展開也沒有', async () => {
    const pre = setup({});
    draw(pre.env);
    const card = await screen.findByRole('navigation', { name: '主辦專用' });
    expect(card.textContent).not.toContain('賽事規則');
    cleanup();
    const live = setup({ screen: 'real-live', comp: LOCKED });
    draw(live.env);
    const liveCard = await screen.findByRole('navigation', { name: '主辦專用' });
    const fold = screen.getByRole('button', { name: '賽前設定' });
    fireEvent.click(fold);
    // aria-controls 指向展開的三個子項（主辦卡 P3 §3.1122）
    const controlled = (fold.getAttribute('aria-controls') ?? '').split(' ').map((id) => document.getElementById(id)?.getAttribute('aria-label'));
    expect(controlled).toEqual(['編輯賽事', '報隊管理', '排賽程']);
    const labels = [...liveCard.querySelectorAll(':scope > button')].map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim());
    expect(labels).toEqual(['賽程管理', '指派工作人員', '賽前設定', '編輯賽事', '報隊管理', '排賽程']);
    expect(liveCard.querySelector('.cph-no')).toBeNull(); // 開賽後沒有號碼圓圈
    // 賽事資訊卡的「賽事規則」照舊
    expect(screen.getAllByRole('button', { name: '賽事規則' })).toHaveLength(1);
  });

  it('刪除中：主辦卡整組不畫，0 讀', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: { deletingAt: 1, hidden: true } });
    draw(env);
    await screen.findAllByText('示範盃');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('nav.d2-manage .cph-no')).toBeNull();
    expect(document.querySelector('nav.d2-manage [hidden]')).toBeNull();
    expect(count(repo, 'listStaff')).toBe(0);
    expect(count(repo, 'listSummary')).toBe(0);
  });

  it('換到另一場賽事：不沿用上一場的記分員結果', async () => {
    const { env } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    const view = draw(env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    // 第二場：同一個元件換 cid，資料讀取永遠不回來，只能靠 cid 對不上而不沿用
    const other = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    other.repo.listStaff = () => new Promise(() => {});
    other.repo.listSummary = () => new Promise(() => {});
    view.rerender(
      <LocationProvider>
        <CpEnvProvider value={{ ...other.env, route: { cid: 'cup2' } }}><CompetitionDetailPage /></CpEnvProvider>
      </LocationProvider>,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(rows()[3]).toBe('指派工作人員：尚未完成');
  });

  it('記分員排滿但仍是草稿：發布是 ② 的缺項「還差：發布（上方賽事卡）」，④ 只看記分員所以完成（站長 12-09 第 2 題）', async () => {
    const { env } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: { ...LOCKED, status: 'draft', venues: [], cover: null } });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('指派工作人員：已完成'));
    expect(rows()).toEqual(['編輯賽事：尚未完成', '報隊管理：尚未完成', '排賽程：已完成', '指派工作人員：已完成']);
    expect(hint('報隊管理')).toBe('還差：發布（上方賽事卡）');
    expect(hint('編輯賽事')).toBe('還差：場地・封面');
    expect(hint('排賽程')).toBe('產生賽程・比賽日時段・休息時段'); // 完成的列換回原本的關鍵字
  });

  it('草稿的「發布」在頂部賽事卡數字列最右邊，主辦卡標題列不再有；已發布、下架或非主辦不畫', async () => {
    const hero = () => document.querySelector('section.d2-hero .d2-cells > .d2-cells__act:last-child button');
    const head = () => document.querySelector('nav.d2-manage .d2-manage__k button');
    const draft = setup({ comp: { status: 'draft' } });
    draw(draft.env);
    await screen.findByText('主辦專用');
    expect(hero()?.textContent).toBe('發布');
    expect(head()).toBeNull();
    expect(screen.getAllByRole('button', { name: '發布' })).toHaveLength(1);
    cleanup();
    for (const extra of [{ comp: { status: 'published' as const } }, { comp: { status: 'draft' as const, hidden: true } }, { comp: { status: 'draft' as const, deletingAt: 1 } }, { actor: memberActor, roles: [] as ('host' | 'coHost')[], comp: { status: 'draft' as const } }]) {
      draw(setup(extra).env);
      await screen.findAllByText('示範盃');
      expect(hero()).toBeNull();
      expect(screen.queryByRole('button', { name: '發布' })).toBeNull();
      cleanup();
    }
  });

  it('預熱中的草稿（數字列只有「距開賽」）：發布在同一列右邊', async () => {
    const { env } = setup({ screen: 'real-warm', comp: { status: 'draft' } });
    draw(env);
    await screen.findByText('主辦專用');
    const cells = document.querySelector('section.d2-hero .d2-cells');
    expect(cells?.querySelectorAll('.d2-cell')).toHaveLength(1);
    expect(cells?.querySelector('.d2-cells__act button')?.textContent).toBe('發布');
  });
});
