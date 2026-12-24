// 側邊選單「iPhone App 補充說明」的名稱。不放 src/i18n/messages：zh-TW 那份打包在入口檔，
// 這行只有 iPhone App 的側邊選單會用到，跟著側邊選單分塊走就好。
import type { Locale } from '@/i18n/locales';

export const IOS_NOTICE_LABEL: Readonly<Record<Locale, string>> = {
  'zh-TW': 'iPhone App 補充說明',
  'zh-CN': 'iPhone App 补充说明',
  en: 'iPhone App Notice',
  ja: 'iPhone App 補足説明',
  ko: 'iPhone 앱 추가 안내',
  th: 'ข้อมูลเพิ่มเติมแอป iPhone',
  vi: 'Thông tin thêm về app iPhone',
};
