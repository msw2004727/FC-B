// 測試 RosterEditSheet 的錯誤碼對照、欄位停用、只送有改的 payload 與備註讀取失敗行為。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { LocationProvider } from 'preact-iso';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import coreZh from '@/i18n/messages/zh-TW.json';
import type { RosterPublicDoc } from '../data/types';
import type { CompetitionsT } from '../i18n';
import { loadCompetitionsDict } from '../i18n';
import cpZh from '../locales-lazy/zh-TW.json';
import { editErrorOf, RosterEditSheet, type NoteState, type RosterFill } from './roster-edit-sheet';

function flatten(obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value as Record<string, unknown>, path, out);
    else out[path] = String(value);
  }
  return out;
}

const dict = {
  ...flatten(coreZh as unknown as Record<string, unknown>),
  ...flatten(cpZh as unknown as Record<string, unknown>, 'competitions'),
};

vi.mock('@/i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/i18n/i18n')>();
  return {
    ...actual,
    useT: () => (key: string, params?: Record<string, unknown>) => {
      let text = dict[key] ?? key;
      for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
      return text;
    },
  };
});

vi.mock('./feedback', () => ({
  reasonText: (_ct: unknown, reason: string) => `reason:${reason}`,
  errorOf: () => ({ reason: 'UNKNOWN', params: {} }),
}));

beforeAll(async () => {
  await loadCompetitionsDict('zh-TW');
});

afterEach(() => {
  cleanup();
});

const ct = ((key: string, params?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    editPlayer: '編輯球員',
    cancel: '取消',
    save: '儲存',
    number: '背號',
    nickname: '暱稱',
    note: '備註',
    editMinorNick: '未成年不可改暱稱',
    jerseyRange: '背號請填 0～999 或留空',
    nicknameShape: '暱稱格式不符',
    editNickLength: '暱稱最多 {max} 字',
    editNoteLength: '備註最多 {max} 字',
    editNothing: '沒有修改任何欄位',
    loadFailed: '讀取失敗',
    noteSelfVisible: '本人可見',
    editNoPermission: '沒有權限',
    editLocked: '名單已鎖定',
    editNotFound: '找不到球員',
    editBannedNick: '暱稱含禁用字',
    fillRealName: '真實姓名（不公開）',
    guardianConsent: '我已取得監護人同意',
    fillHint: '公開名單會用真實姓名遮字顯示',
    bulkAttnMinor: '未成年',
    bulkAttnFixMinor: '補真實姓名並勾選監護人同意',
  };
  let text = map[key] ?? key;
  for (const [name, value] of Object.entries(params ?? {})) text = text.replace(`{${name}}`, String(value));
  return text;
}) as unknown as CompetitionsT;

const basePlayer = {
  id: 'pl_1',
  number: 7,
  nickname: '小王',
  isMinor: false,
  position: 'custom',
  positionText: '主攻',
  originalName: '王小明',
  displayName: '王小明',
} as RosterPublicDoc;

function renderSheet(overrides: { player?: RosterPublicDoc; note?: NoteState; save?: (input: unknown) => Promise<unknown>; fill?: RosterFill } = {}) {
  const save = overrides.save ?? vi.fn(async () => ({}));
  const onSaved = vi.fn();
  const onClose = vi.fn();
  const player = overrides.player ?? basePlayer;
  const note = overrides.note ?? { state: 'ready', note: '左腳' };
  render(
    <LocationProvider>
      <RosterEditSheet
        ct={ct}
        cid="cup"
        player={player}
        note={note}
        fill={overrides.fill}
        save={save as never}
        onClose={onClose}
        onSaved={onSaved}
      />
    </LocationProvider>,
  );
  return { save, onSaved, onClose };
}

function numberInput(root: ParentNode = document): HTMLInputElement {
  return root.querySelector('input[type="number"]') as HTMLInputElement;
}

describe('editErrorOf 錯誤碼對照', () => {
  it.each([
    ['NUMBER_TAKEN', {}, { field: 'number', text: 'reason:NUMBER_TAKEN' }],
    ['NICKNAME_NOT_ALLOWED', {}, { field: 'nickname', text: '未成年不可改暱稱' }],
    ['BANNED_WORD', { field: 'nickname' }, { field: 'nickname', text: '暱稱含禁用字' }],
    ['BANNED_WORD', { field: 'note' }, { field: null, text: 'reason:BANNED_WORD' }],
    ['FIELD_FORMAT', { field: 'nickname' }, { field: 'nickname', text: 'reason:FIELD_FORMAT' }],
    ['FIELD_FORMAT', { field: 'number' }, { field: null, text: 'reason:FIELD_FORMAT' }],
    ['FIELD_RANGE', {}, { field: 'number', text: '背號請填 0～999 或留空' }],
    ['FIELD_LENGTH', { field: 'nickname' }, { field: 'nickname', text: '暱稱最多 20 字' }],
    ['FIELD_LENGTH', { field: 'note' }, { field: 'note', text: '備註最多 80 字' }],
    ['FIELD_LENGTH', { field: 'position' }, { field: null, text: 'reason:FIELD_LENGTH' }],
    ['NOT_CLUB_REP', {}, { field: null, text: '沒有權限' }],
    ['NOT_ENTRY_MANAGER', {}, { field: null, text: '沒有權限' }],
    ['ROSTERS_LOCKED', {}, { field: null, text: '名單已鎖定' }],
    ['COMPETITION_STARTED', {}, { field: null, text: '名單已鎖定' }],
    ['NOTHING_TO_UPDATE', {}, { field: null, text: '沒有修改任何欄位' }],
    ['PLAYER_NOT_FOUND', {}, { field: null, text: '找不到球員' }],
    ['SOMETHING_ELSE', {}, { field: null, text: 'reason:SOMETHING_ELSE' }],
  ] as const)('%s %o', (reason, params, expected) => {
    expect(editErrorOf(ct, reason, params)).toEqual(expected);
  });
});

describe('RosterEditSheet 元件', () => {
  it('未成年列也可改暱稱（站長 12-09）', async () => {
    const { save } = renderSheet({ player: { ...basePlayer, isMinor: true } as RosterPublicDoc });
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    const nick = within(sheet).getByRole('textbox', { name: /暱稱/ }) as HTMLInputElement;
    expect(nick.disabled).toBe(false);
    fireEvent.input(nick, { target: { value: '小明' } });
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_1', nickname: '小明' }));
  });

  it('只改背號時送出的 payload 只含 cid、plId、number', async () => {
    const { save } = renderSheet();
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    fireEvent.input(numberInput(sheet), { target: { value: '17' } });
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_1', number: 17 });
  });

  it('什麼都沒改按儲存：不呼叫 save，顯示沒有修改任何欄位', async () => {
    const { save } = renderSheet();
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    expect(await within(sheet).findByText('沒有修改任何欄位')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('備註讀取失敗：備註欄停用，送出的 payload 不含 note', async () => {
    const { save } = renderSheet({ note: { state: 'failed' } });
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    const note = within(sheet).getByRole('textbox', { name: /備註/ }) as HTMLTextAreaElement;
    expect(note.disabled).toBe(true);
    fireEvent.input(numberInput(sheet), { target: { value: '18' } });
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(vi.mocked(save).mock.calls[0]?.[0]).toEqual({ cid: 'cup', plId: 'pl_1', number: 18 });
    expect(vi.mocked(save).mock.calls[0]?.[0]).not.toHaveProperty('note');
  });

  it('位置改成「無」時送出 position: null', async () => {
    const { save } = renderSheet({ player: { ...basePlayer, position: 'custom', positionText: '主攻' } as RosterPublicDoc });
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    // 位置欄是 Chip 按鈕組（fields.tsx PositionField），點「無」
    fireEvent.click(within(sheet).getByText('無', { exact: true }));
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_1', position: null });
  });

  it('補資料：未成年待補時顯示要留意的地方、真名欄與監護人同意；一起送 realName 與 guardianConsent', async () => {
    const fill: RosterFill = { attn: ['minor'], range: null, realName: true, consent: true };
    const { save, onSaved } = renderSheet({ player: { ...basePlayer, isMinor: true, nickname: null } as RosterPublicDoc, fill });
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    expect(within(sheet).getByText('補真實姓名並勾選監護人同意')).toBeTruthy();
    fireEvent.input(within(sheet).getByRole('textbox', { name: /真實姓名/ }), { target: { value: ' 林小傑 ' } });
    fireEvent.click(within(sheet).getByRole('checkbox', { name: /監護人同意/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith({ cid: 'cup', plId: 'pl_1', realName: '林小傑', guardianConsent: true });
    expect(onSaved).toHaveBeenCalledWith(undefined, true);
  });

  it('補資料：勾了同意但沒填真名，不送出並提示填真名', async () => {
    const fill: RosterFill = { attn: ['minor'], range: null, realName: true, consent: true };
    const { save } = renderSheet({ player: { ...basePlayer, isMinor: true, nickname: null } as RosterPublicDoc, fill });
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    fireEvent.click(within(sheet).getByRole('checkbox', { name: /監護人同意/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: '儲存' }));
    expect(await within(sheet).findByText('reason:REAL_NAME_REQUIRED')).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it('沒有補資料需求時不顯示真名欄與監護人同意', async () => {
    renderSheet();
    const sheet = await screen.findByRole('dialog', { name: '編輯球員' });
    expect(within(sheet).queryByRole('textbox', { name: /真實姓名/ })).toBeNull();
    expect(within(sheet).queryByRole('checkbox', { name: /監護人同意/ })).toBeNull();
  });
});
