// 場次直播連結（站長 12-09）：比分列／單場頁的平台圖示，與點開後的播放彈窗。
import type { JSX } from 'preact';
import { Modal } from '@/ui/Modal';
import { Button } from '@/ui/Button';
import { openExternal } from '@/core/open-external';
import type { CompetitionsT } from '../i18n';
import { platformOf, type LiveLink, type LivePlatformKey } from './platforms';
import './live-link.css';

export function PlatformLogo({ p, size = 22 }: { p: LivePlatformKey; size?: number }): JSX.Element {
  if (p === 'youtube') {
    return (
      <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="#FF0000" />
        <path d="M10 8.6v6.8l5.8-3.4z" fill="#fff" />
      </svg>
    );
  }
  if (p === 'xbotgo') {
    return (
      <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" fill="#F05A22" />
        <path d="M10 8v8l6.2-4z" fill="#fff" />
      </svg>
    );
  }
  return (
    <svg class="lvl-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="#5865F2" />
      <path d="M16.9 7.6a11 11 0 0 0-2.8-.9l-.35.7a10 10 0 0 0-3.5 0l-.35-.7a11 11 0 0 0-2.8.9C5.3 10.2 4.8 12.8 5 15.3a11 11 0 0 0 3.4 1.7l.7-1.1a7 7 0 0 1-1.1-.5l.27-.2a7.9 7.9 0 0 0 7.5 0l.27.2a7 7 0 0 1-1.1.5l.7 1.1a11 11 0 0 0 3.4-1.7c.3-2.9-.5-5.5-1.9-7.7zM9.6 13.8c-.66 0-1.2-.6-1.2-1.35s.53-1.35 1.2-1.35 1.2.6 1.2 1.35-.53 1.35-1.2 1.35zm4.8 0c-.66 0-1.2-.6-1.2-1.35s.53-1.35 1.2-1.35 1.2.6 1.2 1.35-.53 1.35-1.2 1.35z" fill="#fff" />
    </svg>
  );
}

/** 平台圖示按鈕；點了不冒泡（比分列整列點擊會進單場頁）。 */
export function LiveLinkChips({ ct, links, onPick }: { ct: CompetitionsT; links: readonly LiveLink[]; onPick: (link: LiveLink) => void }): JSX.Element | null {
  if (links.length === 0) return null;
  return (
    <span class="lvl-chips">
      {links.map((link) => {
        const plat = platformOf(link.p);
        if (!plat) return null;
        return (
          <button
            type="button"
            key={link.p}
            class="lvl-chip"
            aria-label={ct('liveWatch', { name: plat.label })}
            onClick={(e) => { e.stopPropagation(); onPick(link); }}
          >
            <PlatformLogo p={link.p} />
          </button>
        );
      })}
    </span>
  );
}

/**
 * 播放彈窗。YouTube 站內靜音自動播放、XbotGo 站內播放；Discord 不允許嵌入（X-Frame-Options: DENY），給說明與開啟按鈕。
 * src 一律由登記表樣板組成，不用資料庫字串。關閉＝卸載 iframe，播放隨之停止。
 */
export function LiveLinkDialog({ ct, link, title, onClose }: { ct: CompetitionsT; link: LiveLink | null; title: string; onClose: () => void }): JSX.Element | null {
  const plat = link ? platformOf(link.p) : null;
  if (!link || !plat || !plat.idOk(link.id)) return null;
  const embed = plat.mode === 'embed' && plat.embedUrl ? plat.embedUrl(link.id) : null;
  const name = plat.label;
  return (
    <Modal open title={title} size="lg" class="lvl-modal" onClose={onClose}>
      {embed ? (
        <div class="lvl-player">
          <iframe
            src={embed}
            title={ct('liveWatch', { name })}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerpolicy="strict-origin-when-cross-origin"
            sandbox="allow-scripts allow-same-origin allow-popups"
          />
        </div>
      ) : (
        <div class="lvl-ext">
          <PlatformLogo p={link.p} size={48} />
          <p class="lvl-ext__t">{ct('liveNoEmbed', { name })}</p>
          <p class="lvl-ext__s">{ct('liveGoChannel', { name })}</p>
        </div>
      )}
      <div class="lvl-foot">
        {embed && plat.muted ? <span class="lvl-foot__hint">{ct('liveMuted')}</span> : <span />}
        <Button variant={embed ? 'secondary' : 'primary'} size="sm" onClick={() => openExternal(plat.openUrl(link.id))}>
          {embed ? ct('liveOpenIn', { name }) : ct('liveOpen', { name })}
        </Button>
      </div>
    </Modal>
  );
}
