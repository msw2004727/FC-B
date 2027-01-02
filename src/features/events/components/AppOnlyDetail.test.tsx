import { cleanup, fireEvent, render, waitFor } from '@testing-library/preact';
import { afterEach, expect, it, vi } from 'vitest';
import { AppOnlyDetail } from './AppOnlyDetail';
import { TimelineEventCard } from './legacy/TimelineEventCard';
import { buildEventFlexMessage, buildEventShareAltText } from '../data/event-share-builders';
import { maskAppOnly } from '../data/app-only';
import { detectAndroidApp } from '@/core/android-app';
import { setLocale } from '@/i18n/i18n';

const event = { id: 'ce_app', title: '練球', date: '2030/01/01 18:00~20:00', location: '台中', appOnly: true, status: 'open', type: 'play', max: 10 };
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); });

it('社群首行獨立，聊天室有金色標記，普通活動不加標記', () => {
  const url = 'https://toosterx.com/event-share/ce_app';
  const text = buildEventShareAltText(event, url);
  expect(text.split('\n').slice(0, 2)).toEqual(['<🔒APP專屬活動>', '＜練球＞']);
  expect(text.endsWith(url)).toBe(true);
  expect(JSON.stringify(buildEventFlexMessage(event, url))).toContain('<APP專屬>');
  expect(buildEventShareAltText({ ...event, appOnly: false }, url)).not.toContain('APP專屬');
  expect(JSON.stringify(buildEventFlexMessage({ ...event, appOnly: false }, url))).not.toContain('APP專屬');
});

it.each(['ios', 'android', 'web'])('%s 清單入口與雙端辨識', async platform => {
  await setLocale('zh-TW');
  if (platform === 'ios') vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 ToosterXiOS/1');
  if (platform === 'android') detectAndroidApp('android-app://com.toosterx.app/');
  expect(maskAppOnly(event)).toBe(platform === 'web');
  expect(maskAppOnly({})).toBe(false);
  const select = vi.fn();
  const r = render(<TimelineEventCard event={event} viewerUid={null} viewerRoleLevel={0}
    viewerRegistrations={[]} isPending={false} isFavorited={false} onSelect={select} onToggleFavorite={vi.fn()} />);
  fireEvent.click(r.container.querySelector('.tl-event-row')!);
  if (platform === 'web') {
    expect(select).not.toHaveBeenCalled();
    expect(r.container.querySelector('.app-only-shade')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.store-marquee .ui-modal__title')?.textContent).toBe('APP 專屬活動\n請用 APP 開始'));
  } else {
    expect(select).toHaveBeenCalledWith(event);
    expect(r.container.querySelector('.app-only-shade')).toBeNull();
  }
});

it.each(['confirmed', 'waitlisted'] as const)('APP 專屬網頁 %s 可從列表進入取消', status => {
  const select = vi.fn();
  const r = render(<TimelineEventCard event={event} viewerUid="mine" viewerRoleLevel={0}
    viewerRegistrations={[{ userId: 'mine', eventId: event.id, status }]} isPending={false}
    isFavorited={false} onSelect={select} onToggleFavorite={vi.fn()} />);
  fireEvent.click(r.container.querySelector('.tl-event-row')!);
  expect(select).toHaveBeenCalledWith(event);
});

it('分享網址彈窗關閉後仍有遮罩，可再開啟', async () => {
  const r = render(<AppOnlyDetail event={event} goBack={vi.fn()} />);
  await waitFor(() => expect(document.querySelector('.store-marquee')).toBeTruthy());
  fireEvent.click(document.querySelector('.ui-modal__close')!);
  expect(document.querySelector('.store-marquee')).toBeNull();
  fireEvent.click(r.container.querySelector('.app-only-glass')!);
  await waitFor(() => expect(document.querySelectorAll('.store-modal__btn')).toHaveLength(2));
});
