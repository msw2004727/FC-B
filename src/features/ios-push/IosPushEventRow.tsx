// 沒有 LINE 的會員：活動取消與改時間地點固定會送（後端只看這台裝置的開關），所以是「固定」、不放開關。
import type { JSX } from 'preact';

import { useIosPushT } from './i18n';
import { Bell } from './parts';

export interface IosPushEventRowProps {
  uid: string;
  /** 分級小標籤與「固定」字樣由卡片提供。 */
  tag: JSX.Element;
  fixed: string;
}

export default function IosPushEventRow({ tag, fixed }: IosPushEventRowProps): JSX.Element {
  const t = useIosPushT();
  return (
    <div class="pn-row">
      {tag}
      <span class="pn-t">{t('rowEvent')}</span>
      <span class="pn-ch" aria-hidden="true"><Bell size={15} /></span>
      <span class="pn-fixed">{fixed}</span>
    </div>
  );
}
