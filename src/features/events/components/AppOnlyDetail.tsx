import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { useStoreModal } from '@/features/app-download/use-store-modal';
import { useLegacyT, useT } from '@/i18n/i18n';
import type { EventDoc } from '../data/types';
import './app-only.css';

export function AppOnlyDetail({ event, goBack, autoPrompt = true, children }: { autoPrompt?: boolean; children?: ComponentChildren; event: EventDoc; goBack: () => void }) {
  const t = useT();
  const lt = useLegacyT();
  const { show, modal } = useStoreModal(true);
  useEffect(() => { if (autoPrompt) show(); }, [autoPrompt]);
  return (
    <div data-app-only-detail class="app-only-detail">
      <button class="app-only-back" type="button" onClick={goBack}>‹ {lt('返回', '返回')}</button>
      <div class="app-only-preview" aria-hidden="true">
        <img src={event.imageVariants?.cover || event.image || '/LOGO/event-default-cover.jpg'} alt="" />
        <h2>{event.title}</h2><p>{event.date}</p><p>{event.location}</p>
      </div>
      <button type="button" class="app-only-glass" onClick={() => show()}>
        <span>🔒 {t('events.appOnly')}</span>
      </button>
      {children && <div class="app-only-actions">{children}</div>}
      {modal}
    </div>
  );
}
