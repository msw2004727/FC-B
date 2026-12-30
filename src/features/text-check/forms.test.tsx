// 公開文字送出前檢查接到表單：活動建立／編輯、俱樂部編輯。文字只用假詞。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ call: vi.fn(), update: vi.fn(), create: vi.fn(), team: vi.fn(), fields: null as null | { onPatch(patch: object): void }, templates: [] as unknown[] }));
vi.mock('@/features/events/components/event-form/EventFormFields', async (original) => {
  const actual = await original<typeof import('@/features/events/components/event-form/EventFormFields')>();
  return { ...actual, EventFormFields: (props: Parameters<typeof actual.EventFormFields>[0]) => { mock.fields = props; return actual.EventFormFields(props); } };
});
vi.mock('@/data/callables', async (original) => ({ ...(await original<object>()), callFn: mock.call }));
vi.mock('@/features/events/data/event-create', async (original) => ({
  ...(await original<object>()), newEventId: () => 'ce_test_1', updateEventBasics: mock.update, createEvent: mock.create,
}));
vi.mock('@/features/events/data/event-templates', async (original) => ({ ...(await original<object>()), loadEventTemplates: async () => mock.templates }));
vi.mock('@/features/events/data/user-directory', async (original) => ({
  ...(await original<object>()), getUserDirectory: () => [], loadUserDirectory: async () => true,
}));
vi.mock('@/features/clubs/data/team-form-actions', async (original) => ({ ...(await original<object>()), submitEditTeam: mock.team }));
vi.mock('@/features/clubs/data/teams-repo', async (original) => ({ ...(await original<object>()), loadTeamMembers: async () => [] }));

import { TeamFormModal } from '@/features/clubs/components/legacy/TeamFormModal';
import { EventFormModal } from '@/features/events/components/EventFormModal';
import type { EventDoc } from '@/features/events/data/types';
import type { ViewerView } from '@/features/profile/data/viewer';
import { setLocale } from '@/i18n/i18n';
import { getToasts, toast } from '@/ui/Toast';
import { _resetTextCheckForTest } from './gate';

const REVISE = '內容含有不適當的字詞，請修改後再送出。';
const BLOCKED = '這則內容無法送出。';
const viewer = {
  uid: 'host', displayName: '團主', role: 'super_admin', roleLevel: 9, capabilities: [], teamIds: new Set<string>(),
  hasPermission: () => true, permissionSources: { rolePermissions: [], userGrants: [], customRoles: [] },
} as unknown as ViewerView;
const EXISTING = {
  id: 'ce_1', _docId: 'doc_1', creatorUid: 'host', title: '週六足球', type: 'camp', location: '台中運動場',
  date: '2099/08/20 10:00~12:00', max: 30, current: 0, minAge: 0, notes: '帶水', sportTag: 'football',
  regionEnabled: true, region: '中部', cities: ['台中市'], image: 'https://example.test/a.jpg', delegates: [],
} as unknown as EventDoc;

const field = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;
const checks = () => mock.call.mock.calls.filter(([name]) => name === 'checkPublicText')
  .map(([, req]) => req as { warm?: boolean; texts?: string[] }).filter((req) => !req.warm);
const pause = () => new Promise<void>((done) => { setTimeout(done, 20); });
const settle = () => act(async () => { await pause(); await vi.dynamicImportSettled(); await pause(); });
type Flag = 'on' | 'off' | 'fail' | 'hang';
let mode: Flag = 'on';
/** hang：一直沒回應，直到 gate 的 3 秒上限中止。 */
const readConfig = (_url: string, init: { signal: AbortSignal }): Promise<unknown> => {
  if (mode === 'fail') return Promise.reject(new Error('offline'));
  if (mode === 'hang') return new Promise((_done, fail) => { init.signal.addEventListener('abort', () => fail(new Error('aborted'))); });
  return Promise.resolve({ ok: true, json: async () => ({ textCheck: mode === 'on' }) });
};
/** 沒點過輸入框就送出：按兩下，開關只讀一次；hang 時等滿 3 秒前不寫入。 */
async function pressTwice(press: () => void, write: { mock: { calls: unknown[][] } }): Promise<void> {
  expect(fetch).not.toHaveBeenCalled();
  if (mode !== 'hang') {
    press();
    press();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await settle();
  } else {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      press();
      // 表單送出前會等重新繪製，act 結束才會畫，多跑幾輪到開始讀開關。
      for (let i = 0; i < 5; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(fetch).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(2900); });
      press();
      expect(write.mock.calls).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    } finally {
      vi.useRealTimers();
    }
  }
  expect(fetch).toHaveBeenCalledTimes(1);
}
const MODES: Flag[] = ['on', 'off', 'fail', 'hang'];
async function type(id: string, value: string): Promise<void> {
  act(() => { field(id).focus(); });
  fireEvent.input(field(id), { target: { value } });
  await settle();
  field(id).blur();
}
async function expectHeld(id: string, value: string, text: string): Promise<void> {
  const note = await screen.findByRole('alert');
  expect(note.textContent).toBe(text);
  expect(note.id).toBe(`${id}-held`);
  await waitFor(() => expect(document.activeElement).toBe(field(id)));
  expect(field(id).getAttribute('aria-invalid')).toBe('true');
  expect(field(id).getAttribute('aria-describedby')).toBe(note.id);
  expect(field(id).value).toBe(value);
  expect(getToasts()).toEqual([]);
  fireEvent.input(field(id), { target: { value: '改過' } });
  await settle();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(field(id).hasAttribute('aria-invalid')).toBe(false);
}

beforeEach(async () => {
  await setLocale('zh-TW');
  _resetTextCheckForTest();
  toast.clear();
  mode = 'on';
  mock.templates = [];
  mock.call.mockReset().mockImplementation(async (_name: string, req: { warm?: boolean; texts?: string[] }) => {
    const all = (req.texts ?? []).join('\n');
    if (all.includes('甲乙丙')) return { ok: false, code: 'CONTENT_BLOCKED' };
    return all.includes('戊己') ? { ok: false, code: 'CONTENT_REVISE' } : { ok: true };
  });
  mock.update.mockReset().mockResolvedValue({ updates: {}, addonsStripped: false, capacityChange: null });
  mock.create.mockReset().mockResolvedValue({ eventId: 'ce_test_1', addonsStripped: false });
  mock.team.mockReset().mockResolvedValue({ ok: true, teamId: 'tm_1', roleSyncOk: true });
  vi.stubGlobal('fetch', vi.fn(readConfig));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('活動編輯', () => {
  const onSaved = vi.fn();
  const open = async () => {
    onSaved.mockReset();
    render(<EventFormModal open mode="edit" existing={EXISTING} viewer={viewer} onClose={vi.fn()} onSaved={onSaved} />);
    await settle();
  };
  const save = async () => { fireEvent.click(field('ce-submit-btn')); await settle(); };

  it('只問有改的欄位；放行就儲存', async () => {
    await open();
    await type('ce-notes', '帶水和毛巾');
    await save();
    await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(1));
    expect(checks()).toEqual([{ kind: 'event', texts: ['帶水和毛巾'] }]);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });

  it('改兩欄、第二欄被擋：標在第二欄，不儲存', async () => {
    await open();
    await type('ce-title', '週日足球');
    await type('ce-location', '戊己球場');
    await save();
    await expectHeld('ce-location', '戊己球場', REVISE);
    expect(checks()[0]!.texts).toEqual(['週日足球', '戊己球場']);
    expect(checks()).toHaveLength(3);
    expect(mock.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    await save();
    await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(1));
  });

  it('注意事項被擋：展開非必要欄位卡，標在欄位並聚焦', async () => {
    await open();
    const card = document.getElementById('ce-optional-section') as HTMLDetailsElement;
    expect(card.open).toBe(false);
    await type('ce-notes', '戊己');
    await save();
    await waitFor(() => expect(card.open).toBe(true));
    expect(document.activeElement).toBe(field('ce-notes'));
    expect(mock.update).not.toHaveBeenCalled();
  });

  it('公開文字都沒改：不問，照樣儲存', async () => {
    await open();
    await type('ce-title', '週六足球');
    await save();
    await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(1));
    expect(checks()).toEqual([]);
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    mode = 'off';
    await open();
    await type('ce-title', '甲乙丙');
    await save();
    await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(1));
    expect(mock.call.mock.calls.filter(([name]) => name === 'checkPublicText')).toEqual([]);
  });
});

describe('活動建立', () => {
  const fill = async (title: string) => {
    render(<EventFormModal open mode="create" viewer={viewer} onClose={vi.fn()} onSaved={vi.fn()} />);
    await settle();
    await type('ce-title', title);
    act(() => mock.fields!.onPatch({
      location: '台中', dateVal: '2099-12-31', startTime: '14:00', endTime: '16:00', sportTag: 'football', region: '中部', cities: ['台中市'],
    }));
    await settle();
    fireEvent.click(field('ce-submit-btn'));
    await settle();
  };

  it('擋下：不建立，標在標題', async () => {
    await fill('甲乙丙');
    await expectHeld('ce-title', '甲乙丙', BLOCKED);
    expect(checks()[0]).toEqual({ kind: 'event', texts: ['甲乙丙', '台中'] });
    expect(mock.create).not.toHaveBeenCalled();
  });

  it.each(MODES)('套範本後直接送出，開關 %s：連按只送一次', async (state) => {
    mode = state;
    mock.templates = [{
      id: 'tp_1', _docId: 'tp_1', name: '週賽', title: '甲乙丙', type: 'play', location: '台中', fee: 0, max: 20, minAge: 0, notes: '帶水',
      sportTag: 'football', genderRestrictionEnabled: false, allowedGender: '', privateEvent: false, socialLinksEnabled: false, socialLinks: {},
      earlyBirdEnabled: false, earlyBirdCost: 0, regionEnabled: true, region: '中部', cities: ['台中市'], ownerUid: 'host', ownerName: '團主',
    }];
    render(<EventFormModal open mode="create" viewer={viewer} onClose={vi.fn()} onSaved={vi.fn()} />);
    fireEvent.click(await screen.findByText('週賽'));
    await settle();
    act(() => mock.fields!.onPatch({ dateVal: '2099-12-31', startTime: '14:00', endTime: '16:00' }));
    await settle();
    toast.clear();
    expect(field('ce-title').value).toBe('甲乙丙');
    await pressTwice(() => { fireEvent.click(field('ce-submit-btn')); }, mock.create);
    if (state !== 'on') await waitFor(() => expect(mock.create).toHaveBeenCalled());
    await settle();
    await settle();
    expect(mock.create).toHaveBeenCalledTimes(state === 'on' ? 0 : 1);
    expect(fetch).toHaveBeenCalledTimes(1);
    if (state === 'on') {
      expect(checks()[0]).toEqual({ kind: 'event', texts: ['甲乙丙', '台中', '帶水'] });
      await expectHeld('ce-title', '甲乙丙', BLOCKED);
    } else expect(checks()).toEqual([]);
  });

  it('放行：問一次、建立一次', async () => {
    await fill('週六足球');
    await waitFor(() => expect(mock.create).toHaveBeenCalledTimes(1));
    expect(checks()).toHaveLength(1);
  });
});

describe('俱樂部編輯', () => {
  const team = { id: 'tm_1', name: '雷霆隊', nameEn: 'Thunder', bio: '週末踢球', captainUid: 'host', type: 'leisure', region: '台中市', sportTag: 'football' };
  const onSaved = vi.fn();
  const open = async () => {
    onSaved.mockReset();
    render(<TeamFormModal open mode="edit" team={team as never} viewer={viewer} onClose={vi.fn()} onSaved={onSaved} />);
    await settle();
  };
  const save = async () => { fireEvent.click(field('ct-team-save-btn')); await settle(); };

  it('名稱沒改、簡介被擋：只問簡介，標在簡介，不儲存', async () => {
    await open();
    await type('ct-team-bio', '甲乙丙');
    await save();
    await expectHeld('ct-team-bio', '甲乙丙', BLOCKED);
    expect(checks()).toEqual([{ kind: 'team', texts: ['甲乙丙'] }]);
    expect(mock.team).not.toHaveBeenCalled();
  });

  it.each(MODES)('沒點過輸入框就送出，開關 %s：連按只送一次', async (state) => {
    mode = state;
    await open();
    fireEvent.input(field('ct-team-name'), { target: { value: '甲乙丙' } });
    await settle();
    await pressTwice(() => { fireEvent.click(field('ct-team-save-btn')); }, mock.team);
    expect(checks()).toHaveLength(state === 'on' ? 1 : 0);
    if (state !== 'on') await waitFor(() => expect(mock.team).toHaveBeenCalled());
    await settle();
    await settle();
    expect(mock.team).toHaveBeenCalledTimes(state === 'on' ? 0 : 1);
    expect(fetch).toHaveBeenCalledTimes(1);
    if (state === 'on') await expectHeld('ct-team-name', '甲乙丙', BLOCKED);
  });

  it('只改英文名稱：擋下時標在英文名稱', async () => {
    await open();
    await type('ct-team-name-en', '戊己 FC');
    await save();
    await expectHeld('ct-team-name-en', '戊己 FC', REVISE);
    expect(checks()).toEqual([{ kind: 'team', texts: ['戊己 FC'] }]);
    expect(mock.team).not.toHaveBeenCalled();
  });

  it('公開文字都沒改：不讀開關、不問，照樣儲存', async () => {
    await open();
    fireEvent.click(field('ct-team-save-btn'));
    await waitFor(() => expect(mock.team).toHaveBeenCalledTimes(1));
    expect(fetch).not.toHaveBeenCalled();
    expect(checks()).toEqual([]);
  });

  it('放行：儲存一次', async () => {
    await open();
    await type('ct-team-name', '閃電隊');
    await save();
    await waitFor(() => expect(mock.team).toHaveBeenCalledTimes(1));
    expect(checks()).toEqual([{ kind: 'team', texts: ['閃電隊'] }]);
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    mode = 'off';
    await open();
    await type('ct-team-name', '甲乙丙');
    await save();
    await waitFor(() => expect(mock.team).toHaveBeenCalledTimes(1));
    expect(mock.call.mock.calls.filter(([name]) => name === 'checkPublicText')).toEqual([]);
  });
});
