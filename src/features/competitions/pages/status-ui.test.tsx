// 狀態入口（延期／取消／恢復）的顯示規則、位置、流程、失敗處理。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { CompetitionDoc, DivisionDoc, StaffRole } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo, type FakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  adultDivision,
  clubRepActor,
  coHostActor,
  competition,
  hostActor,
  idleActions,
  memberActor,
  NOW,
  screenEnv,
  youthDivision,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';

const DIVS: DivisionDoc[] = [{ ...adultDivision, entryCount: 3 }, { ...youthDivision, entryCount: 2 }];
const PERSONAL: Partial<CompetitionDoc> = { hostType: 'personal', hostTeamId: null, feeNote: null };
// ①② 已完成（有封面、已鎖定）：說明小字是原本的關鍵字，不是「還差：…」（站長 12-09）
const STEPS_DONE: Partial<CompetitionDoc> = { cover: { url: 'https://example.test/c.jpg', thumb: 'https://example.test/t.jpg' }, rostersLockedAt: 1 };

const guestActor: CpActor = { ...memberActor, uid: null, memberClubIds: [] };
const formerRepActor: CpActor = { ...clubRepActor, repClubs: [], memberClubIds: [] };

interface Opts {
  actor: CpActor;
  staff?: StaffRole[];
  comp?: Partial<CompetitionDoc>;
  now?: number;
  actions?: CpActions;
  repo?: FakeCpRepo;
  divisions?: DivisionDoc[];
}

function env(opts: Opts): CpInjectedEnv {
  const base = screenEnv('real-recruit');
  if (!base.bundle) throw new Error('fixture');
  return {
    ...base,
    actor: opts.actor,
    actions: opts.actions ?? idleActions(),
    repo: opts.repo ?? createFakeCpRepo(),
    now: opts.now ?? NOW,
    route: { cid: 'cup' },
    bundle: {
      ...base.bundle,
      divisions: opts.divisions ?? DIVS,
      staff: opts.staff && opts.actor.uid ? { uid: opts.actor.uid, roles: opts.staff } : null,
      competition: competition(opts.comp),
    },
  };
}

function draw(value: CpInjectedEnv) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={value}><CompetitionDetailPage /></CpEnvProvider>
    </LocationProvider>,
  );
}

function findButton(name: string): HTMLButtonElement | undefined {
  const pick = (): HTMLButtonElement | undefined => [...document.querySelectorAll('button')].find((node) => (node.getAttribute('aria-label') ?? node.textContent ?? '').trim() === name) as HTMLButtonElement | undefined;
  const found = pick();
  if (found) return found;
  // 延期或取消賽事的入口在右上「⋮」紅字區（cp-host 第 2 批，站長 12-09 題 2）：選單收著時先打開再找
  const more = [...document.querySelectorAll('button[aria-haspopup="menu"]')].find((node) => node.getAttribute('aria-label') === '更多');
  if (!more || more.getAttribute('aria-expanded') === 'true') return undefined;
  fireEvent.click(more);
  return pick();
}

function button(name: string): HTMLButtonElement {
  const found = findButton(name);
  if (!found) throw new Error(`找不到按鈕：${name}`);
  return found;
}

function dialog(): HTMLElement | null {
  return document.querySelector('dialog') as HTMLElement | null;
}

function footerButton(name: string): HTMLButtonElement {
  const dlg = dialog();
  if (!dlg) throw new Error('沒有確認框');
  const footer = dlg.querySelector('footer');
  const scope: ParentNode = footer ?? dlg;
  const found = [...scope.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === name);
  if (!found) throw new Error(`footer 找不到按鈕：${name}`);
  return found as HTMLButtonElement;
}

function armedButton(): HTMLButtonElement {
  const dlg = dialog();
  if (!dlg) throw new Error('沒有確認框');
  const found = dlg.querySelector('[data-confirm-armed]');
  if (!found) throw new Error('找不到 armed 按鈕');
  return found as HTMLButtonElement;
}

/** 原因欄的 label 後面另有「必填」字樣，用確認框裡唯一的 textarea 找。label 只做存在檢查。 */
function fillTextarea(label: string, value: string): void {
  const dlg = document.querySelector('dialog');
  if (!dlg || !(dlg.textContent ?? '').includes(label)) throw new Error(`沒有原因欄：${label}`);
  const el = dlg.querySelector('textarea');
  if (!el) throw new Error('沒有 textarea');
  fireEvent.input(el, { target: { value } });
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('狀態變更入口顯示', () => {
  const shown: Array<[string, Opts]> = [
    ['管理員', { actor: adminActor }],
    ['個人主辦', { actor: hostActor, staff: ['host'], comp: PERSONAL }],
    ['俱樂部代表', { actor: clubRepActor }],
    ['共同主辦（個人賽事）', { actor: coHostActor, staff: ['coHost'], comp: PERSONAL }],
    ['共同主辦（俱樂部賽事）', { actor: coHostActor, staff: ['coHost'] }],
    // 後端 hostAccess：俱樂部賽事不是目前代表時改看 staff roles，含 host 就放行（與編輯、排賽程同一條 canHostOrCo）。
    ['前代表（俱樂部賽事上仍有 staff host）', { actor: formerRepActor, staff: ['host'] }],
  ];
  const hidden: Array<[string, Opts]> = [
    // Opus 審 P3-4：前代表沒有 staff 角色時後端 hostAccess 回 NOT_HOST（不可改成 isPrimaryHostView 這類只看代表的判斷）。
    ['前代表（沒有 staff 角色）', { actor: formerRepActor }],
    ['一般用戶', { actor: memberActor }],
    ['未登入', { actor: guestActor }],
  ];

  it.each(shown)('%s 看得到入口', async (label, opts) => {
    draw(env(opts));
    await screen.findByText('示範盃');
    // 取消只限主辦或管理員（站長 12-10）：共同主辦與前代表的入口是「延期賽事」
    const coLike = label.startsWith('共同主辦') || label.startsWith('前代表');
    expect(findButton(coLike ? '延期賽事' : '延期或取消賽事')).toBeTruthy();
    expect(findButton(coLike ? '延期或取消賽事' : '延期賽事')).toBeUndefined();
  });

  it.each(hidden)('%s 看不到入口', async (_label, opts) => {
    draw(env(opts));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
    expect(findButton('恢復或取消賽事')).toBeUndefined();
  });

  // cp-host 第 2 批（站長 12-09 題 2）：入口從主辦卡最後一列移到右上「⋮」紅字區第一列；刪除賽事仍是最後一列。
  it('入口在右上「⋮」細線下紅字區第一列；主辦卡不再有這一列；「刪除賽事」是最後一列', async () => {
    draw(env({ actor: adminActor }));
    await screen.findByText('示範盃');
    expect(document.querySelector('nav.d2-manage [aria-label="延期或取消賽事"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '更多' }));
    const items = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
    const menu = items.map((node) => (node.textContent ?? '').trim());
    const idx = menu.indexOf('延期或取消賽事');
    expect(idx).toBeGreaterThan(0);
    expect(items[idx]?.classList.contains('cps-menu__danger')).toBe(true);
    expect(items.slice(0, idx).some((node) => node.classList.contains('cps-menu__danger'))).toBe(false);
    expect(menu.at(-1)).toBe('刪除賽事');
  });
});

describe('狀態顯示規則', () => {
  it('草稿看不到', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, status: 'draft' } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
  });

  it('已取消看不到', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, status: 'cancelled' } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
  });

  it('已結束（endedAt 有值、endedBy host）看不到', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, endedAt: NOW, endedBy: 'host' } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
  });

  it('延期中主辦看到「恢復或取消賽事」', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, status: 'postponed' } }));
    await screen.findByText('示範盃');
    expect(findButton('恢復或取消賽事')).toBeTruthy();
    expect(findButton('延期或取消賽事')).toBeUndefined();
  });

  it('入口說明小字：個人主辦不寫報名費與繳費（只限俱樂部主辦）', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, status: 'postponed', ...STEPS_DONE } }));
    await screen.findByText('示範盃');
    // 報隊管理有待審時標題後面接「待審 n」（cp-host 第 2 批），用開頭比對
    // 開賽前四步的列 aria-describedby 是「完成狀態 說明小字」兩個 id（站長 12-09），說明小字取最後一個
    const hint = (name: string) => document.getElementById((document.querySelector(`nav.d2-manage [aria-label^="${name}"]`)?.getAttribute('aria-describedby') ?? '').split(' ').at(-1) ?? '')?.textContent;
    expect(hint('編輯賽事')).toBe('名稱・日期・場地・組別・封面');
    expect(hint('報隊管理')).toBe('審核報隊・指定籤位・鎖定抽籤');
  });

  it('入口說明小字：俱樂部主辦寫報名費與繳費', async () => {
    draw(env({ actor: clubRepActor, comp: STEPS_DONE }));
    await screen.findByText('示範盃');
    // 報隊管理有待審時標題後面接「待審 n」（cp-host 第 2 批），用開頭比對
    // 開賽前四步的列 aria-describedby 是「完成狀態 說明小字」兩個 id（站長 12-09），說明小字取最後一個
    const hint = (name: string) => document.getElementById((document.querySelector(`nav.d2-manage [aria-label^="${name}"]`)?.getAttribute('aria-describedby') ?? '').split(' ').at(-1) ?? '')?.textContent;
    expect(hint('編輯賽事')).toBe('名稱・日期・場地・組別・封面・報名費');
    expect(hint('報隊管理')).toBe('審核報隊・繳費・指定籤位・鎖定抽籤');
  });

  it('下架時主辦看不到、管理員看得到', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, hidden: true, hiddenReason: '資料不實' } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
    cleanup();
    draw(env({ actor: adminActor, comp: { hidden: true, hiddenReason: '資料不實' } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeTruthy();
  });

  it('刪除中主辦與管理員都看不到', async () => {
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, hidden: true, deletingAt: NOW - 60_000 } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
    cleanup();
    draw(env({ actor: adminActor, comp: { hidden: true, deletingAt: NOW - 60_000 } }));
    await screen.findByText('示範盃');
    expect(findButton('延期或取消賽事')).toBeUndefined();
  });
});

describe('狀態確認框', () => {
  it('延期流程：指定原因後送出，參數正確、入口變恢復', async () => {
    const setCompetitionStatus = vi.fn(async (input: { cid: string; status: string; reason?: string }) => ({ cid: input.cid, status: input.status }));
    const actions: CpActions = { ...idleActions(), setCompetitionStatus: setCompetitionStatus as unknown as CpActions['setCompetitionStatus'] };
    draw(env({ actor: hostActor, staff: ['host'], comp: PERSONAL, actions }));
    await screen.findByText('示範盃');
    fireEvent.click(button('延期或取消賽事'));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByLabelText('延期（日期另行公布）'));
    fillTextarea('原因', '場地整修');
    fireEvent.click(footerButton('確定延期'));
    await waitFor(() => {
      expect(setCompetitionStatus).toHaveBeenCalledTimes(1);
      expect(setCompetitionStatus).toHaveBeenCalledWith({ cid: 'cup', status: 'postponed', reason: '場地整修' });
    });
    await waitFor(() => expect(dialog()).toBeNull());
    await waitFor(() => expect(findButton('恢復或取消賽事')).toBeTruthy());
  });

  it('取消流程：勾選後按鈕解鎖，參數正確、入口消失', async () => {
    const setCompetitionStatus = vi.fn(async (input: { cid: string; status: string; reason?: string }) => ({ cid: input.cid, status: input.status }));
    const actions: CpActions = { ...idleActions(), setCompetitionStatus: setCompetitionStatus as unknown as CpActions['setCompetitionStatus'] };
    draw(env({ actor: hostActor, staff: ['host'], comp: PERSONAL, actions }));
    await screen.findByText('示範盃');
    fireEvent.click(button('延期或取消賽事'));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByLabelText('取消賽事'));
    fillTextarea('原因', '颱風');
    const before = armedButton();
    expect(before.disabled).toBe(true);
    expect(before.getAttribute('data-confirm-armed')).toBe('false');
    fireEvent.click(screen.getByLabelText('我了解取消後不能恢復'));
    await waitFor(() => expect(armedButton().getAttribute('data-confirm-armed')).toBe('true'), { timeout: 2000 });
    fireEvent.click(armedButton());
    await waitFor(() => {
      expect(setCompetitionStatus).toHaveBeenCalledWith({ cid: 'cup', status: 'cancelled', reason: '颱風' });
    });
    await waitFor(() => expect(findButton('延期或取消賽事')).toBeUndefined());
    expect(findButton('恢復或取消賽事')).toBeUndefined();
  });

  it('恢復流程：沒有原因欄，參數正確', async () => {
    const setCompetitionStatus = vi.fn(async (input: { cid: string; status: string }) => ({ cid: input.cid, status: input.status }));
    const actions: CpActions = { ...idleActions(), setCompetitionStatus: setCompetitionStatus as unknown as CpActions['setCompetitionStatus'] };
    draw(env({ actor: hostActor, staff: ['host'], comp: { ...PERSONAL, status: 'postponed' }, actions }));
    await screen.findByText('示範盃');
    fireEvent.click(button('恢復或取消賽事'));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByLabelText('恢復賽事'));
    await waitFor(() => expect(document.querySelector('dialog textarea')).toBeNull());
    fireEvent.click(footerButton('確定恢復'));
    await waitFor(() => {
      expect(setCompetitionStatus).toHaveBeenCalledWith({ cid: 'cup', status: 'published' });
    });
  });

  it('失敗：STATUS_TRANSITION 顯示 alert、入口不變', async () => {
    const setCompetitionStatus = vi.fn(async () => { throw new CpCallError('STATUS_TRANSITION', {}); });
    const actions: CpActions = { ...idleActions(), setCompetitionStatus: setCompetitionStatus as unknown as CpActions['setCompetitionStatus'] };
    draw(env({ actor: hostActor, staff: ['host'], comp: PERSONAL, actions }));
    await screen.findByText('示範盃');
    fireEvent.click(button('延期或取消賽事'));
    await waitFor(() => expect(dialog()).toBeTruthy());
    fireEvent.click(screen.getByLabelText('延期（日期另行公布）'));
    fillTextarea('原因', '場地整修');
    fireEvent.click(footerButton('確定延期'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('賽事目前的狀態不能這樣改，請重新整理');
    expect(findButton('延期或取消賽事')).toBeTruthy();
    expect(findButton('恢復或取消賽事')).toBeUndefined();
  });
});
