// 沒有 LINE 的會員：重要通知是固定的，這一句說明怎麼停。已開啟時放在通知項目下方。
import './ios-push.css';
import type { JSX } from 'preact';

import { useIosPushT } from './i18n';

export default function IosPushStopNote(): JSX.Element {
  return <div class="ios-push-note">{useIosPushT()('stopNote')}</div>;
}
