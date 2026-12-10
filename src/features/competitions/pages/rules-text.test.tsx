// 賽事規則頁「補充規則」卡：讀取、顯示、編輯、上傳 PDF 的頁面測試；另含解析函式與靜態 import 檢查。
import type { JSX } from 'preact';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { LocationProvider } from 'preact-iso';

vi.mock('firebase/functions', () => ({
  httpsCallable: () => async () => ({ data: {} }),
}));

import { CpCallError } from '../data/cp-callables';
import { rulesTextFromDoc } from '../data/cp-repo';
import type { RulesTextDoc } from '../data/types';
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
});
