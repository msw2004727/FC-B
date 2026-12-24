// 公開文字送出前檢查接到表單：活動建立／編輯、俱樂部編輯。文字只用假詞。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ call: vi.fn(), update: vi.fn(), create: vi.fn(), team: vi.fn(), fields: null as null | { onPatch(patch: object): void } }));
vi.mock('@/features/events/components/event-form/EventFormFields', async (original) => {
  const actual = await original<typeof import('@/features/events/components/event-form/EventFormFields')>();
  return { ...actual, EventFormFields: (props: Parameters<typeof actual.EventFormFields>[0]) => { mock.fields = props; return actual.EventFormFields(props); } };
});
vi.mock('@/data/callables', async (original) => ({ ...(await original<object>()), callFn: mock.call }));
vi.mock('@/features/events/data/event-create', async (original) => ({
  ...(await original<object>()), newEventId: () => 'ce_test_1', updateEventBasics: mock.update, createEvent: mock.create,
}));
vi.mock('@/features/events/data/event-templates', async (original) => ({ ...(await original<object>()), loadEventTemplates: async () => [] }));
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
let on = true;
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
  on = true;
  mock.call.mockReset().mockImplementation(async (_name: string, req: { warm?: boolean; texts?: string[] }) => {
    const all = (req.texts ?? []).join('\n');
    if (all.includes('甲乙丙')) return { ok: false, code: 'CONTENT_BLOCKED' };
    return all.includes('戊己') ? { ok: false, code: 'CONTENT_REVISE' } : { ok: true };
  });
  mock.update.mockReset().mockResolvedValue({ updates: {}, addonsStripped: false, capacityChange: null });
  mock.create.mockReset().mockResolvedValue({ eventId: 'ce_test_1', addonsStripped: false });
  mock.team.mockReset().mockResolvedValue({ ok: true, teamId: 'tm_1', roleSyncOk: true });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ textCheck: on }) })));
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

  it('公開文字都沒改：不問，照樣儲存', async () => {
    await open();
    await type('ce-title', '週六足球');
    await save();
    await waitFor(() => expect(mock.update).toHaveBeenCalledTimes(1));
    expect(checks()).toEqual([]);
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    on = false;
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

  it('放行：問一次、建立一次', async () => {
    await fill('週六足球');
    await waitFor(() => expect(mock.create).toHaveBeenCalledTimes(1));
    expect(checks()).toHaveLength(1);
  });
});

describe('俱樂部編輯', () => {
  const team = { id: 'tm_1', name: '雷霆隊', bio: '週末踢球', captainUid: 'host', type: 'leisure', region: '台中市', sportTag: 'football' };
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

  it('放行：儲存一次', async () => {
    await open();
    await type('ct-team-name', '閃電隊');
    await save();
    await waitFor(() => expect(mock.team).toHaveBeenCalledTimes(1));
    expect(checks()).toEqual([{ kind: 'team', texts: ['閃電隊'] }]);
  });

  it('開關關著：不呼叫，照樣儲存', async () => {
    on = false;
    await open();
    await type('ct-team-name', '甲乙丙');
    await save();
    await waitFor(() => expect(mock.team).toHaveBeenCalledTimes(1));
    expect(mock.call.mock.calls.filter(([name]) => name === 'checkPublicText')).toEqual([]);
  });
});
