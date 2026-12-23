import type { JSX } from 'preact';
import { openStaticPage, shouldLeaveAnchorClick } from '@/core/open-external';
import { splitUrlTrailingPunctuation } from './pm-message-format';

/** 只取可見 ASCII，遇逗號、分號、引號、角括號就停：後面直接接中文、標點或另一個網址時，不會吃進連結。 */
const HTTPS_CANDIDATE = /https:\/\/[^\s,;"<>\u0000-\u0020\u007f-\uffff]+/gi;
/** 主機後面只能是結尾或路徑／參數／錨點，所以帳密、自訂埠、子網域與相似網域都不成立。 */
const OWN_SITE = /^https:\/\/toosterx\.com(?=[/?#]|$)/i;

function openSiteLink(event: JSX.TargetedMouseEvent<HTMLAnchorElement>, href: string): void {
  if (shouldLeaveAnchorClick(event)) return;
  // 同側邊選單的條款連結：preact-iso 的全域 click 不看 defaultPrevented，要一併停掉冒泡。
  event.preventDefault();
  event.stopPropagation();
  openStaticPage(href);
}

/** 站內信內文：只有 toosterx.com 的 https 網址變成連結，其他文字與網址原樣顯示。 */
export function renderSiteLinks(body: string): (string | JSX.Element)[] {
  const nodes: (string | JSX.Element)[] = [];
  let last = 0;
  for (const match of body.matchAll(HTTPS_CANDIDATE)) {
    const { urlText } = splitUrlTrailingPunctuation(match[0]);
    if (!OWN_SITE.test(urlText)) continue;
    if (match.index > last) nodes.push(body.slice(last, match.index));
    nodes.push(
      <a
        key={`site-link-${match.index}`}
        href={urlText}
        rel="noopener noreferrer"
        style={{ color: 'var(--color-info)', textDecoration: 'underline', overflowWrap: 'anywhere' }}
        onClick={(event) => openSiteLink(event, urlText)}
      >
        {urlText}
      </a>,
    );
    last = match.index + urlText.length;
  }
  if (last < body.length) nodes.push(body.slice(last));
  return nodes;
}
