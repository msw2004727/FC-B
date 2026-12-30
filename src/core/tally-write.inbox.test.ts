import { describe, expect, it, vi } from 'vitest';
import { runWriteCases, state } from '@/core/tally-write.test-fake';
vi.mock('firebase/firestore', async () => (await import('@/core/tally-write.test-fake')).fakeFirestore());
vi.mock('@/data/firebase', async () => (await import('@/core/tally-write.test-fake')).fakeFirebase());
vi.mock('@/core/tally', async () => (await import('@/core/tally-write.test-fake')).fakeTally());
vi.mock('@/data/op-log', async (load) => ({ ...(await load<object>()), writeOpLog: vi.fn(async () => undefined) }));

import { markRead, markAllRead, deleteMessage, clearAll } from '@/features/inbox/data/inbox-repo';
import { createAdminMessage, updateAdminMessageStatus } from '@/features/inbox/admin/data/admin-messages-repo';
import { saveTemplates } from '@/features/inbox/admin/data/notif-templates-admin';
import { saveNotifToggles } from '@/features/admin-notif/data/notif-toggles';
import { saveSiteDisplayField } from '@/features/admin-announcements/data/site-display-admin';
import { saveBanner, delistBanner } from '@/features/admin-banners/data/banner-admin';
import { SITE_DISPLAY_FIELDS } from '@/data/site-display';

describe('資料層寫入計次', () => {
  const notifActor = {
    uid: 'u1',
    hasPermission: (code: string) => code === 'admin.notif.toggle',
  } as never;
  const notifToggles = {
    category_activity: false,
    category_system: true,
    category_tournament: true,
    type_signup_success: true,
    type_cancel_signup: true,
    type_waitlist_demoted: true,
    type_event_relisted: true,
    type_role_upgrade: true,
    type_welcome: true,
  } as never;

  const siteActor = {
    uid: 'u1',
    role: 'admin',
    hasPermission: (code: string) =>
      code === 'admin.announcements.entry' || code === 'admin.themes.entry',
  } as never;
  const siteField = SITE_DISPLAY_FIELDS[0] as never;

  const bannerActor = {
    uid: 'u1',
    displayName: '管理員',
    hasPermission: (code: string) => code === 'admin.banners.entry',
  } as never;
  const bannerTarget = {
    id: 'b1',
    docId: 'b1',
    slot: 'home-top',
    slotName: '首頁上方',
  } as never;
  const bannerWrite = {
    title: '活動橫幅',
    subtitle: '副標題',
    titleColor: '#ffffff',
    subtitleColor: '#000000',
    slotName: '首頁上方',
    linkUrl: 'https://example.com',
    inAppUrl: '',
    image: 'https://example.com/banner.png',
    publishAt: null,
    unpublishAt: null,
    status: 'active',
  } as never;

  const templateOriginal = [
    { key: 'welcome', title: '舊標題', body: '舊內容', missing: false },
  ] as never;
  const templateEdited = [
    { key: 'welcome', title: '新標題', body: '舊內容', missing: false },
  ] as never;

  runWriteCases([
    {
      key: 'inbox_read',
      call: () => markRead('u1', { _docId: 'm1', read: false } as never),
    },
    {
      key: 'inbox_read_all',
      call: () => markAllRead('u1', [{ _docId: 'm1', read: false } as never]),
    },
    {
      key: 'inbox_delete',
      call: () => deleteMessage('u1', { _docId: 'm1' } as never),
    },
    {
      key: 'inbox_clear',
      call: () => clearAll('u1', [{ _docId: 'm1', read: false } as never]),
    },
    {
      key: 'admin_message',
      label: '建立',
      call: () =>
        createAdminMessage({
          id: 'm1',
          title: '公告',
          body: '內容',
          status: 'sent',
        } as never),
    },
    {
      key: 'admin_message',
      label: '改狀態',
      call: () => updateAdminMessageStatus('m1', 'recalled'),
    },
    {
      key: 'admin_templates',
      call: () => saveTemplates(templateOriginal, templateEdited),
    },
    {
      key: 'admin_notif',
      call: () => saveNotifToggles(notifToggles, notifActor),
    },
    {
      key: 'admin_site_display',
      call: () => saveSiteDisplayField(siteField, true, siteActor),
    },
    {
      key: 'admin_banner',
      label: '儲存',
      call: () => saveBanner(bannerTarget, bannerWrite, bannerActor),
    },
    {
      key: 'admin_banner',
      label: '下架',
      call: () => delistBanner(bannerTarget, bannerActor),
    },
  ]);

  const many = Array.from({ length: 501 }, (_, i) => ({ _docId: `m${i}`, read: false })) as never[];

  it.each([
    ['inbox_read_all', () => markAllRead('u1', many)],
    ['inbox_clear', () => clearAll('u1', many)],
  ])('%s：分兩批寫入只記一次，第二批失敗算失敗', async (key, call) => {
    await call();
    expect(state.writes).toHaveLength(2);
    expect(state.bad).toEqual([]);
    expect(state.tallies).toEqual([`${key} ok`]);

    Object.assign(state, { tallies: [], writes: [], fail: new Error('write-failed'), failFrom: 2 });
    await expect(call()).rejects.toBe(state.fail);
    expect(state.writes).toHaveLength(2);
    expect(state.tallies).toEqual([`${key} err`]);
  });

  it('全部已讀與清空：清單是空的就不寫也不記', async () => {
    await markAllRead('u1', []);
    await clearAll('u1', []);
    expect(state.writes).toEqual([]);
    expect(state.tallies).toEqual([]);
  });
});
