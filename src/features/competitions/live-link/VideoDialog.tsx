// 播放彈窗（直播與精華共用，延後載入）：上面播放、下面選片。
// src 一律由登記表樣板組成，不用資料庫字串。換片換一個 iframe；關閉＝卸載 iframe，播放隨之停止。
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Modal } from '@/ui/Modal';
import { Button } from '@/ui/Button';
import { openExternal } from '@/core/open-external';
import type { CompetitionsT } from '../i18n';
import { PlatformLogo, type VideoRequest } from './LiveLinks';
import { highlightEmbedUrl, platformOf, ytCover, type LiveLink } from './platforms';

/** 封面只有 YouTube；載不到（或別的平台）改顯示平台圖示。 */
export function Cover({ item, size }: { item: LiveLink; size: number }): JSX.Element {
  const [broken, setBroken] = useState(false);
  return (
    <span class="lvl-cover">
      {item.p === 'youtube' && !broken
        ? <img loading="lazy" referrerpolicy="no-referrer" alt="" src={ytCover(item.id)} onError={() => setBroken(true)} />
        : <PlatformLogo p={item.p} size={size} />}
    </span>
  );
}

export function Player({ src, title }: { src: string; title: string }): JSX.Element {
  return (
    <div class="lvl-player">
      <iframe
        src={src}
        title={title}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerpolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-popups"
      />
    </div>
  );
}

export function VideoDialog({ ct, request, onClose }: { ct: CompetitionsT; request: VideoRequest; onClose: () => void }): JSX.Element {
  const hl = request.mode === 'hl';
  const [items, setItems] = useState<LiveLink[] | null>(request.items ?? null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(0);
  // 精華第一支不自動播放（先放封面）；直播照原本靜音自動播放。
  const [playing, setPlaying] = useState(!hl);

  useEffect(() => {
    if (request.items || !request.load) return undefined;
    let alive = true;
    request.load().then(
      (rows) => { if (alive) setItems(rows); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [attempt]);

  const item = items?.[selected];
  const plat = item ? platformOf(item.p) : null;
  const nameOf = (link: LiveLink, index: number): string => link.n || ct(hl ? 'hlNumbered' : 'liveNumbered', { n: index + 1 });
  const open = (link: LiveLink): void => { openExternal(platformOf(link.p)!.openUrl(link.id)); };

  function body(): JSX.Element | null {
    if (failed) {
      return (
        <div class="lvl-state" role="alert">
          <p>{ct('loadFailed')}</p>
          <Button variant="secondary" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>{ct('retry')}</Button>
        </div>
      );
    }
    if (!items) return null;
    if (!item || !plat) return <p class="lvl-state">{ct('linkEmpty')}</p>;
    const name = plat.label;
    const embed = plat.mode === 'embed' && plat.embedUrl ? (hl ? highlightEmbedUrl(item.id) : plat.embedUrl(item.id)) : null;
    const watch = ct('liveWatch', { name });
    if (request.solo) {
      return (
        <>
          {embed ? <Player src={embed} title={watch} /> : (
            <div class="lvl-ext">
              <PlatformLogo p={item.p} size={48} />
              <p class="lvl-ext__t">{ct('liveNoEmbed', { name })}</p>
              <p class="lvl-ext__s">{ct('liveGoChannel', { name })}</p>
            </div>
          )}
          <div class="lvl-foot">
            {embed && plat.muted ? <span class="lvl-foot__hint">{ct('liveMuted')}</span> : <span />}
            <Button variant={embed ? 'secondary' : 'primary'} size="sm" onClick={() => open(item)}>
              {embed ? ct('liveOpenIn', { name }) : ct('liveOpen', { name })}
            </Button>
          </div>
        </>
      );
    }
    const vs = <p class="lvl-vs">{request.vs}</p>;
    // 不能嵌入的平台（Discord）：連結清單。
    if (!embed) {
      return (
        <>
          {vs}
          <ul class="lvl-list">
            {items.map((link, index) => (
              <li class="lvl-ext-row" key={link.id}>
                <span class="lvl-row__ic"><PlatformLogo p={link.p} /></span>
                <span class="lvl-name">{nameOf(link, index)}</span>
                <Button variant="secondary" size="sm" aria-label={`${ct('linkOpen')} ${nameOf(link, index)}`} onClick={() => open(link)}>{ct('linkOpen')}</Button>
              </li>
            ))}
          </ul>
        </>
      );
    }
    const current = nameOf(item, selected);
    return (
      <>
        {vs}
        {playing ? <Player key={item.id} src={embed} title={current} /> : (
          <button type="button" class="lvl-poster" aria-label={ct('hlPlay', { name: current })} onClick={() => setPlaying(true)}>
            <Cover key={item.id} item={item} size={56} />
            <svg width="64" height="44" viewBox="0 0 64 44" aria-hidden="true">
              <rect width="64" height="44" rx="12" fill="#f00" />
              <path d="M26 13v18l16-9z" fill="#fff" />
            </svg>
          </button>
        )}
        <div class="lvl-now">
          <strong class="lvl-name">{current}</strong>
          <Button variant="secondary" size="sm" onClick={() => open(item)}>{ct('liveOpenIn', { name })}</Button>
        </div>
        {items.length > 1 ? (
          <ul class="lvl-list lvl-list--scroll">
            {items.map((link, index) => (
              <li key={link.id}>
                <button
                  type="button"
                  class="lvl-it"
                  aria-current={index === selected ? 'true' : undefined}
                  onClick={() => { setSelected(index); setPlaying(true); }}
                >
                  <span class="lvl-th">
                    <Cover item={link} size={24} />
                    {index === selected && playing ? <em>{ct('linkPlaying')}</em> : null}
                  </span>
                  <span class="lvl-name">{nameOf(link, index)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </>
    );
  }

  return (
    <Modal open title={request.title} size="lg" class="d2-panel lvl-modal" loading={!items && !failed} onClose={onClose}>
      {body()}
    </Modal>
  );
}
