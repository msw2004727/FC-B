// 組別編輯：年齡三選一、有報隊鎖人制／費用、刪組確認框、收緊預覽、已開賽停用、批次工作進度（定稿 8.1～8.3）。
// 環境與 helper 與 edit-ui.test.tsx 相同（那邊沒有匯出，這裡複製）。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import type { ComponentType } from 'preact';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { markHistoryRoot } from '@/core/back-guard';
import { _resetOverlayBackForTest } from '@/core/overlay-back';
import { AppConfirmHost, _resetAppConfirmForTest } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { canEditCompetition } from '../access';
import type { CpActions } from '../actions';
import { CpCallError, type CpHostUpdateInput } from '../data/cp-callables';
import type { CompetitionDoc, StaffDoc } from '../data/types';
import { CpEnvProvider, type CpActor, type CpInjectedEnv } from '../env';
import { taipeiMs, toDatetimeLocalValue } from '../format';
import { loadCompetitionsDict } from '../i18n';
import { buildUpdateInput, type EditDraft } from '../payload';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import {
  FIRST_MATCH,
  LAST_MATCH,
  NOW,
  REG_CLOSE,
  REG_OPEN,
  adminActor,
  clubRepActor,
  coHostActor,
  competition,
  editBundle,
  hostActor,
  idleActions,
  manageBundle,
  memberActor,
  screenEnv,
} from '../testing/screen-fixtures';
import CompetitionDetailPage from './CompetitionDetailPage';
import CompetitionManagePage from './CompetitionManagePage';
import NewCompetitionPage from './NewCompetitionPage';
import { editErrorField } from './edit-competition';
import { step1Problem } from './new-competition-check';

// 網址上的 cid 要符合後端 CID_RE（cp_＋20 碼）；注入的假資料 id 仍是 cup（編輯頁用注入的 bundle）。
const CID = 'cp_' + 'A'.repeat(20);
const EDIT_URL = `/competitions/new?edit=${CID}`;
const DETAIL = `/competitions/${CID}`;
/** 報隊管理、詳情頁的入口用假資料的 cid（cup）組網址。 */
const ENTRY_URL = '/competitions/new?edit=cup';
const LIVE_NOW = taipeiMs(2027, 1, 9, 12, 0);

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

beforeEach(() => {
  // 直開編輯頁（歷史起點）：返回取代成賽事詳情。
  history.replaceState(null, '', EDIT_URL);
  markHistoryRoot();
});

afterEach(() => {
  cleanup();
  _resetAppConfirmForTest();
  _resetOverlayBackForTest();
  vi.restoreAllMocks();
});

interface DrawOpts {
  personal?: boolean;
  locked?: boolean;
  actor?: CpActor;
  staff?: StaffDoc | null;
  comp?: Partial<CompetitionDoc>;
  now?: number;
  update?: CpActions['update'];
  removeDivision?: CpActions['removeDivision'];
  continueWithdrawJob?: CpActions['continueWithdrawJob'];
  /** 第一組已排賽程（schedule.ranking 有值）。 */
  scheduled?: boolean;
  /** 多一個既有場地（第二球場）。 */
  extraVenue?: boolean;
}

function editEnv(opts: DrawOpts = {}): CpInjectedEnv {
  const b = editBundle({ personal: opts.personal, locked: opts.locked });
  return {
    actor: opts.actor ?? hostActor,
    repo: createFakeCpRepo(),
    actions: {
      ...idleActions(),
      ...(opts.update ? { update: opts.update } : {}),
      ...(opts.removeDivision ? { removeDivision: opts.removeDivision } : {}),
      ...(opts.continueWithdrawJob ? { continueWithdrawJob: opts.continueWithdrawJob } : {}),
    },
    now: opts.now ?? NOW,
    bundle: {
      ...b,
      competition: {
        ...b.competition!,
        ...(opts.extraVenue ? { venues: [...b.competition!.venues, { name: '第二球場' }] } : {}),
        ...opts.comp,
      },
      divisions: opts.scheduled ? b.divisions.map((d, i) => (i === 0 ? { ...d, ranking: 'h2hFirst' as const } : d)) : b.divisions,
      staff: opts.staff === undefined ? b.staff : opts.staff,
    },
  };
}

function draw(env: CpInjectedEnv, Page: ComponentType = NewCompetitionPage) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>
        <Page />
      </CpEnvProvider>
      <AppConfirmHost />
    </LocationProvider>,
  );
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const byId = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const row = () => document.querySelector('.cph-split') as HTMLElement;
const rowButton = (name: string) => [...row().querySelectorAll('button')].find((node) => node.textContent === name) as HTMLButtonElement;

async function press(node: HTMLElement): Promise<void> {
  fireEvent.click(node);
  await flush();
}

/** 編輯改成三個分頁（主辦設置頁重設計第 3 批）：切分頁不先檢查，「儲存變更」才整份檢查。 */
async function toStep(n: 2 | 3): Promise<void> {
  await press(screen.getByRole('tab', { name: n === 2 ? '組別' : '確認變更' }));
}

/** 第 i 組的卡片。 */
const card = (i: number) => byId(`cpf-d${i}-name`).closest('.cps-card') as HTMLElement;
const switches = (i: number) => [...card(i).querySelectorAll<HTMLButtonElement>('.ui-switch__button')];
const chip = (i: number, label: string) => [...card(i).querySelectorAll<HTMLButtonElement>('.ui-chip button')].find((node) => node.textContent === label);
const trashes = () => [...document.querySelectorAll<HTMLButtonElement>('button[aria-label="移除組別"]')];

type UpdateFn = CpActions['update'];

describe('年齡三選一（定稿 3.4）', () => {
  it('打開年齡開關：三顆 Chip，預設「以下」只有最大年齡；選「以上」只剩最小年齡；「介於」兩個都有', async () => {
    draw(editEnv({ personal: true }));
    await toStep(2);
    expect(chip(1, '以下')).toBeUndefined();
    await press(switches(1)[0]!);
    expect(chip(1, '以下')).toBeTruthy();
    expect(chip(1, '以上')).toBeTruthy();
    expect(chip(1, '介於')).toBeTruthy();
    expect(byId('cpf-d1-maxAge')).toBeTruthy();
    expect(byId('cpf-d1-minAge')).toBeNull();
    await press(chip(1, '以上')!);
    expect(byId('cpf-d1-maxAge')).toBeNull();
    expect(byId('cpf-d1-minAge')).toBeTruthy();
    await press(chip(1, '介於')!);
    expect(byId('cpf-d1-maxAge')).toBeTruthy();
    expect(byId('cpf-d1-minAge')).toBeTruthy();
  });

  it('只選「以下」存檔：payload 只有 maxAge', async () => {
    const calls: CpHostUpdateInput[] = [];
    const update: UpdateFn = vi.fn(async (input) => { calls.push(input); return { cid: input.cid }; });
    draw(editEnv({ personal: true, update }));
    await toStep(2);
    await press(switches(1)[0]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    const rookie = calls[0]?.divisions?.find((d) => d.dvId === 'dv_rookie');
    expect(rookie?.maxAge).toBe(12);
    expect(rookie).not.toHaveProperty('minAge');
  });
});

describe('有報隊的組（定稿 4.1：只鎖人制與費用）', () => {
  it('人制 Chip 與報名費停用，年齡與真名開關可用，垃圾桶可點；協辦看不到垃圾桶', async () => {
    draw(editEnv({ actor: clubRepActor }));
    await toStep(2);
    expect([...card(0).querySelectorAll<HTMLButtonElement>('.ui-chip button')].every((node) => node.disabled)).toBe(true);
    expect(byId('cpf-d0-feePerTeam').disabled).toBe(true);
    expect(switches(0).every((node) => !node.disabled)).toBe(true);
    expect(trashes().map((node) => node.disabled)).toEqual([false, false]);
    cleanup();
    draw(editEnv({ actor: coHostActor, staff: { uid: 'uid_co', roles: ['coHost'] } }));
    await toStep(2);
    expect(trashes()).toHaveLength(0);
  });
});

describe('刪組確認框（定稿 8.3）', () => {
  it('表單沒變更：開確認框，勾「我已知悉」才能按「確認刪除」，呼叫 removeDivision', async () => {
    const removeDivision = vi.fn(async ({ cid, dvId }: { cid: string; dvId: string; ack: true }) => ({
      cid, dvId, job: { id: 'wj_1', done: true, processed: 1 },
    }));
    draw(editEnv({ actor: clubRepActor, removeDivision }));
    await toStep(2);
    await press(trashes()[0]!);
    expect(screen.getByText('刪除組別「成人組」')).toBeTruthy();
    expect(screen.getByText(/支報名隊伍會自動退件，名單一併清除。/)).toBeTruthy();
    const ok = screen.getByRole('button', { name: '確認刪除' }) as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    await press(screen.getByRole('checkbox', { name: '我已知悉' }));
    expect((screen.getByRole('button', { name: '確認刪除' }) as HTMLButtonElement).disabled).toBe(false);
    await press(screen.getByRole('button', { name: '確認刪除' }));
    await waitFor(() => expect(removeDivision).toHaveBeenCalledWith(expect.objectContaining({ dvId: 'dv_adult', ack: true })));
  });

  it('表單有未存變更：不開確認框、不呼叫 removeDivision', async () => {
    const removeDivision = vi.fn();
    draw(editEnv({ actor: clubRepActor, removeDivision: removeDivision as unknown as CpActions['removeDivision'] }));
    await toStep(2);
    fireEvent.input(byId('cpf-d1-name'), { target: { value: '新秀改名' } });
    await flush();
    await press(trashes()[0]!);
    expect(screen.queryByText('刪除組別「成人組」')).toBeNull();
    expect(removeDivision).not.toHaveBeenCalled();
  });

  it('批次工作還沒完成：顯示處理中與自動續跑，續跑完成才結束', async () => {
    const removeDivision = vi.fn(async ({ cid, dvId }: { cid: string; dvId: string; ack: true }) => ({
      cid, dvId, job: { id: 'wj_1', done: false, processed: 1 },
    }));
    const continueWithdrawJob = vi.fn(async ({ cid }: { cid: string }) => ({ cid, done: true, processed: 2 }));
    draw(editEnv({ actor: clubRepActor, removeDivision, continueWithdrawJob }));
    await toStep(2);
    await press(trashes()[0]!);
    await press(screen.getByRole('checkbox', { name: '我已知悉' }));
    await press(screen.getByRole('button', { name: '確認刪除' }));
    await waitFor(() => expect(continueWithdrawJob).toHaveBeenCalledWith({ cid: CID }), { timeout: 5000 });
  });
});

describe('收緊預覽（定稿 4.2、8.3）', () => {
  const affected = [{ dvId: 'dv_adult', enId: 'en_a', name: '示範隊A', players: 7 }];

  it('改年齡收緊：先 dryRun；有受影響隊伍 → 開預覽、此時沒有真正送出；按「仍要存檔」才帶 ackAffected 送出', async () => {
    const calls: CpHostUpdateInput[] = [];
    const update: UpdateFn = vi.fn(async (input) => {
      calls.push(input);
      return input.dryRun ? { cid: input.cid, dryRun: true as const, affected } : { cid: input.cid };
    });
    draw(editEnv({ actor: clubRepActor, update }));
    await toStep(2);
    await press(switches(0)[0]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(screen.getByText('這次修改會影響 1 支隊伍')).toBeTruthy());
    expect(calls).toHaveLength(1);
    expect(calls[0]?.dryRun).toBe(true);
    expect(document.querySelector('.cps-ack-rows')?.textContent).toBe('成人組　示範隊A　7 人');
    await press(screen.getByRole('button', { name: '仍要存檔' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]?.ackAffected).toBe(true);
    expect(calls[1]?.dryRun).toBeUndefined();
  });

  it('dryRun 沒有受影響隊伍：接著只送一次真正的 update（不帶 ackAffected）', async () => {
    const calls: CpHostUpdateInput[] = [];
    const update: UpdateFn = vi.fn(async (input) => {
      calls.push(input);
      return input.dryRun ? { cid: input.cid, dryRun: true as const, affected: [] } : { cid: input.cid };
    });
    draw(editEnv({ actor: clubRepActor, update }));
    await toStep(2);
    await press(switches(0)[0]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]?.dryRun).toBe(true);
    expect(calls[1]?.ackAffected).toBeUndefined();
    expect(calls[1]?.dryRun).toBeUndefined();
  });

  it('只改名稱（沒收緊）：不先 dryRun，直接送一次', async () => {
    const calls: CpHostUpdateInput[] = [];
    const update: UpdateFn = vi.fn(async (input) => { calls.push(input); return { cid: input.cid }; });
    draw(editEnv({ actor: clubRepActor, update }));
    await toStep(2);
    fireEvent.input(byId('cpf-d0-name'), { target: { value: '成人組乙' } });
    await flush();
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(calls[0]?.dryRun).toBeUndefined();
  });
});

describe('後端錯誤碼改走對應確認框（Opus 審 P3-3、P3-5、偏離②）', () => {
  it('DIVISION_HAS_ENTRIES：刪掉沒有報隊數的組、後端回仍有報隊文件 → 改開 removeDivision 確認框（不顯示整頁錯誤）', async () => {
    const update: UpdateFn = vi.fn(async () => { throw new CpCallError('DIVISION_HAS_ENTRIES', { field: 'divisions' }); });
    const removeDivision = vi.fn(async ({ cid, dvId }: { cid: string; dvId: string; ack: true }) => ({
      cid, dvId, job: { id: 'wj_1', done: true, processed: 0 },
    }));
    draw(editEnv({ actor: clubRepActor, update, removeDivision }));
    await toStep(2);
    await press(trashes()[1]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(screen.getByText('刪除組別「新秀組」')).toBeTruthy());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('這個組別沒有有效的報名，只剩已拒絕或已撤隊的紀錄。')).toBeTruthy();
    expect(screen.queryByText(/0 支報名隊伍/)).toBeNull();
    await press(screen.getByRole('checkbox', { name: '我已知悉' }));
    await press(screen.getByRole('button', { name: '確認刪除' }));
    await waitFor(() => expect(removeDivision).toHaveBeenCalledWith(expect.objectContaining({ dvId: 'dv_rookie', ack: true })));
  });

  it('DIVISION_HAS_ENTRIES 但同時改了其他欄位：不開刪組框（確認只會跑 removeDivision、其他改動會丟），提示先存檔', async () => {
    const update: UpdateFn = vi.fn(async () => { throw new CpCallError('DIVISION_HAS_ENTRIES', { field: 'divisions' }); });
    const removeDivision = vi.fn();
    const show = vi.spyOn(toast, 'show');
    draw(editEnv({ actor: clubRepActor, update, removeDivision: removeDivision as unknown as CpActions['removeDivision'] }));
    await toStep(2);
    fireEvent.input(byId('cpf-d0-name'), { target: { value: '成人組乙' } });
    await flush();
    await press(trashes()[1]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '請先儲存或取消其他修改，再刪除組別' })));
    expect(screen.queryByText('刪除組別「新秀組」')).toBeNull();
    expect(removeDivision).not.toHaveBeenCalled();
  });

  it('DIVISION_HAS_ENTRIES 一次刪了多組：同樣提示先存檔，不只處理第一組', async () => {
    const update: UpdateFn = vi.fn(async () => { throw new CpCallError('DIVISION_HAS_ENTRIES', { field: 'divisions' }); });
    const show = vi.spyOn(toast, 'show');
    const env = editEnv({ actor: clubRepActor, update });
    env.bundle = { ...env.bundle!, divisions: env.bundle!.divisions.map((d) => ({ ...d, entryCount: 0 })) };
    draw(env);
    await toStep(2);
    await press(screen.getByRole('button', { name: '新增組別' }));
    fireEvent.input(byId('cpf-d2-name'), { target: { value: '女子組' } });
    await flush();
    await press(trashes()[0]!);
    await press(trashes()[0]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: '請先儲存或取消其他修改，再刪除組別' })));
    expect(screen.queryByRole('checkbox', { name: '我已知悉' })).toBeNull();
  });

  it('NOT_PRIMARY_HOST（刪組確認框）：顯示「只有主辦或管理員可以刪除組別」，不是通用句', async () => {
    const removeDivision = vi.fn(async () => { throw new CpCallError('NOT_PRIMARY_HOST', {}); });
    draw(editEnv({ actor: clubRepActor, removeDivision: removeDivision as unknown as CpActions['removeDivision'] }));
    await toStep(2);
    await press(trashes()[0]!);
    await press(screen.getByRole('checkbox', { name: '我已知悉' }));
    await press(screen.getByRole('button', { name: '確認刪除' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('只有主辦或管理員可以刪除組別'));
  });

  it('NOT_PRIMARY_HOST（存檔省略組別）：整頁錯誤句同上', async () => {
    const update: UpdateFn = vi.fn(async () => { throw new CpCallError('NOT_PRIMARY_HOST', {}); });
    draw(editEnv({ actor: clubRepActor, update }));
    await toStep(2);
    await press(trashes()[1]!);
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('只有主辦或管理員可以刪除組別'));
  });

  it('TIGHTEN_ACK_REQUIRED：前端沒預覽就送、後端要求確認 → 自動改跑 dryRun 並開收緊確認框', async () => {
    const affected = [{ dvId: 'dv_adult', enId: 'en_a', name: '示範隊A', players: 7 }];
    const calls: CpHostUpdateInput[] = [];
    const update: UpdateFn = vi.fn(async (input) => {
      calls.push(input);
      if (input.dryRun) return { cid: input.cid, dryRun: true as const, affected };
      throw new CpCallError('TIGHTEN_ACK_REQUIRED', { teams: 1 });
    });
    draw(editEnv({ actor: clubRepActor, update }));
    await toStep(2);
    fireEvent.input(byId('cpf-d0-name'), { target: { value: '成人組乙' } });
    await flush();
    await press(screen.getByRole('tab', { name: '確認變更' }));
    await press(rowButton('儲存變更'));
    await waitFor(() => expect(screen.getByText('這次修改會影響 1 支隊伍')).toBeTruthy());
    expect(calls.map((c) => c.dryRun === true)).toEqual([false, true]);
    await press(screen.getByRole('button', { name: '仍要存檔' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]?.ackAffected).toBe(true);
  });
});

describe('已開賽（定稿 4.1 時間窗）', () => {
  it('年齡開關、隊數加減器停用；新增組別鈕停用；管理員也一樣', async () => {
    draw(editEnv({ actor: adminActor, now: FIRST_MATCH + 60_000 }));
    await toStep(2);
    expect(switches(1).every((node) => node.disabled)).toBe(true);
    expect((byId('cpf-d1-maxTeams') as HTMLInputElement | null)?.disabled ?? true).toBe(true);
    const add = [...document.querySelectorAll<HTMLButtonElement>('button')].find((node) => node.textContent?.includes('新增組別'));
    expect(add?.disabled).toBe(true);
  });
});
