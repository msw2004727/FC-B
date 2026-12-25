import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { useBlocks } from '../data/use-blocks';
import { getBlockCount } from '../data/block-store';
import { useModerationT } from '../moderation-i18n';
import { confirmUnblock } from '../actions';
import '../moderation.css';

/** 沒有頭像或載入失敗：顯示首字。 */
function BlockedPhoto({ url, initial }: { url: string; initial: string }): JSX.Element {
  const [failed, setFailed] = useState<string | null>(null);
  return failed === url ? <>{initial}</> : <img src={url} alt="" loading="lazy" onError={() => setFailed(url)} />;
}

export function BlockList(): JSX.Element | null {
  const { loaded, list, isBusy } = useBlocks(true);
  const t = useModerationT(true);
  if (!loaded || !t) return <div class="ff-empty" aria-busy="true" />;
  if (list.length === 0) return <div class="ff-empty">{t('noBlocked')}</div>;
  return (
    <div class="mod-bl">
      {list.map((p) => {
        const displayName = p.name || '—';
        const initial = displayName.charAt(0);
        const hasPhoto = !!p.photo && p.photo.startsWith('https://');
        return (
          <div class="mod-bl-row" key={p.uid}>
            <span class="mod-bl-av" aria-hidden="true">
              {hasPhoto && p.photo ? (
                <BlockedPhoto url={p.photo} initial={initial} />
              ) : initial}
            </span>
            <span class="mod-bl-name" data-no-translate>{displayName}</span>
            <Button
              variant="secondary"
              size="sm"
              loading={isBusy(p.uid)}
              onClick={() => {
                void confirmUnblock({ uid: p.uid, name: p.name, photo: p.photo });
              }}
            >
              {t('unblock')}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

export function useBlockedCount(enabled: boolean): number | null {
  const { loaded } = useBlocks(enabled);
  if (!loaded) return null;
  return getBlockCount();
}
