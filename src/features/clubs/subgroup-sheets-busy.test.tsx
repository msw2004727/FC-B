// 俱樂部小組面板送出中轉圈（站長 12-03：比照報名鈕，會寫入的四顆按鈕送出時要轉圈）。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/preact';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSubgroupT } from './subgroups-i18n';
import { TeamSubgroupManageSheet, TeamSubgroupRenameSheet, TeamSubgroupTagSheet } from './components/legacy/TeamSubgroupSheets';

function st() {
  const raw = JSON.parse(readFileSync(resolve(__dirname, 'locales-lazy/zh-TW.json'), 'utf8')) as { subgroups: Record<string, string> };
  return makeSubgroupT(Object.fromEntries(Object.entries(raw.subgroups).map(([k, v]) => [`subgroups.${k}`, v])));
}

const GROUPS = [
  { id: 'sg01', gen: 1, name: 'A 隊', memberUids: [] },
  { id: 'sg02', gen: 1, name: 'B 隊', memberUids: [] },
];

function buttonByText(text: string): HTMLElement {
  const found = Array.from(document.body.querySelectorAll<HTMLElement>('.ui-button')).filter((b) => b.textContent?.trim() === text);
  expect(found.length).toBeGreaterThan(0);
  return found[0] as HTMLElement;
}
const spinning = (el: Element): boolean => el.querySelector('.ui-button__spinner') !== null;

afterEach(() => cleanup());

describe('小組面板送出中轉圈', () => {
  it('設定小組：儲存中「儲存」轉圈，閒置時不轉', () => {
    const t = st();
    const view = render(
      <TeamSubgroupTagSheet st={t} memberName="小明" isSelf={false} groups={GROUPS} initialIds={new Set()} busy={false} onSave={() => undefined} onCancel={() => undefined} />,
    );
    expect(spinning(buttonByText('儲存'))).toBe(false);
    view.rerender(
      <TeamSubgroupTagSheet st={t} memberName="小明" isSelf={false} groups={GROUPS} initialIds={new Set()} busy onSave={() => undefined} onCancel={() => undefined} />,
    );
    expect(spinning(buttonByText('儲存'))).toBe(true);
  });

  it('改名：儲存中「儲存」轉圈', () => {
    const t = st();
    render(<TeamSubgroupRenameSheet st={t} group={GROUPS[0]!} busy onSave={() => undefined} onCancel={() => undefined} />);
    expect(spinning(buttonByText('儲存'))).toBe(true);
  });

  it('新增：送出到回應前「新增」轉圈，回應後停止', async () => {
    const t = st();
    let finish: (ok: boolean) => void = () => undefined;
    const onAdd = (): Promise<boolean> => new Promise((r) => { finish = r; });
    render(
      <TeamSubgroupManageSheet st={t} groups={GROUPS} rosterUids={new Set()} busy={false} onAdd={onAdd} onRename={() => undefined}
        onInvites={() => undefined} onDelete={() => undefined} onClose={() => undefined} />,
    );
    const input = document.body.querySelector<HTMLInputElement>('.sg-add input');
    expect(input).not.toBeNull();
    fireEvent.input(input!, { target: { value: 'C 隊' } });
    expect(spinning(buttonByText('新增'))).toBe(false);
    await act(async () => { fireEvent.click(buttonByText('新增')); });
    expect(spinning(buttonByText('新增'))).toBe(true);
    await act(async () => { finish(true); });
    expect(spinning(buttonByText('新增'))).toBe(false);
  });

  it('刪除：只有正在刪的那一列轉圈', () => {
    const t = st();
    render(
      <TeamSubgroupManageSheet st={t} groups={GROUPS} rosterUids={new Set()} busy deletingId="sg02" onAdd={async () => false} onRename={() => undefined}
        onInvites={() => undefined} onDelete={() => undefined} onClose={() => undefined} />,
    );
    const rowA = document.body.querySelector('[data-subgroup-id="sg01"]');
    const rowB = document.body.querySelector('[data-subgroup-id="sg02"]');
    const delA = Array.from(rowA!.querySelectorAll('.ui-button')).find((b) => b.textContent?.trim() === '刪除')!;
    const delB = Array.from(rowB!.querySelectorAll('.ui-button')).find((b) => b.textContent?.trim() === '刪除')!;
    expect(spinning(delA)).toBe(false);
    expect(spinning(delB)).toBe(true);
  });
});
