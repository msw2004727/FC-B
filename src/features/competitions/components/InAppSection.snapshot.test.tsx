// 站內清單本機快照接上站內區塊（顧問 §3.553 條件 2、5、6、7）。快照寫入守門、讀回時機、下架移除、當日摘要、閘門。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { emit } from '@/core/events';
import { CP_LIST_GUEST_SNAPSHOT_KEY, CP_LIST_SNAPSHOT_KEY, writeCpListSnapshot } from '../data/list-snapshot';
import { summaryShardIdOf } from '../data/schedule-load';
import type { CompetitionDoc, CpMineItem, SummaryEntry } from '../data/types';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import { NOW, competition, idleActions, memberActor } from '../testing/screen-fixtures';
import { InAppSection } from './InAppSection';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const guestActor = { ...memberActor, uid: null };
/** 合格的賽事 id（後端 CID_RE：cp_＋20 碼英數）；short() 換回短名方便比對。 */
const C = (s: string) => `cp_${s.padEnd(20, '0')}`;
const short = (id: string | null | undefined) => (id ?? '').replace(/^cp_/, '').replace(/0+$/, '');
const G = CP_LIST_GUEST_SNAPSHOT_KEY;

const live = competition({
  id: C('livecup'), name: '進行盃', category: 'cup', hostTeamId: null,
  regCloseAt: taipeiMs(2026, 12, 1, 23, 59), firstMatchAt: NOW - 3_600_000, lastMatchAt: NOW + 2 * 86_400_000,
});
const warm = competition({
  id: C('warmlg'), name: '冬季聯賽', hostTeamId: null,
  regCloseAt: taipeiMs(2026, 12, 9, 23, 59), firstMatchAt: taipeiMs(2026, 12, 13, 9, 0), lastMatchAt: taipeiMs(2026, 12, 14, 18, 0),
});
const gone = competition({ id: C('gone'), name: '後來被下架', hostTeamId: null });
const fresh = competition({ id: C('fresh'), name: '新開的賽事', hostTeamId: null });

function entry(id: string, k: number, st: SummaryEntry['st']): SummaryEntry {
  return { id, k, st, dv: 'dv', r: 1, no: 1, v: null, h: { id: 'h', n: '主' }, a: { id: 'a', n: '客' }, s: [0, 0], wo: null } as SummaryEntry;
}
const SHARD = { [C('livecup')]: [{ id: summaryShardIdOf(NOW), entries: [entry('m1', NOW + 3_600_000, 'scheduled'), entry('m2', NOW + 7_200_000, 'scheduled')] }] };

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

/** listPublic 等 release 才回（模擬伺服器慢）；fail 時回錯。 */
function slowRepo(
  competitions: CompetitionDoc[],
  options: { isPublic?: boolean; fail?: boolean; hangLaunch?: boolean; mine?: CpMineItem[]; testers?: string[]; mineFail?: boolean } = {},
) {
  const repo: FakeCpRepo = createFakeCpRepo({
    launch: { isPublic: options.isPublic ?? true, bannedWords: [] },
    competitions,
    summary: SHARD,
    mine: { uid_member: options.mine ?? [] },
    testers: options.testers ?? [],
  });
  if (options.mineFail) repo.listMine = async () => { throw new Error('offline'); };
  const release = deferred();
  const original = repo.listPublic.bind(repo);
  repo.listPublic = async (includeInternal) => {
    await release.promise;
    if (options.fail) throw new Error('offline');
    return original(includeInternal);
  };
  if (options.hangLaunch) repo.getLaunch = () => new Promise(() => undefined);
  return { repo, release: async () => { await act(async () => { release.resolve(); }); } };
}

function show(env: Partial<CpInjectedEnv> & Pick<CpInjectedEnv, 'repo'>, onGate = vi.fn(), onReady = vi.fn()) {
  const value = { actor: guestActor, actions: idleActions(), now: NOW, ...env } as CpInjectedEnv;
  render(
    <LocationProvider>
      <CpEnvProvider value={value}>
        <InAppSection onGate={onGate} onReady={onReady} />
      </CpEnvProvider>
    </LocationProvider>,
  );
  return { onGate, onReady };
}

const shownCids = () => [...document.querySelectorAll('[data-cid]')].map((el) => short(el.getAttribute('data-cid')));
const guestPorts = (confirmed: string | null) => ({ confirmedUid: () => confirmed });
/** 畫面更新後 preact 的 effect 晚一拍才跑；寫快照在 effect 裡。 */
const flush = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });
const savedAt = () => (JSON.parse(localStorage.getItem(G) ?? 'null') as { savedAt: number } | null)?.savedAt;

describe('閘門通過後、讀回前先畫快照', () => {
  it('讀回前就畫出上次的卡，並通知 onReady；讀回後換成伺服器清單：已下架的卡在第一次更新就消失、新卡補上', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [warm, gone], hosted: [], mine: [] });
    const { repo, release } = slowRepo([warm, fresh, { ...gone, hidden: true }]);
    const { onReady } = show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(shownCids().sort()).toEqual(['gone', 'warmlg']));
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(repo.calls()).not.toContain('listPublic');
    await release();
    await waitFor(() => expect(shownCids().sort()).toEqual(['fresh', 'warmlg']));
    await flush();
    // 寫回的新快照也不帶下架的
    const rows = (JSON.parse(localStorage.getItem(G) ?? '{}') as { rows: { id: string }[] }).rows;
    expect(rows.map((row) => short(row.id)).sort()).toEqual(['fresh', 'warmlg']);
  });

  it('沒有快照時照舊：讀回前什麼都不畫、不通知 onReady', async () => {
    const { repo, release } = slowRepo([warm]);
    const { onReady } = show({ repo, listSnapshot: guestPorts(null) });
    await act(async () => { await Promise.resolve(); });
    expect(shownCids()).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
  });

  it('注入環境沒開快照（listSnapshot 省略）：不讀也不寫', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [gone], hosted: [], mine: [] });
    const before = localStorage.getItem(G);
    const { repo, release } = slowRepo([warm]);
    show({ repo });
    await act(async () => { await Promise.resolve(); });
    expect(shownCids()).toEqual([]);
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    expect(localStorage.getItem(G)).toBe(before);
  });
});

describe('條件 6：快照畫面不帶當日摘要', () => {
  it('快照上進行中的卡直接是記分板卡、數字格先預留不畫、不讀摘要片；讀回後才讀摘要並畫數字格（卡不換版面）', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [live, warm], hosted: [], mine: [] });
    const { repo, release } = slowRepo([live, warm]);
    show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(shownCids()).toContain('livecup'));
    const card = document.querySelector(`[data-cid="${C('livecup')}"]`);
    expect(card?.classList.contains('cpl-card--board')).toBe(true);
    expect(card?.querySelector('.d2-sb--lit .d2-sb__st')?.textContent).toContain('進行中');
    expect(card?.querySelector('.cpl-cells--wait')).not.toBeNull();
    expect(card?.querySelector('.d2-num')).toBeNull();
    await flush();
    expect(repo.calls()).not.toContain('getSummaryShard');
    await release();
    await waitFor(() => expect(document.querySelector(`[data-cid="${C('livecup')}"] .d2-num`)).not.toBeNull());
    expect(document.querySelector(`[data-cid="${C('livecup')}"] .cpl-cells--wait`)).toBeNull();
    expect(repo.calls()).toContain('getSummaryShard');
    expect(document.querySelector(`[data-cid="${C('livecup')}"] .d2-num`)?.textContent).toBe('13:00');
  });
});

describe('條件 7：只在閘門允許顯示站內時才畫', () => {
  it('閘門還在判定（cpConfig/launch 沒回）：有快照也不畫', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [warm], hosted: [], mine: [] });
    const { repo } = slowRepo([warm], { hangLaunch: true });
    const { onReady } = show({ repo, listSnapshot: guestPorts(null) });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(shownCids()).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('閘門沒過（未公開、不是測試者）：不畫快照', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [warm], hosted: [], mine: [] });
    const { repo } = slowRepo([warm], { isPublic: false });
    const { onGate, onReady } = show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(onGate).toHaveBeenCalledWith(false, 'denied'));
    expect(shownCids()).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
    // 伺服器明確判定看不到：這位使用者的快照刪掉（審查 P3）
    expect(localStorage.getItem(G)).toBeNull();
  });
});

describe('範圍：測試者／管理員是 internal，一般人是 public（審查 P2-1）', () => {
  it('未公開、是測試者：讀回後寫成 internal 範圍', async () => {
    const { repo, release } = slowRepo([warm], { isPublic: false, testers: ['uid_member'] });
    show({ repo, actor: memberActor, listSnapshot: guestPorts('uid_member') });
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    const env = JSON.parse(localStorage.getItem(CP_LIST_SNAPSHOT_KEY) ?? '{}') as { scope?: string; owner?: string };
    expect(env.owner).toBe('uid:uid_member');
    expect(env.scope).toBe('internal');
  });

  it('同帳號存的是 internal 快照，現在是一般使用者（已公開、不是測試者）：不畫', async () => {
    writeCpListSnapshot('uid_member', 'internal', { publicDocs: [gone], hosted: [], mine: [] });
    const { repo, release } = slowRepo([warm]);
    const { onReady } = show({ repo, actor: memberActor, listSnapshot: guestPorts('uid_member') });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(shownCids()).toEqual([]);
    expect(onReady).not.toHaveBeenCalled();
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    expect((JSON.parse(localStorage.getItem(CP_LIST_SNAPSHOT_KEY) ?? '{}') as { scope?: string }).scope).toBe('public');
  });
});

describe('條件 2：登入者帳號守門', () => {
  it('登入狀態還沒確認是畫面使用者：不讀本人快照，也不寫', async () => {
    writeCpListSnapshot('uid_member', 'public', { publicDocs: [gone], hosted: [], mine: [] });
    const before = localStorage.getItem(CP_LIST_SNAPSHOT_KEY);
    const { repo, release } = slowRepo([warm]);
    show({ repo, actor: memberActor, listSnapshot: { confirmedUid: () => undefined } });
    await act(async () => { await Promise.resolve(); });
    expect(shownCids()).toEqual([]);
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    expect(localStorage.getItem(CP_LIST_SNAPSHOT_KEY)).toBe(before);
  });

  it('確認是本人：先畫本人快照，讀回後寫成本人的', async () => {
    writeCpListSnapshot('uid_member', 'public', { publicDocs: [gone], hosted: [], mine: [] });
    const { repo, release } = slowRepo([warm]);
    show({ repo, actor: memberActor, listSnapshot: guestPorts('uid_member') });
    await waitFor(() => expect(shownCids()).toEqual(['gone']));
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    const env = JSON.parse(localStorage.getItem(CP_LIST_SNAPSHOT_KEY) ?? '{}') as { owner: string; rows: { id: string }[] };
    expect(env.owner).toBe('uid:uid_member');
    expect(env.rows.map((row) => short(row.id))).toEqual(['warmlg']);
  });

  it('確定沒登入的訪客畫面遇到別人的快照：不畫，並刪掉', async () => {
    writeCpListSnapshot('uid_member', 'public', { publicDocs: [gone], hosted: [], mine: [] });
    const { repo } = slowRepo([warm]);
    show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(localStorage.getItem(CP_LIST_SNAPSHOT_KEY)).toBeNull());
    expect(shownCids()).toEqual([]);
  });

  it('清單比登入確認早回來：先不寫，auth:changed 之後補寫', async () => {
    let confirmed: string | null | undefined;
    const { repo, release } = slowRepo([warm]);
    show({ repo, listSnapshot: { confirmedUid: () => confirmed } });
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    expect(localStorage.getItem(G)).toBeNull();
    confirmed = null;
    await act(async () => { emit('auth:changed', { uid: null }); });
    await flush();
    expect(localStorage.getItem(G)).toContain('"owner":"guest"');
  });
});

describe('讀回失敗', () => {
  it('公開清單讀取失敗而畫面上是快照：保留快照、不改寫', async () => {
    writeCpListSnapshot(null, 'public', { publicDocs: [warm], hosted: [], mine: [] });
    const at = savedAt();
    const { repo, release } = slowRepo([warm], { fail: true });
    show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await release();
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    expect(shownCids()).toEqual(['warmlg']);
    expect(savedAt()).toBe(at);
  });

  // 顧問 12-24（R-UI-035）：快照裡沒有這項運動，不代表伺服器也沒有。讀取結果確定前不說「目前沒有」。
  describe('運動選單選了快照裡沒有的運動', () => {
    const basket = competition({ id: C('basket'), name: '籃球盃', hostTeamId: null, sportTag: 'basketball' });
    const view = (repo: FakeCpRepo, sport: string, actor = guestActor) => {
      const value = { actor, actions: idleActions(), now: NOW, repo, listSnapshot: guestPorts(actor.uid) } as CpInjectedEnv;
      return (
        <LocationProvider>
          <CpEnvProvider value={value}>
            <InAppSection sport={sport} sportEmpty={<p>目前沒有籃球賽事</p>} listLoading={<p>賽事載入中</p>} />
          </CpEnvProvider>
        </LocationProvider>
      );
    };
    const seed = () => writeCpListSnapshot(null, 'public', { publicDocs: [warm], hosted: [], mine: [] });
    const none = () => screen.queryByText('目前沒有籃球賽事');

    it('讀回前畫載入中；讀回有就出卡', async () => {
      seed();
      const { repo, release } = slowRepo([warm, basket]);
      render(view(repo, 'basketball'));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      expect(none()).toBeNull();
      await release();
      await waitFor(() => expect(shownCids()).toEqual(['basket']));
      expect(screen.queryByText('賽事載入中')).toBeNull();
    });

    it('讀回真的沒有，才說目前沒有', async () => {
      seed();
      const { repo, release } = slowRepo([warm]);
      render(view(repo, 'basketball'));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      await release();
      expect(await screen.findByText('目前沒有籃球賽事')).toBeTruthy();
      expect(screen.queryByText('賽事載入中')).toBeNull();
    });

    it('讀取失敗停在快照：說讀取失敗並可重試，不說目前沒有；有卡的運動照舊看得到；重試成功就出卡', async () => {
      seed();
      const { repo, release } = slowRepo([warm, basket], { fail: true });
      const page = render(view(repo, 'basketball'));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      await release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      expect(none()).toBeNull();
      expect(screen.queryByText('賽事載入中')).toBeNull();
      page.rerender(view(repo, 'football'));
      expect(shownCids()).toEqual(['warmlg']);
      expect(screen.queryByText('讀取失敗')).toBeNull();
      page.rerender(view(repo, 'basketball'));
      repo.listPublic = async () => [warm, basket];
      fireEvent.click(screen.getByRole('button', { name: '重試' }));
      await waitFor(() => expect(shownCids()).toEqual(['basket']));
      expect(screen.queryByText('讀取失敗')).toBeNull();
    });

    it('公開清單讀到、我的清單讀取失敗：也不能說目前沒有', async () => {
      const { repo, release } = slowRepo([warm], { mineFail: true });
      render(view(repo, 'basketball', memberActor as typeof guestActor));
      await release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      expect(none()).toBeNull();
    });

    it('換帳號不沿用上一個人的讀取失敗：新帳號讀回前畫載入中', async () => {
      seed();
      const failed = slowRepo([warm], { fail: true });
      const page = render(view(failed.repo, 'basketball'));
      await failed.release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      writeCpListSnapshot('uid_member', 'public', { publicDocs: [warm], hosted: [], mine: [] });
      const next = slowRepo([warm]);
      page.rerender(view(next.repo, 'basketball', memberActor as typeof guestActor));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      expect(screen.queryByText('讀取失敗')).toBeNull();
    });
  });

  // 獨立審查 P2：同俱樂部別人建的籌備中賽事只會從俱樂部主辦清單來，那份還沒回或讀取失敗也不能下結論。
  describe('俱樂部主辦清單', () => {
    const draft = competition({ id: C('draft'), name: '籌備中的籃球賽', hostType: 'club', hostTeamId: 'team_a', sportTag: 'basketball', status: 'draft' });
    const rep = { ...memberActor, repClubs: [{ id: 'team_a', name: '示範隊' }] };
    const view = (repo: FakeCpRepo, sport: string, actor: Record<string, unknown> = rep) => {
      const value = { actor, actions: idleActions(), now: NOW, repo, listSnapshot: guestPorts('uid_member') } as unknown as CpInjectedEnv;
      return (
        <LocationProvider>
          <CpEnvProvider value={value}>
            <InAppSection sport={sport} sportEmpty={<p>目前沒有籃球賽事</p>} listLoading={<p>賽事載入中</p>} />
          </CpEnvProvider>
        </LocationProvider>
      );
    };
    const none = () => screen.queryByText('目前沒有籃球賽事');
    const savedIds = () => (JSON.parse(localStorage.getItem(CP_LIST_SNAPSHOT_KEY) ?? '{}') as { rows?: { id: string }[] }).rows?.map((row) => short(row.id)).sort();

    it('主辦清單還沒回：畫載入中，本機快照先不改寫；回來就出卡', async () => {
      writeCpListSnapshot('uid_member', 'public', { publicDocs: [warm], hosted: [draft], mine: [] });
      const { repo, release } = slowRepo([warm]);
      const host = deferred();
      repo.listByHostTeam = async () => { await host.promise; return [draft]; };
      render(view(repo, 'basketball'));
      await waitFor(() => expect(shownCids()).toEqual(['draft']));
      await release();
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      expect(none()).toBeNull();
      await flush();
      expect(savedIds()).toEqual(['draft', 'warmlg']);
      await act(async () => { host.resolve(); });
      await waitFor(() => expect(shownCids()).toEqual(['draft']));
    });

    it('主辦清單讀取失敗：讀取失敗並可重試，不改寫快照；重試時畫載入中，成功就出卡', async () => {
      writeCpListSnapshot('uid_member', 'public', { publicDocs: [warm], hosted: [draft], mine: [] });
      const { repo, release } = slowRepo([warm]);
      repo.listByHostTeam = async () => { throw new Error('offline'); };
      render(view(repo, 'basketball'));
      await release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      expect(none()).toBeNull();
      await flush();
      expect(savedIds()).toEqual(['draft', 'warmlg']);
      const again = deferred();
      repo.listPublic = async () => { await again.promise; return [warm]; };
      repo.listByHostTeam = async () => [draft];
      fireEvent.click(screen.getByRole('button', { name: '重試' }));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      expect(screen.queryByText('讀取失敗')).toBeNull();
      expect(none()).toBeNull();
      await act(async () => { again.resolve(); });
      await waitFor(() => expect(shownCids()).toEqual(['draft']));
    });

    it('還在查代表哪些俱樂部、或還在確認登入：也先畫載入中', async () => {
      const { repo, release } = slowRepo([warm]);
      const page = render(view(repo, 'basketball', { ...rep, repClubs: [], repClubsPending: true }));
      await release();
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      // 其他清單都讀完了，仍停在載入中（不是換畫面的那一瞬間）
      await flush();
      await flush();
      expect(screen.getByText('賽事載入中')).toBeTruthy();
      expect(none()).toBeNull();
      page.rerender(view(repo, 'basketball', { ...rep, repClubs: [] }));
      expect(await screen.findByText('目前沒有籃球賽事')).toBeTruthy();
      page.unmount();
      render(view(repo, 'basketball', { ...memberActor, uid: null, authPending: true }));
      expect(await screen.findByText('賽事載入中')).toBeTruthy();
      // 其他清單都讀完了，仍停在載入中（不是換畫面的那一瞬間）
      await flush();
      await flush();
      expect(screen.getByText('賽事載入中')).toBeTruthy();
      expect(none()).toBeNull();
    });

    it('我的清單失敗後重試，換主辦清單失敗：已讀到的主辦賽事留著', async () => {
      const { repo, release } = slowRepo([warm], { mineFail: true });
      repo.listByHostTeam = async () => [draft];
      const page = render(view(repo, 'tennis'));
      await release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      await flush();
      const host = vi.fn(async (): Promise<CompetitionDoc[]> => { throw new Error('offline'); });
      repo.listByHostTeam = host;
      repo.listMine = async () => [];
      fireEvent.click(screen.getByRole('button', { name: '重試' }));
      await waitFor(() => expect(host).toHaveBeenCalled());
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      page.rerender(view(repo, 'basketball'));
      expect(shownCids()).toEqual(['draft']);
    });

    it('我的清單失敗後重試，換公開清單失敗：已讀到的公開賽事留著', async () => {
      const { repo, release } = slowRepo([warm], { mineFail: true });
      const page = render(view(repo, 'basketball', memberActor as unknown as Record<string, unknown>));
      await release();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      repo.listPublic = async () => { throw new Error('offline'); };
      repo.listMine = async () => [];
      fireEvent.click(screen.getByRole('button', { name: '重試' }));
      await flush();
      expect(await screen.findByText('讀取失敗')).toBeTruthy();
      page.rerender(view(repo, 'football', memberActor as unknown as Record<string, unknown>));
      expect(shownCids()).toEqual(['warmlg']);
    });
  });

  it('公開清單讀取失敗而畫面上沒有快照：照舊畫讀到的我的賽事，但不拿這半份清單蓋掉本機快照', async () => {
    // 存的是管理員範圍（internal），一般範圍讀不到，所以畫面上沒有快照。
    writeCpListSnapshot('uid_member', 'internal', { publicDocs: [warm], hosted: [], mine: [] });
    const before = localStorage.getItem(CP_LIST_SNAPSHOT_KEY);
    const mine = [{ id: 'm', cid: C('olda'), roles: ['host'], host: true, name: '去年秋季盃', category: 'cup' } as CpMineItem];
    const { repo, release } = slowRepo([warm], { fail: true, mine });
    show({ repo, actor: memberActor, listSnapshot: guestPorts('uid_member') });
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['olda']));
    await flush();
    expect(localStorage.getItem(CP_LIST_SNAPSHOT_KEY)).toBe(before);
  });

  it('我的清單讀取失敗：照舊畫公開清單，但不拿這半份清單蓋掉本機快照（審查 P3）', async () => {
    writeCpListSnapshot('uid_member', 'internal', { publicDocs: [gone], hosted: [], mine: [] });
    const before = localStorage.getItem(CP_LIST_SNAPSHOT_KEY);
    const { repo, release } = slowRepo([warm], { mineFail: true });
    show({ repo, actor: memberActor, listSnapshot: guestPorts('uid_member') });
    await release();
    await waitFor(() => expect(shownCids()).toEqual(['warmlg']));
    await flush();
    expect(localStorage.getItem(CP_LIST_SNAPSHOT_KEY)).toBe(before);
  });
});

// 顧問 §3.2062：只有伺服器明確判定看不到才是 denied；讀取失敗回報 error，不顯示站內內容，也不刪本機快照。
describe('讀取失敗', () => {
  it('讀 launch 失敗：回報 error、畫面沒有卡、本機快照還在；第一次掛載不帶 fresh', async () => {
    const { repo } = slowRepo([]);
    const getLaunch = vi.fn(async (_fresh?: boolean) => { throw new Error('offline'); });
    repo.getLaunch = getLaunch as never;
    localStorage.setItem(G, '{"keep":1}');
    const { onGate, onReady } = show({ repo, listSnapshot: guestPorts(null) });
    await waitFor(() => expect(onGate).toHaveBeenCalledWith(false, 'error'));
    expect(onReady).not.toHaveBeenCalled();
    expect(shownCids()).toEqual([]);
    expect(localStorage.getItem(G)).toBe('{"keep":1}');
    expect(getLaunch).toHaveBeenCalledWith(false);
  });
});
