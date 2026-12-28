// 「下載 App」彈窗（首頁左下光球、側邊選單「下載APP」、「我的」推播共用；站長 2026-12-28）。由 use-store-modal 延後載入。
// 兩顆按鈕是 Apple／Google 官方下載徽章原圖：兩家規範都不准拿商城圖示自製按鈕，也不准改色、改字、裁切徽章。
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
import appleEn from './badges/appstore-en.svg';
import appleJa from './badges/appstore-ja.svg';
import appleKo from './badges/appstore-ko.svg';
import appleTh from './badges/appstore-th.svg';
import appleVi from './badges/appstore-vi.svg';
import appleZh from './badges/appstore-zh-tw.svg';
import googleEn from './badges/googleplay-en.png';
import googleJa from './badges/googleplay-ja.png';
import googleKo from './badges/googleplay-ko.png';
import googleTh from './badges/googleplay-th.png';
import googleVi from './badges/googleplay-vi.png';
import googleZh from './badges/googleplay-zh-tw.png';

// 字典七語一起進本分塊（每語三句，拆檔不划算）；徽章圖只下載目前語言的兩張。简体不在語言選單，沿用繁中徽章。
const BY_LOCALE: Record<Locale, { text: typeof zhTW; apple: string; google: string }> = {
  'zh-TW': { text: zhTW, apple: appleZh, google: googleZh },
  'zh-CN': { text: zhCN, apple: appleZh, google: googleZh },
  en: { text: en, apple: appleEn, google: googleEn },
  ja: { text: ja, apple: appleJa, google: googleJa },
  ko: { text: ko, apple: appleKo, google: googleKo },
  th: { text: th, apple: appleTh, google: googleTh },
  vi: { text: vi, apple: appleVi, google: googleVi },
};

export function StoreModal({ open, onClose }: { open: boolean; onClose: () => void }): JSX.Element {
  useT(); // 切換語系時重畫
  const locale = getCurrentLocale();
  const { text, apple, google } = BY_LOCALE[locale] ?? BY_LOCALE['zh-TW'];
  const btns = useRef<HTMLDivElement>(null);
  // 開啟時焦點放在卡片本身：共用彈窗預設聚焦關閉鈕，iPhone Safari 會因此畫出焦點圈。
  useEffect(() => {
    if (open) btns.current?.closest<HTMLElement>('.ui-modal__panel')?.focus({ preventScroll: true });
  }, [open]);
  return (
    <Modal open={open} title={text.title} class="store-modal" onClose={onClose}>
      <div class={`store-modal__btns is-${locale}`} ref={btns}>
        <button type="button" class="store-modal__btn is-apple" onClick={() => openStore(APP_STORE_URL)}>
          <img src={apple} alt={text.appStore} />
        </button>
        <button type="button" class="store-modal__btn is-google" onClick={() => openStore(GOOGLE_PLAY_URL)}>
          <img src={google} alt={text.googlePlay} />
        </button>
      </div>
    </Modal>
  );
}
