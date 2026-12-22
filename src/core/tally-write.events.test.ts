import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
vi.mock('@/data/op-log', () => ({ writeOpLog: vi.fn(async () => undefined) }));
vi.mock('@/data/auth', () => ({ getCurrentUser: vi.fn(async () => ({ uid: 'u1' })) }));
vi.mock('@/data/notify', () => ({ sendTemplateNotification: vi.fn(async () => undefined) }));
vi.mock('@/data/callables', () => ({ callFn: vi.fn(async () => undefined) }));
vi.mock('@/ui/Toast', () => ({ toast: { show: vi.fn() } }));
vi.mock('@/features/events/data/event-change-notify', () => ({ loadEventNotifyRecipientUids: vi.fn(async () => []) }));
vi.mock('@/features/events/data/event-detail', () => ({ loadEventRegistrations: vi.fn(async () => []) }));
vi.mock('@/features/events/data/signup-profile', () => ({ loadSignupProfile: vi.fn(async () => ({ lineNotifyBound: false })) }));
vi.mock('@/features/data-repair/data/event-blocklist-oplog', () => ({ recordBlocklistOpLog: vi.fn(async () => undefined) }));

import { cancelEvent } from '@/features/events/data/event-lifecycle';
import { saveEventPublic } from '@/features/events/data/event-public-toggle';
import { saveEventTemplate, deleteEventTemplate } from '@/features/events/data/event-templates';
import { saveFavorites } from '@/features/events/data/favorites';
import { saveExternalEventEdit } from '@/features/events/data/external-event-edit';
import { commitTeamAssignments } from '@/features/events/data/team-split-writes';
import { bindLineNotify } from '@/features/events/data/line-notify-bind';
import { changeEventBlocklist } from '@/features/data-repair/data/event-blocklist';

const adminViewer = { uid: 'u1', role: 'super_admin', displayName: 'Tester' } as never;

const lifecycleInput = {
  event: { id: 'e1', _docId: 'e1', title: '測試活動', date: '2099/01/01 10:00~12:00', status: 'open', creatorUid: 'u1', courseLinked: false },
  eventDocId: 'e1',
  viewer: adminViewer,
  now: new Date('2098-01-01T00:00:00Z'),
} as never;

const templateInput = {
  id: 'tpl_1',
  name: '範本',
  title: '測試活動',
  type: 'play',
  location: '台北',
  fee: 0,
  feeEnabled: false,
  max: 20,
  minAge: 0,
  notes: '',
  sportTag: 'basketball',
  genderRestrictionEnabled: false,
  allowedGender: '',
  privateEvent: false,
  socialLinksEnabled: false,
  socialLinks: [],
  earlyBirdEnabled: false,
  earlyBirdCost: 0,
  regionEnabled: false,
  region: '',
  cities: [],
  image: null,
  ownerUid: 'u1',
  ownerName: 'Tester',
} as never;

const externalForm = {
  title: '測試外部活動',
  dateVal: '2099-01-01',
  startTime: '10:00',
  endTime: '12:00',
  location: '台北',
  externalUrl: 'https://example.com/event',
  sportTag: 'basketball',
  image: null,
} as never;

const externalExisting = {
  _docId: 'e1',
  docId: 'e1',
  id: 'pub1',
  type: 'external',
  title: '舊標題',
  date: '2099/01/01 10:00~12:00',
  location: '台北',
  externalUrl: 'https://example.com/old',
  sportTag: 'basketball',
  image: null,
  ownerUid: 'u1',
  ownerId: 'u1',
  creatorUid: 'u1',
  creatorId: 'u1',
  organizerUid: 'u1',
  organizerId: 'u1',
  hostUid: 'u1',
  hostId: 'u1',
  createdBy: 'u1',
  uid: 'u1',
  userId: 'u1',
  status: 'open',
} as never;

const externalDocData = {
  _docId: 'e1',
  docId: 'e1',
  id: 'pub1',
  type: 'external',
  title: '舊標題',
  date: '2099/01/01 10:00~12:00',
  location: '台北',
  externalUrl: 'https://example.com/old',
  sportTag: 'basketball',
  image: null,
  ownerUid: 'u1',
  ownerId: 'u1',
  creatorUid: 'u1',
  creatorId: 'u1',
  organizerUid: 'u1',
  organizerId: 'u1',
  hostUid: 'u1',
  hostId: 'u1',
  createdBy: 'u1',
  uid: 'u1',
  userId: 'u1',
  status: 'open',
};

const externalActor = {
  context: adminViewer,
  operator: 'Tester',
};

const teamAssignments = [
  {
    reg: {
      _docId: 'r1',
      uid: 'u2',
      name: '參加者',
    },
    teamKey: 'A',
  },
] as never;

const abortedController = new AbortController();
abortedController.abort();

const blocklistEvent = { _docId: 'e1', id: 'pub1', courseLinked: false, blockedUids: ['u2'], blockedUidsLog: [] };

describe('活動與資料修復寫入計次', () => {
  runWriteCases([
    {
      key: 'event_status',
      label: '取消活動',
      rewraps: true,
      call: () => cancelEvent(lifecycleInput),
    },
    {
      key: 'event_public',
      label: '切換公開狀態',
      call: () => saveEventPublic('e1', true),
    },
    {
      key: 'event_template_save',
      label: '儲存範本',
      call: () => saveEventTemplate({
        template: templateInput,
        ownerUid: 'u1',
        ownerName: 'Tester',
      }),
    },
    {
      key: 'event_template_delete',
      label: '刪除範本',
      call: () => deleteEventTemplate({ _docId: 't1' } as never),
    },
    {
      key: 'event_favorite',
      label: '儲存收藏',
      call: () => saveFavorites('u1', { events: ['e1'], tournaments: [] }),
    },
    {
      key: 'event_external_edit',
      label: '更新外部活動',
      docs: { 'events/e1': externalDocData },
      call: () => saveExternalEventEdit(
        externalExisting,
        externalForm,
        { mapPickerEnabled: false } as never,
        () => externalActor,
      ),
    },
    {
      key: 'event_teamsplit',
      label: '提交分隊',
      call: () => commitTeamAssignments('e1', teamAssignments),
    },
    {
      key: 'line_notify_bind',
      label: '綁定 LINE 推播',
      call: () => bindLineNotify('u1', 'Tester', { signal: abortedController.signal }),
    },
    {
      key: 'event_blocklist',
      label: '移除封鎖名單',
      docs: { 'events/e1': blocklistEvent },
      call: () => changeEventBlocklist({
        viewer: adminViewer,
        event: blocklistEvent as never,
        uid: 'u2',
        action: 'remove',
        users: [],
      }),
    },
  ]);
});
