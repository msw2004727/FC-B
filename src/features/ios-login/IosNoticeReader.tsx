// App 內一層閱讀全文：直接載入固定存檔頁（不另抄一份），同網域所以可以套上目前的深淺色。
// 已登入且已同意時，全文最下方多「撤回同意」（由呼叫端傳 onWithdraw）。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { Modal } from '@/ui/Modal';

import { IOS_CONSENT_VERSION, IOS_NOTICE_PATH } from './consent-version';
import { useIosLoginT } from './ios-login-i18n';
import { useQuietFocus } from './quiet-focus';
import './ios-consent.css';

export const NOTICE_LOAD_TIMEOUT_MS = 15_000;
/** 存檔頁 <title> 帶版本；讀到別的頁（斷網畫面、網站首頁）就當沒讀到。 */
const TITLE_MARK = `（第 ${IOS_CONSENT_VERSION.slice('ios-'.length)} 版）`;

/** 把存檔頁排成 App 裡的樣子：顏色跟著主題、標題由這一層顯示、外部連結另開。 */
function dress(frame: HTMLIFrameElement, doc: Document): void {
  const theme = getComputedStyle(frame);
  const color = (name: string, fallback: string): string => theme.getPropertyValue(name).trim() || fallback;
  const text = color('--text-primary', '#0b1220');
  const style = doc.createElement('style');
  style.textContent = `html,body{margin:0;background:${color('--bg-card', '#fff')};color:${text}}
body{display:flow-root;max-width:none;padding:0 2px;font-size:.95rem;line-height:1.7}h1{display:none}
h2,h3{color:${text}}h2{font-size:1rem}th{background:transparent}th,td{border-color:${color('--border', '#d8dee8')}}
a{color:${text}}.update-date{color:${color('--text-secondary', '#5b6577')}}`;
  doc.head.appendChild(style);
  for (const link of doc.querySelectorAll('a[href]')) link.setAttribute('target', '_blank');
}

export function IosNoticeReader({ agreed = true, onClose, onWithdraw }: {
  /** 已同意這一版才寫「你已同意這個版本」。 */
  agreed?: boolean;
  onClose: () => void;
  onWithdraw?: () => void;
}): JSX.Element {
  const text = useIosLoginT();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [height, setHeight] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useQuietFocus(body, (node) => node.closest<HTMLElement>('.ui-modal__panel'));

  useEffect(() => {
    if (state !== 'loading') return undefined;
    const timer = setTimeout(() => setState('failed'), NOTICE_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state, attempt]);
  useEffect(() => () => observer.current?.disconnect(), []);

  const loaded = (event: Event): void => {
    const frame = event.currentTarget as HTMLIFrameElement;
    try {
      const doc = frame.contentDocument;
      if (!doc || !doc.title.includes(TITLE_MARK)) return setState('failed');
      dress(frame, doc);
      const measure = (): void => setHeight(doc.body.scrollHeight);
      measure();
      observer.current?.disconnect();
      if (typeof ResizeObserver === 'function') {
        observer.current = new ResizeObserver(measure);
        observer.current.observe(doc.body);
      }
      setState('ready');
    } catch {
      setState('failed');
    }
  };

  return (
    <Modal open fullScreenOnMobile title={text('notice')} class="ios-notice" closeOnOverlay={false} onClose={onClose}>
      <div ref={body}>
        {state === 'loading' && <p class="ios-notice-state" role="status">{text('loading')}</p>}
        {state === 'failed' ? (
          <div class="ios-notice-state">
            <p role="alert">{text('noticeFailed')}</p>
            <button type="button" class="ios-consent-link" onClick={() => { setState('loading'); setAttempt((n) => n + 1); }}>
              {text('retry')}
            </button>
          </div>
        ) : (
          <iframe
            key={attempt}
            class="ios-notice-frame"
            style={state === 'ready' && height > 0 ? { height: `${height}px` } : undefined}
            data-state={state}
            src={IOS_NOTICE_PATH}
            title={text('notice')}
            onLoad={loaded}
          />
        )}
        {onWithdraw && (
          <section class="ios-withdraw">
            <h3>{text('withdrawTitle')}</h3>
            <p>{text('withdrawText')}</p>
            {agreed && <p class="ios-withdraw-now">{text('agreedNow')}</p>}
            <button type="button" class="ios-consent-secondary" onClick={onWithdraw}>{text('withdraw')}</button>
          </section>
        )}
      </div>
    </Modal>
  );
}
