/**
 * 線上支付預留彈窗（站長 12-02 看過預覽定案）：6 種付款方式一律灰色、不能按，標「籌劃中」。
 * 不接金流、不寫任何資料。由活動頁 lazy() 延後載入，按下入口鈕才下載。
 */
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { PAY_ICON_MAIN, PAY_METHODS } from '../event-form/pay-teaser-icons';
import { useEventFormT } from '../event-form/form-i18n';
import { ONLINE_PAY_METHODS, onlinePaySummaryWho, type OnlinePaySummary } from '../../data/online-pay';
import './online-pay.css';

function Svg({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      {children}
    </svg>
  );
}

// 以信用卡為底的行動支付（如 Apple Pay）：手機＋感應弧線，通用圖形、非品牌商標。
const ICON_WALLET = (
  <Svg>
    <rect x="4" y="2.5" width="11" height="19" rx="2.5" />
    <path d="M8.5 18.5h2" />
    <path d="M18 9a4.5 4.5 0 0 1 0 6" />
    <path d="M20.5 7a8 8 0 0 1 0 10" />
  </Svg>
);

const ICON: Record<string, JSX.Element> = { applepay: ICON_WALLET };
for (const m of PAY_METHODS) ICON[m.key] = m.icon;

export interface OnlinePayModalProps {
  summary: OnlinePaySummary;
  onClose: () => void;
}

export function OnlinePayModal({ summary, onClose }: OnlinePayModalProps): JSX.Element {
  const ft = useEventFormT();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // 實體返回鍵先關彈窗（同其他活動頁彈窗）。
  useEffect(() => pushOverlay(() => {
    onCloseRef.current();
    return true;
  }), []);

  return (
    <div
      class="modal-overlay open"
      id="online-pay-overlay"
      style="display:flex;align-items:center;justify-content:center"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        class="modal opay-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="opay-title"
        style="max-width:360px;position:static;border-radius:var(--radius);transform:none"
      >
        <div class="modal-header">
          <h3 id="opay-title" class="opay-title">
            <span class="opay-title-icon" aria-hidden="true">{PAY_ICON_MAIN}</span>
            {ft('detail.pay.title')}
            <span class="opay-pill">{ft('detail.pay.soon')}</span>
          </h3>
          <button type="button" class="modal-close" aria-label={ft('detail.pay.close')} onClick={onClose}>✕</button>
        </div>
        <div class="modal-body">
          <div class="opay-sum">
            <span class="opay-sum-who">{onlinePaySummaryWho(summary, ft)}</span>
            <span class="opay-sum-amt">{`NT$${summary.total}`}</span>
          </div>
          <ul class="opay-list">
            {ONLINE_PAY_METHODS.map((m) => {
              const name = ft(`detail.pay.method.${m.key}`);
              return (
                <li key={m.key} class="opay-item" aria-disabled="true" aria-label={ft('detail.pay.methodSoon', { name, soon: ft('detail.pay.soon') })}>
                  <span class="opay-item-icon" aria-hidden="true">{ICON[m.key]}</span>
                  <span class="opay-item-name" aria-hidden="true">{name}</span>
                </li>
              );
            })}
          </ul>
          <div class="opay-note">{ft('detail.pay.note')}</div>
          <button type="button" class="outline-btn full-width opay-ok" onClick={onClose}>{ft('detail.pay.ok')}</button>
        </div>
      </div>
    </div>
  );
}
