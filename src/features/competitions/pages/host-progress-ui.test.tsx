// 主辦卡進度列（籤位模型 S0，顧問 §3.1111／§3.1114）接在詳情頁：只畫給主辦、只在開賽前；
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

const rows = () => [...document.querySelectorAll('nav.d2-manage ol.d2-prog > li .d2-prog__sr')].map((n) => n.textContent);
const count = (repo: FakeCpRepo, name: string) => repo.calls().filter((c) => c === name).length;
const LOCKED = { rostersLockedAt: 1 };

describe('主辦卡進度列', () => {
  it('主辦、招募中、還沒排賽程：畫在「主辦專用」標題列下一行；0 讀', async () => {
    const { env, repo } = setup({});
    draw(env);
    await screen.findByText('主辦專用');
    const head = document.querySelector('nav.d2-manage .d2-manage__k');
    expect(head?.nextElementSibling?.matches('ol.d2-prog')).toBe(true);
    expect(rows()).toEqual([
      '賽事資料＋封面：已完成',
      '組別與隊數：已完成',
      '賽程＋名單鎖定：尚未完成',
      '記分員＋發布：尚未完成',
    ]);
    expect(repo.calls()).toEqual([]);
  });

  it('已排、已鎖、記分員排滿：staff 與摘要片各讀 1 次（讀數＝staff 2 筆＋1、摘要 2 片＋1），四項全完成', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('記分員＋發布：已完成'));
    expect(rows().every((r) => r?.endsWith('：已完成'))).toBe(true);
    expect(repo.calls()).toEqual(['listStaff', 'listSummary']);
    expect(repo.readCount()).toBe(3 + 3); // 假 repo 查詢＝文件數＋1
  });

  it('記分員排滿後少一場（部分覆蓋）：未完成——確認讀到的資料有套用', async () => {
    const full = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(full.env);
    await waitFor(() => expect(rows()[3]).toBe('記分員＋發布：已完成'));
    cleanup();
    const part = setup({ scheduled: true, scorerIds: MATCH_IDS.slice(0, 4), comp: LOCKED });
    draw(part.env);
    await waitFor(() => expect(count(part.repo, 'listSummary')).toBe(1));
    await screen.findByText('主辦專用');
    expect(rows()[3]).toBe('記分員＋發布：尚未完成');
  });

  it('重新產生賽程後 staff 留著舊場次 id：數量夠也不打勾', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: ['mt_old0', 'mt_old1', 'mt_old2', 'mt_old3', 'mt_old4', 'mt_old5'], comp: LOCKED });
    draw(env);
    await waitFor(() => expect(count(repo, 'listSummary')).toBe(1));
    await waitFor(() => expect(rows()[2]).toBe('賽程＋名單鎖定：已完成'));
    expect(rows()[3]).toBe('記分員＋發布：尚未完成');
  });

  it('staff 讀不到、或摘要讀不到：記分員那項未完成（讀取失敗不能打勾），其他項照常', async () => {
    for (const fail of [{ failStaff: true }, { failSummary: true }]) {
      const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED, ...fail });
      draw(env);
      await screen.findByText('主辦專用');
      // 另一邊照常有讀（失敗的那支換成丟錯的函式，不記 calls）
      await waitFor(() => expect(repo.calls()).toEqual([fail.failStaff ? 'listSummary' : 'listStaff']));
      await new Promise((r) => setTimeout(r, 30));
      expect(rows()[2]).toBe('賽程＋名單鎖定：已完成');
      expect(rows()[3]).toBe('記分員＋發布：尚未完成');
      cleanup();
    }
  });

  it('預熱中、進度列讀過全部摘要後按「全部賽程」：共用那份，不重讀', async () => {
    const { env, repo } = setup({ screen: 'real-warm', scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await waitFor(() => expect(rows()[3]).toBe('記分員＋發布：已完成'));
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
    await waitFor(() => expect(rows()[3]).toBe('記分員＋發布：已完成'));
    expect(count(repo, 'listStaff')).toBe(1);
    expect(count(repo, 'listSummary')).toBe(1);
  });

  it('非主辦：不畫、0 讀（即使已排賽程）', async () => {
    const { env, repo } = setup({ actor: memberActor, roles: [], scheduled: true, scorerIds: MATCH_IDS });
    draw(env);
    await screen.findAllByText('示範盃');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('ol.d2-prog')).toBeNull();
    expect(repo.calls()).toEqual([]);
  });

  it('已開賽（進行中）：不畫、0 讀', async () => {
    const { env, repo } = setup({ screen: 'real-live', scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    draw(env);
    await screen.findByText('主辦專用');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('ol.d2-prog')).toBeNull();
    expect(count(repo, 'listStaff')).toBe(0);
    expect(count(repo, 'listSummary')).toBe(0);
  });

  it('刪除中：主辦卡整組不畫，0 讀', async () => {
    const { env, repo } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: { deletingAt: 1, hidden: true } });
    draw(env);
    await screen.findAllByText('示範盃');
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('ol.d2-prog')).toBeNull();
    expect(count(repo, 'listStaff')).toBe(0);
    expect(count(repo, 'listSummary')).toBe(0);
  });

  it('換到另一場賽事：不沿用上一場的記分員結果', async () => {
    const { env } = setup({ scheduled: true, scorerIds: MATCH_IDS, comp: LOCKED });
    const view = draw(env);
    await waitFor(() => expect(rows()[3]).toBe('記分員＋發布：已完成'));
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
    expect(rows()[3]).toBe('記分員＋發布：尚未完成');
  });
});
