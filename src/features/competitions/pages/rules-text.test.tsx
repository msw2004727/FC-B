// 賽事規則頁「補充規則」卡：讀取、顯示、編輯、上傳 PDF 的頁面測試；另含解析函式與靜態 import 檢查。
import type { JSX } from 'preact';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';

// 確認框換成假的（直接回答「確定」）：真的 AppConfirm 在 jsdom 會讓上傳案收不到 file input 的 change 事件。
const appConfirmMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/ui/AppConfirm', () => ({ appConfirm: appConfirmMock, AppConfirmHost: () => null }));

vi.mock('firebase/functions', () => ({
  httpsCallable: () => async () => ({ data: {} }),
}));

import { CpCallError } from '../data/cp-callables';
import { rulesTextFromDoc } from '../data/cp-repo';
import type { DivisionDoc, RulesTextDoc } from '../data/types';
import { loadCompetitionsDict } from '../i18n';
import { CpEnvProvider, type CpInjectedEnv } from '../env';
import { createFakeCpRepo } from '../testing/fake-cp-repo';
import { competition, hostActor, idleActions, memberActor, NOW } from '../testing/screen-fixtures';
import CompetitionRulesPage from './CompetitionRulesPage';

function repo(extra: Partial<Parameters<typeof createFakeCpRepo>[0]> = {}) {
  return createFakeCpRepo({
    competitions: [competition({ id: 'cup' })],
    divisions: { cup: [] },
    staff: { cup: [{ uid: 'uid_host', roles: ['host'] }] },
    ...extra,
  });
}

function draw(env: CpInjectedEnv, node: JSX.Element) {
  return render(
    <LocationProvider>
      <CpEnvProvider value={env}>{node}</CpEnvProvider>
    </LocationProvider>,
  );
}

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_DOC = {
  v: 1,
  blocks: [{ k: 'p', s: [{ t: '比賽規則補充' }] }],
};

const SAMPLE_FILE = { id: 'pf_1', name: 'rules.pdf', size: 1000, at: 1, bucket: 'bk' };

function rulesDoc(extra: Partial<RulesTextDoc> = {}): RulesTextDoc {
  return {
    doc: SAMPLE_DOC,
    files: [SAMPLE_FILE],
    rev: 1,
    updatedAt: NOW,
    ...extra,
  };
}

async function enterEdit(container: Element): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /rtEdit|編輯/ }));
  await waitFor(() => expect(container.querySelector('[data-cp-rules-text-editor]')).toBeTruthy());
}

describe('補充規則卡', () => {
  it('沒有 rulesTextAt：觀眾看不到補充規則卡、repo 不讀；主辦看得到新增鈕', async () => {
    const r = repo();
    const { container, unmount } = draw(
      { actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await screen.findByRole('heading', { level: 1 });
    expect(container.querySelector('[data-cp-rules-text]')).toBeNull();
    expect(r.calls()).not.toContain('getRulesText');
    unmount();
    cleanup();

    draw(
      { actor: hostActor, repo: repo(), actions: idleActions(), route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    const addBtn = await screen.findByRole('button', { name: /rtAdd|新增補充規則/ });
    expect(addBtn).toBeTruthy();
  });

  it('有 rulesTextAt＋內容：觀眾看到文字與附件檔名；getRulesText 呼叫一次；沒有編輯鈕', async () => {
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: memberActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    expect(screen.getByText('比賽規則補充')).toBeTruthy();
    expect(screen.getByText('rules.pdf')).toBeTruthy();
    expect(r.calls().filter((n) => n === 'getRulesText')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /rtEdit|編輯/ })).toBeNull();
  });

  it('主辦按編輯出現編輯區；按取消回到顯示', async () => {
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const cancelBtn = await screen.findByRole('button', { name: /cancel|取消/ });
    fireEvent.click(cancelBtn);
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text-editor]')).toBeFalsy());
    expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy();
  });

  it('主辦儲存：未變更時儲存鈕停用', async () => {
    const setRulesText = vi.fn(async () => ({ rev: 2 }));
    const actions = { ...idleActions(), setRulesText };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const saveBtn = await screen.findByRole('button', { name: /save|儲存/ }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(setRulesText).not.toHaveBeenCalled();
  });

  it('上傳 PDF：呼叫上傳與 addRulesFile；畫面出現檔名', async () => {
    const upload = vi.fn(async (_uid: string, _file: File, onProgress: (p: number) => void) => {
      onProgress(50);
      onProgress(100);
      return { bucket: 'bk', tmpPath: 'uploads/pdf/uid_host/AAAAAAAAAAAAAAAAAAAA.pdf' };
    });
    const addRulesFile = vi.fn(async () => ({ rev: 2, file: { id: 'pf_1', name: 'a.pdf', size: 10, at: 1 } }));
    const actions = { ...idleActions(), addRulesFile };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc({ files: [] }) },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW, rulesPdfUpload: upload },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const file = new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(addRulesFile).toHaveBeenCalled());
    const arg = (addRulesFile.mock.calls[0] as unknown[])[0];
    expect(arg).toMatchObject({ bucket: 'bk', expectedRev: 1 });
    await waitFor(() => expect(screen.getByText('a.pdf')).toBeTruthy());
  });

  it('非 PDF：不呼叫上傳', async () => {
    const upload = vi.fn(async () => ({ bucket: 'bk', tmpPath: 'x' }));
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc({ files: [] }) },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions: idleActions(), route: { cid: 'cup' }, now: NOW, rulesPdfUpload: upload },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['png'], 'a.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    await new Promise((res) => setTimeout(res, 20));
    expect(upload).not.toHaveBeenCalled();
  });

  it('rulesTextFromDoc：壞掉的 files 被略過；rev 非整數變 0', () => {
    const raw: Record<string, unknown> = {
      doc: { v: 1, blocks: [] },
      files: [
        { id: 'ok', name: 'a.pdf', size: 1, at: 1, bucket: 'bk' },
        { id: '', name: 'b.pdf', size: 1, at: 1, bucket: 'bk' },
        { id: 'c', name: 'c.pdf', size: 'x', at: 1, bucket: 'bk' },
        { id: 'd', name: 'd.pdf', size: 1, at: 1 },
        'not-an-object',
      ],
      rev: 'bad',
      updatedAt: 123,
    };
    const out = rulesTextFromDoc(raw);
    expect(out.files).toHaveLength(1);
    expect(out.files[0]?.id).toBe('ok');
    expect(out.rev).toBe(0);
    expect(out.updatedAt).toBe(123);
    expect(out.doc).toEqual({ v: 1, blocks: [] });
  });

  it('rules-text.tsx 不得有編輯器的靜態 import', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/competitions/ui/rules-text.tsx'), 'utf8');
    expect(/^import\s+(?!type\b)[^;]*rich-text\/editor/m.test(source)).toBe(false);
  });

  it('rev 接續：上傳 → 刪除 → 儲存，各自帶上一步回傳的 rev', async () => {
    const upload = vi.fn(async () => ({ bucket: 'bk', tmpPath: 'uploads/pdf/uid_host/AAAAAAAAAAAAAAAAAAAA.pdf' }));
    const addRulesFile = vi.fn(async () => ({ rev: 2, file: { id: 'pf_new', name: 'a.pdf', size: 10, at: 1 } }));
    const removeRulesFile = vi.fn(async () => ({ rev: 3 }));
    const setRulesText = vi.fn(async () => ({ rev: 4 }));
    const actions = { ...idleActions(), addRulesFile, removeRulesFile, setRulesText };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc({ rev: 1, files: [] }) },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW, rulesPdfUpload: upload },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(addRulesFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText('a.pdf')).toBeTruthy());

    const removeBtn = await waitFor(() => {
      const btn = screen.getAllByRole('button').find((b) => (b.getAttribute('aria-label') ?? '').includes('a.pdf'));
      if (!btn) throw new Error('找不到移除 PDF 的按鈕');
      return btn as HTMLButtonElement;
    });
    appConfirmMock.mockClear();
    fireEvent.click(removeBtn);
    await waitFor(() => expect(removeRulesFile).toHaveBeenCalledTimes(1));
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
    expect(appConfirmMock.mock.calls[0]).toEqual([expect.stringMatching(/a\.pdf/), expect.objectContaining({ danger: true })]);

    const area = await waitFor(() => {
      const el = container.querySelector('[data-cp-rules-text-editor] [contenteditable]') as HTMLElement | null;
      if (!el) throw new Error('找不到補充規則編輯區');
      return el;
    });
    // 等編輯器把初始內容畫上去再加字，否則會被初始化蓋掉。
    await waitFor(() => expect(area.textContent).toContain('比賽規則補充'));
    const p = area.querySelector('p');
    if (p) p.append('新增字');
    else area.append(Object.assign(document.createElement('p'), { textContent: '新增字' }));
    await act(async () => { fireEvent.input(area); });

    fireEvent.click(screen.getByRole('button', { name: /^(save|儲存)$/ }));
    await waitFor(() => expect(setRulesText).toHaveBeenCalledTimes(1));

    expect((addRulesFile.mock.calls[0] as unknown[])[0]).toMatchObject({ expectedRev: 1 });
    expect((removeRulesFile.mock.calls[0] as unknown[])[0]).toMatchObject({ expectedRev: 2, fileId: 'pf_new' });
    expect((setRulesText.mock.calls[0] as unknown[])[0]).toMatchObject({ expectedRev: 3 });
  });

  it('刪除附件先確認：按取消不呼叫 removeRulesFile、檔名還在', async () => {
    const removeRulesFile = vi.fn(async () => ({ rev: 2 }));
    const actions = { ...idleActions(), removeRulesFile };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const removeBtn = await waitFor(() => {
      const btn = screen.getAllByRole('button').find((b) => (b.getAttribute('aria-label') ?? '').includes('rules.pdf'));
      if (!btn) throw new Error('找不到移除 PDF 的按鈕');
      return btn as HTMLButtonElement;
    });
    appConfirmMock.mockClear();
    appConfirmMock.mockResolvedValueOnce(false);
    fireEvent.click(removeBtn);
    await waitFor(() => expect(appConfirmMock).toHaveBeenCalledTimes(1));
    expect((appConfirmMock.mock.calls[0] as unknown[])[0]).toMatch(/rules\.pdf/);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(removeRulesFile).not.toHaveBeenCalled();
    expect(screen.getByText('rules.pdf')).toBeTruthy();
  });

  it('刪除確認框開著時再按 X：只跳一次確認、只送一次刪除', async () => {
    const removeRulesFile = vi.fn(async () => ({ rev: 2 }));
    const actions = { ...idleActions(), removeRulesFile };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);
    const removeBtn = await waitFor(() => {
      const btn = screen.getAllByRole('button').find((b) => (b.getAttribute('aria-label') ?? '').includes('rules.pdf'));
      if (!btn) throw new Error('找不到移除 PDF 的按鈕');
      return btn as HTMLButtonElement;
    });
    let answer: (v: boolean) => void = () => {};
    appConfirmMock.mockClear();
    appConfirmMock.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    fireEvent.click(removeBtn);
    fireEvent.click(removeBtn);
    await waitFor(() => expect(appConfirmMock).toHaveBeenCalledTimes(1));
    await act(async () => { answer(true); await new Promise((resolve) => setTimeout(resolve, 20)); });
    await waitFor(() => expect(removeRulesFile).toHaveBeenCalledTimes(1));
    expect(appConfirmMock).toHaveBeenCalledTimes(1);
  });

  it('上傳失敗分流：伺服器拒絕顯示原因，上傳本身失敗跳提示', async () => {
    const upload = vi.fn()
      .mockResolvedValueOnce({ bucket: 'bk', tmpPath: 'uploads/pdf/uid_host/AAAAAAAAAAAAAAAAAAAA.pdf' })
      .mockRejectedValueOnce(new Error('net'));
    const addRulesFile = vi.fn().mockRejectedValue(new CpCallError('FILE_UNSAFE', { field: 'file' }));
    const actions = { ...idleActions(), addRulesFile };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc({ rev: 1, files: [] }) },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW, rulesPdfUpload: upload },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(addRulesFile).toHaveBeenCalledTimes(1));
    const alert = await waitFor(() => {
      const el = container.querySelector('[data-cp-rules-text-editor] [role="alert"]');
      if (!el) throw new Error('找不到錯誤區塊');
      return el;
    });
    // 被擋時要告訴使用者改用「列印成 PDF」重新匯出
    expect(alert.textContent ?? "").toContain("另存為 PDF");

    fireEvent.change(input, { target: { files: [new File(['%PDF-'], 'b.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text-editor] [role="alert"]')).toBeNull());
    expect(addRulesFile).toHaveBeenCalledTimes(1);
  });

  it('版本衝突：出現載入最新版本鈕，確認捨棄後顯示最新內容，再改再存帶新 rev', async () => {
    const setRulesText = vi.fn()
      .mockRejectedValueOnce(new CpCallError('REV_CONFLICT', { rev: 5 }))
      .mockResolvedValueOnce({ rev: 6 });
    const actions = { ...idleActions(), setRulesText };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      rulesTexts: { cup: rulesDoc({ rev: 1 }) },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);

    const area = await waitFor(() => {
      const el = container.querySelector('[data-cp-rules-text-editor] [contenteditable]') as HTMLElement | null;
      if (!el) throw new Error('找不到補充規則編輯區');
      return el;
    });
    // 等編輯器把初始內容畫上去再加字，否則會被初始化蓋掉。
    await waitFor(() => expect(area.textContent).toContain('比賽規則補充'));
    const p = area.querySelector('p');
    if (p) p.append('新增字');
    else area.append(Object.assign(document.createElement('p'), { textContent: '新增字' }));
    await act(async () => { fireEvent.input(area); });

    fireEvent.click(screen.getByRole('button', { name: /^(save|儲存)$/ }));
    await waitFor(() => expect(setRulesText).toHaveBeenCalledTimes(1));

    const reloadBtn = await screen.findByRole('button', { name: /rtReloadLatest|載入最新版本/ });
    r.getRulesText = async () => rulesDoc({ rev: 5, doc: { v: 1, blocks: [{ k: 'p', s: [{ t: '對方的新內容' }] }] } });
    appConfirmMock.mockClear();
    fireEvent.click(reloadBtn);
    // 先確認會捨棄目前的修改
    await waitFor(() => expect(appConfirmMock).toHaveBeenCalledTimes(1));
    expect((appConfirmMock.mock.calls[0] as unknown[])[0]).toMatch(/rtReloadConfirm|捨棄/);
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text-editor] [contenteditable]')?.textContent).toContain('對方的新內容'));
    const fresh = container.querySelector('[data-cp-rules-text-editor] [contenteditable]') as HTMLElement;
    expect(fresh.textContent).not.toContain('新增字');
    expect((screen.getByRole('button', { name: /^(save|儲存)$/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /rtReloadLatest|載入最新版本/ })).toBeNull();

    fresh.querySelector('p')?.append('再改');
    await act(async () => { fireEvent.input(fresh); });
    fireEvent.click(screen.getByRole('button', { name: /^(save|儲存)$/ }));
    await waitFor(() => expect(setRulesText).toHaveBeenCalledTimes(2));
    expect((setRulesText.mock.calls[1] as unknown[])[0]).toMatchObject({ expectedRev: 5 });
  });

  it('改完組別規則重讀時，補充規則的編輯區與草稿不會消失', async () => {
    const division: DivisionDoc = {
      dvId: 'dv_open',
      name: '公開組',
      playersOnField: 5,
      maxTeams: 8,
      rosterMin: 7,
      rosterMax: 12,
      minAge: null,
      maxAge: null,
      requireRealName: false,
      allowDupJersey: false,
      feePerTeam: 0,
      entryCount: 0,
      approvedCount: 0,
      order: 0,
      ranking: null,
    };
    const setDivisionRules = vi.fn(async () => ({ dvId: 'dv_open', recomputed: false, warnings: [] }));
    const setRulesText = vi.fn(async () => ({ rev: 2 }));
    const actions = { ...idleActions(), setDivisionRules, setRulesText };
    const r = repo({
      competitions: [competition({ id: 'cup', rulesTextAt: NOW })],
      divisions: { cup: [division] },
      rulesTexts: { cup: rulesDoc() },
    });
    const { container } = draw(
      { actor: hostActor, repo: r, actions, route: { cid: 'cup' }, now: NOW },
      <CompetitionRulesPage />,
    );
    await waitFor(() => expect(container.querySelector('[data-cp-rules-text]')).toBeTruthy());
    await enterEdit(container);

    const area = await waitFor(() => {
      const el = container.querySelector('[data-cp-rules-text-editor] [contenteditable]') as HTMLElement | null;
      if (!el) throw new Error('找不到補充規則編輯區');
      return el;
    });
    // 等編輯器把初始內容畫上去再加字，否則會被初始化蓋掉。
    await waitFor(() => expect(area.textContent).toContain('比賽規則補充'));
    const p = area.querySelector('p');
    if (p) p.append('新增字');
    else area.append(Object.assign(document.createElement('p'), { textContent: '新增字' }));
    await act(async () => { fireEvent.input(area); });

    fireEvent.click(screen.getByRole('button', { name: /：公開組$/ }));
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-cp-rules-editor="dv_open"]');
      if (!el) throw new Error('找不到組別規則編輯卡');
      return el as HTMLElement;
    });
    fireEvent.click(sheet.querySelector('.ui-stepper__decrease') as HTMLButtonElement);
    const saveDivision = [...sheet.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === '儲存') as HTMLButtonElement;
    // 重讀回來的賽事 rulesTextAt 變了（例如主辦剛上傳過附件），補充規則卡編輯中也不能被重讀換掉。
    let reloaded = 0;
    // 別人在這期間改過：伺服器上的 rev 已變成 9。編輯中的卡不能把 rev 換掉，存檔要帶開始編輯時的 rev，交給伺服器回衝突。
    r.getRulesText = async () => rulesDoc({ rev: 9 });
    r.getCompetition = async () => {
      reloaded += 1;
      return competition({ id: 'cup', rulesTextAt: NOW + 1 });
    };
    fireEvent.click(saveDivision);

    await waitFor(() => expect(setDivisionRules).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-cp-rules-editor="dv_open"]')).toBeNull());
    // 等頁面重讀真的回來，補充規則卡收到新的 rulesTextAt 之後再檢查。
    await waitFor(() => expect(reloaded).toBeGreaterThan(0));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

    const textEditor = container.querySelector('[data-cp-rules-text-editor] [contenteditable]') as HTMLElement | null;
    expect(textEditor).toBeTruthy();
    expect(textEditor?.textContent).toContain('新增字');
    fireEvent.click(screen.getByRole('button', { name: /^(save|儲存)$/ }));
    await waitFor(() => expect(setRulesText).toHaveBeenCalledTimes(1));
    expect((setRulesText.mock.calls[0] as unknown[])[0]).toMatchObject({ expectedRev: 1 });
  });
});
