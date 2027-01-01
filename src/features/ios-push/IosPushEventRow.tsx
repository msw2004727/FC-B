import type { JSX } from 'preact';

import { useIosPushT } from './i18n';

export interface IosPushEventRowProps {
  uid: string;
  renderRow: (label: string) => JSX.Element;
}

export default function IosPushEventRow({
  renderRow,
}: IosPushEventRowProps): JSX.Element {
  const t = useIosPushT();
  return renderRow(t('rowEvent'));
}
