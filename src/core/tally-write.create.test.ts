import { describe, vi } from 'vitest';
import { runWriteCases } from '@/core/tally-write.test-fake';

vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
vi.mock('@/data/callables', () => ({ callFn: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/features/events/data/event-cover-upload', () => ({
  pickEventImage: (image: string) => image ?? '',
  resolveEventCoverImage: (image: string) => image,
  uploadEventImageVariants: async () => undefined,
  uploadImageDataUrl: async () => '',
}));
vi.mock('@/features/events/data/viewer-registrations-cache', () => ({
  invalidateViewerRegistrations: vi.fn(),
}));

import {
  createEvent,
  createEventsBatch,
  updateEventBasics,
  type CreateEventContext,
  type CreateEventForm,
  type EventForEdit,
} from '@/features/events/data/event-create';
import {
  writeAttendanceOps,
  type AttendanceAddRecord,
} from '@/features/events/data/attendance-edit';

const PERMS = [
  '*', 'admin', 'superadmin', 'owner', 'staff',
  'activity.create', 'activity:create', 'create_event', 'event.create',
  'activity.manage', 'activity.manage_all', 'activity:manage', 'manage_events',
  'event.edit', 'event.edit_all', 'event:edit_all', 'event.manage', 'event:manage',
  'event.manage_delegates', 'event.delegate_manage', 'manage_delegates',
  'activity.addons', 'activity_addons', 'use_addons',
];

const ctx: CreateEventContext = {
  uid: 'u1',
  role: 'admin',
  capabilities: PERMS,
  rolePermissions: PERMS,
  userGrants: { uid: 'u1', enabled: true, permissions: PERMS },
  customRoles: [],
  now: new Date('2025-05-01T00:00:00+08:00'),
  generateId: (prefix: string) => `${prefix}test1`,
};

const makeForm = (over: Partial<CreateEventForm> = {}): CreateEventForm => ({
  title: '測試活動',
  type: 'friendly',
  location: '台北',
  dateVal: '2025-06-01',
  startTime: '10:00',
  endTime: '12:00',
  max: 10,
  minAge: 0,
  notes: '',
  sportTag: '',
  regOpenTime: null,
  image: 'https://example.com/cover.jpg',
  creatorName: '主辦人',
  delegates: [],
  regionEnabled: false,
  region: '',
  cities: [],
  feeEnabled: false,
  fee: 0,
  teamOnly: false,
  creatorTeamId: null,
  creatorTeamName: null,
  creatorTeamIds: [],
  creatorTeamNames: [],
  genderRestrictionEnabled: false,
  allowedGender: '',
  privateEvent: false,
  socialLinksEnabled: false,
  socialLinks: [],
  earlyBirdEnabled: false,
  earlyBirdCost: 0,
  earlyBirdPolicyVersion: null,
  teamReservationReleaseHours: 0,
  lateCancelHours: 0,
  ...over,
});

const existingEvent: EventForEdit = {
  id: 'e1',
  creatorUid: 'u1',
  ownerUid: 'u1',
  status: 'open',
  current: 0,
  waitlist: 0,
  max: 10,
  title: '舊活動',
  intensityLevel: undefined,
};

const addRecord: AttendanceAddRecord = {
  id: 'att_1_abcd',
  eventId: 'e1',
  uid: 'u1',
  userName: '王小明',
  participantType: 'self',
  companionId: null,
  companionName: null,
  type: 'checkin',
  time: '2025/06/01 10:00',
};

describe('event_create 寫入計次', () => {
  runWriteCases([
    {
      key: 'event_create',
      label: '新建',
      call: () => createEvent(makeForm(), ctx, 'ce_test1'),
    },
  ]);
});

describe('event_create_batch 寫入計次', () => {
  runWriteCases([
    {
      key: 'event_create_batch',
      call: () => createEventsBatch(
        [makeForm({ title: '活動一' }), makeForm({ title: '活動二' })],
        ctx,
        ['ce_a1', 'ce_b1'],
        'bg_1',
      ),
    },
  ]);
});

describe('event_edit 寫入計次', () => {
  runWriteCases([
    {
      key: 'event_edit',
      call: () => updateEventBasics(existingEvent, makeForm(), ctx),
    },
  ]);
});

describe('attendance_edit 寫入計次', () => {
  runWriteCases([
    {
      key: 'attendance_edit',
      call: () => writeAttendanceOps(
        'e1',
        { adds: [addRecord], removes: [] },
        'u1',
      ),
    },
  ]);
});
