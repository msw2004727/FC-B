import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { WebFrame } from '@/features/banner-page/components/WebFrame';
import { useT } from '@/i18n/i18n';

/** 編輯橫幅時的預覽：和用戶看到的同一個畫面。返回鍵、Esc、左上返回都只關預覽，表單留著。 */
export function InAppPreview({ title, url, onClose }: { title: string; url: string; onClose(): void }): JSX.Element {
  const t = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const release = pushOverlay(() => {
      closeRef.current();
      return true;
    });
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    rootRef.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => {
      release();
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div ref={rootRef} role="dialog" aria-modal="true" aria-label={t('admin-banners.inApp.preview')}><WebFrame
      title={title}
      url={url}
      onBack={onClose}
      onSitePath={onClose}
    /></div>
  );
}
