import type { JSX } from 'preact';
import { Button } from '@/ui/Button';
import { useModerationT } from '../moderation-i18n';
import { useBlocks } from '../data/use-blocks';
import { confirmUnblock } from '../actions';
import '../moderation.css';

export function BlockedBar(props: {
  peer: { uid: string; name: string; photo?: string | null };
}): JSX.Element | null {
  const { peer } = props;
  const t = useModerationT(true);
  const { isBusy } = useBlocks(false);
  if (!t) return null;
  return (
    <div class="mod-bar" role="status">
      <span class="mod-bar-text">{t('youBlocked')}</span>
      <Button
        variant="secondary"
        size="sm"
        loading={isBusy(peer.uid)}
        onClick={() => {
          void confirmUnblock(peer);
        }}
      >
        {t('unblock')}
      </Button>
    </div>
  );
}
