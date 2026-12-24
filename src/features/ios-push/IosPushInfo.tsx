// 個人頁推播頁籤「?」在 iPhone App 內的說明。手機通知不能用（沒開放、舊版 App）時只寫 LINE 的部分。
import './ios-push.css';
import type { JSX } from 'preact';

import { useIosPushT } from './i18n';
import { useIosPushView } from './IosPushSlot';

export default function IosPushInfo({ uid }: { uid: string }): JSX.Element {
  const t = useIosPushT();
  const phone = useIosPushView(uid) !== 'hidden';
  return (
    <div class="ios-push-info">
      <p>{t('infoWay')}</p>
      {phone && <div>• <b>{t('device')}</b> — {t('infoDevice')}</div>}
      <div>• <b>LINE</b> — {t('infoLine')}</div>
      <p>{t('infoImportant')}</p>
      {phone && <div>• {t('infoSignup')} — {t('infoPhone')}</div>}
      {phone && <div>• {t('infoChange')} — {t('infoPhone')}</div>}
      <div>• {t('infoActivity')} — {phone ? t('infoLineOnly') : 'LINE'}</div>
      <p>{t('infoGeneral')}</p>
      <div>• {t('infoClub')} — LINE</div>
      {phone && <p>{t('infoOptional')}</p>}
      {phone && <div>• {t('infoDaily')} — {t('infoPhone')}</div>}
      {phone && <div class="is-foot">{t('infoSignOut')}</div>}
    </div>
  );
}
