import './in-app-consent.css';
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { Modal } from '@/ui/Modal';

/** 網頁放在對方網站，內容隨時可改、系統檢查不了：每個新網址都要打勾同意。文字有改要換 banner-audit.ts 的 IN_APP_CONSENT_VERSION。 */
export function InAppConsent({ host, onAgree, onClose }: { host: string; onAgree(): void; onClose(): void }): JSX.Element {
  const t = useT();
  const [checked, setChecked] = useState(false);
  return (
    <Modal
      open
      title={t('admin-banners.inApp.title')}
      onClose={onClose}
      footer={<Button disabled={!checked} onClick={onAgree}>{t('admin-banners.inApp.submit')}</Button>}
    >
      <div class="inapp-consent">
        <p class="inapp-consent__host">{host}</p>
        <p>{t('admin-banners.inApp.intro')}</p>
        <ul>
          {[1, 2, 3, 4, 5].map((n) => (
            <li key={n}><b>{t(`admin-banners.inApp.item${n}`)}</b><span>{t(`admin-banners.inApp.harm${n}`)}</span></li>
          ))}
        </ul>
        <label>
          <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.currentTarget.checked)} />
          <span>{t('admin-banners.inApp.agree')}</span>
        </label>
      </div>
    </Modal>
  );
}
