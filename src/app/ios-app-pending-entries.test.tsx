// 還沒開放的按鈕：iPhone App 內不顯示；網站、LINE、Android App 照舊。
// 抽屜、個人名片、俱樂部課程頁籤、活動表單的案例在各自的測試檔。
import { cleanup, render, waitFor } from '@testing-library/preact';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IOS_APP_UA } from '@/features/ios-login/ios-entry.testkit';
import { FeeLine, PayButton } from '@/features/competitions/ui/fields';
import { ActivityRegionPicker } from '@/features/events/components/legacy/ActivityRegionPicker';
import { CreateEventTypeSheet } from '@/features/events/components/event-form/CreateEventTypeSheet';
import { ExternalTransitCard } from '@/features/events/components/legacy/ExternalTransitCard';
import { MyActivityCard } from '@/features/events/components/legacy/MyActivityCard';
import type { LegacyEventDoc } from '@/features/events/components/legacy/TimelineEventCard';
import { getOnlinePaySummary } from '@/features/events/data/online-pay';
import type { DetailRegistration } from '@/features/events/data/detail-model';
import type { OperateContext } from '@/features/events/data/operate-permissions';
import type { EventDoc } from '@/features/events/data/types';
import { HomeBannerCarousel } from '@/features/home/components/legacy/HomeBannerCarousel';
import type { ViewerView } from '@/features/profile/data/viewer';

vi.mock('@/data/user-roles', () => ({ useUserRoles: () => ({}), getCachedUserLevel: () => 0 }));
vi.mock('@/features/events/data/event-create-guard', () => ({ canCreateEvent: () => true }));
vi.mock('@/features/events/data/event-create-context', () => ({ createEventContextFromViewer: () => ({}) }));

const ENVS = [
  { name: 'iPhone App', ua: IOS_APP_UA, android: false, shown: false },
  { name: '網站', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Version/27.2 Mobile/15E148 Safari/604.1', android: false, shown: true },
  { name: 'LINE', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) Mobile/15E148 Safari Line/15.0.0', android: false, shown: true },
  { name: 'Android App', ua: 'Mozilla/5.0 (Linux; Android 16) Chrome/140.0 Mobile Safari/537.36', android: true, shown: true },
];

const homeCss = readFileSync('src/features/home/legacy/home.css', 'utf8');
const noop = (): void => undefined;
const ctx: OperateContext = {
  uid: 'u-admin', role: 'super_admin', rolePermissions: [], userGrants: null, capabilities: [], customRoles: [],
};
const base = { id: 'ev1', _docId: 'ev1', title: '示範活動', status: 'open', date: '2999/01/01 10:00~12:00', creatorUid: 'u-admin' } as EventDoc;
const external = { ...base, type: 'external', externalUrl: 'https://example.com/event' } as EventDoc;

function card(event: EventDoc): HTMLElement {
  return render(
    <MyActivityCard event={event} nowMs={Date.now()} operateCtx={ctx} onEdit={noop} onLifecycle={noop}
      onDelete={noop} onPin={noop} onUnavailable={noop} onNavigate={noop} />,
  ).container as HTMLElement;
}
const labels = (root: ParentNode, selector: string): string[] =>
  Array.from(root.querySelectorAll(selector), (el) => (el.textContent ?? '').trim());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.removeItem('fcb:android-app');
});

describe.each(ENVS)('$name', ({ ua, android, shown }) => {
  const setup = (): void => {
    document.documentElement.lang = 'zh-TW';
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    if (android) sessionStorage.setItem('fcb:android-app', '1');
  };

  it('首頁橫幅：附近活動鈕；文案與找活動鈕都在', () => {
    setup();
    const { container } = render(
      <HomeBannerCarousel banners={[{ id: 'b1', _docId: 'b1', status: 'active', title: '示範', image: 'https://img.example/1.webp' }]}
        onOpenNearbyMap={noop} onOpenSearchModal={noop} onOpenCreateEvent={noop} canCreate />,
    );
    expect(Boolean(container.querySelector('.banner-nearby-activity-btn'))).toBe(shown);
    expect(container.querySelector('.banner-find-btn')).toBeTruthy();
    // 少了上方的鈕時，文案是第一個子元素，靠 .banner-copy:first-child 留在下方。
    expect(container.querySelector('.banner-fixed-content')?.firstElementChild?.classList.contains('banner-copy')).toBe(!shown);
    expect(homeCss).toMatch(/\.banner-copy:first-child\s*\{\s*margin-top:\s*auto;/);
  });

  it('活動頁地區選單：附近活動；五個地區都在', () => {
    setup();
    const { container } = render(<ActivityRegionPicker value="全部" onChange={noop} onNearby={noop} />);
    expect(Boolean(container.querySelector('#region-tab-nearby-activity'))).toBe(shown);
    expect(container.querySelectorAll('.activity-region-item[data-region]')).toHaveLength(5);
  });

  it('建立活動的類型選單：活動連結；自訂活動與取消都在', () => {
    setup();
    render(<CreateEventTypeSheet open viewer={{ uid: 'u1' } as ViewerView} onClose={noop} onCustom={noop} />);
    expect(Boolean(document.getElementById('cets-external'))).toBe(shown);
    expect(document.getElementById('cets-custom')).toBeTruthy();
    expect(document.getElementById('cets-cancel')).toBeTruthy();
  });

  it.each([
    ['一般連結', 'https://example.com/event', '前往活動頁面'],
    ['影片', 'https://youtu.be/abcdefghijk', '在 YouTube 開啟'],
  ])('外部活動卡（%s）：分享鈕；主要連結在', (_kind, externalUrl, link) => {
    setup();
    const { container } = render(<ExternalTransitCard event={{ ...external, externalUrl } as unknown as LegacyEventDoc} onClose={noop} />);
    expect(Boolean(container.querySelector('#ext-transit-share'))).toBe(shown);
    expect(container.querySelector('.ext-transit-actions a')?.textContent?.trim()).toBe(link);
  });

  it('活動管理卡：置頂與外部活動分享；其他動作都在', () => {
    setup();
    expect(labels(card(base), 'button.outline-btn')).toEqual(shown ? ['編輯', '置頂', '取消'] : ['編輯', '取消']);
    cleanup();
    const ext = labels(card(external), 'button.outline-btn');
    expect(ext.includes('分享')).toBe(shown);
    expect(ext.includes('置頂')).toBe(shown);
    expect(ext).toEqual(expect.arrayContaining(['編輯', '取消', '刪除']));
  });

  it('活動詳情線上支付入口', () => {
    setup();
    const self = { _docId: 's', userId: 'u1', participantType: 'self', status: 'confirmed' } as DetailRegistration;
    const result = getOnlinePaySummary({ stateKind: 'cancel', fee: 200, provisional: false, uid: 'u1', registrations: [self] });
    expect(result).toEqual(shown ? { companions: 0, people: 1, total: 200 } : null);
  });

  it('賽事線上支付鈕；金額照舊', async () => {
    setup();
    const { container } = render(<><PayButton /><FeeLine amount={1500} /></>);
    // 賽事字典是延後載入的，等金額出來再看按鈕。
    await waitFor(() => expect(container.querySelector('.cps-fee__amount')?.textContent).toBe('NT$1,500'), { timeout: 20_000 });
    expect(container.querySelectorAll('button')).toHaveLength(shown ? 2 : 0);
  }, 30_000);
});
