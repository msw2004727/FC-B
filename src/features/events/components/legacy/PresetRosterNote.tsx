import type { JSX } from 'preact';
import { presetCountOf } from '../../data/participant-stats';
import { useEventFormT } from '../event-form/form-i18n';

/** 名單下方一行：團主平台外已約好的人不在名單內（站長 12-30）；沒有就不出現。 */
export function PresetRosterNote({ event }: { event: object }): JSX.Element | null {
  const ft = useEventFormT();
  const n = presetCountOf(event);
  return n > 0 ? <p class="evd-preset-note">{ft('detail.attendance.presetNote', { n })}</p> : null;
}
