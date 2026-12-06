// 退回籌備（cpHost unpublish）：入口、確認框、處理中、成功與錯誤（Opus 審 P2-4～P2-6、P3-5）。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';
import { toast } from '@/ui/Toast';
import type { CpActions } from '../actions';
import { CpCallError } from '../data/cp-callables';
import type { CompetitionDoc, DivisionDoc, StaffRole } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv, type CpPreview } from '../env';
import { loadCompetitionsDict } from '../i18n';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import {
  adminActor,
  adultDivision,
  coHostActor,
  competition,
  hostActor,
  idleActions,
  NOW,
  screenEnv,
  youthDivision,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';

const DIVS: DivisionDoc[] = [{ ...adultDivision, entryCount: 5 }, { ...youthDivision, entryCount: 3 }];
const PERSONAL: Partial<CompetitionDoc> = { hostType: 'personal', hostTeamId: null, feeNote: null };

interface Opts {
  actor?: CpActor;
  staff?: StaffRole[];
  comp?: Partial<CompetitionDoc>;
  actions?: Partial<CpActions>;
  preview?: CpPreview;
}

function env(opts: Opts = {}): CpInjectedEnv {
  const base = screenEnv('real-recruit');
  if (!base.bundle) throw new Error('fixture');
  const actor = opts.actor ?? hostActor;
  const staff = opts.staff ?? (opts.actor ? undefined : ['host']);
  return {
    ...base,
    actor,
    actions: { ...idleActions(), ...opts.actions },
    repo: createFakeCpRepo(),
    now: NOW,
    route: { cid: 'cup' },
    preview: opts.preview,
    bundle: {
      ...base.bundle,
      divisions: DIVS,
      staff: staff && actor.uid ? { uid: actor.uid, roles: staff } : null,
      competition: competition({ ...PERSONAL, publishedAt: NOW - 86_400_000, ...opts.comp }),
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

function findButton(name: string, scope: ParentNode = document): HTMLButtonElement | undefined {
  return [...scope.querySelectorAll('button')].find((node) => (node.textContent ?? '').trim() === name) as HTMLButtonElement | undefined;
}

function dialog(): HTMLElement {
  const dlg = document.querySelector('dialog');
  if (!dlg) throw new Error('沒有確認框');
  return dlg as HTMLElement;
}

function menuItems(): string[] {
  fireEvent.click(screen.getByRole('button', { name: '更多' }));
  return [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => (node.textContent ?? '').trim());
}

function openSheet(): void {
  menuItems();
  const item = [...document.querySelectorAll('[role="menuitem"]')].find((node) => (node.textContent ?? '').trim() === '退回籌備');
  if (!item) throw new Error('選單沒有退回籌備');
  fireEvent.click(item);
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('入口（甲：右上「⋮」）', () => {
  it('主辦看到「退回籌備」，排在「刪除賽事」之前', async () => {
    draw(env());
    await screen.findByText('示範盃');
    const items = menuItems();
    expect(items.indexOf('退回籌備')).toBeGreaterThanOrEqual(0);
    expect(items.indexOf('退回籌備')).toBe(items.indexOf('刪除賽事') - 1);
  });

  it('管理員看得到；協辦看不到', async () => {
    draw(env({ actor: adminActor }));
    await screen.findByText('示範盃');
    expect(menuItems()).toContain('退回籌備');
    cleanup();
    draw(env({ actor: coHostActor, staff: ['coHost'] }));
    await screen.findByText('示範盃');
    expect(menuItems()).not.toContain('退回籌備');
  });

  it('草稿、首場已過看不到', async () => {
    draw(env({ comp: { status: 'draft' } }));
    await screen.findByText('示範盃');
    expect(menuItems()).not.toContain('退回籌備');
    cleanup();
    draw(env({ comp: { firstMatchAt: NOW - 1 } }));
    await screen.findByText('示範盃');
    expect(menuItems()).not.toContain('退回籌備');
  });
});

describe('確認框', () => {
  it('條列後果、沒勾不能送；勾了送出帶 ack:true', async () => {
    const unpublish = vi.fn(async ({ cid }: { cid: string }) => ({ cid, status: 'draft' as const, entries: 8, job: { id: 'wj_1', done: true, processed: 8 } }));
    draw(env({ actions: { unpublish } }));
    await screen.findByText('示範盃');
    openSheet();
    const dlg = dialog();
    expect(dlg.textContent).toContain('目前 8 隊報名會自動退件，名單一併清除');
    expect(dlg.textContent).toContain('報名者會收到站內信通知');
    const ok = findButton('確認退回', dlg);
    expect(ok?.disabled).toBe(true);
    fireEvent.click(ok as HTMLButtonElement);
    expect(unpublish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: '我已知悉，退回並退件所有報名' }));
    expect(findButton('確認退回', dlg)?.disabled).toBe(false);
    fireEvent.click(findButton('確認退回', dlg) as HTMLButtonElement);
    await waitFor(() => expect(unpublish).toHaveBeenCalledWith({ cid: 'cup', ack: true }));
  });

  it('完成：關框、徽章改「暫不公開」、出成功提示', async () => {
    const show = vi.spyOn(toast, 'show');
    draw(env({ preview: { unpublishDialog: { ack: true } }, actions: {
      unpublish: async ({ cid }) => ({ cid, status: 'draft', entries: 8, job: { id: 'wj_1', done: true, processed: 8 } }),
    } }));
    await screen.findByText('示範盃');
    fireEvent.click(findButton('確認退回', dialog()) as HTMLButtonElement);
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '已退回籌備，報名已全部退件' })));
    expect(document.querySelector('dialog')).toBeNull();
    expect(screen.getAllByText('暫不公開').length).toBeGreaterThan(0);
  });

  it('逾時重送拿到 STATUS_TRANSITION（from draft）當成功', async () => {
    const show = vi.spyOn(toast, 'show');
    draw(env({ preview: { unpublishDialog: { ack: true } }, actions: {
      unpublish: async () => { throw new CpCallError('STATUS_TRANSITION', { from: 'draft', to: 'draft' }); },
    } }));
    await screen.findByText('示範盃');
    fireEvent.click(findButton('確認退回', dialog()) as HTMLButtonElement);
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '已退回籌備，報名已全部退件' })));
    expect(document.querySelector('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('其他錯誤留在框裡顯示（例如 from published 的 STATUS_TRANSITION）', async () => {
    draw(env({ preview: { unpublishDialog: { ack: true } }, actions: {
      unpublish: async () => { throw new CpCallError('COMPETITION_STARTED', { field: 'matches' }); },
    } }));
    await screen.findByText('示範盃');
    fireEvent.click(findButton('確認退回', dialog()) as HTMLButtonElement);
    await waitFor(() => expect(dialog().textContent).toContain('賽事已開始，不能再改'));
  });

  it('名單已鎖定：只說請先解鎖、主按鈕是報隊管理，不呼叫 unpublish', async () => {
    const unpublish = vi.fn(idleActions().unpublish);
    draw(env({ comp: { rostersLockedAt: NOW - 1000 }, actions: { unpublish } }));
    await screen.findByText('示範盃');
    openSheet();
    const dlg = dialog();
    expect(dlg.textContent).toContain('名單已鎖定，請先到報隊管理解鎖名單');
    expect(findButton('確認退回', dlg)).toBeUndefined();
    expect(dlg.querySelector('input[type="checkbox"]')).toBeNull();
    fireEvent.click(findButton('報隊管理', dlg) as HTMLButtonElement);
    expect(unpublish).not.toHaveBeenCalled();
  });
});

describe('處理中', () => {
  it('job.done:false：藏發布鈕、畫處理中卡並自動續跑到完成', async () => {
    const show = vi.spyOn(toast, 'show');
    const continueWithdrawJob = vi.fn(async ({ cid }: { cid: string }) => ({ cid, done: true, processed: 5 }));
    draw(env({ preview: { unpublishDialog: { ack: true } }, actions: {
      unpublish: async ({ cid }) => ({ cid, status: 'draft', entries: 8, job: { id: 'wj_1', done: false, processed: 3 } }),
      continueWithdrawJob,
    } }));
    await screen.findByText('示範盃');
    fireEvent.click(findButton('確認退回', dialog()) as HTMLButtonElement);
    await screen.findByText('已退件 3／8 隊');
    expect(screen.getAllByText('已退回籌備，報名退件處理中').length).toBeGreaterThan(0);
    expect(findButton('發布')).toBeUndefined();
    await waitFor(() => expect(continueWithdrawJob).toHaveBeenCalledWith({ cid: 'cup' }), { timeout: 5000 });
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '已退回籌備，報名已全部退件' })));
    expect(screen.queryByText('已退件 3／8 隊')).toBeNull();
    expect(findButton('發布')).toBeTruthy();
  });

  it('重新整理後根文件還有 withdrawJob（unpublished）：藏發布鈕、按「繼續處理」續跑', async () => {
    const continueWithdrawJob = vi.fn(async ({ cid }: { cid: string }) => ({ cid, done: true, processed: 2 }));
    draw(env({ comp: { status: 'draft', withdrawJob: { id: 'wj_1', cause: 'unpublished' } }, actions: { continueWithdrawJob } }));
    await screen.findByText('示範盃');
    expect(findButton('發布')).toBeUndefined();
    fireEvent.click(findButton('繼續處理') as HTMLButtonElement);
    await waitFor(() => expect(continueWithdrawJob).toHaveBeenCalledWith({ cid: 'cup' }));
    await waitFor(() => expect(findButton('發布')).toBeTruthy());
  });

  it('協辦也看得到處理中卡（後端 continueWithdrawJob 是 hostAccess）', async () => {
    draw(env({ actor: coHostActor, staff: ['coHost'], comp: { status: 'draft', withdrawJob: { id: 'wj_1', cause: 'unpublished' } } }));
    await screen.findByText('示範盃');
    expect(findButton('繼續處理')).toBeTruthy();
  });
});

describe('暫不公開用字', () => {
  it('發布過又退回寫「暫不公開」；沒發布過照舊「草稿」', async () => {
    draw(env({ comp: { status: 'draft' } }));
    await screen.findByText('示範盃');
    expect(screen.getAllByText('暫不公開').length).toBeGreaterThan(0);
    cleanup();
    const value = env({ comp: { status: 'draft' } });
    if (value.bundle?.competition) {
      const { publishedAt: _drop, ...rest } = value.bundle.competition;
      value.bundle = { ...value.bundle, competition: rest };
    }
    draw(value);
    await screen.findByText('示範盃');
    expect(screen.queryByText('暫不公開')).toBeNull();
    expect(screen.getAllByText('草稿').length).toBeGreaterThan(0);
  });
});

describe('入口（乙：延期或取消框）', () => {
  it('主辦在框裡多一個「退回籌備」選項，選了換成退回確認框；選單不再有', async () => {
    draw(env({ preview: { unpublishEntry: 'status' } }));
    await screen.findByText('示範盃');
    expect(menuItems()).not.toContain('退回籌備');
    fireEvent.click(findButton('延期或取消賽事') as HTMLButtonElement);
    fireEvent.click(screen.getByRole('radio', { name: '退回籌備' }));
    await waitFor(() => expect(dialog().textContent).toContain('目前 8 隊報名會自動退件'));
  });

  it('協辦打開框沒有這個選項', async () => {
    draw(env({ actor: coHostActor, staff: ['coHost'], preview: { unpublishEntry: 'status' } }));
    await screen.findByText('示範盃');
    fireEvent.click(findButton('延期或取消賽事') as HTMLButtonElement);
    expect(screen.queryByRole('radio', { name: '退回籌備' })).toBeNull();
  });
});
