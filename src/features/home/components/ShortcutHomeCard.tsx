// 首頁頂部「加到手機桌面」卡片（延後 chunk）：站長 12-01 看預覽選 4B。
// 出現條件：LINE MINI App 內、可加到桌面（isApiAvailable）、30 天內沒按過 ×、30 天內沒從捷徑開過。
import './shortcut-home-card.css';
import type { JSX } from 'preact';
import { useT } from '@/i18n/i18n';
import { toast } from '@/ui/Toast';
import {
  canCreateShortcut,
  createHomeShortcut,
  dismissHomeCard,
  homeCardAllowedNow,
} from '@/features/pwa/shortcut';

/** 按過「加入」（新增畫面已跳出）：這次開站回首頁不再出現；下次開站照常判斷（resolve 不代表真的加了）。 */
let hiddenThisVisit = false;

export async function homeCardShouldShow(): Promise<boolean> {
  if (hiddenThisVisit || !homeCardAllowedNow()) return false;
  return canCreateShortcut();
}

export function _resetHomeCardForTest(): void {
  hiddenThisVisit = false;
}

export function ShortcutHomeCard({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT();
  const add = async (): Promise<void> => {
    if (await createHomeShortcut()) {
      hiddenThisVisit = true;
      onClose();
    } else {
      toast.show({ message: t('ui.shortcut.failed') });
    }
  };
  const close = (): void => {
    dismissHomeCard();
    hiddenThisVisit = true; // 本機寫入失敗時，這次開站也不再出現（審查 P3-1）
    onClose();
  };
  return (
    <div class="home-shortcut-card" role="region" aria-label={t('ui.shortcut.name')}>
      <img class="home-shortcut-app" src="/assets/icons/icon-192x192.png" alt="" width={44} height={44} />
      {/* 文案在語意斷點放換行字元，明確換兩行（360px 放不下一行，R-UI-027）；CSS white-space: pre 不自動折行。 */}
      <span class="home-shortcut-tx">{t('ui.shortcut.card')}</span>
      <button
        type="button"
        class="home-shortcut-go"
        onClick={() => {
          add().catch(() => undefined);
        }}
      >
        {t('ui.shortcut.add')}
      </button>
      <button type="button" class="home-shortcut-x" aria-label={t('ui.shortcut.close')} onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}
