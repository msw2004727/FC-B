// 建賽精靈：基本資料、組別（全部展開）、確認後建立草稿，再發布。
// 場地選點沿用活動的 EventLocationPicker，只在點開時才載入。

import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { tally } from '@/core/tally';
import { CoHostPickField } from '../ui/cohost-pick-field';
import type { PickedUser } from '../ui/use-cohost-picker';
import { EditCoHosts, type StaffCacheEntry } from './edit-cohosts';
import type { CoHostItem } from '../data/cohost';
import { useLocation } from 'preact-iso';
import { useGoBack } from '@/core/back-guard';
import { setCpManageHint } from '@/core/cp-manage-hint';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { Input } from '@/ui/Input';
import { RadioGroup } from '@/ui/RadioGroup';
import { Select } from '@/ui/Select';
import { getSportLabelByKey, SPORTS } from '@/features/events/data/sports';
import { sportTagOf } from '../data/present';
import { Stepper } from '@/ui/Stepper';
import { Switch } from '@/ui/Switch';
import { Tabs } from '@/ui/Tabs';
import { Text } from '@/ui/Text';
import { useT } from '@/i18n/i18n';
import { Textarea } from '@/ui/Textarea';
import type { EventLocationSelection } from '@/features/events/components/event-form/EventLocationPicker';
import { liveCpActions } from '../actions';
import { canEditCompetition, canHostOrCo, canSeeInAppSection, isCpAdmin } from '../access';
import type { CompetitionsRepo } from '../data/cp-repo';
import type { LaunchDoc } from '../data/types';
import { useInjectedEnv, type CpActor, type CpInjectedEnv } from '../env';
import { LiveBoundary } from '../live';
import { clipCodePoints, fromDatetimeLocalValue, formatTaipeiDateTime } from '../format';
import { buildCreateInput, buildUpdateInput, type DivisionDraft, type VenueDraft, type WizardDraft } from '../payload';
import { NO_ORGS, type CompetitionCategory, type CompetitionDoc, type CompetitionOrgs, type DivisionDoc, type StaffDoc } from '../data/types';
import { OrgsField } from '../ui/orgs-field';
import { categoryText, ChevronIcon } from '../ui/schedule-board';
import { representativeClubs } from '../rep-clubs';
import { dangerConfirm } from '../ui/danger-confirm';
import { HostSwitch } from '../ui/host-switch';
import { waitOverlayReleased } from '../ui/delete-competition';
import { CpError, CpGate, CpLoadFailed, errorOf, loadFailOf, reasonText } from '../ui/feedback';
import { DateTimeField, FeeLine } from '../ui/fields';
import { CpCard, CpFrame, CpI18nPending, CpRow, InfoIcon, LockIcon, NextIcon, PinIcon, PlusIcon, TrashIcon } from '../ui/shell';
import { StatusTag } from '../ui/status-tag';
import { CoverField, coverProblemText, isCoverField, type CoverShown } from '../ui/cover-field';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';
import { duplicateDivisionField, fieldSpot, step1Problem, step2Problem, type EditCheck, type FieldProblem } from './new-competition-check';
import { canDeleteDivision, divisionScheduled, divisionTaken, needsTightenPreview, editDraftOf, editErrorField, editLocks, isCompetitionId, isDivisionRemoving, type EditSource } from './edit-competition';
import type { CpTightenAffected, CpWithdrawJobInfo } from '../data/cp-callables';
import { AckSheet } from '../ui/ack-sheet';
import { runWithdrawProgress } from '../ui/withdraw-progress';
import '../live/score-fullscreen.css';

/**
 * 建立賽事照記分頁全幅（ScoringPage.tsx 的 useScoreFullscreen、score-fullscreen.css）：掛載時 <html> 加同一個 class，
 * 隱藏 App 頂欄、底部導覽（z-index 900）、角標與同步列，卸載時移除；避免誤觸底部導覽換頁、表單要重填（站長 11-21）。
 * 不從 ScoringPage 匯入（會把整支記分頁帶進建賽頁的 chunk），class 名稱必須與 SCORE_FULLSCREEN_CLASS 相同。
 */
const FULLSCREEN_CLASS = 'cp-score-full';

const FORMATS = [5, 7, 8, 9, 11] as const;

/** 編輯賽事底部固定列（主辦設置頁重設計第 3 批）：行內樣式、沿用既有變數，不佔賽事 CSS 預算。左右各 -8px 貼齊 .cps-root 內距。 */
const EDIT_BAR = 'position:sticky;bottom:0;z-index:5;margin:12px -8px 0;padding:8px 8px calc(8px + env(safe-area-inset-bottom));background:var(--d2-menu-bg);box-shadow:0 -1px 0 var(--d2-line)';

/** field：後端 params.field 同一套路徑（例如 venues.0.name）；畫面有對應欄位時錯誤畫在那一欄。 */
interface WizardError {
  reason: string;
  params?: Record<string, unknown>;
  field?: string;
}

const TIME_REQUIRED_KEY: Record<string, string> = {
  regOpenAt: 'fe.reqRegOpen',
  regCloseAt: 'fe.reqRegClose',
  firstMatchAt: 'fe.reqFirst',
  lastMatchAt: 'fe.reqLast',
};

const ORDER_KEY: Record<string, string> = {
  regCloseAt: 'fe.regClose',
  firstMatchAt: 'fe.firstMatch',
  lastMatchAt: 'fe.lastMatch',
};

const LABEL_KEY: Record<string, string> = {
  address: 'fe.address',
  feeNote: 'feeNote',
  contactNote: 'contactField',
  maxTeams: 'maxTeams',
  rosterMin: 'rosterMin',
  rosterMax: 'rosterMax',
  minAge: 'minAge',
  maxAge: 'maxAge',
  feePerTeam: 'feePerTeam',
  hostDisplay: 'hostDisplayField',
};

/**
 * 編輯頁裡 NOT_PRIMARY_HOST 只會出現在刪組（協辦省略組別、removeDivision）；帶 at: 'division' 讓 reasonText 換成刪組情境的句子，
 * 其他頁面的同一個代碼仍是通用句。
 */
function divisionDenied(info: { reason: string; params: Record<string, unknown> }): { reason: string; params: Record<string, unknown> } {
  return info.reason === 'NOT_PRIMARY_HOST' ? { reason: info.reason, params: { ...info.params, at: 'division' } } : info;
}

/** 錯誤句要說是哪一欄、怎麼改；沒有對應句子的退回後端原因的通用文案。 */
function problemText(ct: (key: string, params?: Record<string, string | number>) => string, err: WizardError): string {
  const f = err.field ?? '';
  if (f === 'cover') return coverProblemText(ct, err.reason, err.params);
  const p = err.params ?? {};
  const num = (v: unknown): number => (typeof v === 'number' ? v : 0);
  const kind = f.split('.').pop() ?? '';
  const nameKey = f.startsWith('venues.') ? 'venueName' : f.startsWith('divisions.') ? 'divisionName' : 'name';
  // 協辦方／指導單位／贊助商（orgs.co.N、orgs.guide.N、orgs.sponsors.N.name…）一律報那一類的欄名
  const orgKey = f.startsWith('orgs.co') ? 'orgCoField' : f.startsWith('orgs.guide') ? 'orgGuideField' : f.startsWith('orgs.') ? 'orgSponsorField' : null;
  const key = orgKey ?? (kind === 'name' ? nameKey : LABEL_KEY[kind]);
  const label = key ? ct(key) : '';
  const timeKey = TIME_REQUIRED_KEY[f];
  const orderKey = ORDER_KEY[f];
  switch (err.reason) {
    case 'FIELD_REQUIRED':
      if (f === 'hostTeamId') return ct('fe.club');
      if (timeKey) return ct(timeKey);
      if (kind === 'address') return ct('fe.map');
      if (label) return ct('fe.required', { field: label });
      break;
    case 'FIELD_LENGTH':
      if (label) {
        return num(p.min) > 0
          ? ct('fe.length', { field: label, min: num(p.min), max: num(p.max) })
          : ct('fe.max', { field: label, max: num(p.max) });
      }
      break;
    case 'FIELD_RANGE':
      // 後端「最小年齡大於最大年齡」也是 FIELD_RANGE，min 帶最小年齡（大於 3 才可能比最大年齡大）。
      if (kind === 'maxAge' && num(p.min) > 3) return ct('fe.ageOrder');
      if (label) return ct('fe.range', { field: label, min: num(p.min), max: num(p.max) });
      break;
    case 'SCHEDULE_ORDER':
      if (orderKey) return ct(orderKey);
      break;
    case 'SCHEDULE_SPAN':
      if (f === 'regCloseAt') return ct('fe.regSpan', { max: 120 });
      if (f === 'lastMatchAt') return ct('fe.matchSpan', { max: 180 });
      break;
    case 'SCHEDULE_TOO_FAR':
      return ct('fe.tooFar');
    case 'SCHEDULE_OUT_OF_RANGE':
      return ct('fe.outOfRange');
    case 'SCHEDULE_PAST':
      if (f === 'firstMatchAt') return ct('fe.past');
      break;
    case 'FIELD_TIME':
      return ct('fe.time');
    case 'REG_CLOSED':
      if (f === 'regCloseAt') return ct('fe.regPast');
      break;
    case 'DIVISION_NAME_DUPLICATE':
      return ct('fe.dupName');
    default:
      break;
  }
  return reasonText(ct, err.reason, err.params);
}

function emptyDivision(): DivisionDraft {
  return {
    name: '',
    playersOnField: 5,
    maxTeams: 8,
    rosterMin: 7,
    rosterMax: 12,
    limitAge: false,
    minAge: 8,
    maxAge: 12,
    requireRealName: false,
    allowDupJersey: false,
    feePerTeam: 0,
    ageMode: 'max',
  };
}

/** 有座標才算「已設定地圖座標」（與 payload venueOf 送不送座標同一個條件）。 */
function hasPoint(venue: VenueDraft): boolean {
  return venue.lat != null && venue.lng != null && Number.isFinite(venue.lat) && Number.isFinite(venue.lng);
}

function emptyVenue(): VenueDraft {
  return { name: '', address: '' };
}

/**
 * 首場／最後一場的時刻（主辦設置頁重設計第 3 批）：日期欄＋原生時刻下拉，15 分一格、24 小時制，範圍與排賽程比賽日相同（05:00～23:45）。
 * 跟 HostSchedulePage 的 NarrowSelect 同一種外觀（.ui-select.cph-tm），不從那支匯入（會把排賽程頁帶進建賽頁的 chunk）。
 */
const MATCH_TIMES = Array.from({ length: (23 * 60 + 45 - 5 * 60) / 15 + 1 }, (_, i) => {
  const t = 5 * 60 + i * 15;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
});

/**
 * 存的值與 DateTimeField 完全相同：兩格都選了才回 "YYYY-MM-DDTHH:mm"，只選一格回 ''（同 datetime-local 沒填完）；
 * 填到一半的那一格留在元件裡。既有值不在 15 分刻度上（例如 08:20）照樣列在選項裡，不改掉原值。
 */
function MatchTimeField({ id, label, value, error, disabled, onValueChange }: {
  id: string;
  label: string;
  value: string;
  error?: string;
  disabled?: boolean;
  onValueChange: (value: string) => void;
}): JSX.Element {
  const t = useT();
  const [half, setHalf] = useState<{ date: string; time: string }>({ date: '', time: '' });
  const [fullDate = '', fullTime = ''] = value ? value.split('T') : [];
  const date = value ? fullDate : half.date;
  const time = value ? fullTime : half.time;
  const times = !time || MATCH_TIMES.includes(time) ? MATCH_TIMES : [...MATCH_TIMES, time].sort();
  function set(next: { date: string; time: string }): void {
    setHalf(next);
    onValueChange(next.date && next.time ? `${next.date}T${next.time}` : '');
  }
  // iOS 的日期選擇器可能只送 change、不送 input（同 DateTimeField）：change 接在外層，兩種事件都寫進表單。
  return (
    <div
      class={`ui-input${error ? ' ui-input--error' : ''}`}
      onChange={(event) => {
        const target = event.target;
        if (target instanceof HTMLInputElement && !target.disabled) set({ date: target.value, time });
      }}
    >
      <label for={id}>
        <Text>{label}</Text>
        <small><Text>{t('ui.input.required')}</Text></small>
      </label>
      <div style="display:flex;gap:8px;align-items:center">
        <input
          id={id}
          type="date"
          style="flex:1 1 0;min-width:0;width:auto"
          value={date}
          required
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onInput={(event) => set({ date: event.currentTarget.value, time })}
        />
        <span class="ui-select cph-tm">
          <select id={`${id}-time`} aria-label={label} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} value={time} disabled={disabled} onChange={(event) => set({ date, time: event.currentTarget.value })}>
            {time ? null : <option value="">--:--</option>}
            {times.map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </span>
      </div>
      {error ? <div id={`${id}-error`} data-field-error aria-live="polite"><Text>{error}</Text></div> : null}
    </div>
  );
}

/**
 * 選填收合列（主辦設置頁重設計第 3 批）：沿用共用的 .d2-foldcard＋.cp3-fold（列高 48）。
 * 收起來時內容只加 hidden、不卸載：封面上傳中、協辦人搜尋、協辦方輸入到一半的狀態都保留（卸載會讓上傳中的旗標卡住）。
 */
function Fold({ id, label, open, onToggle, children }: {
  id: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ComponentChildren;
}): JSX.Element {
  return (
    <CpCard class="d2-foldcard">
      <button type="button" class={`cp3-fold${open ? ' cp3-fold--open' : ''}`} aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span>{label}</span>
        <ChevronIcon />
      </button>
      <div id={id} hidden={!open}>{children}</div>
    </CpCard>
  );
}

/** 錯誤欄位落在哪一個收合列：錯誤出現時先展開，捲動定位才找得到欄位。 */
function foldOfField(field: string | undefined): string | null {
  if (!field) return null;
  if (isCoverField(field) || field === 'contactNote') return 'info';
  if (field.startsWith('orgs')) return 'orgs';
  const age = /^divisions\.(\d+)\.(minAge|maxAge)$/.exec(field);
  return age ? `adv-${age[1]}` : null;
}

/** 組別的三個進階開關有任何一個開著。 */
function advancedOn(division: DivisionDraft): boolean {
  return division.limitAge || division.requireRealName || division.allowDupJersey;
}

/** 進頁時哪些收合列展開：已填內容的區塊直接看得到（編輯時預填的封面、聯絡文字、協辦方、開著的進階開關）。 */
function initialFolds(form: FormState): ReadonlySet<string> {
  const open = new Set<string>();
  if (form.cover || form.contactNote.trim()) open.add('info');
  if (form.orgs.co.length > 0 || form.orgs.guide.length > 0 || form.orgs.sponsors.length > 0) open.add('orgs');
  form.divisions.forEach((division, index) => {
    if (advancedOn(division)) open.add(`adv-${index}`);
  });
  return open;
}

const SPORT_OPTIONS = SPORTS.map((item) => ({ value: item.key, label: item.label }));

interface FormState {
  name: string;
  category: CompetitionCategory;
  /** 選過的運動；沒選過就沒有值，畫面與送出改用 sportShown 的預設值。 */
  sportTag?: string;
  hostType: 'personal' | 'club';
  hostTeamId: string;
  /** 編輯個人主辦時的主辦名稱；建立時不用（後端取主站顯示名）。 */
  hostDisplay: string;
  feeNote: string;
  contactNote: string;
  regOpen: string;
  regClose: string;
  firstMatch: string;
  lastMatch: string;
  venues: VenueDraft[];
  divisions: DivisionDraft[];
  /** 已上傳好的封面（選填）；null＝沒選，送出時不帶 cover 鍵。 */
  cover: CoverShown | null;
  /** 協辦方／指導單位／贊助商（站長 12-08，選填）。 */
  orgs: CompetitionOrgs;
}

function blankForm(): FormState {
  return {
    name: '',
    category: 'league',
    hostType: 'personal',
    hostTeamId: '',
    hostDisplay: '',
    feeNote: '',
    contactNote: '',
    regOpen: '',
    regClose: '',
    firstMatch: '',
    lastMatch: '',
    venues: [emptyVenue()],
    divisions: [{ ...emptyDivision(), name: '' }],
    cover: null,
    orgs: NO_ORGS,
  };
}

function formFromEnv(env: CpInjectedEnv): FormState {
  const seed = env.wizardSeed;
  if (!seed) return blankForm();
  return {
    name: seed.name,
    category: seed.category ?? 'league',
    sportTag: seed.sportTag,
    hostType: env.preview?.wizardClub ? 'club' : seed.hostType,
    hostTeamId: seed.hostTeamId,
    hostDisplay: '',
    feeNote: seed.feeNote,
    contactNote: seed.contactNote ?? '',
    regOpen: seed.regOpen,
    regClose: seed.regClose,
    firstMatch: seed.firstMatch,
    lastMatch: seed.lastMatch,
    venues: seed.venues.map((venue) => ({ ...venue })),
    divisions: seed.divisions.map((division) => ({ ...division })),
    cover: seed.cover ?? null,
    orgs: NO_ORGS,
  };
}

function toDraft(form: FormState, hostDisplay: string, sportTag?: string): WizardDraft | null {
  const regOpenAt = fromDatetimeLocalValue(form.regOpen);
  const regCloseAt = fromDatetimeLocalValue(form.regClose);
  const firstMatchAt = fromDatetimeLocalValue(form.firstMatch);
  const lastMatchAt = fromDatetimeLocalValue(form.lastMatch);
  if (regOpenAt == null || regCloseAt == null || firstMatchAt == null || lastMatchAt == null) return null;
  return {
    name: form.name,
    category: form.category,
    sportTag,
    hostType: form.hostType,
    hostTeamId: form.hostTeamId,
    hostDisplay,
    feeNote: form.feeNote,
    contactNote: form.contactNote,
    regOpenAt,
    regCloseAt,
    firstMatchAt,
    lastMatchAt,
    venues: form.venues,
    divisions: form.divisions,
    cover: form.cover,
    orgs: form.orgs,
  };
}

/** 建立、發布等待超過這麼久，轉圈下面才出現說明；1～2 秒內完成的不閃字（站長 11-21：慢網路或冷啟動時的安心提示）。 */
export const WAIT_HINT_MS = 2000;
/** 等待超過這麼久換成「還在處理、別關頁面」那一句。 */
export const WAIT_LONG_MS = 15000;

/** 存檔／刪組時開的確認框狀態：刪有報隊的組、收緊預覽（ammount：affected.length 支球隊）。 */
type AckState =
  | { kind: 'remove'; dvId: string; name: string; teams: number }
  | { kind: 'tighten'; affected: readonly CpTightenAffected[] };

/** 0＝不顯示、1＝等超過 2 秒、2＝等超過 15 秒。busy 結束或卸載時兩個計時器都清掉。 */
function useWaitStage(busy: boolean): 0 | 1 | 2 {
  const [stage, setStage] = useState<0 | 1 | 2>(0);
  useEffect(() => {
    setStage(0);
    if (!busy) return;
    const hint = setTimeout(() => setStage(1), WAIT_HINT_MS);
    const long = setTimeout(() => setStage(2), WAIT_LONG_MS);
    return () => {
      clearTimeout(hint);
      clearTimeout(long);
    };
  }, [busy]);
  // effect 要等畫完那一幀才歸零；busy 一結束當場回 0，失敗或切到「已建立草稿」那一幀不殘留等待句。
  return busy ? stage : 0;
}

function MapPicker({
  venue,
  onClose,
  onConfirm,
}: {
  venue: VenueDraft;
  onClose: () => void;
  onConfirm: (selection: EventLocationSelection) => void;
}): JSX.Element | null {
  const [Comp, setComp] = useState<((props: {
    locationText: string;
    initial: { lat: number | null; lng: number | null; mapAddress: string; mapPlaceId: string };
    onClose: () => void;
    onConfirm: (selection: EventLocationSelection) => void;
  }) => JSX.Element) | null>(null);
  useEffect(() => {
    let alive = true;
    void import('@/features/events/components/event-form/EventLocationPicker').then((mod) => {
      if (alive) setComp(() => mod.EventLocationPicker);
    });
    return () => {
      alive = false;
    };
  }, []);
  if (!Comp) return null;
  return (
    <Comp
      locationText={venue.address || venue.name}
      initial={{
        lat: venue.lat ?? null,
        lng: venue.lng ?? null,
        mapAddress: venue.address,
        mapPlaceId: venue.mapPlaceId ?? '',
      }}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}

/**
 * edit：編輯既有賽事（站長 11-21：照活動系統，建立與編輯共用這一份表單）。預填讀到的值；第 3 步主鈕「儲存變更」只送有變的鍵；
 * 取消比對預填值；儲存或放棄後回到進來的頁面（報隊管理或詳情；歷史起點時取代成賽事詳情）。
 */
function WizardView({ env, edit, onSwitched }: { env: CpInjectedEnv; edit?: EditSource; onSwitched?: () => void }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const preview = env.preview;
  const [step, setStep] = useState<1 | 2 | 3>(preview?.wizardStep === 2 || preview?.wizardStep === 3 ? preview.wizardStep : 1);
  const [done, setDone] = useState(!edit && preview?.wizardStep === 'done');
  const [cid, setCid] = useState('');
  const [createdCoHosts, setCreatedCoHosts] = useState<CoHostItem[]>([]);
  // 建立表單先選的協辦人（站長 12-03 下午第 1 項）：還沒有 cid，建立成功後才 addCoHosts；失敗時賽事照樣建立，成功頁提示並可重試。
  const [pendingCoHosts, setPendingCoHosts] = useState<readonly PickedUser[]>([]);
  const [coHostFail, setCoHostFail] = useState<{ picked: readonly PickedUser[]; reason: string; params: Record<string, unknown> } | null>(null);
  const [coHostRetrying, setCoHostRetrying] = useState(false);
  const coHostRetryLock = useRef(false);
  // 協辦人欄正在確認選的人（驗證中）：這時換步驟會卸載欄位、丟掉這次的選擇，下一步先等它（協辦人 1.5 批延後項）
  const [coHostBusy, setCoHostBusy] = useState(false);
  // 編輯頁協辦人名單：換分頁回來沿用上次讀到的，不重讀 listStaff（委託／移除後才重讀）
  const coHostStaff = useRef<StaffCacheEntry | null>(null);
  const [form, setForm] = useState<FormState>(() => (edit ? editDraftOf(edit) : formFromEnv(env)));
  // 進頁時的表單：取消與第 1 步返回拿來比對「有沒有填過」（站長 11-21）；編輯時也是送出比對「改了哪些」的基準。
  const startForm = useRef(form);
  // 選填收合列與組別「進階」哪幾個展開（id：info、orgs、cohost、adv-<組別索引>）。
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => initialFolds(startForm.current));
  const goBack = useGoBack(edit ? `/competitions/${edit.cid}` : '/tournaments');
  const now = env.now ?? Date.now();
  const locks = edit ? editLocks(edit, now) : null;
  const [error, setError] = useState<WizardError | null>(
    preview?.wizardError ? { reason: 'BANNED_WORD', field: 'name' } : null,
  );
  const [jumpTick, setJumpTick] = useState(0);
  // 有欄位但畫面上找不到那一欄（例如俱樂部清單還在讀、下拉還沒畫）：改顯示整頁錯誤，不讓按了沒反應。
  const [lostField, setLostField] = useState(false);
  const [busy, setBusy] = useState(false);
  // 同步鎖：連按兩下時第二下可能比按鈕停用的重畫早到（busy 還是舊值），建立／發布只送一次。
  const inFlight = useRef(false);
  // 三方審 F3：這一頁已 resize 成功的組 dvId→隊數
  const resizedDone = useRef(new Map<string, number>());
  const waitStage = useWaitStage(busy);
  const [mapIndex, setMapIndex] = useState<number | null>(null);
  // 封面上傳中：第 1 步「下一步」先擋（建立時一定要有完整網址組或完全不帶）。
  const [coverBusy, setCoverBusy] = useState(false);
  // 刪組、收緊規則預覽用的確認框；ackBusy 是主按鈕的 busy（勾選仍保留），job 是批次工作處理中的旗標。
  const [ack, setAck] = useState<AckState | null>(null);
  const [ackBusy, setAckBusy] = useState(false);
  const [ackError, setAckError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [job, setJob] = useState<{ pending: boolean } | null>(null);
  const clubs = representativeClubs(env.actor);
  // 運動預設：俱樂部主辦帶該俱樂部的運動（沒填＝足球），個人主辦＝足球；自己選過就不再跟著換。
  const sportShown = form.sportTag
    || sportTagOf(form.hostType === 'club' ? clubs.find((club) => club.id === form.hostTeamId) : null);
  // ASSUMPTION: repClubsPending 省略＝清單已定案。還在讀時空陣列不改回個人，晚到的俱樂部仍要補上。
  const clubsPending = env.actor.repClubsPending === true;

  useEffect(() => {
    // 編輯時主辦身分不能改：不拿目前的代表俱樂部去改寫（管理員或共同主辦不一定是這個俱樂部的代表）。
    if (edit) return;
    if (form.hostType !== 'club') return;
    if (clubsPending) return;
    if (clubs.length === 0) {
      // 沒有可用俱樂部不能維持 club：後端 club 必填 hostTeamId。
      setForm((prev) => (
        prev.hostType === 'personal' && prev.hostTeamId === ''
          ? prev
          : { ...prev, hostType: 'personal', hostTeamId: '' }
      ));
      return;
    }
    if (form.hostTeamId && clubs.some((club) => club.id === form.hostTeamId)) return;
    const first = clubs[0]?.id ?? '';
    if (!first) return;
    setForm((prev) => (prev.hostTeamId === first ? prev : { ...prev, hostTeamId: first }));
  }, [clubs, clubsPending, form.hostType, form.hostTeamId, edit]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(FULLSCREEN_CLASS);
    return () => {
      root.classList.remove(FULLSCREEN_CLASS);
    };
  }, []);

  // 編輯個人主辦多一個主辦名稱欄；建立時 hostDisplay 沒有欄位（整頁錯誤＋個人資料連結，照舊）。
  const editHostName = !!edit && form.hostType === 'personal';
  const spotOf = (field: string | undefined): ReturnType<typeof fieldSpot> => (
    field === 'hostDisplay' && editHostName ? { step: 1, field, id: 'cpf-host-display' } : fieldSpot(field)
  );
  // 編輯：四個時間沒改就不檢查（報名已截止的賽事也能改其他欄位），有改照後端 updateCompetition 的規則。
  const start = startForm.current;
  const editCheck: EditCheck | undefined = edit ? {
    timesChanged: form.regOpen !== start.regOpen || form.regClose !== start.regClose
      || form.firstMatch !== start.firstMatch || form.lastMatch !== start.lastMatch,
    admin: edit.isAdmin,
    hostDisplay: editHostName,
  } : undefined;

  // 沒過的欄位：立即捲到畫面中間再聚焦。不依賴動畫：立即捲動在聚焦前就完成（顧問 §3.533）。
  useEffect(() => {
    if (!jumpTick) return;
    const spot = spotOf(error?.field);
    const node = spot ? document.getElementById(spot.id) : null;
    if (!node) {
      if (spot) setLostField(true);
      return;
    }
    node.scrollIntoView?.({ block: 'center', behavior: 'auto' });
    node.focus({ preventScroll: true });
  }, [jumpTick]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;

  function patch(partial: Partial<FormState>): void {
    setForm((prev) => ({ ...prev, ...partial }));
  }

  function toggleFold(id: string): void {
    setFolds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** 刪掉第 index 組：後面各組的「進階」展開狀態跟著往前移一格。 */
  function dropDivisionFold(index: number): void {
    setFolds((prev) => {
      const next = new Set<string>();
      for (const id of prev) {
        const m = /^adv-(\d+)$/.exec(id);
        const n = m ? Number(m[1]) : -1;
        if (n < 0 || n < index) next.add(id);
        else if (n > index) next.add(`adv-${n - 1}`);
      }
      return next;
    });
  }

  function patchDivision(index: number, partial: Partial<DivisionDraft>): void {
    setForm((prev) => ({
      ...prev,
      divisions: prev.divisions.map((row, i) => (i === index ? { ...row, ...partial } : row)),
    }));
  }

  function patchVenue(index: number, partial: Partial<VenueDraft>): void {
    setForm((prev) => ({
      ...prev,
      venues: prev.venues.map((row, i) => (i === index ? { ...row, ...partial } : row)),
    }));
  }

  /** 欄位有問題：回到那一欄所在的步驟、錯誤畫在欄位上、捲過去聚焦。畫面上沒有對應欄位就留在原步驟顯示整頁錯誤。 */
  function showProblem(problem: WizardError | FieldProblem): void {
    const spot = spotOf(problem.field);
    const fold = foldOfField(spot?.field ?? problem.field);
    if (fold) setFolds((prev) => (prev.has(fold) ? prev : new Set([...prev, fold])));
    setLostField(false);
    setError(spot ? { ...problem, field: spot.field } : problem);
    if (!spot) return;
    setStep(spot.step);
    setJumpTick((n) => n + 1);
  }

  function clearField(field: string): void {
    setError((current) => (current?.field === field ? null : current));
  }

  /** 刪除場地或組別後索引會位移：錯誤直接清掉，下次按下一步再檢查。 */
  function removeRow(partial: Partial<FormState>): void {
    patch(partial);
    setError(null);
  }

  /** 加減器改值：這一組的隊數、人數、年齡錯誤都收掉（最大年齡的錯誤可能是改最小年齡修好的）。 */
  function clearDivisionNumbers(index: number): void {
    setError((current) => (
      current?.field && /^divisions\.\d+\.(maxTeams|rosterMin|rosterMax|minAge|maxAge)$/.test(current.field) && current.field.startsWith(`divisions.${index}.`)
        ? null
        : current
    ));
  }

  function fieldError(field: string): string | undefined {
    return error && error.field === field ? problemText(ct, error) : undefined;
  }

  function goNext(): void {
    if (step === 1 && coHostBusy) return;
    if (step === 1 && coverBusy) {
      showProblem({ field: 'cover', reason: 'COVER_BUSY' });
      return;
    }
    const problem = step === 1 ? step1Problem(form, now, editCheck) : step2Problem(form);
    if (problem) {
      showProblem(problem);
      return;
    }
    setError(null);
    setStep(step === 1 ? 2 : 3);
  }

  async function create(): Promise<void> {
    if (inFlight.current) return;
    // 第 1、2 步都過了才會到這裡；送出前再整份驗一次（預填或其他路徑可能帶進不合法的值）。
    const problem = step1Problem(form, env.now ?? Date.now()) ?? step2Problem(form);
    if (problem) {
      showProblem(problem);
      return;
    }
    const draft = toDraft(form, env.actor.displayName ?? '', sportShown);
    if (!draft || busy) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await env.actions.create(buildCreateInput(draft));
      setCid(result.cid);
      if (pendingCoHosts.length > 0) await addPendingCoHosts(result.cid, pendingCoHosts);
      // 抽屜「賽事管理」入口線索（站長 11-30 第 6 項）。
      setCpManageHint(env.actor.uid, true);
      setDone(true);
    } catch (err) {
      const info = errorOf(err);
      // 後端鏡像未建好時先判代表會回 NOT_CLUB_REP（第二輪模擬 C-04），前端已知是代表就顯示同步中。
      const reason = info.reason === 'NOT_CLUB_REP' && form.hostType === 'club' && clubs.some((club) => club.id === form.hostTeamId)
        ? 'CLUB_SYNC_PENDING'
        : info.reason;
      const raw = typeof info.params.field === 'string' ? info.params.field : undefined;
      // 重複組別名稱後端只標 divisions：找出是哪一組，落在那一組的名稱欄。封面三種 field 都落在封面欄。
      const field = reason === 'DIVISION_NAME_DUPLICATE'
        ? (duplicateDivisionField(form.divisions) ?? raw)
        : isCoverField(raw) ? 'cover' : raw;
      showProblem({ reason, params: info.params, field });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  /** 建立後委託表單選的協辦人。整批交易（後端全成或全不寫），失敗只記下來給成功頁提示與重試，不擋建立。 */
  async function addPendingCoHosts(newCid: string, picked: readonly PickedUser[]): Promise<void> {
    try {
      await env.actions.addCoHosts({ cid: newCid, uids: picked.map((p) => p.uid) });
      setCreatedCoHosts((prev) => [...prev, ...picked.map((p) => ({ uid: p.uid, name: p.name, self: false }))]);
      setCoHostFail(null);
    } catch (err) {
      const info = errorOf(err);
      setCoHostFail({ picked, reason: info.reason, params: info.params });
    }
  }

  /**
   * 重試只給暫時性失敗（Opus 審 P2-2）：伺服器沒帶原因（網路、unavailable、internal、逾時都會落到 UNKNOWN）或主庫暫時讀不到。
   * 伺服器明確拒絕的（例如 COHOST_IS_HOST、USER_NOT_FOUND、COHOST_ADD_RATE）重送一樣會失敗，改給「到人員頁處理」。
   */
  function coHostRetryable(reason: string): boolean {
    return reason === 'UNKNOWN' || reason === 'MAIN_DB_UNAVAILABLE';
  }

  async function retryCoHosts(): Promise<void> {
    // 同步鎖（協辦人 1.5 批延後項）：state 要等下一次畫面才生效，同一刻連點兩下會送兩次
    if (!coHostFail || !cid || coHostRetrying || coHostRetryLock.current) return;
    coHostRetryLock.current = true;
    setCoHostRetrying(true);
    try {
      await addPendingCoHosts(cid, coHostFail.picked);
    } finally {
      coHostRetryLock.current = false;
      setCoHostRetrying(false);
    }
  }

  /** 編輯：送出前整份再驗一次；沒有任何變動直接回去（不打後端、不跳已儲存）。成功回到進來的頁面，那頁掛載時重讀。 */
  /** 批次工作（update／removeDivision 回的 job.done===false）：自動續跑最多 5 次，之後換「繼續處理」鈕。 */
  function afterDone(): void {
    toast.show({ message: ct('editSaved') });
    setAck(null);
    setAckError(null);
    setJob(null);
    goBack();
  }

  async function finishJob(first: CpWithdrawJobInfo | undefined, cid: string): Promise<void> {
    if (!edit) {
      afterDone();
      return;
    }
    if (!first || first.done) {
      afterDone();
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setJob({ pending: true });
    const progress = await runWithdrawProgress(cid, first, (c) => env.actions.continueWithdrawJob({ cid: c }));
    if (progress.done) {
      setJob(null);
      afterDone();
      return;
    }
    // 自動續跑用完，換「繼續處理」鈕：放掉頁面鎖讓按鈕可按。
    setJob({ pending: true });
    inFlight.current = false;
    setBusy(false);
  }

  /** 「繼續處理」鈕：手動呼叫一次 continueWithdrawJob。 */
  async function continueJob(): Promise<void> {
    if (!edit || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const res = await env.actions.continueWithdrawJob({ cid: edit.cid });
      if (res.done) {
        setJob(null);
        afterDone();
        return;
      }
      inFlight.current = false;
      setBusy(false);
    } catch {
      inFlight.current = false;
      setBusy(false);
    }
  }

  /** 刪有報隊的組：確認框開，使用者按下確認後的流程。 */
  async function confirmRemove(): Promise<void> {
    if (!edit || ack?.kind !== 'remove' || ackBusy) return;
    const { dvId } = ack;
    setAckBusy(true);
    setAckError(null);
    try {
      const result = await env.actions.removeDivision({ cid: edit.cid, dvId, ack: true });
      setAck(null);
      setAckBusy(false);
      await finishJob(result.job, edit.cid);
    } catch (err) {
      setAckError(divisionDenied(errorOf(err)));
      setAckBusy(false);
    }
  }

  /** 收緊預覽：使用者按下「仍要存檔」後的真正送出。重算 input（表單沒被遮罩擋住時仍是最新）。 */
  async function confirmTighten(): Promise<void> {
    if (!edit || ack?.kind !== 'tighten' || ackBusy) return;
    setAckBusy(true);
    setAckError(null);
    try {
      const input = buildUpdateInput(edit.cid, startForm.current, form);
      if (!input) {
        setAck(null);
        setAckBusy(false);
        return;
      }
      const result = await env.actions.update({ ...input, ackAffected: true });
      setAck(null);
      setAckBusy(false);
      await finishJob(result.job, edit.cid);
    } catch (err) {
      setAckError(errorOf(err));
      setAckBusy(false);
    }
  }

  async function save(): Promise<void> {
    if (!edit || inFlight.current) return;
    // 分頁可以在第 1 頁直接按儲存：封面上傳中先擋（原本「下一步」擋在第 1 步，到不了儲存）
    if (coverBusy) {
      showProblem({ field: 'cover', reason: 'COVER_BUSY' });
      return;
    }
    const problem = step1Problem(form, now, editCheck) ?? step2Problem(form);
    if (problem) {
      showProblem(problem);
      return;
    }
    // 籤位模型 S3（設計書 §3.5）：已排賽程的組改了報隊上限，要先清空這組賽程；送出前逐組確認。
    // 三方審 F3：同一頁已經 resize 成功的組（例如上一次儲存在 update 失敗），重送時略過，不再確認、不再清空。
    const resized = form.divisions.flatMap((division) => {
      const before = edit.divisions.find((row) => row.dvId === division.dvId);
      return before && division.dvId && divisionScheduled(edit, division.dvId) && before.maxTeams !== division.maxTeams
        && resizedDone.current.get(division.dvId) !== division.maxTeams
        ? [{ dvId: division.dvId, name: division.name.trim() || before.name, n: before.scheduledMatches ?? 0, maxTeams: division.maxTeams }]
        : [];
    });
    const input = buildUpdateInput(edit.cid, startForm.current, form);
    if (!input && resized.length === 0) {
      goBack();
      return;
    }
    inFlight.current = true;
    for (const row of resized) {
      if (!(await dangerConfirm(ct('resizeAsk', { name: row.name, n: row.n }), { okText: ct('resizeOk'), danger: true }))) {
        inFlight.current = false;
        return;
      }
    }
    setBusy(true);
    setError(null);
    let saved = false;
    try {
      for (const row of resized) {
        await env.actions.resizeDivision({ cid: edit.cid, dvId: row.dvId, maxTeams: row.maxTeams, clearSchedule: true });
        resizedDone.current.set(row.dvId, row.maxTeams);
      }
      // 有 divisions 變更時先 dryRun 看哪些隊伍的名單不符合新規則；受影響就開收緊預覽、不真正送出。
      let result: { job?: CpWithdrawJobInfo } | undefined;
      if (input) {
        if (input.divisions && needsTightenPreview(edit, form.divisions)) {
          const dry = await env.actions.update({ ...input, dryRun: true });
          if (dry.affected && dry.affected.length > 0) {
            setAck({ kind: 'tighten', affected: dry.affected });
            setAckError(null);
            return;
          }
        }
        result = await env.actions.update(input);
      }
      saved = true;
      if (result?.job && !result.job.done) {
        await finishJob(result.job, edit.cid);
        return;
      }
      toast.show({ message: ct('editSaved') });
      goBack();
    } catch (err) {
      const info = errorOf(err);
      // 後端要求先確認收緊（預覽沒擋到的情況，例如規則被別人同時改了）：改跑 dryRun 並開收緊確認框，不只顯示錯誤。
      if (info.reason === 'TIGHTEN_ACK_REQUIRED' && input) {
        try {
          const dry = await env.actions.update({ ...input, dryRun: true });
          if (dry.affected && dry.affected.length > 0) {
            setAck({ kind: 'tighten', affected: dry.affected });
            setAckError(null);
            return;
          }
        } catch {
          // dryRun 也失敗：落到下面照原樣顯示 TIGHTEN_ACK_REQUIRED
        }
      }
      // 表單刪掉的組別其實還有報隊文件（只剩已拒絕／已撤隊）：後端不給用清單省略，改開 removeDivision 的確認框。
      if (info.reason === 'DIVISION_HAS_ENTRIES') {
        const goneRows = edit.divisions.filter((row) => row.dvId && !form.divisions.some((d) => d.dvId === row.dvId));
        const gone = goneRows[0];
        if (gone?.dvId) {
          // 同垃圾桶入口的規則：確認框只會跑 removeDivision、其他改動會被丟掉，所以有其他變更或一次刪多組時，先請使用者存好再一組一組刪
          const goneIds = new Set(goneRows.map((row) => row.dvId));
          const rest = { ...startForm.current, divisions: startForm.current.divisions.filter((d) => !d.dvId || !goneIds.has(d.dvId)) };
          if (goneRows.length > 1 || JSON.stringify(form) !== JSON.stringify(rest)) {
            toast.show({ message: ct('divSaveFirst') });
            return;
          }
          setAck({ kind: 'remove', dvId: gone.dvId, name: gone.name, teams: gone.entryCount });
          setAckError(null);
          return;
        }
      }
      const raw = typeof info.params.field === 'string' ? info.params.field : undefined;
      const field = info.reason === 'DIVISION_NAME_DUPLICATE'
        ? (duplicateDivisionField(form.divisions) ?? raw)
        : isCoverField(raw) ? 'cover' : editErrorField(info.reason, raw);
      const shown = divisionDenied(info);
      showProblem({ reason: shown.reason, params: shown.params, field });
    } finally {
      // 成功時維持鎖定與轉圈到換頁（返回是非同步的），不讓第二下再送一次。
      if (!saved) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  async function publish(): Promise<void> {
    if (!cid || busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      await env.actions.publish({ cid });
      route(`/competitions/${cid}`);
    } catch (err) {
      setError(errorOf(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  /** 取消與第 1 步返回：和進頁時不同才問要不要放棄，沒填過直接走（同 CpFrame 返回）。送出中不動（同步鎖擋按下建立同一刻的取消）。 */
  async function leave(target?: string): Promise<void> {
    if (inFlight.current) return;
    // 封面在 form 裡，選好的封面自動算「填過」；上傳中 form 還沒有封面，也當填過一起問。放棄後上傳中那張成孤兒（計畫書第 5 題接受）。
    if (coverBusy || pendingCoHosts.length > 0 || JSON.stringify(form) !== JSON.stringify(startForm.current)) {
      if (!(await dangerConfirm(ct(edit ? 'discardEdit' : 'discardCreate'), { okText: ct('discard'), danger: true }))) return;
      // 確認框開著時推了一筆同網址紀錄（overlay-back）：先等它退掉，返回才會退到進來前那頁、起點時的取代才蓋到建立頁那筆。
      await waitOverlayReleased();
    }
    // 編輯頁上方「回賽事首頁」（站長 12-03 下午第 4 項）：同一道放棄確認，確認後才去首頁
    if (target) route(target);
    else goBack();
  }

  /** 第 2、3 步回上一步（左上返回與底部上一步）；送出中不動。 */
  function goPrev(): void {
    if (inFlight.current) return;
    setError(null);
    setStep(step === 3 ? 2 : 1);
  }

  // 建立的步驟名稱（編輯改用分頁標籤 editTabs）
  const stepName = step === 1 ? ct('stepBasic') : step === 2 ? ct('stepDivisions') : ct('stepConfirm');
  // 等待說明：轉圈的按鈕下面一句，螢幕閱讀器也會唸（role="status"）
  const waitHint = waitStage ? <p class="cps-note" role="status">{ct(waitStage === 2 ? 'waitLong' : 'waitSlow')}</p> : null;
  const hostName = edit
    ? (form.hostType === 'club' ? (edit.competition.hostDisplay ?? '') : form.hostDisplay.trim())
    : form.hostType === 'club'
      ? (clubs.find((club) => club.id === form.hostTeamId)?.name ?? '')
      : (env.actor.displayName ?? '');

  if (done) {
    return (
      <CpFrame flat title={ct('createTitle')} backDisabled={busy}>
        <CpCard class="cps-success">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M7.5 12.5l3 3 6-6.5" /></svg>
          <h2 class="cps-title" style="margin:12px 0 4px">{ct('createdDraft')}</h2>
          <p class="cps-sub cps-success__name">{form.name.trim()}</p>
          {error ? <CpError reason={error.reason} params={error.params} /> : null}
          {coHostFail ? (
            <div class="cps-actions cps-actions--col" data-cohost-fail="">
              <p class="cps-warn" role="alert">
                {/* 兩句各自一行（協辦人 1.5 批延後項：接在一起 390 寬會斷在句中） */}
                {ct('cohostCreateFailed', { names: coHostFail.picked.map((p) => p.name).join('、') })}
                <br />
                {reasonText(ct, coHostFail.reason, coHostFail.params)}
              </p>
              {coHostRetryable(coHostFail.reason) ? (
                <Button variant="secondary" loading={coHostRetrying} disabled={coHostRetrying} onClick={() => { void retryCoHosts(); }}>{ct('cohostRetry')}</Button>
              ) : (
                <Button variant="secondary" onClick={() => route(`/competitions/${cid}/staff`)}>{ct('cohostGoStaff')}</Button>
              )}
            </div>
          ) : null}
          {/* 成功頁只顯示結果（站長 12-03 第 2 輪定案）：列出已委託的人；要再加人或移除到「人員」頁或編輯頁 */}
          {createdCoHosts.length > 0 ? (
            <div class="cps-actions cps-actions--col">
              <section class="cpco" aria-label={ct('cohostTitle')} data-cohost-result="">
                <h2 class="cpco-h"><span>{ct('cohostTitle')}</span></h2>
                <ul class="cps-list cpco-list">
                  {createdCoHosts.map((item) => <li class="cpco-li" key={item.uid}><span class="cpco-name">{item.name}</span></li>)}
                </ul>
              </section>
            </div>
          ) : null}
          <div class="cps-actions cps-actions--col">
            <Button variant="primary" loading={busy} onClick={() => { void publish(); }}>{ct('publish')}</Button>
            <Button variant="secondary" onClick={() => route(cid ? `/competitions/${cid}` : '/tournaments')}>{ct('publishLater')}</Button>
            {waitHint}
          </div>
        </CpCard>
      </CpFrame>
    );
  }

  const draftTimes = toDraft(form, '');

  const pageError = error && (lostField || spotOf(error.field)?.step !== step) ? error : null;

  // 這一步的內容：建立時照三步驟依序顯示；編輯時放進三個分頁的那一頁。
  const body = (
    <>
      {/* 第 1 步（主辦設置頁重設計第 3 批）：必填在前（名稱、分類、主辦身分 → 兩段期間 → 場地），選填收在後面的收合列（封面與聯絡、協辦與贊助、協辦人） */}
      {step === 1 ? (
        <>
          <CpCard class="cph-tight">
            <div class="cps-fields">
              <Input
                id="cpf-name"
                label={ct('name')}
                required
                value={form.name}
                maxLength={60}
                error={fieldError('name')}
                onValueChange={(name) => { patch({ name }); clearField('name'); }}
              />
              <RadioGroup
                label={ct('category')}
                orientation="horizontal"
                value={form.category}
                onValueChange={(value) => {
                  if (value === 'league' || value === 'cup' || value === 'friendly') patch({ category: value });
                }}
                options={[
                  { value: 'league', label: ct('categoryLeague') },
                  { value: 'cup', label: ct('categoryCup') },
                  { value: 'friendly', label: ct('categoryFriendly') },
                ]}
              />
              <Select
                id="cpf-sport"
                label={ct('sport')}
                required
                value={sportShown}
                error={fieldError('sportTag')}
                onValueChange={(sportTag) => { patch({ sportTag }); clearField('sportTag'); }}
                options={SPORT_OPTIONS}
              />
              {/* 編輯時主辦身分顯示但停用（後端 UPDATE_KEYS 沒有 hostType／hostTeamId） */}
              <RadioGroup
                label={ct('hostKind')}
                orientation="horizontal"
                value={form.hostType}
                disabled={!!edit}
                onValueChange={(value) => {
                  const hostType = value === 'club' ? 'club' : 'personal';
                  patch({
                    hostType,
                    hostTeamId: hostType === 'club' ? (form.hostTeamId || clubs[0]?.id || '') : form.hostTeamId,
                  });
                }}
                options={edit ? [
                  { value: 'personal', label: ct('hostPersonalShort') },
                  { value: 'club', label: ct('club') },
                ] : [
                  { value: 'personal', label: ct('hostPersonalShort') },
                  ...(clubs.length > 0 ? [{ value: 'club', label: ct('club') }] : []),
                ]}
              />
              {form.hostType === 'club' && (edit || clubs.length > 0) ? (
                <Select
                  id="cpf-club"
                  label={ct('club')}
                  required
                  disabled={!!edit}
                  value={form.hostTeamId}
                  error={fieldError('hostTeamId')}
                  onValueChange={(hostTeamId) => { patch({ hostTeamId }); clearField('hostTeamId'); }}
                  options={edit
                    ? [{ value: form.hostTeamId, label: edit.competition.hostDisplay ?? '' }]
                    : clubs.map((club) => ({ value: club.id, label: club.name }))}
                />
              ) : null}
              {editHostName ? (
                <Input
                  id="cpf-host-display"
                  label={ct('hostDisplayField')}
                  required
                  value={form.hostDisplay}
                  maxLength={30}
                  error={fieldError('hostDisplay')}
                  onValueChange={(hostDisplay) => { patch({ hostDisplay }); clearField('hostDisplay'); }}
                />
              ) : null}
              {edit && onSwitched ? <HostSwitch env={env} ct={ct} edit={edit} now={now} onSwitched={onSwitched} /> : null}
              {/* 報名費說明只在俱樂部主辦出現，跟著主辦身分留在這張卡 */}
              {form.hostType === 'club' ? (
                <div>
                  <Textarea
                    id="cpf-fee-note"
                    label={ct('feeNote')}
                    value={form.feeNote}
                    maxLength={500}
                    error={fieldError('feeNote')}
                    onValueChange={(feeNote) => { patch({ feeNote }); clearField('feeNote'); }}
                  />
                  <p class="cps-cap cph-hint">
                    <span class="cps-line">{ct('feeHandledByHost')}</span>
                    <span class="cps-line">{ct('feeSiteDoesNotHandle')}</span>
                  </p>
                </div>
              ) : null}
            </div>
          </CpCard>
          <CpCard class="cph-tight">
            <h2 class="cp3-sec-h">{ct('regPeriod')}</h2>
            <div class="cps-fields cph-pair">
              <DateTimeField id="cp-reg-open" required disabled={locks?.times} label={ct('regStart')} value={form.regOpen} error={fieldError('regOpenAt')} onValueChange={(regOpen) => { patch({ regOpen }); clearField('regOpenAt'); }} />
              <DateTimeField id="cp-reg-close" required disabled={locks?.times} label={ct('regEnd')} value={form.regClose} error={fieldError('regCloseAt')} onValueChange={(regClose) => { patch({ regClose }); clearField('regCloseAt'); }} />
            </div>
            <h2 class="cp3-sec-h">{ct('matchPeriod')}</h2>
            <div class="cps-fields cph-pair">
              <MatchTimeField id="cp-first" disabled={locks?.times} label={ct('firstMatch')} value={form.firstMatch} error={fieldError('firstMatchAt')} onValueChange={(firstMatch) => { patch({ firstMatch }); clearField('firstMatchAt'); }} />
              <MatchTimeField id="cp-last" disabled={locks?.times} label={ct('lastMatch')} value={form.lastMatch} error={fieldError('lastMatchAt')} onValueChange={(lastMatch) => { patch({ lastMatch }); clearField('lastMatchAt'); }} />
            </div>
            {/* 編輯：首場已過且不是管理員，四個時間停用（後端 COMPETITION_STARTED） */}
            {locks?.times ? <p class="cps-cap cph-hint" data-edit-lock="times">{ct('editTimesLocked')}</p> : null}
          </CpCard>
          <CpCard class="cph-tight">
            <h2 class="cp3-sec-h">{ct('venue')}</h2>
            <div class="cps-fields">
              {/* 場地照建立活動的地點欄（EventFormFields 的 event-location-control）：文字欄下一列「座標狀態＋選點鈕」，選點同一個 EventLocationPicker */}
              {form.venues.map((venue, index) => {
                // 已排賽程：進頁時就有的場地全部停用（含刪除與選點），只有新增的那幾列可改可刪
                const venueOff = locks?.venues === true && index < (edit?.competition.venues.length ?? 0);
                return (
                <div class="cps-fields cph-vrow" key={index}>
                  <div class="cps-fields cph-pair">
                    <div class="cps-head-row cph-venue">
                      <Input
                        id={`cpf-v${index}-name`}
                        label={ct('venueName')}
                        required
                        disabled={venueOff}
                        value={venue.name}
                        maxLength={40}
                        error={fieldError(`venues.${index}.name`)}
                        onValueChange={(name) => { patchVenue(index, { name }); clearField(`venues.${index}.name`); }}
                      />
                      {form.venues.length > 1 ? (
                        <button type="button" class="cps-iconbtn cps-iconbtn--flat cph-trash" aria-label={ct('removeVenue')} disabled={venueOff} style={venueOff ? 'opacity:.5' : undefined} onClick={() => removeRow({ venues: form.venues.filter((_, i) => i !== index) })}>
                          <TrashIcon />
                        </button>
                      ) : null}
                    </div>
                    <Input
                      id={`cpf-v${index}-address`}
                      label={ct('venueAddress')}
                      disabled={venueOff}
                      value={venue.address}
                      maxLength={100}
                      error={fieldError(`venues.${index}.address`)}
                      onValueChange={(address) => {
                        patchVenue(index, { address, mapPlaceId: '', mapProvider: address === venue.address ? venue.mapProvider : 'manual' });
                        clearField(`venues.${index}.address`);
                      }}
                    />
                  </div>
                  {/* 狀態與鈕的字照建立活動 locationControlState（已設定／尚未設定地圖座標、設定／重新設定地圖座標） */}
                  <div class="cph-start cph-map">
                    <span class={`cps-sub cps-nowrap${hasPoint(venue) ? ' cph-on' : ''}`}>{ct(hasPoint(venue) ? 'mapSet' : 'mapUnset')}</span>
                    <Button variant="secondary" size="sm" leading={<PinIcon />} disabled={venueOff} onClick={() => setMapIndex(index)}>{ct(hasPoint(venue) ? 'mapRepick' : 'mapPick')}</Button>
                  </div>
                </div>
                );
              })}
              {form.venues.length < 10 ? (
                <div class="cph-start">
                  <Button variant="secondary" size="sm" leading={<PlusIcon />} onClick={() => patch({ venues: [...form.venues, emptyVenue()] })}>{ct('addVenue')}</Button>
                </div>
              ) : null}
              {locks?.venues ? <p class="cps-cap" data-edit-lock="venues">{ct('editVenuesLocked')}</p> : null}
            </div>
          </CpCard>
          {/* 選填：收合列，有內容或有錯誤時展開（foldOfField、initialFolds） */}
          <Fold id="cpf-fold-info" label={ct('foldCoverContact')} open={folds.has('info')} onToggle={() => toggleFold('info')}>
            <div class="cps-fields">
              <CoverField
                ct={ct}
                value={form.cover}
                upload={env.coverUpload}
                error={fieldError('cover')}
                onDirty={() => clearField('cover')}
                onBusyChange={setCoverBusy}
                onChange={(cover) => patch({ cover })}
              />
              <Input
                id="cpf-contact"
                label={ct('contactField')}
                hint={ct('publicHint')}
                value={form.contactNote}
                maxLength={60}
                error={fieldError('contactNote')}
                onValueChange={(value) => {
                  patch({ contactNote: clipCodePoints(value.replace(/[\r\n]/g, ''), 60) });
                  clearField('contactNote');
                }}
              />
              {form.hostType === 'personal' ? <p class="cps-cap cph-hint">{ct('contactEmptyHint')}</p> : null}
            </div>
          </Fold>
          {/* 協辦方／指導單位／贊助商（站長 12-08 選 B 版）：三組合成一張收合列 */}
          <Fold id="cpf-fold-orgs" label={ct('orgsTitle')} open={folds.has('orgs')} onToggle={() => toggleFold('orgs')}>
            <OrgsField
              ct={ct}
              value={form.orgs}
              onChange={(orgs) => {
                patch({ orgs });
                setError((current) => (current?.field?.startsWith('orgs') ? null : current));
              }}
            />
          </Fold>
          {/* 編輯賽事也能管理協辦人（站長 12-03 下午第 3 項）：委託／移除是立即生效，不跟「儲存」一起送。
              這張自帶卡片、標題與人數（1/5），進頁就讀名單，所以不收進收合列（收進去會變成卡中卡） */}
          {edit ? <EditCoHosts env={env} ct={ct} cid={edit.cid} competition={edit.competition} staffRoles={edit.staffRoles ?? []} cache={coHostStaff} /> : null}
          {/* 建立表單的協辦人欄（站長 12-03 下午第 1 項，第 2 輪站長定案放第 1 步）：選填的最後一列；
              換步驟時名單由本頁保存，建立成功後立刻委託 */}
          {edit || !env.actor.uid ? null : (
            <Fold id="cpf-fold-cohost" label={ct('cohostTitle')} open={folds.has('cohost')} onToggle={() => toggleFold('cohost')}>
              <CoHostPickField ct={ct} value={pendingCoHosts} onChange={setPendingCoHosts} excludeUids={[env.actor.uid]} onBusyChange={setCoHostBusy} />
            </Fold>
          )}
        </>
      ) : null}

      {job?.pending ? (
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <p class="cps-note" role="status">{ct('jobRunning')}</p>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => { void continueJob(); }}>{ct('jobContinue')}</Button>
        </div>
      ) : null}

      {step === 2 ? (
        <>
          {locks?.namesOnly ? <p class="cps-note" data-edit-lock="divisions">{ct('editDivLocked')}</p> : null}
          {form.divisions.map((division, index) => {
            // 編輯：名單鎖定只能改名稱；有報隊只鎖人制與報名費（定稿 4.1），年齡／真名可改走收緊預覽，
            // 組別刪除走 removeDivision（後端 ROSTERS_LOCKED、DIVISION_HAS_ENTRIES、DIVISION_RULES_LOCKED）。
            const taken = edit ? divisionTaken(edit, division.dvId) : null;
            const namesOnly = locks?.namesOnly === true;
            const started = locks?.started === true;
            const removing = edit ? isDivisionRemoving(edit, division.dvId) : false;
            const rulesOff = namesOnly || started || removing;
            const formatFeeOff = rulesOff || taken != null;
            // 籤位模型 S2（設計書 sched-slot §3.5）：這組已排賽程時不能改隊數、上場人數，也不能刪（後端 DIVISION_SCHEDULED），要先清空這組賽程。
            const scheduled = edit ? divisionScheduled(edit, division.dvId) : false;
            const canTrash = form.divisions.length > 1 && (!edit || !division.dvId || canDeleteDivision(edit, representativeClubs(env.actor).map((club) => club.id)));
            const trashDisabled = namesOnly || started || scheduled || removing;
            return (
            <CpCard key={index} class={removing ? 'cps-card--removing' : undefined}>
              <div class="cps-head-row" style="margin-bottom:12px">
                <h2 class="cp3-sec-h">{ct('divisionN', { n: index + 1 })}</h2>
                {removing ? <StatusTag kind="neutral" label={ct('divRemoving')} /> : null}
                {canTrash ? (
                  <button
                    type="button"
                    class="cps-iconbtn cps-iconbtn--flat cph-trash"
                    aria-label={ct('removeDivision')}
                    disabled={trashDisabled}
                    style={trashDisabled ? 'opacity:.5' : undefined}
                    onClick={() => {
                      if (!edit || taken == null) {
                        // 建立模式，或該組沒報隊：走表單刪除（存檔時送出、後端限主辦／管理員）。
                        removeRow({ divisions: form.divisions.filter((_, i) => i !== index) });
                        dropDivisionFold(index);
                        return;
                      }
                      // 有報隊：表單有未存變更時先存檔，避免開了確認框又被存檔改動。
                      if (JSON.stringify(form) !== JSON.stringify(startForm.current)) {
                        toast.show({ message: ct('divSaveFirst') });
                        return;
                      }
                      setAck({ kind: 'remove', dvId: division.dvId!, name: division.name, teams: taken.entryCount });
                      setAckError(null);
                    }}
                  >
                    <TrashIcon />
                  </button>
                ) : null}
              </div>
              <div class="cps-fields">
                <Input
                  id={`cpf-d${index}-name`}
                  label={ct('divisionName')}
                  required
                  value={division.name}
                  maxLength={30}
                  error={fieldError(`divisions.${index}.name`)}
                  onValueChange={(name) => { patchDivision(index, { name }); clearField(`divisions.${index}.name`); }}
                />
                {taken && !namesOnly && !started ? <p class="cps-cap" data-edit-lock="rules">{ct('reason.DIVISION_RULES_LOCKED')}</p> : null}
                <div>
                  <span class="cps-label">{ct('playersOnField')}</span>
                  <div class="cps-chips cph-five">
                    {FORMATS.map((count) => (
                      <Chip
                        key={count}
                        label={ct('formatN', { n: count })}
                        size="sm"
                        disabled={formatFeeOff || scheduled}
                        selected={division.playersOnField === count}
                        onSelect={() => {
                          const playersOnField = count;
                          const rosterMax = Math.max(division.rosterMax, playersOnField);
                          const rosterMin = Math.min(division.rosterMin, rosterMax);
                          patchDivision(index, { playersOnField, rosterMax, rosterMin });
                        }}
                      />
                    ))}
                  </div>
                </div>
                {/* 連續的加減器與開關：細線等高列（列高 48），左標籤、右控制 */}
                <div class="d2-lines d2-lines--48 cph-ctl">
                <Stepper id={`cpf-d${index}-maxTeams`} label={ct('maxTeams')} value={division.maxTeams} min={Math.max(2, taken?.approvedCount ?? 0)} max={64} disabled={rulesOff} onValueChange={(maxTeams) => { patchDivision(index, { maxTeams }); clearDivisionNumbers(index); }} />
                {/* 籤位模型 S3：已排賽程的組可以直接改隊數；改了才提示，送出前再確認（會清空這組賽程） */}
                {scheduled && !namesOnly && edit!.divisions.find((row) => row.dvId === division.dvId)?.maxTeams !== division.maxTeams ? (
                  <p class="cps-cap cph-resize" data-edit-lock="schedule">{ct('resizeHint')}</p>
                ) : null}
                <Stepper id={`cpf-d${index}-rosterMin`} label={ct('rosterMin')} value={division.rosterMin} min={1} max={division.rosterMax} disabled={rulesOff} onValueChange={(rosterMin) => { patchDivision(index, { rosterMin }); clearDivisionNumbers(index); }} />
                <Stepper
                  id={`cpf-d${index}-rosterMax`}
                  label={ct('rosterMax')}
                  value={division.rosterMax}
                  min={division.playersOnField}
                  max={40}
                  disabled={rulesOff}
                  onValueChange={(rosterMax) => {
                    patchDivision(index, { rosterMax, rosterMin: Math.min(division.rosterMin, rosterMax) });
                    clearDivisionNumbers(index);
                  }}
                />
                {/* 年齡限制、球員必填真名、允許重複背號收在「進階」（主辦設置頁重設計第 3 批）：進頁時有任何一個開著就展開、年齡欄有錯誤時自動展開；收起來只加 hidden */}
                <button
                  type="button"
                  class={`cp3-fold${folds.has(`adv-${index}`) ? ' cp3-fold--open' : ''}`}
                  aria-expanded={folds.has(`adv-${index}`)}
                  aria-controls={`cpf-d${index}-adv`}
                  onClick={() => toggleFold(`adv-${index}`)}
                >
                  <span>{ct('divAdvanced')}</span>
                  <ChevronIcon />
                </button>
                <div id={`cpf-d${index}-adv`} hidden={!folds.has(`adv-${index}`)} style="padding:0;border-top:0">
                  <div class="d2-lines d2-lines--48 cph-ctl">
                    <Switch
                      class="cph-switch"
                      label={ct('limitAge')}
                      disabled={rulesOff}
                      checked={division.limitAge}
                      onCheckedChange={(limitAge) => {
                        if (limitAge) {
                          patchDivision(index, { limitAge: true, requireRealName: true, ageMode: division.ageMode ?? 'max' });
                        } else {
                          patchDivision(index, { limitAge: false });
                        }
                      }}
                    />
                    {division.limitAge ? (
                      <>
                        <div class="cps-chips cph-five">
                          {(['max', 'min', 'range'] as const).map((mode) => (
                            <Chip
                              key={mode}
                              label={ct(mode === 'max' ? 'ageModeMax' : mode === 'min' ? 'ageModeMin' : 'ageModeRange')}
                              size="sm"
                              disabled={rulesOff}
                              selected={(division.ageMode ?? 'range') === mode}
                              onSelect={() => {
                                patchDivision(index, { ageMode: mode });
                                clearDivisionNumbers(index);
                              }}
                            />
                          ))}
                        </div>
                        {(division.ageMode ?? 'range') !== 'max' ? (
                          <Stepper id={`cpf-d${index}-minAge`} label={ct('minAge')} value={division.minAge} min={3} max={99} disabled={rulesOff} onValueChange={(minAge) => { patchDivision(index, { minAge }); clearDivisionNumbers(index); }} />
                        ) : null}
                        {(division.ageMode ?? 'range') !== 'min' ? (
                          <Stepper id={`cpf-d${index}-maxAge`} label={ct('maxAge')} value={division.maxAge} min={3} max={99} disabled={rulesOff} onValueChange={(maxAge) => { patchDivision(index, { maxAge }); clearDivisionNumbers(index); }} />
                        ) : null}
                      </>
                    ) : null}
                    <Switch
                      class="cph-switch"
                      label={ct('requireRealName')}
                      disabled={rulesOff}
                      checked={division.requireRealName}
                      onCheckedChange={(requireRealName) => patchDivision(index, { requireRealName })}
                    />
                    <Switch
                      class="cph-switch"
                      label={ct('allowDupJersey')}
                      disabled={rulesOff}
                      checked={division.allowDupJersey}
                      onCheckedChange={(allowDupJersey) => patchDivision(index, { allowDupJersey })}
                    />
                  </div>
                </div>
                </div>
                {/* 加減器沒有自己的錯誤列：這一組的隊數、人數、年齡沒過時，錯誤句畫在控制列下面（同一套欄位錯誤樣式） */}
                {(['maxTeams', 'rosterMin', 'rosterMax', 'minAge', 'maxAge'] as const).map((kind) => {
                  const text = fieldError(`divisions.${index}.${kind}`);
                  return text ? (
                    <div class="ui-input" key={kind}>
                      <div id={`cpf-d${index}-${kind}-error`} data-field-error aria-live="polite">{text}</div>
                    </div>
                  ) : null;
                })}
                {/* 報名費只限俱樂部主辦（顧問 §3.257，站長親口）：個人主辦不顯示費用欄 */}
                {form.hostType === 'club' ? (
                  <Input
                    id={`cpf-d${index}-feePerTeam`}
                    label={ct('feePerTeam')}
                    type="number"
                    disabled={formatFeeOff}
                    error={fieldError(`divisions.${index}.feePerTeam`)}
                    value={String(division.feePerTeam)}
                    min={0}
                    max={1000000}
                    onValueChange={(raw) => {
                      const parsed = Number(raw);
                      const feePerTeam = Number.isFinite(parsed) ? Math.max(0, Math.min(1_000_000, Math.trunc(parsed))) : 0;
                      patchDivision(index, { feePerTeam });
                    }}
                  />
                ) : null}
              </div>
            </CpCard>
            );
          })}
          {form.divisions.length < 8 ? (
            <div class="cph-start">
              <Button variant="secondary" size="sm" leading={<PlusIcon />} disabled={locks?.namesOnly || locks?.started === true} onClick={() => patch({ divisions: [...form.divisions, emptyDivision()] })}>{ct('addDivision')}</Button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* 編輯分頁可以直接切到「確認」：時間沒填完（draftTimes 為 null）時兩段期間先不列 */}
      {step === 3 ? (
        <>
          <CpCard>
            {form.cover ? <img class="d2-hero__cover" src={form.cover.src ?? form.cover.url} alt="" width={1200} height={450} /> : null}
            <div class="cps-badges" style="margin-bottom:8px">
              <StatusTag kind="neutral" label={form.hostType === 'club' ? ct('hostClub') : ct('hostPersonal')} />
              {edit ? null : <StatusTag kind="neutral" label={ct('draft')} />}
            </div>
            <h2 class="cps-title cps-title--user" style="margin-bottom:12px">{form.name.trim()}</h2>
            <dl class="cps-rows">
              <CpRow k={ct('category')}>{categoryText(ct, form.category)}</CpRow>
              <CpRow k={ct('sport')}>{getSportLabelByKey(sportShown)}</CpRow>
              <CpRow k={ct('host')}>{hostName}</CpRow>
              {draftTimes ? (
                <>
                  <CpRow k={ct('regPeriod')}>
                    <span class="cps-line">{formatTaipeiDateTime(draftTimes.regOpenAt)}</span>
                    <span class="cps-line">{ct('until')} {formatTaipeiDateTime(draftTimes.regCloseAt)}</span>
                  </CpRow>
                  <CpRow k={ct('matchPeriod')}>
                    <span class="cps-line">{formatTaipeiDateTime(draftTimes.firstMatchAt)}</span>
                    <span class="cps-line">{ct('until')} {formatTaipeiDateTime(draftTimes.lastMatchAt)}</span>
                  </CpRow>
                </>
              ) : null}
              <CpRow k={ct('venue')}>
                {form.venues.map((venue) => <span class="cps-line" key={venue.name}>{venue.name}</span>)}
              </CpRow>
            </dl>
          </CpCard>
          <CpCard>
            <h2 class="cp3-sec-h">{ct('stepDivisions')}</h2>
            <ul class="cps-list">
              {form.divisions.map((division) => (
                <li class="cps-li" key={division.name}>
                  <div class="cps-li__main">
                    <span class="cps-li__name">{division.name}</span>
                    <div class="cps-li__meta">
                      <span class="cps-cap cps-nowrap">
                        {ct('divisionLine', {
                          format: ct('formatN', { n: division.playersOnField }),
                          teams: division.maxTeams,
                          min: division.rosterMin,
                          max: division.rosterMax,
                        })}
                        {division.limitAge ? `　${
                          (division.ageMode ?? 'range') === 'max'
                            ? ct('ageLimitMax', { max: division.maxAge })
                            : (division.ageMode ?? 'range') === 'min'
                              ? ct('ageLimitMin', { min: division.minAge })
                              : ct('ageLimit', { min: division.minAge, max: division.maxAge })
                        }` : ''}
                      </span>
                    </div>
                    {form.hostType === 'club' ? <FeeLine amount={division.feePerTeam} /> : null}
                  </div>
                </li>
              ))}
            </ul>
          </CpCard>
          {edit ? null : <p class="cps-note">{ct('draftNote')}</p>}
        </>
      ) : null}
    </>
  );
  // 編輯分頁（基本資料｜組別｜確認）：自由切換、不先驗證；「儲存變更」照 save() 的全表驗證，沒過跳回錯誤欄位所在的分頁。
  const editTabs = [
    { id: '1', label: ct('stepBasic') },
    { id: '2', label: ct('stepDivisions') },
    { id: '3', label: ct('stepConfirmEdit') },
  ] as const;

  return (
    <CpFrame
      flat
      title={ct(edit ? 'editTitle' : 'createTitle')}
      menu={edit ? undefined : <span class="cph-stepno">{ct('stepOf', { step })}</span>}
      onBack={edit || step === 1 ? () => { void leave(); } : goPrev}
      backDisabled={busy}
      homeCid={edit?.cid}
      onHome={edit ? () => { void leave(`/competitions/${edit.cid}`); } : undefined}
    >
      {edit ? (
        <Tabs
          label={ct('editTitle')}
          variant="segmented"
          value={String(step)}
          disabled={busy}
          onValueChange={(id) => {
            if (inFlight.current) return;
            // 封面上傳中不離開基本資料（同「下一步」的擋法）：離開會卸載封面欄，上傳結果寫不回來
            if (step === 1 && coverBusy && id !== '1') {
              showProblem({ field: 'cover', reason: 'COVER_BUSY' });
              return;
            }
            if (id === '1' || id === '2' || id === '3') {
              setError(null);
              setStep(Number(id) as 1 | 2 | 3);
            }
          }}
          items={editTabs.map((tab) => ({ id: tab.id, label: tab.label, panel: tab.id === String(step) ? body : null }))}
        />
      ) : (
        <>
          {/* 兩層頁首的第二層：這一步的名稱當大標，下面三段進度條 */}
          <div>
            <div class="cps-stepname"><b>{stepName}</b></div>
            <div class="cps-steps" aria-hidden="true">
              {[1, 2, 3].map((n) => <i key={n} class={n <= step ? 'on' : ''} />)}
            </div>
          </div>
          {body}
        </>
      )}

      {/* 沒有對應欄位的錯誤（後端沒帶欄位、或欄位使用者改不到）：整頁一句，至少說出後端給的原因 */}
      {pageError?.field === 'hostDisplay' ? (
        <p class="cps-note cps-warn" role="alert">
          <span class="cps-nowrap">{ct('fe.hostDisplay')}</span>
          {' '}
          <a
            class="cps-link"
            href="/profile"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              route('/profile');
            }}
          >
            {ct('goBirthday')}
          </a>
        </p>
      ) : pageError ? <p class="cps-note cps-warn" role="alert">{problemText(ct, pageError)}</p> : null}

      {edit ? (
        // 編輯：三個分頁共用一列固定在底部的「取消編輯｜儲存變更」，每頁只有這一顆主要鈕（行內樣式，不佔賽事 CSS 預算）
        <div style={EDIT_BAR}>
          <div class="cph-split">
            <Button variant="secondary" class="cph-narrow" disabled={busy} onClick={() => { void leave(); }}>{ct('cancelEdit')}</Button>
            <Button variant="primary" loading={busy} onClick={() => { void save(); }}>{ct('saveChanges')}</Button>
          </div>
          {waitHint}
        </div>
      ) : (
        <>
          <div class="cph-split">
            {/* 第 1 步「取消｜下一步」；第 2、3 步「上一步｜主鈕」，取消改成下面一行小字（站長 11-21） */}
            {step === 1
              ? <Button variant="secondary" class="cph-narrow" onClick={() => { void leave(); }}>{ct('cancel')}</Button>
              : <Button variant="secondary" class="cph-narrow" disabled={busy} onClick={goPrev}>{ct('prev')}</Button>}
            {step < 3
              ? <Button variant="primary" loading={step === 1 && coHostBusy} onClick={goNext}>{ct('next')}</Button>
              : <Button variant="primary" loading={busy} onClick={() => { void create(); }}>{ct('createAction')}</Button>}
          </div>
          {waitHint}
          {step > 1 ? (
            <div class="cph-start">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void leave(); }}>{ct('cancelCreate')}</Button>
            </div>
          ) : null}
        </>
      )}

      {ack?.kind === 'remove' ? (
        <AckSheet
          ct={ct}
          title={ct('divRemoveTitle', { name: ack.name })}
          lines={[
            ack.teams > 0 ? ct('divRemoveL1', { n: ack.teams }) : ct('divRemoveL1Zero'),
            ct('divRemoveL2'),
            ct('divRemoveL3'),
            ct('divRemoveL4'),
          ]}
          ackLabel={ct('ackKnown')}
          okText={ct('divRemoveOk')}
          danger
          busy={ackBusy}
          error={ackError}
          onOk={() => { void confirmRemove(); }}
          onClose={() => {
            if (ackBusy) return;
            setAck(null);
            setAckError(null);
          }}
        />
      ) : ack?.kind === 'tighten' ? (
        <AckSheet
          ct={ct}
          title={ct('tightenTitle', { teams: ack.affected.length })}
          body={ct('tightenBody')}
          rows={ack.affected.map((a) => {
            const divName = form.divisions.find((d) => d.dvId === a.dvId)?.name
              ?? edit?.divisions.find((d) => d.dvId === a.dvId)?.name
              ?? '';
            return ct('tightenRow', { division: divName, team: a.name, n: a.players });
          })}
          okText={ct('tightenOk')}
          busy={ackBusy}
          error={ackError}
          onOk={() => { void confirmTighten(); }}
          onClose={() => {
            if (ackBusy) return;
            setAck(null);
            setAckError(null);
          }}
        />
      ) : null}

      {mapIndex != null ? (
        <MapPicker
          venue={form.venues[mapIndex] ?? emptyVenue()}
          onClose={() => setMapIndex(null)}
          onConfirm={(selection) => {
            const picked = form.venues[mapIndex]?.address || selection.mapAddress;
            patchVenue(mapIndex, {
              lat: selection.lat,
              lng: selection.lng,
              mapPlaceId: selection.mapPlaceId,
              mapProvider: selection.mapProvider,
              address: clipCodePoints(picked, 100),
            });
            setMapIndex(null);
          }}
        />
      ) : null}
    </CpFrame>
  );
}

type CreateAccess = 'pending' | 'login' | 'denied' | 'error' | 'ok';

/**
 * 建賽頁與站內清單同一個開賽閘門（canSeeInAppSection）：內部期只給管理員與測試者，對外公開後給所有已登入會員。
 * 伺服器同樣會擋，這裡只決定表單出不出現。登入、角色或閘門還沒定案時一律轉圈，不先閃表單、也不先說不能用。
 * cpConfig/launch 每次進頁最多讀 1 次（另有 repo 的分頁快取）；管理員角色已確定時不讀。
 */
function useCreateAccess(actor: CpActor, repo: CompetitionsRepo): CreateAccess {
  const adminKnown = !actor.rolePending && isCpAdmin(actor.role);
  const [gate, setGate] = useState<{ uid: string; result: 'ok' | 'denied' | 'error' } | null>(null);
  const launchOnce = useRef<Promise<LaunchDoc | null> | null>(null);

  useEffect(() => {
    if (actor.authPending || !actor.uid || adminKnown) return;
    const uid = actor.uid;
    let alive = true;
    void (async () => {
      launchOnce.current ??= repo.getLaunch();
      const launch = await launchOnce.current;
      const isPublic = launch ? launch.isPublic : null;
      if (isPublic !== true && actor.rolePending) return; // 角色到了 effect 會重跑，launch 不再讀
      const isTester = isPublic === false ? await repo.getLaunchTester(uid) : false;
      if (!alive) return;
      setGate({ uid, result: canSeeInAppSection({ isPublic, isTester, isAdmin: false }) ? 'ok' : 'denied' });
    })().catch(() => {
      launchOnce.current = null;
      if (alive) setGate({ uid, result: 'error' });
    });
    return () => {
      alive = false;
    };
  }, [actor.authPending, actor.uid, actor.rolePending, adminKnown, repo]);

  if (actor.authPending) return 'pending';
  if (!actor.uid) return 'login';
  if (adminKnown) return 'ok';
  if (!gate || gate.uid !== actor.uid) return 'pending';
  return gate.result;
}

function CreateGate({
  actor,
  repo,
  children,
}: {
  actor: CpActor;
  repo: CompetitionsRepo;
  children: () => JSX.Element;
}): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const access = useCreateAccess(actor, repo);
  const [loginBusy, setLoginBusy] = useState(false);
  // 主辦賽事開關關閉（顧問 §3.612）：角色定案後才判定，不顯示精靈。只在建立模式（編輯走 EditGate，不經這裡）。
  const hostOff = access === 'ok' && actor.canHost === false && !actor.rolePending;
  if (access === 'ok' && !hostOff) return children();
  if (access === 'pending') return <div class="cps-root" data-cp-create="pending"><PageSpinner /></div>;
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;

  function login(): void {
    if (loginBusy) return;
    setLoginBusy(true);
    // 沿用站內登入：signIn 的回跳網址是目前這頁，登入後回到建賽頁。轉去 LINE 不算失敗。
    void import('@/data/auth')
      .then((auth) => auth.signIn())
      .catch(() => undefined)
      .finally(() => setLoginBusy(false));
  }

  const back = <Button variant={access === 'login' ? 'secondary' : 'primary'} onClick={() => route('/tournaments', true)}>{ct('backToTournaments')}</Button>;
  // 「一句話＋回去的鈕」：未登入與讀取失敗用圓圈 i、沒開放用鎖頭；未登入那一句不是錯誤，不帶 role="alert"。
  return (
    <CpFrame title={ct('createTitle')}>
      <CpGate
        icon={access === 'denied' || hostOff ? <LockIcon /> : <InfoIcon />}
        text={hostOff ? ct('hostDisabled')
          : access === 'login' ? ct('createLoginHint') : access === 'error' ? ct('loadFailed') : ct('createNotOpen')}
        load={hostOff ? 'host-disabled' : access}
        alert={access !== 'login'}
      >
        {back}
        {access === 'login'
          ? <Button variant="primary" loading={loginBusy} onClick={login}>{ct('createLogin')}</Button>
          : null}
      </CpGate>
    </CpFrame>
  );
}

/** 不能編輯：有合格的 cid 才給「回賽事頁」，否則回賽事列表（不拿網址上的值組路徑）。 */
function EditDenied({ cid }: { cid?: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  return (
    <CpFrame title={ct('editTitle')}>
      <CpGate icon={<LockIcon />} text={ct('editNotAllowed')} load="edit-denied">
        {cid
          ? <Button variant="primary" onClick={() => route(`/competitions/${cid}`, true)}>{ct('backToCompetition')}</Button>
          : <Button variant="primary" onClick={() => route('/tournaments', true)}>{ct('backToTournaments')}</Button>}
      </CpGate>
    </CpFrame>
  );
}

type EditLoad =
  | { phase: 'loading' | 'missing' | 'hidden' | 'error' }
  | { phase: 'ready'; competition: CompetitionDoc; divisions: DivisionDoc[]; staff: StaffDoc | null };

/**
 * 編輯賽事進頁：讀這場賽事的根文件、組別與我的 staff（報隊管理同一批，不讀報隊），依後端 updateCompetition 決定能不能編輯。
 * 未登入不讀；角色或代表俱樂部還沒定案、而且目前看起來不是主辦時先轉圈，不先說不能編輯。
 * 已結束／已取消、下架（非管理員）、刪到一半：顯示不能編輯的狀態頁（直接開網址也一樣）。
 */
function EditGate({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const preset = env.bundle?.competition;
  const [load, setLoad] = useState<EditLoad>(() => (preset
    ? { phase: 'ready', competition: preset, divisions: env.bundle?.divisions ?? [], staff: env.bundle?.staff ?? null }
    : { phase: 'loading' }));
  const [retry, setRetry] = useState(0);
  const uid = env.actor.uid;

  useEffect(() => {
    if (preset || env.actor.authPending || !uid) return;
    let alive = true;
    setLoad({ phase: 'loading' });
    void (async () => {
      try {
        const [competition, divisions, staff] = await Promise.all([
          env.repo.getCompetition(cid),
          env.repo.listDivisions(cid),
          env.repo.getStaff(cid, uid),
        ]);
        if (alive) setLoad(competition ? { phase: 'ready', competition, divisions, staff } : { phase: 'missing' });
      } catch (err) {
        if (alive) setLoad({ phase: loadFailOf(err) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [cid, uid, env.actor.authPending, env.repo, preset, retry]);

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const spinner = <div class="cps-root" data-cp-edit="pending"><PageSpinner /></div>;
  if (env.actor.authPending || (uid && load.phase === 'loading')) return spinner;
  if (load.phase === 'hidden' || load.phase === 'error') {
    return <CpLoadFailed title={ct('editTitle')} fail={load.phase} onRetry={() => setRetry((n) => n + 1)} />;
  }
  const isAdmin = isCpAdmin(env.actor.role);
  const ready = load.phase === 'ready' ? load : null;
  const canHost = ready ? canHostOrCo({
    staffRoles: ready.staff?.roles ?? [],
    hostType: ready.competition.hostType,
    hostTeamId: ready.competition.hostTeamId,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin,
  }) : false;
  // 目前不像主辦，但角色（管理員）或代表俱樂部還在讀：等定案再判斷。
  if (ready && !canHost && (env.actor.rolePending || (ready.competition.hostType === 'club' && env.actor.repClubsPending))) return spinner;
  if (!ready || !canEditCompetition(ready.competition, { canHost, isAdmin })) return <EditDenied cid={cid} />;
  return <WizardView env={env} onSwitched={() => setRetry((n) => n + 1)} edit={{ cid, competition: ready.competition, divisions: ready.divisions, isAdmin, staffRoles: ready.staff?.roles ?? [] }} />;
}

export default function NewCompetitionPage(): JSX.Element {
  const injected = useInjectedEnv();
  // 編輯賽事走同一頁：/competitions/new?edit=<cid>（不另加路由，首頁入口的路由表不變大）。
  const editCid = useLocation().query.edit ?? '';
  useEffect(() => {
    if (!editCid) tally('fl_cp_create_2');
  }, [editCid]);
  if (editCid) {
    if (!isCompetitionId(editCid)) return <EditDenied />;
    if (injected) return <EditGate env={injected} cid={editCid} />;
    return (
      <LiveBoundary>
        {(actor, repo) => <EditGate env={{ actor, repo, actions: liveCpActions }} cid={editCid} />}
      </LiveBoundary>
    );
  }
  if (injected) {
    return <CreateGate actor={injected.actor} repo={injected.repo}>{() => <WizardView env={injected} />}</CreateGate>;
  }
  // 外層只過閘門、不查代表俱樂部；通過才掛內層去讀，沒資格的人一筆 teams 都不讀。
  return (
    <LiveBoundary loadClubs={false}>
      {(gateActor, gateRepo) => (
        <CreateGate actor={gateActor} repo={gateRepo}>
          {() => (
            <LiveBoundary>
              {(actor, repo) => <WizardView env={{ actor, repo, actions: liveCpActions }} />}
            </LiveBoundary>
          )}
        </CreateGate>
      )}
    </LiveBoundary>
  );
}
