// 全站每日提示和手動下載入口共用同一個延遲載入的彈窗。
import './store-modal.css';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { getCurrentLocale, useT } from '@/i18n/i18n';
import type { Locale } from '@/i18n/locales';
import { Modal } from '@/ui/Modal';
import { APP_STORE_URL, GOOGLE_PLAY_URL, openStore } from './open-store';
import en from './locales-lazy/en.json';
import ja from './locales-lazy/ja.json';
import ko from './locales-lazy/ko.json';
import th from './locales-lazy/th.json';
import vi from './locales-lazy/vi.json';
import zhCN from './locales-lazy/zh-CN.json';
import zhTW from './locales-lazy/zh-TW.json';
import appleZh from './badges/appstore-zh-tw.svg';
import googleZh from './badges/googleplay-zh-tw.png';

const BY_LOCALE: Record<Locale, typeof zhTW> = { 'zh-TW': zhTW, 'zh-CN': zhCN, en, ja, ko, th, vi };

export function StoreModal({ open, onClose, exclusive = false }: { exclusive?: boolean; open: boolean; onClose: () => void }): JSX.Element {
  useT();
  const locale = getCurrentLocale();
  const text = BY_LOCALE[locale] ?? zhTW;
  const btns = useRef<HTMLDivElement>(null);
  // 開啟時焦點放在卡片本身：共用彈窗預設聚焦關閉鈕，iPhone Safari 會因此畫出焦點圈。
  useEffect(() => {
    if (open) btns.current?.closest<HTMLElement>('.ui-modal__panel')?.focus({ preventScroll: true });
  }, [open]);
  return (
    <Modal
      open={open}
      title={exclusive ? text.exclusiveTitle : text.dailyTitle}
      class={`store-modal store-marquee is-${locale}`}
      closeButtonText={text.tapToClose}
      onClose={onClose}
    >
      <div class="store-marquee__trim" aria-hidden="true" />
      <svg class="store-marquee__lights" aria-hidden="true" focusable="false">
        <rect width="100%" height="100%" rx="15" pathLength="48" />
        <rect class="store-marquee__runner" width="100%" height="100%" rx="15" pathLength="48" />
      </svg>
      <div class="store-modal__btns" ref={btns}>
        <button type="button" class="store-modal__btn is-apple" onClick={() => openStore(APP_STORE_URL)}>
          <span class="store-marquee__icon"><img src={appleZh} alt="" /></span>
          <span class="store-marquee__copy">App Store<small>{text.downloadNow}</small></span>
        </button>
        <button type="button" class="store-modal__btn is-google" onClick={() => openStore(GOOGLE_PLAY_URL)}>
          <span class="store-marquee__icon"><img src={googleZh} alt="" /></span>
          <span class="store-marquee__copy">Google Play<small>{text.downloadNow}</small></span>
        </button>
      </div>
    </Modal>
  );
}
