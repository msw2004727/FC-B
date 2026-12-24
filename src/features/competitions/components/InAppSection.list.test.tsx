import type { JSX } from 'preact';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import type { InAppListCard } from '../data/list-cards';
import { summaryShardIdOf } from '../data/schedule-load';
import type { MineRole, SummaryEntry } from '../data/types';
import { CpEnvProvider } from '../env';
import { taipeiMs } from '../format';
import { loadCompetitionsDict, makeCompetitionsT } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { CpCallError } from '../data/cp-callables';
import { NOW, adminActor, competition, idleActions, memberActor } from '../testing/screen-fixtures';
import { InAppCardList } from './InAppCardList';
import { InAppSection, MINE_HOST_DOC_READS } from './InAppSection';
import { readShowDraftPref, writeShowDraftPref } from '../data/show-draft-pref';

const IDE = '\u3000';
const EN = '\u2013';
const DOT = '\u30FB';

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
});

const STATUS_LABEL: Record<string, string> = { live: '進行中', upcoming: '尚未開始', done: '已結束', cancelled: '已取消', all: '全部' };

/** 狀態下拉選單（站長 11-24 起取代 11-22 的狀態頁籤；沒給頁面格子時畫在篩選列）：展開後點那一項。 */
function statusOptions(): HTMLElement[] {
  const list = document.querySelector<HTMLElement>('.d2-menu[role="listbox"]');
  expect(list?.getAttribute('aria-label')).toBe('狀態');
  return [...list!.querySelectorAll<HTMLElement>('[role="option"]')];
}
async function pickStatus(value: string): Promise<void> {
  await act(async () => {
    fireEvent.click(document.querySelector<HTMLButtonElement>('.d2-dd__btn')!);
  });
  const option = statusOptions().find((item) => item.textContent === STATUS_LABEL[value]);
  await act(async () => {
    fireEvent.click(option!);
  });
}

/** 卡上的「今天」資訊：玻璃卡是重點句整句；卡板是數字格（小標 數字單位，以「・」接）。都沒有回空字串。 */
function infoOf(cid: string): string {
  const el = document.querySelector(`[data-cid="${cid}"]`);
  if (!el) return '';
  // 進行中摘要未回時預留的那一列（.cpl-cells--wait）不算內容
  return [...el.querySelectorAll('.d2-cells:not(.cpl-cells--wait) .d2-cell')]
    .map((cell) => `${cell.querySelector('.d2-cell__k')?.textContent ?? ''} ${cell.querySelector('.d2-cell__v')?.textContent ?? ''}`)
    .join(DOT);
}

function card(partial: Partial<InAppListCard> & Pick<InAppListCard, 'cid' | 'name' | 'category' | 'phase'>): InAppListCard {
  return {
    sport: 'football', date: '',
    venue: '',
    firstMatchAt: null,
    line: null,
    mine: false,
    ended: partial.phase === 'done',
    statusMark: null,
    cover: '',
    ...partial,
  };
}

describe('站內卡文案與分類小標', () => {
  it('退回籌備（draft 且發布過，paused）：遮罩寫「已退回籌備中・暫不公開」（站長 12-09 更名）；沒發布過照舊「籌備中・尚未公開」', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    render(
      <InAppCardList
        cards={[
          card({ cid: 'ps', name: '退回的', category: 'league', phase: 'recruit', statusMark: 'draft', paused: true }),
          card({ cid: 'nw', name: '新草稿', category: 'league', phase: 'recruit', statusMark: 'draft' }),
        ]}
        ct={ct} status="all" onlyMine={false} showCreate={false}
        onStatus={() => {}} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}} />,
    );
    expect(document.querySelector('[data-cid="ps"] .cpl-draft-veil')?.textContent).toBe('已退回籌備中・暫不公開');
    expect(document.querySelector('[data-cid="nw"] .cpl-draft-veil')?.textContent).toBe('籌備中・尚未公開');
  });

  it('站長 11-24：給了分類列右邊那一格，狀態選單畫進那一格、不畫在篩選列；選了照常回報', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    const slotEl = document.createElement('div');
    document.body.appendChild(slotEl);
    const onStatus = vi.fn();
    render(
      <InAppCardList cards={[]} ct={ct} status="all" onlyMine={false} showCreate={false}
        onStatus={onStatus} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}} statusSlot={slotEl} />,
    );
    expect(slotEl.querySelector('.d2-dd')).toBeTruthy();
    expect(document.querySelector('.cpl-toolbar .d2-dd')).toBeNull();
    // 選「全部」時鈕上寫「狀態」（不和旁邊分類的「全部」重複），讀屏名稱仍帶目前選項；沒有篩選色
    const btn = slotEl.querySelector('.d2-dd__btn')!;
    expect(btn.textContent).toBe('狀態');
    expect(btn.getAttribute('aria-label')).toBe('狀態 全部');
    expect(btn.hasAttribute('data-on')).toBe(false);
    await pickStatus('live');
    expect(onStatus).toHaveBeenCalledWith('live');
    cleanup();
    render(
      <InAppCardList cards={[]} ct={ct} status="done" onlyMine={false} showCreate={false}
        onStatus={onStatus} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}} statusSlot={slotEl} />,
    );
    const on = slotEl.querySelector('.d2-dd__btn')!;
    expect(on.textContent).toBe('已結束');
    expect(on.hasAttribute('data-on')).toBe(true);
    slotEl.remove();
  });

  it('進行中用預覽句子；沒有下一場只寫場數；已結束不寫冠軍；分類是文字；沒有封面與圖', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    render(
      <InAppCardList
        cards={[
          card({
            cid: 'live',
            name: '示範盃五人制足球賽',
            category: 'cup',
            phase: 'live',
            date: `2027/01/09 ${EN} 01/10`,
            venue: '示範運動公園',
            line: { kind: 'live', count: 3, time: '14:30' },
          }),
          card({
            cid: 'count',
            name: '只剩場數',
            category: 'league',
            phase: 'live',
            line: { kind: 'today', count: 2 },
          }),
          card({
            cid: 'done',
            name: '秋季聯賽',
            category: 'league',
            phase: 'done',
            date: `2026/10/03 ${EN} 11/21`,
            line: null,
          }),
        ]}
        ct={ct}
        status="all"
        onlyMine={false}
        showCreate={false}
        onStatus={() => {}}
        onOnlyMine={() => {}}
        onCreate={() => {}}
        onOpen={() => {}}
      />,
    );
    // 站長 11-22（顧問 §3.565）：每一張都是記分板卡；重點句拆成數字格、分類在板的右上
    const live = document.querySelector('[data-cid="live"]');
    expect(live?.querySelector('.d2-sb.d2-sb--lit .d2-sb__st')?.textContent).toContain('進行中');
    expect(infoOf('live')).toBe(`下一場 14:30${DOT}今天 3場`);
    expect(live?.querySelector('.cpl-sb__cat')?.textContent).toBe('盃賽');
    expect(live?.querySelector('.cpl-meta__date')?.textContent).toBe(`2027/01/09 ${EN} 01/10`);
    expect(live?.querySelector('.cpl-meta__venue')?.textContent).toBe('示範運動公園');
    expect(document.querySelector('img, [class*="cover"], [class*="chip"], .tc-card, .tc-chip')).toBeNull();
    expect(infoOf('count')).toBe('今天 2場');
    const done = document.querySelector('[data-cid="done"]');
    expect(done?.classList.contains('ended')).toBe(true);
    expect(done?.querySelector('.d2-cells')).toBeNull();
    expect([...document.querySelectorAll('[data-cid]')].every((el) => el.classList.contains('cpl-card--board') && el.querySelector('.d2-sb'))).toBe(true);
    expect(statusOptions()).toHaveLength(5);
    const onlyMine = screen.getByRole('checkbox', { name: '只看我的' });
    expect(onlyMine.id).not.toBe('cpl-only-mine');
    expect(onlyMine.id.length).toBeGreaterThan(0);
    expect(document.querySelector('[class*="amber"]')).toBeNull();
  });
});

describe('卡板與狀態標籤（清-4）', () => {
  function list(cards: InAppListCard[], ct: ReturnType<typeof makeCompetitionsT>) {
    return (
      <InAppCardList
        cards={cards}
        ct={ct}
        status="all"
        onlyMine={false}
        showCreate
        onStatus={() => {}}
        onOnlyMine={() => {}}
        onCreate={() => {}}
        onOpen={() => {}}
      />
    );
  }

  it('兩場進行中：兩張都是亮燈記分板卡（狀態、分類、名稱、日期・場地、數字格）（站長 11-22 每張都是板）', async () => {
    const dict = await loadCompetitionsDict('zh-TW');
    render(
      <InAppCardList
        cards={[
          card({ cid: 'a', name: '甲盃', category: 'cup', phase: 'live', date: `2027/01/09 ${EN} 01/10`, venue: '示範球場', line: { kind: 'live', count: 3, time: '14:30' } }),
          card({ cid: 'b', name: '乙盃', category: 'league', phase: 'live', line: { kind: 'today', count: 2 } }),
        ]}
        ct={makeCompetitionsT(dict)}
        status="all"
        onlyMine={false}
        showCreate
        onStatus={() => {}}
        onOnlyMine={() => {}}
        onCreate={() => {}}
        onOpen={() => {}}
      />,
    );
    const boards = document.querySelectorAll('.cpl-card--board');
    expect(boards).toHaveLength(2);
    const a = document.querySelector('[data-inapp] > .cpl-card');
    expect(a?.getAttribute('data-cid')).toBe('a');
    expect(a?.querySelector('.d2-sb.d2-sb--lit')).toBeTruthy();
    expect(a?.querySelector('.d2-sb__st')?.textContent).toBe('進行中');
    expect(a?.querySelector('.cpl-sb__cat')?.textContent).toBe('盃賽');
    expect(a?.querySelector('.cpl-card__name')?.textContent).toBe('甲盃');
    expect(a?.querySelector('.cpl-meta__date')?.textContent).toBe(`2027/01/09 ${EN} 01/10`);
    expect(a?.querySelector('.cpl-meta__venue')?.textContent).toBe('示範球場');
    expect(a?.querySelector('.cpl-meta__cat')).toBeNull();
    expect(a?.querySelector('.d2-cell--now .d2-num')?.textContent).toBe('14:30');
    expect(infoOf('a')).toBe(`下一場 14:30${DOT}今天 3場`);
    expect(a?.querySelector('a')?.getAttribute('href')).toBe('/competitions/a');
    const b = document.querySelector('[data-cid="b"]');
    expect(b?.querySelector('.d2-sb.d2-sb--lit .d2-sb__st')?.textContent).toBe('進行中');
    expect(infoOf('b')).toBe('今天 2場');
    // 「建立賽事」在篩選列最後一個
    expect(document.querySelector('.cpl-toolbar')?.lastElementChild?.textContent).toBe('建立賽事');
  });

  it('預熱、招募當板不亮燈；數字格是距開賽 N 天、報名截止日期時間', async () => {
    const dict = await loadCompetitionsDict('zh-TW');
    const ct = makeCompetitionsT(dict);
    const one = (c: InAppListCard) => (
      <InAppCardList cards={[c]} ct={ct} status="all" onlyMine={false} showCreate={false}
        onStatus={() => {}} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}} />
    );
    const view = render(one(card({ cid: 'w', name: '預熱', category: 'league', phase: 'warm', line: { kind: 'warm', days: 3 } })));
    expect(document.querySelector('.d2-sb')).toBeTruthy();
    expect(document.querySelector('.d2-sb--lit')).toBeNull();
    expect(infoOf('w')).toBe('距開賽 3天');
    view.rerender(one(card({ cid: 'r', name: '招募', category: 'league', phase: 'recruit', line: { kind: 'deadline', date: '12/20 23:59' } })));
    expect(document.querySelector('.d2-sb__st')?.textContent).toBe('招募中');
    expect(document.querySelector('.d2-num')?.textContent).toBe('12/20 23:59');
    expect(infoOf('r')).toBe('報名截止 12/20 23:59');
  });

  it('狀態底色（站長 12-09）：卡上帶 data-st 四類，延期算尚未開始、取消獨立；狀態字照樣寫在膠囊', async () => {
    const dict = await loadCompetitionsDict('zh-TW');
    const ct = makeCompetitionsT(dict);
    render(
      <InAppCardList
        cards={[
          card({ cid: 'l', name: '進行', category: 'cup', phase: 'live' }),
          card({ cid: 'r', name: '招募', category: 'league', phase: 'recruit' }),
          card({ cid: 'p', name: '延期', category: 'league', phase: 'live', statusMark: 'postponed' }),
          card({ cid: 'd', name: '結束', category: 'league', phase: 'done', ended: true }),
          card({ cid: 'c', name: '取消', category: 'friendly', phase: 'done', ended: true, statusMark: 'cancelled' }),
        ]}
        ct={ct} status="all" onlyMine={false} showCreate={false}
        onStatus={() => {}} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}} />,
    );
    const st = (cid: string) => document.querySelector(`[data-cid="${cid}"]`)?.getAttribute('data-st');
    expect(['l', 'r', 'p', 'd', 'c'].map(st)).toEqual(['live', 'upcoming', 'upcoming', 'done', 'cancelled']);
    expect(document.querySelector('[data-cid="p"] .d2-sb__st')?.textContent).toBe('已延期');
    expect(document.querySelector('[data-cid="c"] .d2-sb__st')?.textContent).toBe('已取消');
  });

  it('已延期、已取消：板上狀態寫已延期／已取消、不亮燈、不畫數字格', async () => {
    const dict = await loadCompetitionsDict('zh-TW');
    render(
      <InAppCardList
        cards={[
          card({ cid: 'pp', name: '延期', category: 'league', phase: 'warm', statusMark: 'postponed', line: { kind: 'warm', days: 3 } }),
          card({ cid: 'cc', name: '取消', category: 'league', phase: 'done', statusMark: 'cancelled' }),
        ]}
        ct={makeCompetitionsT(dict)}
        status="all"
        onlyMine={false}
        showCreate={false}
        onStatus={() => {}}
        onOnlyMine={() => {}}
        onCreate={() => {}}
        onOpen={() => {}}
      />,
    );
    expect(document.querySelector('[data-cid="pp"] .d2-sb__st')?.textContent).toBe('已延期');
    expect(document.querySelector('[data-cid="pp"] .d2-cells')).toBeNull();
    expect(document.querySelector('[data-cid="cc"] .d2-sb__st')?.textContent).toBe('已取消');
    expect(document.querySelector('.d2-sb--lit')).toBeNull();
  });

  it('未發布（站長 12-01 看預覽後改）：有沒有封面都在板內最後放一層整張遮罩寫「籌備中・尚未公開」、膠囊不畫；仍在連結內可點；不畫數字格、沒有招募光軌', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    const onOpen = vi.fn((_cid: string, e: Event) => e.preventDefault());
    const onDelete = vi.fn();
    render(
      <InAppCardList
        cards={[
          card({ cid: 'dc', name: '有封面草稿', category: 'cup', phase: 'recruit', statusMark: 'draft', cover: 'https://firebasestorage.googleapis.com/x.webp', line: { kind: 'deadline', date: '12/31' } }),
          card({ cid: 'dn', name: '沒封面草稿', category: 'league', phase: 'recruit', statusMark: 'draft' }),
          card({ cid: 'nm', name: '一般卡', category: 'league', phase: 'recruit' }),
        ]}
        ct={ct} status="all" onlyMine={false} showCreate={false}
        onStatus={() => {}} onOnlyMine={() => {}} onCreate={() => {}} onOpen={onOpen} onDelete={onDelete}
      />,
    );
    for (const cid of ['dc', 'dn']) {
      const el = document.querySelector(`[data-cid="${cid}"]`)!;
      expect(el.getAttribute('data-mark')).toBe('draft');
      const veil = el.querySelector('.cpl-card__link .d2-sb > .cpl-draft-veil');
      expect(veil?.textContent).toBe('籌備中・尚未公開');
      // 遮罩是板裡最後一個子元素（疊在名稱、日期上面）
      expect(veil?.parentElement?.lastElementChild).toBe(veil);
      expect(el.querySelector('.d2-sb__st')).toBeNull();
      expect(el.querySelector('.d2-cells')).toBeNull();
      expect(el.querySelector('.cpl-fx-slot')).toBeNull();
    }
    expect(document.querySelector('[data-cid="dc"] .cpl-sb__img')).not.toBeNull();
    expect(document.querySelector('[data-cid="nm"] .cpl-draft-veil')).toBeNull();
    // 點遮罩上的字：事件冒泡到連結，照樣開詳情頁（jsdom 不算 pointer-events，CSS 那條另由截圖與審查確認）
    fireEvent.click(document.querySelector('[data-cid="dn"] .cpl-draft-veil')!);
    expect(onOpen).toHaveBeenCalledWith('dn', expect.anything());
    fireEvent.click(document.querySelector('[data-cid="dc"] .cpl-draft-veil')!);
    expect(onOpen).toHaveBeenCalledWith('dc', expect.anything());
    // 管理員刪除鈕（站長保留）：在卡片上、連結外面，按了刪的是這一張（Opus 增量審 P3-2）
    const del = document.querySelector<HTMLButtonElement>('[data-cid="dc"] > .cpl-del');
    expect(del).not.toBeNull();
    expect(del!.closest('.cpl-card__link')).toBeNull();
    fireEvent.click(del!);
    expect(onDelete).toHaveBeenCalledWith('dc', '有封面草稿');
  });

  it('沒有日期的舊「我的賽事」：板上只有分類與名稱，沒有日期列與數字格', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    render(list([card({ cid: 'n', name: '只有名稱', category: 'friendly', phase: null })], ct));
    expect(document.querySelector('[data-cid="n"] .cpl-sb__cat')?.textContent).toBe('友誼賽');
    expect(document.querySelector('[data-cid="n"] .d2-sb__st')?.textContent).toBe('');
    expect(document.querySelector('[data-cid="n"] .cpl-meta')).toBeNull();
    expect(document.querySelector('[data-cid="n"] .d2-cells')).toBeNull();
  });
});

describe('站內清單篩選不重讀', () => {
  function repoFor() {
    return createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      mine: {
        uid_member: [{ id: 'm1', cid: 'mine_only', roles: ['host'], host: true, name: '只屬於我', category: 'cup' }],
      },
      competitions: [
        competition({ id: 'rec_lg', name: '招募聯賽', category: 'league', hostType: 'personal', hostTeamId: null }),
        competition({
          id: 'warm_cup',
          name: '預熱盃',
          category: 'cup',
          hostType: 'personal',
          hostTeamId: null,
          regCloseAt: taipeiMs(2026, 12, 9, 23, 59),
          firstMatchAt: taipeiMs(2026, 12, 13, 9, 0),
          lastMatchAt: taipeiMs(2026, 12, 14, 18, 0),
        }),
        competition({
          id: 'live_fr',
          name: '進行友誼',
          category: 'friendly',
          hostType: 'personal',
          hostTeamId: null,
          regCloseAt: taipeiMs(2026, 12, 1, 23, 59),
          firstMatchAt: NOW - 60 * 60 * 1000,
          lastMatchAt: NOW + 24 * 60 * 60 * 1000,
        }),
        competition({
          id: 'done_lg',
          name: '結束聯賽',
          category: 'league',
          hostType: 'personal',
          hostTeamId: null,
          regCloseAt: taipeiMs(2026, 9, 1, 23, 59),
          firstMatchAt: taipeiMs(2026, 10, 3, 8, 0),
          lastMatchAt: taipeiMs(2026, 11, 21, 18, 0),
        }),
      ],
    });
  }

  it('預設全部（站長 11-22），切狀態、分類、只看我的都不加查詢', async () => {
    const repo = repoFor();
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    const view = render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(await screen.findByText('招募聯賽')).toBeTruthy();
    const options = statusOptions();
    expect(options.map((option) => option.textContent)).toEqual(['全部', '進行中', '尚未開始', '已結束', '已取消']);
    expect(options.map((option) => option.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    expect(document.querySelector('[data-cid="done_lg"]')).toBeTruthy();

    const rec = document.querySelector('[data-cid="rec_lg"]');
    expect(rec?.querySelector('.cpl-meta__date')?.textContent).toBe(`2027/01/09 ${EN} 01/10`);
    expect(rec?.querySelector('.cpl-meta__venue')?.textContent).toBe('示範球場');
    expect(infoOf('rec_lg')).toBe('報名截止 12/20 23:59');
    expect(rec?.querySelector('.d2-sb__st')?.textContent).toContain('招募中');

    const live = document.querySelector('[data-cid="live_fr"]');
    expect(live?.querySelector('.d2-sb--lit .d2-sb__st')?.textContent).toContain('進行中');
    // 摘要還沒回：不畫數字格，只預留那一列的高度
    expect(infoOf('live_fr')).toBe('');
    expect(live?.querySelector('.cpl-cells--wait')).not.toBeNull();
    expect(live?.querySelector('img')).toBeNull();
    expect(screen.getByText('只屬於我')).toBeTruthy();
    expect(screen.getByRole('button', { name: '建立賽事' })).toBeTruthy();
    // 站內按鈕元件，不是舊站 primary-btn（B 前台沒有那套樣式，會變瀏覽器原生灰框；顧問 §3.294 P2-3）
    expect(screen.getByRole('button', { name: '建立賽事' }).className).toContain('ui-button');

    await waitFor(() => {
      expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1);
    });
    const reads = repo.calls().slice();
    // getCompetition：「只屬於我」是我主辦、不在公開清單的賽事，讀根文件拿封面（站長 12-01 未發布封面）
    expect(reads).toEqual(['getLaunch', 'listMine', 'listPublic', 'getCompetition', 'getSummaryShard']);

    // 每張都是記分板卡（站長 11-22）：進行中那張今天沒有場次仍在最上面、預留數字格高度；預熱中那張也是板、不亮燈。
    expect(document.querySelector('[data-inapp] > .cpl-card')?.getAttribute('data-cid')).toBe('live_fr');
    const warm = document.querySelector('[data-cid="warm_cup"]');
    expect(warm?.classList.contains('cpl-card--board')).toBe(true);
    expect(warm?.querySelector('.d2-sb--lit')).toBeNull();
    expect(warm?.querySelector('.d2-sb__st')?.textContent).toBe('預熱中');
    expect(warm?.querySelector('.cpl-sb__cat')?.textContent).toBe('盃賽');
    expect(infoOf('warm_cup')).toBe('距開賽 3天');
    expect(document.querySelectorAll('.cpl-card--board')).toHaveLength(document.querySelectorAll('.cpl-card').length);

    // 尚未開始（站長 12-09）：招募中與預熱中都在，進行中、已結束不在
    await pickStatus('upcoming');
    expect(document.querySelector('[data-cid="warm_cup"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="rec_lg"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="live_fr"]')).toBeNull();
    expect(document.querySelector('[data-cid="done_lg"]')).toBeNull();

    await pickStatus('done');
    const done = document.querySelector('[data-cid="done_lg"]');
    expect(done?.classList.contains('ended')).toBe(true);
    expect(done?.querySelector('.d2-sb__st')?.textContent).toContain('已結束');
    expect(done?.querySelector('.d2-cells')).toBeNull();
    expect(document.querySelector('[data-cid="warm_cup"]')).toBeNull();

    await pickStatus('all');
    expect(document.querySelector('[data-cid="done_lg"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="rec_lg"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="mine_only"]')).toBeTruthy();

    await pickStatus('cancelled');
    expect(document.querySelector('[data-cid="done_lg"]')).toBeNull();
    await pickStatus('all');
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    expect(screen.getByText('只屬於我')).toBeTruthy();
    expect(document.querySelector('[data-cid="rec_lg"]')).toBeNull();
    expect(document.querySelector('[data-cid="warm_cup"]')).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    view.rerender(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection tab="cup" />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(document.querySelector('[data-cid="warm_cup"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="mine_only"]')).toBeTruthy();
    expect(document.querySelector('[data-cid="rec_lg"]')).toBeNull();
    expect(document.querySelector('[data-cid="live_fr"]')).toBeNull();
    expect(repo.calls()).toEqual(reads);
  });
});

function shardRow(partial: Partial<SummaryEntry> & Pick<SummaryEntry, 'id' | 'k' | 'st'>): SummaryEntry {
  return {
    dv: 'dv',
    r: 1,
    no: 1,
    v: null,
    h: { id: 'h', n: '主' },
    a: { id: 'a', n: '客' },
    s: [0, 0],
    wo: null,
    ...partial,
  };
}

function liveDoc(id: string, name: string, category: 'league' | 'cup' | 'friendly') {
  return competition({
    id,
    name,
    category,
    hostType: 'personal',
    hostTeamId: null,
    regCloseAt: taipeiMs(2026, 12, 1, 23, 59),
    firstMatchAt: NOW - 60 * 60 * 1000,
    lastMatchAt: NOW + 24 * 60 * 60 * 1000,
  });
}

describe('進行中卡當日摘要', () => {
  const shard = summaryShardIdOf(NOW);

  function section(repo: ReturnType<typeof createFakeCpRepo>, tab: 'all' | 'league' | 'cup' | 'friendly' = 'all', active = true) {
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    return (
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection tab={tab} active={active} />
        </CpEnvProvider>
      </LocationProvider>
    );
  }

  it('cpMine 的 hidden 鏡像（站長 11-30 第 6 項）：下架的名稱卡不出、也不為它讀根文件；主辦身分寫入抽屜線索', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [] });
    repo.listMine = async () => [
      { id: 'gone', cid: 'gone', roles: ['host'], host: true, name: '下架我的', hidden: true, category: 'league' },
      { id: 'kept', cid: 'kept', roles: ['player'], host: false, name: '還在的', category: 'league' },
    ];
    const asked: string[] = [];
    const orig = repo.getCompetition.bind(repo);
    repo.getCompetition = async (cid: string) => {
      asked.push(cid);
      return orig(cid);
    };
    render(section(repo));
    expect(await screen.findByText('還在的')).toBeTruthy();
    expect(screen.queryByText('下架我的')).toBeNull();
    expect(asked).not.toContain('gone');
    expect(localStorage.getItem(`fcb:cpManage:${memberActor.uid}`)).toBe('1');
    localStorage.clear();
  });

  it('未發布（站長 12-01）：我主辦、不在公開清單的賽事讀根文件，卡上有封面與遮罩；公開清單裡的與只是球員的不另讀', async () => {
    const cover = { url: 'https://firebasestorage.googleapis.com/o.webp', thumb: 'https://firebasestorage.googleapis.com/t.webp', card: 'https://firebasestorage.googleapis.com/c.webp' };
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        competition({ id: 'pub', name: '公開的', visibility: 'public', status: 'published' }),
        competition({ id: 'drf', name: '我的草稿', visibility: 'public', status: 'draft', cover }),
      ],
    });
    repo.listMine = async () => [
      { id: 'pub', cid: 'pub', roles: ['host'], host: true, name: '公開的', category: 'league' },
      { id: 'drf', cid: 'drf', roles: ['host'], host: true, name: '我的草稿', category: 'league' },
      { id: 'ply', cid: 'ply', roles: ['player'], host: false, name: '我參加的', category: 'league' },
    ];
    const asked: string[] = [];
    const orig = repo.getCompetition.bind(repo);
    repo.getCompetition = async (cid: string) => {
      asked.push(cid);
      return orig(cid);
    };
    render(section(repo));
    expect(await screen.findByText('我的草稿')).toBeTruthy();
    const el = document.querySelector('[data-cid="drf"]')!;
    expect(el.getAttribute('data-mark')).toBe('draft');
    expect(el.querySelector('.cpl-sb__img')?.getAttribute('src')).toBe(cover.card);
    expect(el.querySelector('.cpl-draft-veil')?.textContent).toBe('籌備中・尚未公開');
    expect(asked).toEqual(['drf']);
    localStorage.clear();
  });

  it('我主辦、不在公開清單的賽事一次最多讀 MINE_HOST_DOC_READS 份，其餘照舊只出名稱卡', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [] });
    const n = MINE_HOST_DOC_READS + 3;
    repo.listMine = async () => Array.from({ length: n }, (_, i) => (
      { id: `h${i}`, cid: `h${i}`, roles: ['host' as const], host: true, name: `主辦${i}`, category: 'league' as const }
    ));
    const asked: string[] = [];
    repo.getCompetition = async (cid: string) => {
      asked.push(cid);
      return null;
    };
    render(section(repo));
    expect(await screen.findByText(`主辦${n - 1}`)).toBeTruthy();
    expect(asked).toHaveLength(MINE_HOST_DOC_READS);
    localStorage.clear();
  });

  it('沒名稱的主辦列走原本的讀文件路徑、不佔 10 份名額（Opus 審 P3-1）；共同主辦也讀', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [] });
    const blanks = Array.from({ length: MINE_HOST_DOC_READS }, (_, i) => (
      { id: `b${i}`, cid: `b${i}`, roles: ['host' as MineRole], host: true, name: '', category: 'league' as const }
    ));
    repo.listMine = async () => [
      ...blanks,
      { id: 'co', cid: 'co', roles: ['coHost' as MineRole], host: false, name: '共同主辦的', category: 'league' as const },
    ];
    const asked: string[] = [];
    repo.getCompetition = async (cid: string) => {
      asked.push(cid);
      return null;
    };
    render(section(repo));
    expect(await screen.findByText('共同主辦的')).toBeTruthy();
    expect(asked).toContain('co');
    expect(asked).toHaveLength(MINE_HOST_DOC_READS + 1);
    localStorage.clear();
  });

  it.each([
    ['只有下架', { hidden: true, hiddenReason: '示範' }],
    ['只有刪到一半', { deletingAt: NOW - 60_000 }],
  ])('讀到%s的根文件：不帶文件，照舊出名稱卡（續刪入口，顧問 §3.1048）', async (_label, patch) => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [competition({ id: 'stk', name: '文件上的名稱', status: 'draft', ...patch })],
    });
    repo.listMine = async () => [{ id: 'stk', cid: 'stk', roles: ['host'], host: true, name: '索引上的名稱', category: 'league' }];
    render(section(repo));
    expect(await screen.findByText('索引上的名稱')).toBeTruthy();
    expect(document.querySelector('[data-cid="stk"]')?.getAttribute('data-phase')).toBe('unknown');
    localStorage.clear();
  });

  it('日期已進入比賽期間的草稿不讀當日摘要（Opus 審 P3-5）', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        competition({ id: 'dlive', name: '開打日的草稿', status: 'draft', firstMatchAt: NOW - 3_600_000, lastMatchAt: NOW + 86_400_000 }),
        // 對照：同時段已發布的進行中賽事，讀它的摘要片之後再檢查草稿沒有被讀
        competition({ id: 'plive', name: '開打日的公開賽', visibility: 'public', status: 'published', firstMatchAt: NOW - 3_600_000, lastMatchAt: NOW + 86_400_000 }),
      ],
    });
    repo.listMine = async () => [{ id: 'dlive', cid: 'dlive', roles: ['host'], host: true, name: '開打日的草稿', category: 'league' }];
    const shardOf: string[] = [];
    const orig = repo.getSummaryShard.bind(repo);
    repo.getSummaryShard = async (cid: string, shardId: string) => {
      shardOf.push(cid);
      return orig(cid, shardId);
    };
    render(section(repo));
    expect(await screen.findByText('開打日的草稿')).toBeTruthy();
    await waitFor(() => expect(shardOf).toContain('plive'));
    expect(document.querySelector('[data-cid="dlive"]')?.getAttribute('data-mark')).toBe('draft');
    expect(shardOf).not.toContain('dlive');
    localStorage.clear();
  });

  it('只讀畫面上的進行中卡；再出現不重讀；空片留空；沒有下一場只寫場數', async () => {
    const seen: string[] = [];
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        liveDoc('live_lg', '進行聯賽', 'league'),
        liveDoc('live_cup', '進行盃', 'cup'),
        liveDoc('live_empty', '空片友誼', 'friendly'),
        competition({
          id: 'done_lg',
          name: '結束聯賽',
          category: 'league',
          hostType: 'personal',
          hostTeamId: null,
          regCloseAt: taipeiMs(2026, 9, 1, 23, 59),
          firstMatchAt: taipeiMs(2026, 10, 3, 8, 0),
          lastMatchAt: taipeiMs(2026, 11, 21, 18, 0),
        }),
      ],
      summary: {
        live_lg: [{
          id: shard,
          entries: [
            shardRow({ id: 'past', k: NOW - 60 * 60 * 1000, st: 'scheduled' }),
            shardRow({ id: 'next', k: NOW + 2 * 60 * 60 * 1000, st: 'scheduled' }),
            shardRow({ id: 'skip', k: NOW + 3 * 60 * 60 * 1000, st: 'live' }),
          ],
        }],
        live_cup: [{
          id: shard,
          entries: [
            shardRow({ id: 'gone', k: NOW - 30 * 60 * 1000, st: 'finished' }),
            shardRow({ id: 'tbd', k: null, st: 'scheduled' }),
          ],
        }],
        live_empty: [{ id: shard, entries: [] }],
      },
    });
    const orig = repo.getSummaryShard.bind(repo);
    repo.getSummaryShard = async (cid, shardId) => {
      seen.push(`${cid}:${shardId}`);
      return orig(cid, shardId);
    };
    const view = render(section(repo, 'league'));
    expect(await screen.findByText('進行聯賽')).toBeTruthy();
    await waitFor(() => {
      expect(seen).toEqual([`live_lg:${shard}`]);
      // 只有它一張，摘要回來後是亮燈的卡板：數字格「下一場 14:00」「今天 3 場」。
      expect(infoOf('live_lg')).toBe(`下一場 14:00${DOT}今天 3場`);
    });
    expect(document.querySelector('[data-cid="live_lg"] .d2-sb--lit')).toBeTruthy();
    expect(document.querySelector('[data-cid="live_cup"]')).toBeNull();
    expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1);
    expect(repo.calls().filter((name) => name !== 'getSummaryShard')).toEqual(['getLaunch', 'listMine', 'listPublic']);

    view.rerender(section(repo, 'all'));
    await waitFor(() => {
      expect(seen).toEqual([
        `live_lg:${shard}`,
        `live_cup:${shard}`,
        `live_empty:${shard}`,
      ]);
      // 每張都是記分板卡：有摘要的畫數字格；空片那張不畫、維持預留高度。
      expect(infoOf('live_cup')).toBe('今天 2場');
      expect(infoOf('live_lg')).toBe(`下一場 14:00${DOT}今天 3場`);
      expect(infoOf('live_empty')).toBe('');
      expect(document.querySelector('[data-cid="live_empty"] .cpl-cells--wait')).not.toBeNull();
    });
    // 預設全部（站長 11-22）：已結束的卡在畫面上，但不讀當日摘要。
    expect(document.querySelector('[data-cid="done_lg"]')).not.toBeNull();
    expect(seen.some((row) => row.startsWith('done_lg'))).toBe(false);
    expect(repo.calls()).toHaveLength(3 + 3);

    view.rerender(section(repo, 'league'));
    view.rerender(section(repo, 'all'));
    await pickStatus('done');
    await pickStatus('all');
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(seen).toEqual([
      `live_lg:${shard}`,
      `live_cup:${shard}`,
      `live_empty:${shard}`,
    ]);
    expect(repo.calls().some((name) => name === 'listSummary' || name === 'listStandings' || name === 'listMatches' || name === 'listEntriesForCrest')).toBe(false);
  });

  it('來源由外部切回站內（active false→true）後 repo.calls() 不增加', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [liveDoc('live_fr', '進行友誼', 'friendly')],
      summary: {
        live_fr: [{ id: shard, entries: [shardRow({ id: 'n', k: NOW + 60 * 60 * 1000, st: 'scheduled' })] }],
      },
    });
    const view = render(section(repo, 'all', true));
    expect(await screen.findByText('進行友誼')).toBeTruthy();
    await waitFor(() => {
      expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1);
      expect(infoOf('live_fr')).toBe(`下一場 13:00${DOT}今天 1場`);
    });
    view.rerender(section(repo, 'all', false));
    expect(document.querySelector('[data-inapp]')).toBeNull();
    const reads = repo.calls().slice();
    view.rerender(section(repo, 'all', true));
    expect(await screen.findByText('進行友誼')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(repo.calls()).toEqual(reads);
  });

  it('一開始停在外部不讀摘要片，切到站內才補讀畫面上的進行中卡', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [liveDoc('live_fr', '進行友誼', 'friendly')],
    });
    const view = render(section(repo, 'all', false));
    await waitFor(() => expect(repo.calls()).toEqual(['getLaunch', 'listMine', 'listPublic']));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(repo.calls().some((name) => name === 'getSummaryShard')).toBe(false);
    view.rerender(section(repo, 'all', true));
    await waitFor(() => expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1));
    const reads = repo.calls().slice();
    view.rerender(section(repo, 'all', false));
    view.rerender(section(repo, 'all', true));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(repo.calls()).toEqual(reads);
  });

  it('當日摘要失敗不快取，卡片再出現會重讀', async () => {
    let fail = true;
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [liveDoc('live_fr', '進行友誼', 'friendly')],
      summary: {
        live_fr: [{ id: shard, entries: [shardRow({ id: 'n', k: NOW + 60 * 60 * 1000, st: 'scheduled' })] }],
      },
    });
    const orig = repo.getSummaryShard.bind(repo);
    repo.getSummaryShard = async (cid, shardId) => {
      const rows = await orig(cid, shardId);
      if (fail) throw new Error('shard');
      return rows;
    };
    render(section(repo));
    expect(await screen.findByText('進行友誼')).toBeTruthy();
    await waitFor(() => expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(infoOf('live_fr')).toBe('');
    await pickStatus('upcoming');
    fail = false;
    await pickStatus('all');
    await waitFor(() => {
      expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(2);
      expect(infoOf('live_fr')).toBe(`下一場 13:00${DOT}今天 1場`);
    });
  });

  it('進行中排最上面；摘要回來（空片）也不換位置、不換版面（每張都是板，取代原本只挑一張卡板）；讀取次數不變', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        competition({
          id: 'warm_cup',
          name: '預熱盃',
          category: 'cup',
          hostType: 'personal',
          hostTeamId: null,
          regCloseAt: taipeiMs(2026, 12, 1, 23, 59),
          firstMatchAt: taipeiMs(2027, 2, 1, 8, 0),
          lastMatchAt: taipeiMs(2027, 2, 2, 18, 0),
        }),
        liveDoc('live_fr', '進行友誼', 'friendly'),
      ],
      summary: { live_fr: [{ id: shard, entries: [] }] },
    });
    const orig = repo.getSummaryShard.bind(repo);
    repo.getSummaryShard = async (cid, shardId) => {
      await gate;
      return orig(cid, shardId);
    };
    const order = (): string[] => [...document.querySelectorAll('[data-cid]')].map((el) => el.getAttribute('data-cid') ?? '');
    render(section(repo));
    expect(await screen.findByText('進行友誼')).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(order()).toEqual(['live_fr', 'warm_cup']);
    const before = document.querySelector('[data-cid="live_fr"] .d2-sb')?.className;
    release();
    await waitFor(() => expect(repo.calls().filter((name) => name === 'getSummaryShard')).toHaveLength(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(order()).toEqual(['live_fr', 'warm_cup']);
    expect(document.querySelector('[data-cid="live_fr"] .d2-sb')?.className).toBe(before);
  });
});

// 站長 11-21 預設站內後，站內 0 場時訪客第一眼不能是空白（顧問 11-21）：一行空狀態，沿用 cpl-xmsg，不加副標。
describe('站內 0 場的空狀態', () => {
  it('公開清單 0 場（訪客）：篩選列照畫，下面一行「目前沒有賽事」', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [] });
    const env = { actor: { ...memberActor, uid: null }, repo, actions: idleActions(), now: NOW };
    render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    const msg = await screen.findByText('目前沒有賽事');
    expect(msg.tagName).toBe('P');
    expect(msg.className).toBe('cpl-xmsg');
    expect(document.querySelectorAll('.cpl-xmsg')).toHaveLength(1);
    expect(document.querySelector('[data-inapp="competitions"] .cpl-toolbar')).toBeTruthy();
    expect(document.querySelector('[data-cid]')).toBeNull();
  });

  it('運動選單（站長 12-23）：照賽事的運動標籤篩，沒標籤＝足球；沒有這項運動改畫賽事頁給的內容；切換不重讀；讀取失敗仍優先說失敗', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        competition({ id: 'pub', name: '舊的足球賽', category: 'league', hostType: 'personal', hostTeamId: null }),
        competition({ id: 'bb', name: '籃球盃', category: 'cup', sportTag: 'basketball', hostType: 'personal', hostTeamId: null }),
      ],
      mine: { [memberActor.uid!]: [{ id: 'm1', cid: 'm1', roles: ['player'], host: false, name: '只有名稱的籃球賽', category: 'league', sportTag: 'basketball' }] },
    });
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    const page = (sport: string, tab: 'all' | 'league' = 'all') => (
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection tab={tab} sport={sport} sportEmpty={sport === 'all' ? null : <p>目前沒有這項賽事</p>} />
        </CpEnvProvider>
      </LocationProvider>
    );
    const cids = () => Array.from(document.querySelectorAll('[data-cid]')).map((el) => el.getAttribute('data-cid')).sort();
    const view = render(page('all'));
    expect(await screen.findByText('舊的足球賽')).toBeTruthy();
    expect(cids()).toEqual(['bb', 'm1', 'pub']);
    const calls = repo.calls().length;
    view.rerender(page('basketball'));
    expect(cids()).toEqual(['bb', 'm1']);
    view.rerender(page('football'));
    expect(cids()).toEqual(['pub']);
    view.rerender(page('tennis'));
    expect(screen.getByText('目前沒有這項賽事').closest('.cpl-xmsg')).toBeTruthy();
    expect(document.querySelectorAll('.cpl-xmsg')).toHaveLength(1);
    expect(cids()).toEqual([]);
    expect(screen.getByRole('button', { name: '建立賽事' })).toBeTruthy();
    expect(repo.calls().length).toBe(calls);

    view.rerender(
      <InAppCardList
        cards={[]} ct={(key: string) => key} status="all" onlyMine={false} showCreate={false}
        onStatus={() => {}} onOnlyMine={() => {}} onCreate={() => {}} onOpen={() => {}}
        sportEmpty={<p>目前沒有網球賽事</p>} onRetry={() => {}}
      />,
    );
    expect(screen.getByRole('alert').textContent).toContain('loadFailed');
    expect(screen.queryByText('目前沒有網球賽事')).toBeNull();
  });

  it('CP-PO-10：有賽事但只看我的後 0 筆時顯示沒有符合條件的賽事', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [competition({ id: 'pub', name: '公開招募', category: 'league', hostType: 'personal', hostTeamId: null })],
    });
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(await screen.findByText('公開招募')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    expect(await screen.findByText('沒有符合條件的賽事')).toBeTruthy();
    expect(screen.queryByText('目前沒有賽事')).toBeNull();
  });

  it('顯示籌備中（站長 12-07）：排在只看我的右邊、預設開著全部顯示；關掉隱藏籌備中；和只看我的同時作用；都不重讀', async () => {
    const repo = createFakeCpRepo({
      launch: { isPublic: true, bannedWords: [] },
      competitions: [
        competition({ id: 'pub', name: '公開招募', status: 'published' }),
        competition({ id: 'myp', name: '我的公開賽', status: 'published' }),
        competition({ id: 'drf', name: '我的草稿', visibility: 'public', status: 'draft' }),
      ],
    });
    repo.listMine = async () => [
      { id: 'myp', cid: 'myp', roles: ['host'], host: true, name: '我的公開賽', category: 'league' },
      { id: 'drf', cid: 'drf', roles: ['host'], host: true, name: '我的草稿', category: 'league' },
    ];
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(await screen.findByText('我的草稿')).toBeTruthy();
    const shown = () => [...document.querySelectorAll('[data-cid]')].map((el) => el.getAttribute('data-cid')).sort();
    const toggles = [...document.querySelectorAll('.cpl-toolbar .cpl-sw')].map((el) => el.textContent);
    expect(toggles).toEqual(['只看我的', '顯示籌備中']);
    const showDraft = () => screen.getByRole('checkbox', { name: '顯示籌備中' }) as HTMLInputElement;
    expect(showDraft().checked).toBe(true);
    expect(shown()).toEqual(['drf', 'myp', 'pub']);
    localStorage.clear();
    const calls = repo.calls().length;

    fireEvent.click(showDraft());
    await waitFor(() => expect(shown()).toEqual(['myp', 'pub']));
    expect(showDraft().checked).toBe(false);

    fireEvent.click(screen.getByRole('checkbox', { name: '只看我的' }));
    await waitFor(() => expect(shown()).toEqual(['myp']));

    fireEvent.click(showDraft());
    await waitFor(() => expect(shown()).toEqual(['drf', 'myp']));
    expect(repo.calls().length).toBe(calls);
    localStorage.clear();
  });

  it('顯示籌備中（站長 12-07 改）：清單沒有籌備中的卡就不畫開關，只看我的照畫', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [competition({ id: 'pub', name: '公開招募', status: 'published' })] });
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(await screen.findByText('公開招募')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: '只看我的' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: '顯示籌備中' })).toBeNull();
    expect(document.querySelectorAll('.cpl-toolbar .cpl-sw')).toHaveLength(1);
    localStorage.clear();
  });

  it('顯示籌備中關掉後清單沒卡：說沒有符合條件的賽事', async () => {
    const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [competition({ id: 'drf', name: '我的草稿', visibility: 'public', status: 'draft' })] });
    repo.listMine = async () => [{ id: 'drf', cid: 'drf', roles: ['host'], host: true, name: '我的草稿', category: 'league' }];
    const env = { actor: memberActor, repo, actions: idleActions(), now: NOW };
    render(
      <LocationProvider>
        <CpEnvProvider value={env}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>,
    );
    expect(await screen.findByText('我的草稿')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: '顯示籌備中' }));
    expect(await screen.findByText('沒有符合條件的賽事')).toBeTruthy();
    localStorage.clear();
  });

  describe('顯示籌備中本機記憶（站長 12-07：要在本機記住用戶的選項）', () => {
    const KEY = (uid: string) => `fcb:cpShowDraft:${uid}`;
    const draftRepo = () => {
      const repo = createFakeCpRepo({
        launch: { isPublic: true, bannedWords: [] },
        competitions: [
          competition({ id: 'pub', name: '公開招募', status: 'published' }),
          competition({ id: 'drf', name: '我的草稿', visibility: 'public', status: 'draft' }),
        ],
      });
      repo.listMine = async () => [{ id: 'drf', cid: 'drf', roles: ['host'], host: true, name: '我的草稿', category: 'league' }];
      return repo;
    };
    const view = (repo: ReturnType<typeof createFakeCpRepo>, actor: typeof memberActor) => (
      <LocationProvider>
        <CpEnvProvider value={{ actor, repo, actions: idleActions(), now: NOW }}>
          <InAppSection />
        </CpEnvProvider>
      </LocationProvider>
    );
    const shown = () => [...document.querySelectorAll('[data-cid]')].map((el) => el.getAttribute('data-cid')).sort();
    const toggle = () => screen.getByRole('checkbox', { name: '顯示籌備中' }) as HTMLInputElement;

    afterEach(() => {
      vi.restoreAllMocks();
      localStorage.clear();
    });

    it('關掉後記在本機（依 uid）；重新 render 沿用關、開關照畫；切換都不重讀', async () => {
      localStorage.clear();
      const repo = draftRepo();
      render(view(repo, memberActor));
      expect(await screen.findByText('我的草稿')).toBeTruthy();
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBeNull();
      const calls = repo.calls().length;
      fireEvent.click(toggle());
      await waitFor(() => expect(shown()).toEqual(['pub']));
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('0');
      expect(repo.calls().length).toBe(calls);
      cleanup();

      render(view(draftRepo(), memberActor));
      expect(await screen.findByText('公開招募')).toBeTruthy();
      expect(toggle().checked).toBe(false);
      expect(shown()).toEqual(['pub']);
      fireEvent.click(toggle());
      await waitFor(() => expect(shown()).toEqual(['drf', 'pub']));
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('1');
    });

    it('不同登入者各自獨立：換登入者讀新登入者自己的值，沒記就預設開', async () => {
      localStorage.setItem(KEY(memberActor.uid!), '0');
      const other = { ...memberActor, uid: 'uid_other' };
      const repo = draftRepo();
      const r = render(view(repo, other));
      expect(await screen.findByText('我的草稿')).toBeTruthy();
      expect(toggle().checked).toBe(true);

      r.rerender(view(repo, memberActor));
      await waitFor(() => expect(screen.getByText('公開招募')).toBeTruthy());
      await waitFor(() => expect(toggle().checked).toBe(false));
      expect(shown()).toEqual(['pub']);
      expect(localStorage.getItem(KEY('uid_other'))).toBeNull();
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('0');
    });

    it('訪客不記：讀一律預設開、寫不留任何 key（訪客清單本來就不含籌備中的卡）', () => {
      localStorage.clear();
      writeShowDraftPref(null, false);
      writeShowDraftPref(undefined, false);
      expect(Object.keys(localStorage).filter((key) => key.startsWith('fcb:cpShowDraft:'))).toEqual([]);
      expect(readShowDraftPref(null)).toBe(true);
    });

    it('非法值當作沒記：預設開', async () => {
      for (const raw of ['false', 'x', '', ' 0', 'null']) {
        localStorage.setItem(KEY(memberActor.uid!), raw);
        render(view(draftRepo(), memberActor));
        expect(await screen.findByText('我的草稿')).toBeTruthy();
        expect(toggle().checked).toBe(true);
        cleanup();
      }
    });

    it('localStorage 讀寫丟錯：退回預設開，開關照常切換、畫面不壞', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      render(view(draftRepo(), memberActor));
      expect(await screen.findByText('我的草稿')).toBeTruthy();
      expect(toggle().checked).toBe(true);
      fireEvent.click(toggle());
      await waitFor(() => expect(shown()).toEqual(['pub']));
      expect(toggle().checked).toBe(false);
    });

    it('記住關、清單沒有籌備中的卡：不畫開關、不誤藏卡、不寫回本機；有籌備中的卡時依記住的值藏起並畫出關著的開關', async () => {
      localStorage.setItem(KEY(memberActor.uid!), '0');
      const repo = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [competition({ id: 'pub', name: '公開招募', status: 'published' })] });
      render(view(repo, memberActor));
      expect(await screen.findByText('公開招募')).toBeTruthy();
      expect(screen.queryByRole('checkbox', { name: '顯示籌備中' })).toBeNull();
      expect(shown()).toEqual(['pub']);
      expect(screen.queryByText('沒有符合條件的賽事')).toBeNull();
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('0');
      cleanup();

      render(view(draftRepo(), memberActor));
      expect(await screen.findByText('公開招募')).toBeTruthy();
      expect(toggle().checked).toBe(false);
      expect(shown()).toEqual(['pub']);
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('0');
    });

    it('同一個畫面內籌備中的卡消失又出現（Flash 審 P2）：中間不誤藏、不寫回，再出現仍是關著', async () => {
      localStorage.setItem(KEY(memberActor.uid!), '0');
      const noDraft = createFakeCpRepo({ launch: { isPublic: true, bannedWords: [] }, competitions: [competition({ id: 'pub', name: '公開招募', status: 'published' })] });
      const r = render(view(draftRepo(), memberActor));
      expect(await screen.findByText('公開招募')).toBeTruthy();
      expect(toggle().checked).toBe(false);
      expect(shown()).toEqual(['pub']);

      r.rerender(view(noDraft, memberActor));
      await waitFor(() => expect(screen.queryByRole('checkbox', { name: '顯示籌備中' })).toBeNull());
      expect(shown()).toEqual(['pub']);
      expect(screen.queryByText('沒有符合條件的賽事')).toBeNull();

      r.rerender(view(draftRepo(), memberActor));
      await waitFor(() => expect(toggle().checked).toBe(false));
      expect(shown()).toEqual(['pub']);
      expect(localStorage.getItem(KEY(memberActor.uid!))).toBe('0');
    });
  });

  it('有卡時不畫空狀態', async () => {
    const ct = makeCompetitionsT(await loadCompetitionsDict('zh-TW'));
    render(
      <InAppCardList
        cards={[card({ cid: 'a', name: '有一場', category: 'cup', phase: 'recruit' })]}
        ct={ct}
        status="all"
        onlyMine={false}
        showCreate={false}
        onStatus={() => undefined}
        onOnlyMine={() => undefined}
        onCreate={() => undefined}
        onOpen={() => undefined}
      />,
    );
    expect(screen.queryByText('目前沒有賽事')).toBeNull();
  });
});

describe('清單卡刪除鈕（站長 11-22）', () => {
  afterEach(() => {
    _resetAppConfirmForTest();
  });
  const docs = () => createFakeCpRepo({
    launch: { isPublic: true, bannedWords: [] },
    competitions: [
      competition({ id: 'rec_lg', name: '招募聯賽', category: 'league', hostType: 'personal', hostTeamId: null }),
      competition({ id: 'rec_cup', name: '招募盃', category: 'cup', hostType: 'personal', hostTeamId: null }),
      competition({
        id: 'live_fr', name: '進行友誼', category: 'friendly', hostType: 'personal', hostTeamId: null,
        regCloseAt: taipeiMs(2026, 12, 1, 23, 59), firstMatchAt: NOW - 60 * 60 * 1000, lastMatchAt: NOW + 24 * 60 * 60 * 1000,
      }),
      competition({
        id: 'live_pp', name: '延期進行', category: 'cup', hostType: 'personal', hostTeamId: null, status: 'postponed',
        regCloseAt: taipeiMs(2026, 12, 1, 23, 59), firstMatchAt: NOW - 60 * 60 * 1000, lastMatchAt: NOW + 24 * 60 * 60 * 1000,
      }),
      competition({
        id: 'done_lg', name: '結束聯賽', category: 'league', hostType: 'personal', hostTeamId: null,
        regCloseAt: taipeiMs(2026, 9, 1, 23, 59), firstMatchAt: taipeiMs(2026, 10, 3, 8, 0), lastMatchAt: taipeiMs(2026, 11, 21, 18, 0),
      }),
    ],
  });
  function draw(actor: typeof adminActor, deleteCompetition = vi.fn(async ({ cid }: { cid: string }) => ({ cid, deleted: true as const }))) {
    const repo = docs();
    render(
      <LocationProvider>
        <CpEnvProvider value={{ actor, repo, actions: { ...idleActions(), deleteCompetition }, now: NOW }}>
          <InAppSection />
        </CpEnvProvider>
        <AppConfirmHost />
      </LocationProvider>,
    );
    return { repo, deleteCompetition };
  }

  it('一般用戶看不到刪除鈕', async () => {
    draw(memberActor);
    expect(await screen.findByText('招募聯賽')).toBeTruthy();
    expect(document.querySelector('.cpl-del')).toBeNull();
  });

  it('管理員身分還在確認（rolePending）時不畫刪除鈕', async () => {
    draw({ ...adminActor, rolePending: true });
    expect(await screen.findByText('招募聯賽')).toBeTruthy();
    expect(document.querySelector('.cpl-del')).toBeNull();
  });

  it('刪到一半（伺服器已封鎖）：確認框改寫繼續刪除；封鎖後的文件是下架狀態，卡片不再出現（審查 P3-4；站長 11-30 第 6 項）', async () => {
    const deleteCompetition = vi.fn(async (): Promise<{ cid: string; deleted: true }> => { throw new CpCallError('INTERNAL', {}); });
    const { repo } = draw(adminActor, deleteCompetition);
    expect(await screen.findByText('招募聯賽')).toBeTruthy();
    const orig = repo.getCompetition.bind(repo);
    repo.getCompetition = async (cid: string) => {
      const doc = await orig(cid);
      return doc ? { ...doc, hidden: true, deletingAt: NOW } : doc;
    };
    fireEvent.click(document.querySelector('[data-cid="rec_lg"] .cpl-del') as HTMLButtonElement);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getAllByRole('button').at(-1)!);
    const ack = await screen.findByRole('checkbox', { name: '我了解刪除後無法復原' });
    fireEvent.click(ack);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 700)); });
    fireEvent.click(screen.getAllByRole('button', { name: '刪除賽事' }).at(-1) as HTMLButtonElement);
    await waitFor(() => expect(deleteCompetition).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByRole('button', { name: '繼續刪除' }).length).toBeGreaterThan(0));
    // 封鎖時伺服器把賽事改成下架：頁籤不出卡（續刪改在抽屜賽事管理「已下架」或詳情頁），確認框仍留著可續刪。
    expect(document.querySelector('[data-cid="rec_lg"]')).toBeNull();
  });

  it('管理員：右下角刪除鈕 → 第一次確認取消不刪；確認後第二次要勾選、等 0.6 秒才刪，刪完卡片消失', async () => {
    const { deleteCompetition } = draw(adminActor);
    expect(await screen.findByText('招募聯賽')).toBeTruthy();
    // 進行中（含整場延期但階段仍是進行中）不放；招募兩張與已結束各一個（站長 11-22）
    await screen.findByText('結束聯賽');
    expect(document.querySelector('[data-cid="live_fr"]')).not.toBeNull();
    expect(document.querySelector('[data-cid="live_fr"] .cpl-del')).toBeNull();
    expect(document.querySelector('[data-cid="live_pp"][data-phase="live"][data-mark="postponed"]')).not.toBeNull();
    expect(document.querySelector('[data-cid="live_pp"] .cpl-del')).toBeNull();
    expect(document.querySelector('[data-cid="done_lg"] .cpl-del')).not.toBeNull();
    expect(document.querySelectorAll('.cpl-del')).toHaveLength(3);
    const del = () => document.querySelector('[data-cid="rec_lg"] .cpl-del') as HTMLButtonElement;
    expect(del().getAttribute('aria-label')).toBe('刪除賽事：招募聯賽');
    // 按鈕不在連結裡
    expect(del().closest('a')).toBeNull();

    // 第一次確認：取消 → 不開第二個框、不刪
    fireEvent.click(del());
    const first = await screen.findByRole('alertdialog');
    expect(first.textContent).toContain('要刪除「招募聯賽」嗎？');
    // 確認框按鈕：取消在左、確定在右
    fireEvent.click(within(first).getAllByRole('button')[0]!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.queryByRole('checkbox', { name: '我了解刪除後無法復原' })).toBeNull();

    // 第一次確認通過 → 第二次確認框
    fireEvent.click(del());
    fireEvent.click(within(await screen.findByRole('alertdialog')).getAllByRole('button').at(-1)!);
    const ack = await screen.findByRole('checkbox', { name: '我了解刪除後無法復原' });
    const confirmBtn = () => screen.getAllByRole('button', { name: '刪除賽事' }).at(-1) as HTMLButtonElement;
    fireEvent.click(confirmBtn());
    expect(deleteCompetition).not.toHaveBeenCalled();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fireEvent.click(ack);
      await act(async () => { vi.advanceTimersByTime(700); });
    } finally {
      vi.useRealTimers();
    }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 650)); });
    fireEvent.click(confirmBtn());
    await waitFor(() => expect(deleteCompetition).toHaveBeenCalledWith({ cid: 'rec_lg' }));
    await waitFor(() => expect(document.querySelector('[data-cid="rec_lg"]')).toBeNull());
    expect(document.querySelector('[data-cid="rec_cup"]')).not.toBeNull();
    expect(deleteCompetition).toHaveBeenCalledTimes(1);
  });
});
