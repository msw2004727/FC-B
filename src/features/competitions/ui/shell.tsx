import type { ComponentChildren, JSX } from 'preact';
import { useLocation } from 'preact-iso';
import { useCallback } from 'preact/hooks';
import { HISTORY_IDX_KEY, isHistoryRoot, markHistoryRoot, useGoBack, visitedPaths } from '@/core/back-guard';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { ctOrKey, useCompetitionsT } from '../i18n';
import '../competitions.css';

/** 賽事字典還沒到。載入與失敗文案走核心字典，不依賴賽事懶載。 */
export function CpI18nPending({ failed, retry }: { failed: boolean; retry: () => void }): JSX.Element {
  const t = useT();
  if (failed) {
    return (
      <div class="cps-root" role="alert">
        <p class="cps-note">{t('common.error')}</p>
        <Button variant="secondary" onClick={retry}>{t('common.retry')}</Button>
      </div>
    );
  }
  return (
    <div class="cps-root">
      <PageSpinner />
    </div>
  );
}

function BackIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

/** 回賽事首頁（站長 12-03）：房子。 */
function HomeIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 10.5L12 4l8 6.5M6 9v11h12V9M10 20v-5h4v5" />
    </svg>
  );
}

/** 某一場賽事底下的子頁（/competitions/:cid/…）回傳 cid；賽事首頁本身與賽事清單回 null。 */
export function subPageCid(path: string | undefined): string | null {
  return /^\/competitions\/([^/]+)\/./.exec(path ?? '')?.[1] ?? null;
}

/** 往回到最近一筆路徑＝target 的紀錄要退幾步；中間只能是 prefix 底下的頁（或彈窗空格），找不到回 0。 */
export function stepsBackTo(target: string, prefix: string): number {
  const state: unknown = history.state;
  const cur = state && typeof state === 'object' ? (state as Record<string, unknown>)[HISTORY_IDX_KEY] : undefined;
  if (typeof cur !== 'number' || visitedPaths[cur] === undefined) return 0;
  for (let i = cur - 1; i >= 0; i -= 1) {
    const path = visitedPaths[i];
    if (path === target) return cur - i;
    if (path !== undefined && !path.startsWith(prefix)) return 0;
  }
  return 0;
}

/** history.go 之後等 popstate 的上限；go 沒生效時不會有 popstate（顧問 §3.1655）。 */
export const GO_SETTLE_MS = 400;

/**
 * 回到這場賽事裡的某一頁（預設賽事首頁）：走過的紀錄裡有、且中間都是這場賽事的子頁，就 history.go(-n) 退回去，
 * 不再多推一筆（原本 route() 推一筆，之後按返回又回到子頁）。找不到時：在起點取代成該頁並仍標起點，否則往前導頁。
 * 保險：go 之後等一次 popstate（最多 GO_SETTLE_MS），落點不是 target（步數算錯或 go 沒生效）就把落點那筆取代成 target，
 * 保留那筆原本的 state（位置編號、起點標記），但拿掉 sentinel：落點若是 LINE 首頁哨兵，取代後那筆已不是哨兵。監聽用一次就拆。
 * 退回中（等 popstate 的期間）再按一次直接略過，連點不會退兩倍（顧問 §3.1658）。
 */
let goingBack = false;

export function goCpPath(route: (url: string, replace?: boolean) => void, cid: string, target = `/competitions/${cid}`): void {
  if (goingBack) return;
  const steps = stepsBackTo(target, `/competitions/${cid}/`);
  if (steps > 0) {
    const settle = (): void => {
      clearTimeout(timer);
      removeEventListener('popstate', settle);
      goingBack = false;
      if (location.pathname === target) return;
      const state: unknown = history.state;
      let kept: Record<string, unknown> | null = null;
      if (state && typeof state === 'object') {
        const { sentinel: _sentinel, ...rest } = state as Record<string, unknown>;
        kept = rest;
      }
      route(target, true);
      try {
        history.replaceState(kept, '', location.href);
      } catch {
        // 保不住 state 時只是少了編號，房子鈕改走往前導頁。
      }
    };
    const timer = setTimeout(settle, GO_SETTLE_MS);
    addEventListener('popstate', settle);
    goingBack = true;
    history.go(-steps);
    return;
  }
  if (isHistoryRoot()) {
    route(target, true);
    markHistoryRoot();
    return;
  }
  route(target);
}

/** 房子鈕（CpFrame、S4bFrame）共用。 */
export function useGoCpHome(cid: string | null): () => void {
  const { route } = useLocation();
  return useCallback(() => {
    if (cid) goCpPath(route, cid);
  }, [route, cid]);
}

export function MoreIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="5" r="1.2" />
      <circle cx="12" cy="12" r="1.2" />
      <circle cx="12" cy="19" r="1.2" />
    </svg>
  );
}

export function TrashIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
    </svg>
  );
}

export function PencilIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4" />
    </svg>
  );
}

/** 入口列與「全部賽程」鈕尾的「›」（新外觀卡 1b-5）。 */
export function NextIcon(): JSX.Element {
  return (
    <svg class="cps-ico cps-ico--next" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  );
}

/** 向下箭頭（可展開的小膠囊，展開時由樣式轉 180°）。 */
export function DownIcon(): JSX.Element {
  return (
    <svg class="cps-ico" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

/** 重置（賽程管理「重置」中性文字鈕的前置圖示）：14px。 */
export function ResetIcon(): JSX.Element {
  return (
    <svg class="cps-ico" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />
    </svg>
  );
}

/** 加號（「新增比賽日」「新增場地」「新增組別」小鈕的前置圖示）。 */
export function PlusIcon(): JSX.Element {
  return (
    <svg class="cps-ico" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** 地圖點（建賽場地「設定地圖座標」小鈕的前置圖示）。 */
export function PinIcon(): JSX.Element {
  return (
    <svg class="cps-ico" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />
      <circle cx="12" cy="10" r="2.2" />
    </svg>
  );
}

/** 「一句話＋回去的鈕」的圖示：鎖頭（不公開）。 */
export function LockIcon(): JSX.Element {
  return (
    <svg class="cps-ico" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** 「一句話＋回去的鈕」的圖示：圓圈 i（讀取失敗）。 */
export function InfoIcon(): JSX.Element {
  return (
    <svg class="cps-ico" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

/** 三角驚嘆號：頁面層級紅色提示、刪除確認框的警告句。不帶任何文字節點。 */
export function AlertIcon(): JSX.Element {
  return (
    <svg class="cps-ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4L2.5 20h19z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  );
}

/**
 * 站內賽事頁共用的頁框與頁首（新外觀第 1b 批卡 1b-2；第 3、4 批引用，不另寫一份）。
 * 頁首＝返回鈕＋頁名 h1＋（選用）賽事名小字＋（選用）右上 menu。
 * - crumb：返回鈕旁的小字（詳情頁傳「賽事」）。有值時頁首不畫 h1，該頁內容必須自己畫一個 h1。
 * - context：頁名右邊的賽事名小字（單行省略，接在 h1 後面、不在 h1 裡面）。讀取失敗、不公開等畫面不要傳。
 */
export function CpFrame({
  title,
  crumb,
  context,
  onBack,
  backDisabled,
  menu,
  homeCid: homeCidProp,
  onHome,
  flat,
  children,
}: {
  title: string;
  crumb?: string;
  context?: string;
  onBack?: () => void;
  /** 送出中停用返回，避免結果回來時已離開或蓋掉畫面。 */
  backDisabled?: boolean;
  menu?: ComponentChildren;
  /** 網址不在 /competitions/:cid/ 底下、但仍屬某場賽事的頁（編輯賽事 /competitions/new?edit=）用這個指定房子鈕的賽事。 */
  homeCid?: string;
  /** 房子鈕要先經過頁面自己的離開確認時給（例如編輯賽事有未儲存變更）；沒給就直接回賽事首頁。 */
  onHome?: () => void;
  /** 主辦設置頁的平面外觀（.cph-flat，站長 12-08）。記分員、裁判、前台頁不給。 */
  flat?: boolean;
  children: ComponentChildren;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const goBack = useGoBack('/tournaments');
  const { path } = useLocation();
  const homeCid = homeCidProp ?? subPageCid(path);
  const goHome = useGoCpHome(homeCid);
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  return (
    <div class={flat ? 'cps-root cph-flat' : 'cps-root'}>
      <header class="cps-top">
        <button type="button" class="cps-iconbtn" aria-label={ct('back')} disabled={backDisabled} style={backDisabled ? 'opacity:.5' : undefined} onClick={backDisabled ? undefined : onBack ?? goBack}>
          <BackIcon />
        </button>
        {/* 回賽事首頁（站長 12-03）：子頁返回鍵旁多一顆，直接到這場賽事的詳情首頁 */}
        {homeCid ? (
          <button type="button" class="cps-iconbtn cps-home" aria-label={ct('cpHome')} disabled={backDisabled} style={backDisabled ? 'opacity:.5' : undefined} onClick={backDisabled ? undefined : onHome ?? goHome}>
            <HomeIcon />
          </button>
        ) : null}
        {crumb ? <span class="cps-top__crumb">{crumb}</span> : <h1>{title}</h1>}
        {context ? <span class="cps-top__ctx">{context}</span> : null}
        {menu}
      </header>
      <div class="cps-stack">{children}</div>
    </div>
  );
}

export function CpCard({ children, class: className = '' }: { children: ComponentChildren; class?: string }): JSX.Element {
  return <section class={`cps-card ${className}`}>{children}</section>;
}

export function CpRow({ k, children }: { k: string; children: ComponentChildren }): JSX.Element {
  return (
    <div class="cps-row">
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}
