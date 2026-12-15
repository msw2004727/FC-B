import type { JSX } from 'preact';
import { useEventFormT } from '../event-form/form-i18n';
import './online-pay-entry.css';

/** 活動頁「線上支付」入口鈕（站長 12-02）：放在「取消報名」上方，按下開預留彈窗。 */
export function OnlinePayButton({ onClick }: { onClick: () => void }): JSX.Element {
  const ft = useEventFormT();
  return (
    <button type="button" class="opay-entry" id="detail-online-pay" onClick={onClick}>
      {/* 同表單 pay-teaser-icons 的 PAY_ICON_MAIN；不 import 那支，免得活動頁多載一個圖示 chunk（實測 +573 B gzip）。 */}
      <span class="opay-entry-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
          <path d="M2.5 10h19" />
          <path d="M6.5 15h4" />
        </svg>
      </span>
      {ft('detail.pay.title')}
      <span class="opay-pill">{ft('detail.pay.soon')}</span>
    </button>
  );
}
