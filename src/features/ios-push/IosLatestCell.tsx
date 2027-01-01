import type { JSX } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

import {
  askIosLatest,
  getIosConsentLatest,
  subscribeIosConsent,
} from '@/features/ios-login/consent';

export interface IosLatestCellProps {
  label: string;
  openText: string;
  toggle: JSX.Element;
  missing: JSX.Element;
}

export default function IosLatestCell({
  label,
  openText,
  toggle,
  missing,
}: IosLatestCellProps): JSX.Element {
  const [latest, setLatest] = useState(getIosConsentLatest);

  useLayoutEffect(() => {
    let alive = true;
    const read = (): void => {
      if (alive) setLatest(getIosConsentLatest());
    };

    const stop = subscribeIosConsent(read);
    read();

    return () => {
      alive = false;
      stop();
    };
  }, []);

  if (latest === 'yes') return toggle;
  // 推播還沒開放、也還沒同意：現在收不到，不放開關
  if (latest === 'soon') return missing;

  return (
    <button
      type="button"
      class="pn-open"
      aria-label={`${openText} App ${label}`}
      onClick={() => { askIosLatest(); }}
    >
      <span>{openText}</span>
    </button>
  );
}
