import '../banner-page.css';
import type { JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { openExternal } from '@/core/open-external';
import { useT } from '@/i18n/i18n';
import { lockBody } from '@/ui/Modal';

export interface WebFrameProps {
  title: string;
  url: string;
  /** moved＝框裡換過頁，瀏覽器的上一頁會先退框裡那一步。 */
  onBack(moved: boolean): void;
  /** 頁面裡按了回本站的連結：離開內嵌，改由本站開那一頁。 */
  onSitePath(path: string): void;
}

/** 外部網頁的內嵌框。上方固定有返回、來源網域與「用瀏覽器開啟」。網址由呼叫端先查過核准清單。 */
export function WebFrame({ title, url, onBack, onSitePath }: WebFrameProps): JSX.Element {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  // 框裡點 #錨點 或不重載的換頁不會觸發 load，但會多一筆瀏覽紀錄。
  const startLength = useRef(history.length);
  const [blocked, setBlocked] = useState(false);
  const siteRef = useRef(onSitePath);
  siteRef.current = onSitePath;

  // 內嵌框一出現就會開始載，監聽要在那之前掛好。
  useLayoutEffect(() => {
    // 框裡換到本站就能讀到位置；換到別人的網域讀不到（會丟錯），正常。
    const timer = setInterval(() => {
      try {
        const at = frame.current?.contentWindow?.location;
        if (at && at.origin === location.origin) {
          clearInterval(timer);
          // 開頭多個斜線會被當成別的網域，壓成一個。
          siteRef.current((at.pathname + at.search + at.hash).replace(/^\/+/, '/'));
        }
      } catch { /* 別人的網域 */ }
    }, 150);
    // 框裡跳去沒核准的網站，或這次開啟的本站還是舊清單：瀏覽器會擋下，改顯示說明。
    const onViolation = (event: SecurityPolicyViolationEvent): void => {
      if (event.effectiveDirective === 'frame-src') setBlocked(true);
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    const unlock = lockBody(document.body);
    return () => {
      clearInterval(timer);
      document.removeEventListener('securitypolicyviolation', onViolation);
      unlock();
    };
  }, []);

  return (
    <div class="web-frame">
      <header class="web-frame__bar">
        <button type="button" aria-label={t('admin-banners.inApp.back')} onClick={() => onBack(loads.current > 1 || history.length !== startLength.current)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <div>
          {title ? <h1>{title}</h1> : null}
          <p>{new URL(url).hostname}</p>
        </div>
        <button type="button" aria-label={t('admin-banners.inApp.external')} title={t('admin-banners.inApp.external')} onClick={() => openExternal(url)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" /></svg>
        </button>
      </header>
      {blocked ? (
        <div class="web-frame__blocked" role="alert">
          <p>{t('admin-banners.inApp.blocked')}</p>
          <button type="button" class="ui-button ui-button--primary" onClick={() => openExternal(url)}>{t('admin-banners.inApp.external')}</button>
        </div>
      ) : (
        <iframe
          ref={frame}
          title={title || new URL(url).hostname}
          src={url}
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          referrerpolicy="strict-origin"
          onLoad={() => { loads.current += 1; }}
        />
      )}
    </div>
  );
}
