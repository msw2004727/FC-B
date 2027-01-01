// iOS App 內、已登入時決定要不要蓋上同意框，並提供全文與撤回。只在 iOS App 內掛載（App.tsx），
// 要放在 LocationProvider 裡：刪除帳號、隱私權、服務條款、全文頁不蓋同意框。

import type { ComponentType, JSX } from 'preact';
import { useLocation } from 'preact-iso';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';

import {
  askIosLatest, deferIosLatest, getIosConsentAccount, getIosConsentLatest, getIosConsentStatus, isIosLatestAsking, isIosLatestSnoozed, retryIosConsent, snoozeIosLatest, setIosConsentAccount, subscribeIosConsent,
} from './consent';
import { IosConsentAsk, IosConsentDecline } from './IosConsentDialogs';
import { IosNoticeReader } from './IosNoticeReader';

const EXEMPT = new Set([
  '/account/delete', '/account-deletion', '/privacy', '/privacy-next', '/terms', '/terms-next',
  '/ios-app-notice', '/ios-app-notice-1', '/ios-app-notice-2',
]);
/** 主動問新版說明的頁面；填表、報名、登入途中不跳。 */
const CALM = new Set(['/', '/inbox', '/profile']);
const NOTICE_LINKS = new Set(['/ios-app-notice', '/ios-app-notice-1', '/ios-app-notice-2']);

const trimPath = (path: string): string => path.replace(/\.html$/, '').replace(/(.)\/+$/, '$1');

type LatestGateProps = Parameters<typeof import('./IosLatestGate')['IosLatestGate']>[0];

/** 新版詢問要用時才載入，啟動時不用多下載推播元件。載不到就不跳，再按一次會重試。 */
function LatestGateSlot(props: LatestGateProps): JSX.Element | null {
  const [Gate, setGate] = useState<ComponentType<LatestGateProps> | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const part = await import('./IosLatestGate');
        if (alive) setGate(() => part.IosLatestGate);
      } catch {
        if (alive) askIosLatest(false);
      }
    })();
    return () => { alive = false; };
  }, []);
  return Gate ? <Gate {...props} /> : null;
}

export function IosConsentGate({ uid }: { uid: string | null }): JSX.Element | null {
  const { path, route } = useLocation();
  const [, setTick] = useState(0);
  const [reading, setReading] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  /** 沒回答就收起新版詢問：這次打開 App 不再主動跳，下次要隔 7 天。 */
  const [closed, setClosed] = useState(false);

  useLayoutEffect(() => subscribeIosConsent(() => setTick((n) => n + 1)), []);
  useLayoutEffect(() => {
    setIosConsentAccount(uid);
    setReading(false);
    setDeclined(false);
    setWithdrawing(false);
    setClosed(false);
  }, [uid]);
  // 讀不到狀態時不擋瀏覽；換頁、恢復連線、回到前景再問一次
  useEffect(() => retryIosConsent(), [path]);
  useEffect(() => {
    const visible = (): void => {
      if (document.visibilityState === 'visible') retryIosConsent();
    };
    window.addEventListener('online', retryIosConsent);
    document.addEventListener('visibilitychange', visible);
    return () => {
      window.removeEventListener('online', retryIosConsent);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  // 站內其他地方的補充說明連結（側邊選單）改開 App 內這一層，撤回同意的入口才到得了
  useEffect(() => {
    const open = (event: MouseEvent): void => {
      const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || link.origin !== location.origin || !NOTICE_LINKS.has(trimPath(link.pathname))) return;
      event.preventDefault();
      event.stopPropagation();
      setReading(true);
    };
    document.addEventListener('click', open, true);
    return () => document.removeEventListener('click', open, true);
  }, []);

  // 帳號還沒跟上這次畫面時一律不蓋（避免把上一個人的狀態套過來）
  const current = uid !== null && getIosConsentAccount() === uid;
  const status = current ? getIosConsentStatus() : 'none';
  const blocked = EXEMPT.has(trimPath(path));
  const remove = (): void => {
    setWithdrawing(false);
    setDeclined(false);
    setReading(false);
    route('/account/delete');
  };

  let box: JSX.Element | null = null;
  if (!blocked && current && withdrawing) {
    box = (
      <IosConsentDecline
        key="withdraw"
        uid={uid}
        withdraw
        onBack={() => {
          setWithdrawing(false);
          if (status === 'accepted') setReading(true);
        }}
        onDelete={remove}
      />
    );
  } else if (!blocked && status === 'required' && current) {
    box = declined
      ? <IosConsentDecline key="decline" uid={uid} withdraw={false} onBack={() => setDeclined(false)} onDelete={remove} />
      : <IosConsentAsk key="ask" onRead={() => setReading(true)} onDecline={() => setDeclined(true)} />;
  } else if (!blocked && status === 'accepted' && current && (isIosLatestAsking()
    || (!closed && !isIosLatestSnoozed() && getIosConsentLatest() === 'no' && CALM.has(trimPath(path))))) {
    box = (
      <LatestGateSlot
        key="latest"
        uid={uid}
        onRead={() => setReading(true)}
        onLater={() => { void deferIosLatest(); }}
        onClose={() => { setClosed(true); snoozeIosLatest(); askIosLatest(false); }}
      />
    );
  }

  return (
    <>
      {box}
      {reading && (
        <IosNoticeReader
          agreed={getIosConsentLatest() === 'yes'}
          onClose={() => setReading(false)}
          onWithdraw={status === 'accepted' ? () => { setReading(false); setWithdrawing(true); } : undefined}
        />
      )}
    </>
  );
}
