import { toChildArray, type ComponentChildren, type JSX } from 'preact';
import { useLocation } from 'preact-iso';
import { Button } from '@/ui/Button';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { CP_REASON_FALLBACK_KEY, cpReasonKey } from '../data/reasons';
import { toCpCallError } from '../data/cp-callables';
import { CpCard, CpFrame, CpI18nPending, InfoIcon, LockIcon } from './shell';

export function reasonParams(params: Record<string, unknown> | undefined): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    if (typeof value === 'string' || typeof value === 'number') out[key] = value;
  }
  return out;
}

const GENERIC_FAILURE = '操作失敗，請稍後再試';

export function reasonText(
  t: (key: string, params?: Record<string, string | number>) => string,
  reason: string,
  params?: Record<string, unknown>,
): string {
  // 文案盤點 A10：年齡不符時後端帶組別的 minAge／maxAge；兩個都有才寫出範圍，缺一個沿用原句。
  const p = reasonParams(params);
  const ranged = reason === 'AGE_NOT_ELIGIBLE' && typeof p.minAge === 'number' && typeof p.maxAge === 'number';
  // 籤位模型 S2（站長定案）：名單已鎖定後對空組產生賽程，後端回 SLOTS_UNFILLED approved 0；排賽程頁會帶 at: 'schedule'。
  // 報滿才能鎖定的原句在這裡會誤導（名單已鎖），改寫「沒有核准隊伍，無法排賽程」。
  const emptyLocked = reason === 'SLOTS_UNFILLED' && p.at === 'schedule' && p.approved === 0;
  // 俱樂部小組第二段：小組名含禁用詞時後端回 BANNED_WORD、field subgroupName；原句「名稱包含不允許的字詞」看不出是小組名、也改不了，另給一句。
  const sgBanned = reason === 'BANNED_WORD' && p.field === 'subgroupName';
  // 組別規則的補充說明（field 是 'time.note' 這種）含禁用詞：原句「名稱包含…」不貼切，改說補充說明。
  const noteBanned = reason === 'BANNED_WORD' && typeof p.field === 'string' && p.field.endsWith('.note');
  // 原因欄（field 'reason'，例如改規則的原因）含禁用詞：同理改說原因（顧問 §3.1666 Q1）。
  const reasonBanned = reason === 'BANNED_WORD' && p.field === 'reason';
  // 刪組情境（編輯頁帶 at: 'division'）：通用「只有主要主辦可以做這個操作」換成明說刪除組別的句子
  const divDenied = reason === 'NOT_PRIMARY_HOST' && p.at === 'division';
  const key = divDenied ? 'competitions.divNotPrimary' : ranged ? 'competitions.ageNotEligibleRange' : emptyLocked ? 'competitions.schedEmptyLocked' : sgBanned ? 'competitions.subgroupNameBanned' : noteBanned ? 'competitions.noteBanned' : reasonBanned ? 'competitions.reasonBanned' : cpReasonKey(reason);
  const text = t(key, p);
  // 翻譯缺漏時 useT 會回鍵名。未知 reason 一定是通用失敗文案，不露出代碼。
  if (!text || text === key || (reason !== '' && text === reason)) {
    const fallback = t(CP_REASON_FALLBACK_KEY);
    if (!fallback || fallback === CP_REASON_FALLBACK_KEY) return GENERIC_FAILURE;
    return fallback;
  }
  return text;
}

export function errorOf(err: unknown): { reason: string; params: Record<string, unknown> } {
  const cp = toCpCallError(err);
  return { reason: cp.reason, params: cp.params };
}

/** 讀賽事失敗的三種畫面：hidden＝Rules 拒絕（下架、草稿、內部期都一樣，不分辨）；missing＝讀取成功但文件不存在（例如已刪除）；error＝網路或其他錯誤。 */
export type CpLoadFail = 'hidden' | 'missing' | 'error';

/** 讀取錯誤碼只在這裡判斷。Firestore 讀取被 Rules 拒絕時 code 是 permission-denied。 */
export function loadFailOf(err: unknown): CpLoadFail {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  return code === 'permission-denied' ? 'hidden' : 'error';
}

/** 讀不到賽事。hidden 只說不公開並給返回賽事列表，不放重試；error 顯示讀取失敗，有 onRetry 才放重試。 */
export function CpLoadFailed({
  title,
  fail,
  onRetry,
}: {
  title: string;
  fail: CpLoadFail;
  onRetry?: () => void;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  if (fail === 'hidden') {
    return (
      <CpFrame title={title}>
        <CpGate icon={<LockIcon />} text={ct('reason.COMPETITION_HIDDEN')} load="private">
          <Button variant="primary" onClick={() => route('/tournaments', true)}>{ct('backToTournaments')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  if (fail === 'missing') {
    return (
      <CpFrame title={title}>
        <CpGate icon={<InfoIcon />} text={ct('compMissing')}>
          <Button variant="primary" onClick={() => route('/tournaments', true)}>{ct('backToTournaments')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  return (
    <CpFrame title={title}>
      <CpGate icon={<InfoIcon />} text={ct('loadFailed')}>
        {onRetry ? <Button variant="primary" onClick={onRetry}>{ct('retry')}</Button> : null}
      </CpGate>
    </CpFrame>
  );
}

/**
 * 「一句話＋回去的鈕」版面（新外觀第 1b 批卡 1b-7）：頁首正下方一張玻璃卡，內容靠左；圖示＋一句話＋按鈕列。
 * 按鈕列一顆時不佔整列寬、靠左；兩顆時等寬並排（取消性質放左邊，由呼叫端排）。沒有按鈕就不畫按鈕列。
 * 只管版面，不管流程；別頁（記分頁、建立賽事守門、接受邀請）之後也用它。
 */
export function CpGate({
  icon,
  text,
  load,
  alert = true,
  children,
}: {
  icon: JSX.Element;
  text: string;
  /** 寫在那一句上的 data-cp-load（測試與示範頁靠它找）。 */
  load?: string;
  /** false：那一句不帶 role="alert"（不是錯誤，例如建立賽事「登入後才能建立賽事」，不讓報讀立刻打斷）。 */
  alert?: boolean;
  children?: ComponentChildren;
}): JSX.Element {
  const hasButtons = toChildArray(children).length > 0;
  return (
    <CpCard class="cps-gate">
      {icon}
      <p class="cps-gate__text" role={alert ? 'alert' : undefined} data-cp-load={load}>{text}</p>
      {hasButtons ? <div class="cps-gate__btns">{children}</div> : null}
    </CpCard>
  );
}

/** 個人頁帶這個參數會直接打開只要生日的視窗（個人頁不再自動問生日）。 */
const BIRTHDAY_PATH = '/profile?need=birthday';

/** 只顯示文案，不顯示 reason 代碼。缺生日時附上個人資料連結。 */
export function CpError({
  reason,
  params,
}: {
  reason: string;
  params?: Record<string, unknown>;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const text = reasonText(ct, reason, params);
  if (reason === 'BIRTHDAY_REQUIRED') {
    return (
      <p class="cps-note cps-warn" role="alert">
        <span class="cps-nowrap">{text}</span>
        {' '}
        <a
          class="cps-link"
          href={BIRTHDAY_PATH}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation(); // 不讓 preact-iso LocationProvider 的全域連結攔截再推一筆歷史（11-20 預演：返回要按兩次）。
            route(BIRTHDAY_PATH);
          }}
        >
          {ct('goBirthday')}
        </a>
      </p>
    );
  }
  return <p class="cps-note cps-warn" role="alert">{text}</p>;
}

/**
 * 登錄表單不符資格時：原因＋回名單頁。ENTRY_STATUS 不是伺服器代碼，不走 reasonText。
 * 長相與記分頁「沒有記分權限＋回賽程」同一種（設計總監 11-21 05:08）：一張卡、中性字色的一句話、整列寬的次要鈕；紅色只留給取消與危險。
 */
export function RosterBlocked({
  reason,
  cid,
  enId,
}: {
  reason: string;
  cid: string;
  enId: string;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const text = reason === 'ENTRY_STATUS' ? ct('rosterEntryClosed') : reasonText(ct, reason);
  return (
    <CpFrame title={ct('rosterTitle')}>
      <CpCard>
        <p class="cps-note" role="alert">{text}</p>
        <div class="cps-actions">
          <Button variant="secondary" onClick={() => route(`/competitions/${cid}/entries/${enId}`)}>{ct('backToRoster')}</Button>
          {/* 沒填生日被擋：留一條去補的路（409c4d77 走 CpError 會附「前往個人資料」，新外觀改版時漏掉；獨立審 B P1） */}
          {reason === 'BIRTHDAY_REQUIRED'
            ? <Button variant="primary" onClick={() => route(BIRTHDAY_PATH)}>{ct('goBirthday')}</Button>
            : null}
        </div>
      </CpCard>
    </CpFrame>
  );
}
