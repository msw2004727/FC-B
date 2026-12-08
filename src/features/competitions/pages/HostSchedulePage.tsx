// 主辦排賽程。預覽帶 dryRun，產生賽程帶回預覽的 seed，結果與預覽相同。
// 排賽程 1a（站長 11-30）：產生前一定要先預覽目前這組設定；預覽在彈窗，名單未鎖定也能預覽。
// 籤位模型 S2（設計書 sched-slot §2.1）：產生賽程不再鎖定名單，取代排賽程 1L 的「鎖定說明彈窗＋lockRosters」。
// 未鎖定時場次先排籤位，鎖定（報隊管理）時才抽籤補上隊伍；籤位數＝報隊上限，只支援 2～16。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation, useRoute } from 'preact-iso';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/Checkbox';
import { Modal } from '@/ui/Modal';
import { PageSpinner } from '@/ui/PageSpinner';
import { toast } from '@/ui/Toast';
import { canEditCompetition, canHostOrCo, hostEditsOpen, isCpAdmin } from '../access';
import { representativeClubs } from '../rep-clubs';
import { liveCpActions } from '../actions';
import type { CpGenerateScheduleInput, CpPreviewRow } from '../data/cp-callables';
import {
  allVenueIdx,
  dayClock,
  initialDays,
  parseScheduleForm,
  previewFromResult,
  type DayDraft,
  type SegDraft,
  type ParsedSchedule,
} from '../data/host-write';
import { CP_READ_LIMIT } from '../data/types';
import type { CompetitionDoc, DivisionDoc, SchedBreak, StaffDoc, SummaryEntry } from '../data/types';
import { taipeiParts } from '../format';
import { withBreaks } from '../data/schedule-present';
import { matchDayOf } from '../data/match-day';
import { scheduleLabels } from '../ui/schedule-board';
import type { CpBundle, CpInjectedEnv } from '../env';
import { useInjectedEnv } from '../env';
import { ctOrKey, useCompetitionsT } from '../i18n';
import { LiveBoundary } from '../live';
import { CpError, CpGate, CpLoadFailed, errorOf, loadFailOf, reasonText } from '../ui/feedback';
import { DateField } from '../ui/fields';
import { AlertIcon, CpCard, CpFrame, CpI18nPending, CpRow, LockIcon, NextIcon, PlusIcon, TrashIcon } from '../ui/shell';
import { dangerConfirm } from '../ui/danger-confirm';
import { rememberCompName } from '../data/comp-name-hint';
import { SLOT_MAX, withDivisionName } from '../data/slot-lock';
import { MoreMenu } from '../ui/more-menu';
import { ClockIcon } from '../ui/host-icons';

interface HeldPreview {
  value: ParsedSchedule;
  seed: number;
  breaks: SchedBreak[];
}

/** 每天最多幾段休息／活動時段；名稱上限（與後端 breaksOf 一致）。 */
const SEG_MAX = 4;
/** 全部比賽日合計的時段上限（後端 BREAKS_MAX）。 */
const SEGS_TOTAL_MAX = 20;
const SEG_NAME_MAX = 10;

/** t＝籤位數（報隊上限），a＝目前核准數（舊後端沒有就是 null）。perDay／rows 舊後端沒有。 */
type PreviewCard =
  | { kind: 'ok'; m: number; d: number; p: number; t: number; a: number | null; days: string[];
    perDay: Array<{ date: string; n: number; am?: number; pm?: number }> | null; rows: CpPreviewRow[] | null; breaks: SchedBreak[] }
  | { kind: 'bad'; n: number };

/**
 * 時刻欄（主辦設置頁重設計第 1 批，取代休息時段「時」＋「分」兩個下拉與比賽日的文字欄）：單一原生下拉、24 小時制。
 * 比賽日開始／結束每 DAY_STEP 分（05:00～23:45，結束另有 23:59）；休息時段每 SEG_STEP 分、只列當天開始～結束之間。
 * LINE 實機捲動太久時只改這兩個常數（30／10），元件與 CSS 不必改。上次存的值不在刻度上就一起列出，不改掉原值。
 */
const DAY_STEP = 15;
const SEG_STEP = 5;
/** 表單欄最大寬度（行內樣式，不佔 CSS 預算）：1280 寬不拉滿。 */
const FORM_W = 'max-width:480px';

function clockText(t: number): string {
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

function clockList(from: number, to: number, step: number): string[] {
  const out: string[] = [];
  for (let t = from; t <= to; t += step) out.push(clockText(t));
  return out;
}

const DAY_STEPS = clockList(5 * 60, 23 * 60 + 45, DAY_STEP);
const DAY_END_STEPS = [...DAY_STEPS, '23:59'];
const LAST_SEG = 23 * 60 + 55;

function toMin(hm: string): number {
  const [h = 0, m = 0] = hm.split(':').map(Number);
  return h * 60 + m;
}

/** 休息時段可選的時刻：當天開始～結束之間，每 SEG_STEP 分。 */
function segSteps(start: string, end: string): string[] {
  const a = /^\d\d:\d\d$/.test(start) ? toMin(start) : 5 * 60;
  const b = /^\d\d:\d\d$/.test(end) ? Math.min(toMin(end), LAST_SEG) : LAST_SEG;
  return clockList(Math.ceil(a / SEG_STEP) * SEG_STEP, Math.max(a, b), SEG_STEP);
}

function withCurrent(list: readonly string[], current: string): string[] {
  return !current || list.includes(current) ? [...list] : [...list, current].sort();
}

/** 同一種窄下拉（.cph-tm，寬 58、不帶箭頭）：時刻與分鐘數共用；options 已含目前值。 */
function NarrowSelect({ label, options, value, disabled, onChange }: {
  label: string;
  options: readonly string[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}): JSX.Element {
  return (
    <span class="ui-select cph-tm">
      <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.currentTarget.value)}>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </span>
  );
}

/**
 * 分鐘數：選項只寫數字（單位在既有標籤「每場分鐘數」「場間緩衝（分鐘）」裡）。from～fine 每 1 分，之後每 5 分到 to
 * （顧問 §3.1458：改前是數字欄，不能丟掉原本填得到的值）。每場 1～30／35～180、緩衝 0～15／20～60；
 * 不在刻度上的已存值（例如 37、200）照樣列出並保留。
 */
function numSteps(from: number, fine: number, to: number, current: string): string[] {
  const steps: string[] = [];
  for (let n = from; n <= to; n += n < fine ? 1 : 5) steps.push(String(n));
  return !current || steps.includes(current) ? steps : [...steps, current].sort((a, b) => Number(a) - Number(b));
}

/**
 * 下一段休息時段：第一段 12:00–13:00；之後接在當天最後一段結束後、長 30 分，不會一新增就重疊。
 * 當天範圍放不下 12:00–13:00（例如晚場）時，第一段從當天開始起算；結束一律夾在當天結束（最晚 23:55）以內。
 */
function nextSeg(segs: readonly SegDraft[], dayStart: string, dayEnd: string): { start: string; end: string } {
  const lastEnd = segs.map((seg) => seg.end).sort().pop();
  const opts = segSteps(dayStart, dayEnd);
  const first = opts[0] ?? '12:00';
  const last = opts[opts.length - 1] ?? '23:55';
  if (!lastEnd) {
    if (first <= '12:00' && '13:00' <= last) return { start: '12:00', end: '13:00' };
    return { start: first, end: clockText(Math.min(toMin(first) + 30, toMin(last))) };
  }
  return { start: lastEnd, end: clockText(Math.max(toMin(lastEnd), Math.min(toMin(lastEnd) + 30, toMin(last)))) };
}

function nextYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** 新增比賽日的日期（顧問 §3.1455 代裁）：首末日之間第一個還沒有的日期；沒有缺口才用最後一天的隔天；都沒填日期就空白。 */
function nextDayDate(days: readonly DayDraft[]): string {
  const have = new Set(days.map((day) => day.date).filter(Boolean));
  const sorted = [...have].sort();
  if (sorted.length === 0) return '';
  const lastDate = sorted[sorted.length - 1]!;
  for (let d = nextYmd(sorted[0]!); d && d <= lastDate; d = nextYmd(d)) {
    if (!have.has(d)) return d;
  }
  return nextYmd(lastDate);
}

function CloseIcon(): JSX.Element {
  return <svg class="cps-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>;
}

function hhmm(ms: number): string {
  const t = taipeiParts(ms);
  return `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;
}

/** 表單的時段 → 送後端的 breaks。名稱空白 FIELD_REQUIRED；超過字數、開始不早於結束、同日重疊、一天超過 4 段、全部超過 20 段 FIELD_RANGE。 */
export function breaksOfForm(days: readonly DayDraft[]): { ok: true; breaks: SchedBreak[] } | { ok: false; reason: 'FIELD_REQUIRED' | 'FIELD_RANGE' } {
  const breaks: SchedBreak[] = [];
  for (const day of days) {
    if ((day.segs ?? []).length > SEG_MAX) return { ok: false, reason: 'FIELD_RANGE' };
    const segs = [...(day.segs ?? [])].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
    let prevEnd = '';
    for (const seg of segs) {
      const label = seg.label.trim();
      if (!label) return { ok: false, reason: 'FIELD_REQUIRED' };
      if ([...label].length > SEG_NAME_MAX || !(seg.start < seg.end) || (prevEnd && seg.start < prevEnd)) return { ok: false, reason: 'FIELD_RANGE' };
      prevEnd = seg.end;
      breaks.push({ date: day.date.trim(), start: seg.start, end: seg.end, label });
    }
  }
  if (breaks.length > SEGS_TOTAL_MAX) return { ok: false, reason: 'FIELD_RANGE' };
  return { ok: true, breaks };
}

/** 預覽彈窗的逐場清單：依日期分段，一列一場；休息／活動時段依時間插進去。預設收起，按一下展開。 */
function PreviewRows({ ct, rows, venues, weekdays, breaks }: {
  ct: ReturnType<typeof ctOrKey>;
  rows: readonly CpPreviewRow[];
  venues: readonly { name: string }[];
  weekdays: readonly string[];
  breaks: readonly SchedBreak[];
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const side = (x: CpPreviewRow['h']) => x.n || ct('sideSlot', { n: x.sl });
  const groups: Array<{ key: string; list: CpPreviewRow[] }> = [];
  for (const row of rows) {
    const key = matchDayOf(row.at).key;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.list.push(row);
    else groups.push({ key, list: [row] });
  }
  return (
    <div class="cph-rows" data-preview-rows>
      <Button variant="secondary" size="sm" trailing={<NextIcon />} aria-expanded={open} onClick={() => setOpen(!open)}>
        {ct('schedRowsToggle', { n: rows.length })}
      </Button>
      {open ? (
        <div class="cps-stack" style="margin-top:12px">
          {groups.map((group) => (
            <section key={group.key}>
              <h4 class="cp3-sec-h">{ymdLabel(group.key, weekdays)}</h4>
              <ol class="cph-rows__l">
                {withBreaks(group.list, breaks.filter((b) => b.date === group.key), (row) => hhmm(row.at)).map((item) => ('label' in item ? (
                  <li key={`b-${item.start}-${item.end}-${item.label}`} data-seg-row style="color:var(--d2-text-2)">
                    <span>{item.start}</span>
                    <span />
                    <span>{item.label}　～{item.end}</span>
                  </li>
                ) : (
                  <li key={item.no}>
                    <span>{hhmm(item.at)}</span>
                    <span class="cph-rows__v">{venues[item.vi]?.name || ct('venue')}</span>
                    <span>{side(item.h)} vs {side(item.a)}</span>
                  </li>
                )))}
              </ol>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 籤位表一列：籤位、隊名、是否已有比賽結果（有就不能對調）。 */
interface SlotRow { sl: number; name: string; done: boolean }

/**
 * 籤位表的列（顧問 §3.1159 採 A）：籤位以組別文件的 draw.slots 為準（不靠摘要，長賽事也完整）。
 * 隊名先用本組核准報隊，沒有再用摘要；反灰只看已讀到的摘要片（摘要沒涵蓋的籤位不反灰，按下去由後端 SLOT_HAS_RESULT 擋）。
 */
function slotRowsOf(draw: readonly string[], names: ReadonlyMap<string, string>, rows: readonly SummaryEntry[]): SlotRow[] {
  const bySl = new Map<number, { name: string; done: boolean }>();
  for (const row of rows) {
    const done = row.st !== 'scheduled' && row.st !== 'postponed';
    for (const side of [row.h, row.a]) {
      if (typeof side.sl !== 'number') continue;
      const cur = bySl.get(side.sl) ?? { name: side.n, done: false };
      cur.done = cur.done || done;
      bySl.set(side.sl, cur);
    }
  }
  return draw.map((enId, i) => ({ sl: i + 1, name: names.get(enId) ?? bySl.get(i + 1)?.name ?? '', done: bySl.get(i + 1)?.done ?? false }));
}

/**
 * 籤位表（籤位模型 S3，設計書 §2.5）：已鎖定、這組已抽籤時出現。點兩列跳確認，兩隊的場次互換、時間場地不變。
 * 已有比賽結果的籤位反灰、旁邊寫原因。
 */
function SlotTable({ ct, rows, busy, onSwap }: {
  ct: ReturnType<typeof ctOrKey>;
  rows: readonly SlotRow[];
  busy: boolean;
  onSwap: (a: SlotRow, b: SlotRow) => Promise<void>;
}): JSX.Element {
  const [pick, setPick] = useState<number | null>(null);
  async function choose(row: SlotRow): Promise<void> {
    if (busy || row.done) return;
    if (pick == null) { setPick(row.sl); return; }
    if (pick === row.sl) { setPick(null); return; }
    const first = rows.find((item) => item.sl === pick);
    setPick(null);
    if (first) await onSwap(first, row);
  }
  return (
    <CpCard>
      <h3 class="cp3-sec-h">{ct('slotTableTitle')}</h3>
      <p class="cps-cap cph-slot-hint" style="margin:-4px 0 8px">{ct(pick == null ? 'slotTableHint' : 'slotTablePickSecond', { n: pick ?? 0 })}</p>
      <div class="cps-stack" style="gap:6px" data-slot-table>
        {rows.map((row) => (
            <button
              key={row.sl}
              type="button"
              class={`cph-slot${pick === row.sl ? ' is-picked' : ''}`}
              aria-pressed={pick === row.sl}
              disabled={busy || row.done}
              onClick={() => { void choose(row); }}
            >
              <span class="cps-sub cph-slot__n">{ct('sideSlot', { n: row.sl })}</span>
              <span class="cph-slot__t">{row.name}</span>
              {row.done ? <span class="cps-cap">{ct('slotHasResult')}</span> : null}
            </button>
        ))}
      </div>
    </CpCard>
  );
}

/** 1/9 週六（日期字串 YYYY-MM-DD 或比賽日） */
function dayLabel(year: number, month: number, day: number, weekdays: readonly string[]): string {
  return `${month}/${day} ${weekdays[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? ''}`;
}

function ymdLabel(ymd: string, weekdays: readonly string[]): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return dayLabel(y!, m!, d!, weekdays);
}

/** 1/9 週六～1/10 週日・2 天；只有一天時只寫那天。 */
function rangeText(ct: ReturnType<typeof ctOrKey>, keys: string[], weekdays: readonly string[]): string {
  const sorted = [...new Set(keys)].sort();
  if (sorted.length === 0) return '';
  const from = ymdLabel(sorted[0]!, weekdays);
  if (sorted.length === 1) return from;
  return ct('schedRange', { from, to: ymdLabel(sorted[sorted.length - 1]!, weekdays), n: sorted.length });
}

/** 後端 clearSchedule 只在這組每一場都是這兩種狀態時可清（match-host EDITABLE_SCHEDULE），其他回 RESULTS_EXIST。 */
const CLEARABLE = ['scheduled', 'postponed'];

/**
 * 摘要片一個比賽日一片（另有一片 tbd，排最後），listSummaryShards 最多讀 CP_READ_LIMIT.summary 片。
 * 讀滿上限時後面的日子可能沒讀到：讀滿就不拿摘要判斷能不能清除，照常顯示，交給後端 RESULTS_EXIST 擋。
 * 片數或天數任一達上限就算讀滿：空片會讓天數少於片數，只看天數會誤判（審查 P3 R2-1）。
 */
function summaryCut(rows: readonly SummaryEntry[], shards: number): boolean {
  const days = new Set(rows.map((row) => (row.k == null ? 'tbd' : matchDayOf(row.k).key)));
  return shards >= CP_READ_LIMIT.summary || days.size >= CP_READ_LIMIT.summary;
}

function allowedOf(env: CpInjectedEnv, competition: CompetitionDoc | null, staff: StaffDoc | null): boolean {
  return canHostOrCo({
    staffRoles: staff?.roles ?? [],
    hostType: competition?.hostType ?? 'personal',
    hostTeamId: competition?.hostTeamId ?? null,
    repClubIds: representativeClubs(env.actor).map((club) => club.id),
    isAdmin: isCpAdmin(env.actor.role),
  });
}

async function loadBundle(env: CpInjectedEnv, cid: string): Promise<CpBundle | null> {
  const uid = env.actor.uid;
  const [competition, divisions, staff] = await Promise.all([
    env.repo.getCompetition(cid),
    env.repo.listDivisions(cid),
    uid ? env.repo.getStaff(cid, uid) : Promise.resolve(null),
  ]);
  if (!competition) return null;
  return { competition, divisions, entries: [], roster: [], privates: [], staff };
}

function HostScheduleView({ env, cid }: { env: CpInjectedEnv; cid: string }): JSX.Element {
  const cpDict = useCompetitionsT();
  const ct = ctOrKey(cpDict);
  const { route } = useLocation();
  const [bundle, setBundle] = useState<CpBundle | null>(env.bundle ?? null);
  const [phase, setPhase] = useState(env.bundle ? 'ready' : 'loading');
  const competition = bundle?.competition ?? null;
  const divisions = bundle?.divisions ?? [];
  const [legs, setLegs] = useState<1 | 2>(1);
  const [minutes, setMinutes] = useState('40');
  const [buffer, setBuffer] = useState('10');
  const daySerial = useRef(0);
  const [days, setDays] = useState<DayDraft[]>(() => {
    if (!competition) return [];
    const rows = initialDays(competition.firstMatchAt, competition.lastMatchAt);
    daySerial.current = rows.length;
    return rows;
  });
  const [venueOn, setVenueOn] = useState<number[]>(() => allVenueIdx(competition?.venues.length ?? 0));
  const segSerial = useRef(0);
  const [dvId, setDvId] = useState(divisions[0]?.dvId ?? '');
  const [held, setHeld] = useState<HeldPreview | null>(null);
  const [preview, setPreview] = useState<PreviewCard | null>(null);
  const [formError, setFormError] = useState<{ reason: string; params?: Record<string, unknown> } | null>(null);
  const [busy, setBusy] = useState(false);
  // 送出中的是哪一顆（預覽／產生賽程／清除）：只讓那顆轉圈，busy 只負責停用
  const [acting, setActing] = useState<'preview' | 'generate' | 'clear' | 'swap' | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  // 預覽彈窗（臨時）：只讀不寫，關掉後表單不變。
  const [sheetOpen, setSheetOpen] = useState(false);
  // 摘要片（判斷能不能清除這組賽程、籤位表反灰）。null＝沒讀或還在讀。
  const [summary, setSummary] = useState<SummaryEntry[] | null>(null);
  // 實際讀到的摘要片文件數（含空片），用來判斷是否讀滿上限。
  const [summaryShards, setSummaryShards] = useState(0);
  // 籤位表隊名：key＝`${dvId}@${schedule.version}`。null＝還沒讀到（讀失敗也會寫入空表，改用摘要隊名）。
  const [slotNames, setSlotNames] = useState<{ key: string; names: Map<string, string> } | null>(null);
  const lock = useRef(false);
  const previewSeq = useRef(0);
  const seeded = useRef(Boolean(competition));

  // 這份資料是替哪個 uid 讀的。冷開時 uid 晚到，舊資料（staff 為空）不拿來判權限，先轉圈。
  const [loadedUid, setLoadedUid] = useState<string | null | undefined>(env.bundle ? env.actor.uid : undefined);

  useEffect(() => {
    // 登入判定中不讀：uid 到了才讀一次（冷開不先用空身分讀一輪）。
    if (env.bundle || env.actor.authPending) return undefined;
    let alive = true;
    const uid = env.actor.uid;
    void loadBundle(env, cid).then((next) => {
      if (!alive) return;
      setBundle(next);
      setLoadedUid(uid);
      setPhase(next ? 'ready' : 'missing');
    }).catch((err: unknown) => {
      if (alive) setPhase(loadFailOf(err));
    });
    return () => {
      alive = false;
    };
    // 正式頁只在 cid 或身分變時重讀。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, env.actor.authPending, env.actor.uid, env.actor.role, env.bundle]);

  const compName = competition?.name;
  useEffect(() => {
    // 頁首賽事名小字：記下來給人員、指派頁用（不為名稱多讀）。
    if (compName) rememberCompName(cid, compName);
  }, [cid, compName]);

  useEffect(() => {
    if (!competition || seeded.current) return;
    seeded.current = true;
    const rows = initialDays(competition.firstMatchAt, competition.lastMatchAt);
    daySerial.current = Math.max(daySerial.current, rows.length);
    setDays(rows);
    setVenueOn(allVenueIdx(competition.venues.length));
    setDvId(divisions[0]?.dvId ?? '');
  }, [competition, divisions]);

  // 切到某組時，帶入那組上次產生時存的時段（schedule.breaks）；只有舊午休（breakStart／breakEnd）時，每個比賽日一段「午休」。每場分鐘數也在這裡帶入。
  // 放在比賽日 seeding 之後：兩個 effect 同時跑時先 setDays(rows) 再套時段（functional update），時段不會被蓋掉；
  // 冷開時 seeding 先設 dvId，下一次 render 才帶入。
  // 每組只帶入一次（seededDv）：新格式不必等字典；舊午休要等字典給「午休」名稱。之後切語系、重讀組別都不蓋掉主辦正在改的值（Opus 交叉審 P3-3）。
  const lunchLabel = cpDict.ct ? ct('schedSegLunch') : '';
  const seededDv = useRef<string | null>(null);
  useEffect(() => {
    if (seededDv.current === dvId) return;
    const division = divisions.find((item) => item.dvId === dvId);
    const saved = division?.schedBreaks ?? [];
    const legacy = saved.length > 0 ? null : division?.schedBreak ?? null;
    if (legacy && !lunchLabel) return;
    seededDv.current = dvId;
    // 每場分鐘數（顧問 §3.1455 代裁）：這組存過 schedule.matchMinutes 就帶入；沒存就保留目前欄位的值
    const savedMin = division?.matchMinutes;
    if (typeof savedMin === 'number' && savedMin > 0) setMinutes(String(savedMin));
    const segId = () => { segSerial.current += 1; return `seg-${segSerial.current}`; };
    setDays((prev) => prev.map((day) => ({
      ...day,
      segs: saved.length > 0
        ? saved.filter((b) => b.date === day.date).map((b) => ({ id: segId(), label: b.label, start: b.start, end: b.end }))
        : legacy ? [{ id: segId(), label: lunchLabel, start: legacy.start, end: legacy.end }] : [],
    })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dvId, lunchLabel]);

  // 摘要片：通過主辦、未結束、未下架三道門，而且至少一組已排賽程，才讀一次
  // （listSummaryShards，片數上限 CP_READ_LIMIT.summary＝14，一片一讀）。沒有賽程不讀。注入環境用 env.schedule，不打網路。
  const hasSchedule = divisions.some((division) => (division.scheduledMatches ?? 0) > 0);
  const summaryGate = Boolean(competition)
    && allowedOf(env, competition, bundle?.staff ?? null)
    && hostEditsOpen(competition!, isCpAdmin(env.actor.role), env.now ?? Date.now())
    && !(competition!.hidden && !isCpAdmin(env.actor.role));
  useEffect(() => {
    if (!summaryGate || !hasSchedule || summary != null) return undefined;
    if (env.bundle) {
      setSummary(env.schedule?.summary ?? []);
      return undefined;
    }
    let alive = true;
    void (async () => {
      try {
        const read = await env.repo.listSummaryShards(cid);
        if (alive) {
          setSummaryShards(read.shards);
          setSummary(read.rows);
        }
      } catch {
        // 讀不到就不顯示清除（⋮）；場數仍由組別顯示，不擋排賽程。
        if (alive) setSummary([]);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid, summaryGate, hasSchedule]);

  // 籤位表隊名（顧問 §3.1159）：已鎖定、這組已抽籤才讀本組核准報隊（≤ CP_READ_LIMIT.slotEntries 讀）。
  const slotDv = divisions.find((division) => division.dvId === dvId);
  const slotKey = summaryGate && competition?.rostersLockedAt != null && slotDv?.slotDrawn === true && (slotDv.drawSlots?.length ?? 0) > 1
    ? `${dvId}@${slotDv.schedVersion ?? 0}`
    : null;
  useEffect(() => {
    if (!slotKey || slotNames?.key === slotKey) return undefined;
    let alive = true;
    const readDv = dvId;
    void (async () => {
      let names = new Map<string, string>();
      try {
        const rows = await env.repo.listApprovedInDivision(cid, readDv);
        names = new Map(rows.map((row) => [row.id, row.name]));
      } catch {
        // 讀不到就用摘要上的隊名；籤位本身照 draw 顯示
      }
      if (alive) setSlotNames({ key: slotKey, names });
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotKey]);

  /** 重讀摘要片（對調被 SLOT_HAS_RESULT 擋下時，更新反灰）。注入環境不重讀。 */
  async function reloadSummary(): Promise<void> {
    if (env.bundle) return;
    try {
      const read = await env.repo.listSummaryShards(cid);
      setSummaryShards(read.shards);
      setSummary(read.rows);
    } catch {
      // 維持畫面
    }
  }

  function dropHeld(): void {
    setHeld(null);
  }

  function clearHeld(): void {
    previewSeq.current += 1;
    dropHeld();
    setPreview(null);
  }

  /** 正式產生失敗後重讀賽事與組別（2 讀起，0 額外寫）。讀不到就維持畫面，後端仍會自己擋。 */
  async function refreshState(): Promise<void> {
    try {
      const [nextComp, nextDivs] = await Promise.all([env.repo.getCompetition(cid), env.repo.listDivisions(cid)]);
      if (!nextComp) return;
      setBundle((cur) => (cur ? { ...cur, competition: nextComp, divisions: nextDivs } : cur));
    } catch {
      // 維持畫面
    }
  }

  function showReason(reason: string, raw?: Record<string, unknown>): void {
    // SLOTS_UNFILLED（鎖定中產生、核准數不足）只帶 dvId：補上組別名稱；at 讓核准 0 的空組改用排賽程專用句
    const params = reason === 'SLOTS_UNFILLED' ? { ...withDivisionName(raw, divisions), at: 'schedule' } : raw;
    toast.show({ message: reasonText(ct, reason, params), tone: 'error' });
    setFormError({ reason, params });
  }

  /** 排不下：在預覽彈窗說明。後端正式產生丟的參數是 count，舊寫法讀 unplacedCount，兩個都收。 */
  function showUnplaced(info: { reason: string; params: Record<string, unknown> }): boolean {
    const raw = info.params.unplacedCount ?? info.params.count;
    if (info.reason !== 'SCHEDULE_UNPLACED' || typeof raw !== 'number') return false;
    setPreview({ kind: 'bad', n: raw });
    dropHeld();
    setFormError(null);
    setSheetOpen(true);
    return true;
  }

  /** as：哪一顆轉圈（沒預覽就按產生賽程時，轉圈的是產生賽程那顆）。 */
  async function previewSchedule(as: 'preview' | 'generate' = 'preview'): Promise<void> {
    if (lock.current || !competition) return;
    // 表單沒改過：直接再開上次的結果，不重算（不再呼叫後端）。
    if (held && preview?.kind === 'ok') {
      setSheetOpen(true);
      return;
    }
    const parsed = parseScheduleForm({
      dvId, legs, matchMinutes: minutes, bufferMinutes: buffer, days, venueIdx: venueOn,
    });
    if (!parsed.ok) {
      showReason(parsed.reason);
      dropHeld();
      setPreview(null);
      return;
    }
    const segCheck = breaksOfForm(days);
    if (!segCheck.ok) {
      showReason(segCheck.reason);
      dropHeld();
      setPreview(null);
      return;
    }
    const breaks = segCheck.breaks;
    const seq = previewSeq.current + 1;
    previewSeq.current = seq;
    lock.current = true;
    setBusy(true);
    setActing(as);
    setFormError(null);
    const input: CpGenerateScheduleInput = {
      cid,
      dvId: parsed.value.dvId,
      legs: parsed.value.legs,
      matchMinutes: parsed.value.matchMinutes,
      bufferMinutes: parsed.value.bufferMinutes,
      days: parsed.value.days,
      venueIdx: parsed.value.venueIdx,
      dryRun: true,
      ...(breaks.length > 0 ? { breaks } : {}),
    };
    try {
      const result = await env.actions.generateSchedule(input);
      if (previewSeq.current !== seq) return;
      const view = previewFromResult(result);
      if (view.kind === 'bad') {
        setPreview(view);
        dropHeld();
        setSheetOpen(true);
        return;
      }
      setPreview({
        kind: 'ok', m: view.m, d: view.d, p: view.p, t: result.teamCount,
        a: typeof result.approved === 'number' ? result.approved : null, days: result.daysUsed,
        perDay: Array.isArray(result.perDay) ? result.perDay : null,
        rows: Array.isArray(result.rows) ? result.rows : null,
        // 逐場清單插的時段：用後端清理後的名稱；沒帶（舊後端）就用表單值
        breaks: Array.isArray(result.breaks) ? result.breaks : breaks,
      });
      setHeld({ value: parsed.value, seed: view.seed, breaks });
      setSheetOpen(true);
    } catch (err) {
      if (previewSeq.current !== seq) return;
      const info = errorOf(err);
      if (showUnplaced(info)) return;
      dropHeld();
      setPreview(null);
      showReason(info.reason, info.params);
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  // 站長 11-30：一定要先預覽「目前這組設定」才能產生（已有賽程要取代時也一樣，站長已確認）。
  // 沒預覽或設定改過：直接跑預覽、開彈窗，從彈窗再按產生（顧問 §3.1455 代裁，取代「請先預覽」吐司）。預覽過就帶預覽的 seed，結果與預覽相同。
  async function generate(): Promise<void> {
    if (lock.current || !competition) return;
    if (!held) {
      await previewSchedule('generate');
      return;
    }
    const value = held.value;
    const seed = held.seed;
    // 文案盤點 B3：這組已有賽程時，產生會整組取代、場次 ID 全換（後端 generateSchedule 先刪舊場次），先跳危險確認。
    // 預覽彈窗與頁面底部的產生賽程都走這裡，文案不變。
    const replacing = divisions.find((division) => division.dvId === value.dvId)?.scheduledMatches ?? 0;
    if (replacing > 0) {
      lock.current = true;
      const ok = await dangerConfirm(ct('schedReplaceAsk', { n: replacing }), { okText: ct('schedGenerate'), danger: true });
      lock.current = false;
      if (!ok) return;
    }
    // 危險確認框會掛進開著的 <dialog>（AppConfirm M-040）：確認期間預覽彈窗要留著，按確定後才關；
    // 先關彈窗再跳確認，確認框會跟著彈窗一起被拆掉，lock 卡住、頁面再也按不動。
    setSheetOpen(false);
    lock.current = true;
    setBusy(true);
    setActing('generate');
    setFormError(null);
    try {
      const result = await env.actions.generateSchedule({
        cid,
        dvId: value.dvId,
        legs: value.legs,
        matchMinutes: value.matchMinutes,
        bufferMinutes: value.bufferMinutes,
        days: value.days,
        venueIdx: value.venueIdx,
        seed,
        dryRun: false,
        ...(held.breaks.length > 0 ? { breaks: held.breaks } : {}),
      });
      const view = previewFromResult(result);
      if (view.kind === 'bad') {
        setPreview(view);
        dropHeld();
        setSheetOpen(true);
        return;
      }
      toast.show({
        message: ct('schedPreviewOk', { m: view.m, d: view.d, p: view.p }),
        tone: 'success',
      });
      route(`/competitions/${cid}/matches`);
    } catch (err) {
      const info = errorOf(err);
      if (showUnplaced(info)) return;
      showReason(info.reason, info.params);
      // 鎖定狀態、各組場數可能已被別人改了（例如 SCHEDULE_EXISTS、COMPETITION_NOT_OPEN）：重讀，下次照最新狀態問。
      void refreshState();
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  /** 籤位模型 S3：對調兩個籤位。成功後就地換摘要片上的隊伍、版本 +1（0 額外讀）。 */
  async function swapSlots(division: DivisionDoc, a: SlotRow, b: SlotRow): Promise<void> {
    if (lock.current) return;
    lock.current = true;
    const ok = await dangerConfirm(ct('slotSwapAsk', { a: a.sl, an: a.name, b: b.sl, bn: b.name }), { okText: ct('slotSwapOk') });
    if (!ok) {
      lock.current = false;
      return;
    }
    setBusy(true);
    setActing('swap');
    try {
      const res = await env.actions.swapSlots({ cid, dvId: division.dvId, slotA: a.sl, slotB: b.sl, version: division.schedVersion ?? 0 });
      const swapSide = (side: SummaryEntry['h']): SummaryEntry['h'] => {
        if (side.sl !== a.sl && side.sl !== b.sl) return side;
        // 三方審 F1：只在本組的摘要找來源隊伍（別組也有同號籤位）；隊徽照來源覆寫，來源沒有就拿掉
        const src = (summary ?? []).filter((row) => row.dv === division.dvId).flatMap((row) => [row.h, row.a])
          .find((x) => x.sl === (side.sl === a.sl ? b.sl : a.sl) && x.id);
        if (!src) return side;
        const { l: _l, ...rest } = side;
        return { ...rest, id: src.id, n: src.n, ...(src.l ? { l: src.l } : {}) };
      };
      setSummary((rows) => (rows ? rows.map((row) => (row.dv === division.dvId ? { ...row, h: swapSide(row.h), a: swapSide(row.a) } : row)) : rows));
      const nextDraw = [...(division.drawSlots ?? [])];
      [nextDraw[a.sl - 1], nextDraw[b.sl - 1]] = [nextDraw[b.sl - 1]!, nextDraw[a.sl - 1]!];
      setBundle((cur) => (cur ? {
        ...cur,
        divisions: cur.divisions.map((item) => (item.dvId === division.dvId ? { ...item, schedVersion: res.version, drawSlots: nextDraw } : item)),
      } : cur));
      setSlotNames((cur) => (cur ? { key: `${division.dvId}@${res.version}`, names: cur.names } : cur));
      toast.show({ message: ct('slotSwapDone', { a: a.sl, b: b.sl }), tone: 'success' });
    } catch (err) {
      const info = errorOf(err);
      showReason(info.reason, info.params);
      // 被擋（例如摘要沒涵蓋到、其實已有結果的籤位）：重讀組別與摘要片，籤位表跟著更新反灰
      void refreshState();
      if (info.reason === 'SLOT_HAS_RESULT') void reloadSummary();
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  async function askClear(name: string, n: number): Promise<void> {
    if (lock.current) return;
    if (!(await dangerConfirm(ct('schedClearDvAsk', { name, n }), { okText: ct('schedClear'), danger: true }))) return;
    await clearSchedule();
  }

  async function clearSchedule(): Promise<void> {
    if (lock.current || !dvId) return;
    lock.current = true;
    setBusy(true);
    setActing('clear');
    try {
      await env.actions.clearSchedule({ cid, dvId });
      // 清掉之後這組沒有賽程，產生時不必再問要不要取代。
      setBundle((current) => (current ? {
        ...current,
        divisions: current.divisions.map((division) => (division.dvId === dvId
          ? { ...division, scheduledMatches: 0, slotDrawn: false, drawSlots: undefined, schedVersion: undefined, schedBreak: null, schedBreaks: [] }
          : division)),
      } : current));
      setSummary((rows) => (rows ? rows.filter((row) => row.dv !== dvId) : rows));
      setFormError(null);
      setClearOpen(false);
      clearHeld();
    } catch (err) {
      const info = errorOf(err);
      showReason(info.reason, info.params);
    } finally {
      lock.current = false;
      setBusy(false);
      setActing(null);
    }
  }

  if (!cpDict.ct) return <CpI18nPending failed={cpDict.failed} retry={cpDict.retry} />;
  const staleUid = !env.bundle && phase === 'ready' && loadedUid !== env.actor.uid;
  if (env.actor.authPending || phase === 'loading' || staleUid) return <div class="cps-root"><PageSpinner /></div>;
  if (phase === 'error' || phase === 'hidden' || !competition) {
    return <CpLoadFailed title={ct('hostSchedTitle')} fail={phase === 'hidden' ? 'hidden' : 'error'} />;
  }
  // ASSUMPTION: 「無權限」沿用 reason.NOT_HOST，不另造句子。俱樂部賽事的目前代表算主辦。
  const allowed = allowedOf(env, competition, bundle?.staff ?? null);
  // 代表清單還在讀時先等，不先顯示沒有權限。
  if (!allowed && env.actor.repClubsPending === true) return <div class="cps-root"><PageSpinner /></div>;
  if (!allowed) {
    return (
      <CpFrame flat title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.NOT_HOST')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  // 已結束：產生與清除賽程都先過後端 assertNotEnded（末場確認 3 天寬限、管理員不受限，#4 同一條）。
  if (!hostEditsOpen(competition, isCpAdmin(env.actor.role), env.now ?? Date.now())) {
    return (
      <CpFrame flat title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.COMPETITION_ENDED')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }
  // 下架時排賽程只留管理員（後端 hostComp COMPETITION_HIDDEN，#14）。
  if (competition.hidden && !isCpAdmin(env.actor.role)) {
    return (
      <CpFrame flat title={ct('hostSchedTitle')}>
        <CpGate icon={<LockIcon />} text={ct('reason.COMPETITION_HIDDEN')}>
          <Button variant="primary" onClick={() => route(`/competitions/${cid}`)}>{ct('backToCompetition')}</Button>
        </CpGate>
      </CpFrame>
    );
  }

  const current = divisions.find((division) => division.dvId === dvId);
  const dvName = current?.name ?? '';
  const dvCount = current?.scheduledMatches ?? 0;
  // 籤位數＝報隊上限，排賽程只支援 2～16（§3.1111 第 3 點）：超過就先說原因與處理，預覽與產生停用。
  const over = (current?.maxTeams ?? 0) > SLOT_MAX;
  // 籤位表：已鎖定、這組已抽籤；籤位照 draw.slots，隊名讀到才畫（顧問 §3.1159）
  const slotRows = slotKey != null && slotNames?.key === slotKey && current
    ? slotRowsOf(current.drawSlots ?? [], slotNames.names, (summary ?? []).filter((row) => row.dv === dvId))
    : [];

  function patchDay(index: number, patch: Partial<DayDraft>): void {
    setDays((prev) => prev.map((day, i) => (i === index ? { ...day, ...patch } : day)));
    clearHeld();
  }

  function patchSeg(index: number, id: string, patch: Partial<SegDraft>): void {
    setDays((prev) => prev.map((day, i) => (i === index
      ? { ...day, segs: (day.segs ?? []).map((seg) => (seg.id === id ? { ...seg, ...patch } : seg)) }
      : day)));
    clearHeld();
  }

  /** 新增比賽日：日期補首末日之間的缺口（沒有缺口才用隔天），依日期插入；時間一律 dayClock(首場)（整合稿 §2.6、§2.7）。 */
  function addDay(): void {
    daySerial.current += 1;
    const date = nextDayDate(days);
    const row: DayDraft = { id: `day-${daySerial.current}`, date, ...dayClock(competition!.firstMatchAt) };
    setDays((prev) => {
      const at = date ? prev.findIndex((day) => day.date && day.date > date) : -1;
      return at < 0 ? [...prev, row] : [...prev.slice(0, at), row, ...prev.slice(at)];
    });
    clearHeld();
  }

  function addSeg(index: number): void {
    const segs = days[index]?.segs ?? [];
    segSerial.current += 1;
    const day = days[index];
    patchDay(index, { segs: [...segs, { id: `seg-${segSerial.current}`, label: ct('schedSegDefault'), ...nextSeg(segs, day?.start ?? '', day?.end ?? '') }] });
  }

  // 清除這組賽程（站長 12-02 方案甲）：摘要還沒讀到、或摘要已看到有結果的場次時不出現；摘要讀不全時照常出現，後端 RESULTS_EXIST 擋。
  const dvSummary = summary == null ? null : summaryCut(summary, summaryShards) ? [] : summary.filter((row) => row.dv === dvId);
  const canClear = dvCount > 0 && dvSummary != null && !dvSummary.some((row) => !CLEARABLE.includes(row.st));
  // 時間待定（顧問 §3.1458 補回）：只算這組、不算已取消；摘要讀滿上限時可能少算，不顯示
  const tbd = dvCount > 0 ? (dvSummary ?? []).filter((row) => row.k == null && row.st !== 'cancelled').length : 0;

  return (
    <CpFrame
      flat
      title={ct('hostSchedTitle')}
      context={competition.name}
      // 危險動作收進頁首 ⋮，跟頁底的產生賽程隔開；選了照舊跳二次確認
      menu={canClear ? <MoreMenu label={ct('more')} items={[{ key: 'clear', label: ct('schedClearDv'), danger: true, onSelect: () => { void askClear(dvName, dvCount); } }]} /> : undefined}
    >
      {/* 參數列卡：組別→目前賽程→賽制→每場→緩衝→場地，一列一項；標籤用行內 flex:1（.cph-grow 的 max-width 會讓長譯文折行） */}
      <section class="cps-card d2-rows d2-lines" style={FORM_W}>
        {divisions.length > 1 ? (
          <label class="cph-trow">
            <span style="flex:1">{ct('divisionPick')}</span>
            <span class="ui-select">
              <select aria-label={ct('divisionPick')} value={dvId} disabled={busy} onChange={(event) => { setDvId(event.currentTarget.value); clearHeld(); }}>
                {divisions.map((division) => <option key={division.dvId} value={division.dvId}>{division.name}</option>)}
              </select>
            </span>
          </label>
        ) : null}
        {/* 長譯文（en、vi）放不下一行時，待定＋場數整組換到下一列靠右，標籤不折行 */}
        <div class="cph-trow" style="flex-wrap:wrap">
          <span style="flex:1;white-space:nowrap">{ct('schedNow')}</span>
          <span style="display:flex;align-items:center;gap:4px;margin-left:auto">
            {tbd > 0 ? <span style="color:var(--d2-text-2);white-space:nowrap">{`${ct('timeTbd')} ${ct('schedNMatches', { n: tbd })}`}</span> : null}
            {dvCount > 0 ? (
              <Button variant="ghost" size="sm" trailing={<NextIcon />} onClick={() => route(`/competitions/${cid}/matches`)}>{ct('schedNMatches', { n: dvCount })}</Button>
            ) : <span style="color:var(--d2-text-2)">{ct('schedNone')}</span>}
          </span>
        </div>
        <label class="cph-trow">
          <span style="flex:1">{ct('schedFormat')}</span>
          <span class="ui-select">
            <select aria-label={ct('schedFormat')} value={legs === 2 ? '2' : '1'} disabled={busy} onChange={(event) => { setLegs(event.currentTarget.value === '2' ? 2 : 1); clearHeld(); }}>
              <option value="1">{ct('schedSingle')}</option>
              <option value="2">{ct('schedDouble')}</option>
            </select>
          </span>
        </label>
        <label class="cph-trow">
          <span style="flex:1">{ct('schedMinutes')}</span>
          <NarrowSelect label={ct('schedMinutes')} options={numSteps(1, 30, 180, minutes)} value={minutes} disabled={busy} onChange={(value) => { setMinutes(value); clearHeld(); }} />
        </label>
        <label class="cph-trow">
          <span style="flex:1">{ct('schedBuffer')}</span>
          <NarrowSelect label={ct('schedBuffer')} options={numSteps(0, 15, 60, buffer)} value={buffer} disabled={busy} onChange={(value) => { setBuffer(value); clearHeld(); }} />
        </label>
        {/* 使用場地：勾選框靠右緣、放不下整顆換列。不掛 .cph-trow（.cph-trow label 會把勾選框的 label 藏成讀屏專用） */}
        <div style="display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-height:44px;padding:2px 0">
          <span style="flex:1">{ct('schedVenues')}</span>
          <span role="group" aria-label={ct('schedVenues')} style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:0 12px">
            {competition.venues.map((venue, index) => (
              <Checkbox
                key={`${venue.name}-${index}`}
                label={venue.name || ct('venue')}
                checked={venueOn.includes(index)}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setVenueOn((prev) => {
                    const next = prev.filter((item) => item !== index);
                    if (checked) next.push(index);
                    next.sort((a, b) => a - b);
                    return next;
                  });
                  clearHeld();
                }}
              />
            ))}
          </span>
        </div>
      </section>
      {slotRows.length > 1 && current ? (
        <SlotTable key={dvId} ct={ct} rows={slotRows} busy={busy} onSwap={(a, b) => swapSlots(current, a, b)} />
      ) : null}
      {/* 比賽日卡（議程式）：「第 N 天＋日期」→ 比賽時間列（時鐘圖示，父）→ 休息時段列（左側導線，子） */}
      <section class="cps-card" style={FORM_W}>
        <h3 class="cp3-sec-h">{ct('schedMatchDay')}</h3>
        <div class="d2-lines">
          {days.map((day, index) => {
            const segs = day.segs ?? [];
            const dayName = ct('schedDayN', { n: index + 1 });
            const segOptions = segSteps(day.start, day.end);
            return (
              <div key={day.id ?? `idx-${index}`} role="group" aria-label={dayName} style="padding:8px 0">
                <div class="cph-trow">
                  <span aria-hidden="true" style="flex:0 0 auto;min-width:52px;font-size:15px;font-weight:600;color:var(--d2-text);white-space:nowrap">{dayName}</span>
                  <DateField id={`cp-day-${day.id ?? index}`} label={`${dayName} ${ct('schedDate')}`} value={day.date} disabled={busy} onValueChange={(value) => patchDay(index, { date: value })} />
                  {days.length > 1 ? (
                    <button
                      type="button"
                      class="cps-iconbtn cps-iconbtn--flat"
                      aria-label={ct('removePlayer', { name: dayName })}
                      disabled={busy}
                      onClick={async () => {
                        // 顧問 §3.1460（B1-3）：這天有休息時段才確認一次，訊息列出會一併移除的時段；沒有時段照舊直接刪。
                        // 只拼既有字串（移除確認＋「休息時段」＋時刻與名稱各一行），不新增 key。
                        if (segs.length > 0) {
                          const lines = segs.map((seg) => `${seg.start}–${seg.end} ${seg.label || ct('schedSegDefault')}`);
                          const ok = await dangerConfirm([ct('removePlayerConfirm', { name: dayName }), ct('rulesBreakSegs'), ...lines].join('\n'), { okText: ct('remove'), danger: true });
                          if (!ok) return;
                        }
                        setDays((prev) => prev.filter((_, i) => i !== index));
                        clearHeld();
                      }}
                    >
                      <TrashIcon />
                    </button>
                  ) : null}
                </div>
                <div class="cph-trow">
                  <span aria-hidden="true" style="flex:0 0 52px;display:grid;place-items:center;color:var(--d2-text-2)"><ClockIcon /></span>
                  <NarrowSelect label={`${dayName} ${ct('schedStart')}`} options={withCurrent(DAY_STEPS, day.start)} value={day.start} disabled={busy} onChange={(value) => patchDay(index, { start: value })} />
                  <span aria-hidden="true">–</span>
                  <NarrowSelect label={`${dayName} ${ct('schedEnd')}`} options={withCurrent(DAY_END_STEPS, day.end)} value={day.end} disabled={busy} onChange={(value) => patchDay(index, { end: value })} />
                </div>
                <div style="margin-left:25px;padding-left:29px;border-left:2px solid var(--d2-line)">
                  {segs.map((seg) => {
                    const segName = seg.label || ct('schedSegName');
                    return (
                      <div class="cph-trow" data-sched-seg key={seg.id}>
                        <NarrowSelect label={`${segName} ${ct('schedStart')}`} options={withCurrent(segOptions, seg.start)} value={seg.start} disabled={busy} onChange={(value) => patchSeg(index, seg.id, { start: value })} />
                        <span aria-hidden="true">–</span>
                        <NarrowSelect label={`${segName} ${ct('schedEnd')}`} options={withCurrent(segOptions, seg.end)} value={seg.end} disabled={busy} onChange={(value) => patchSeg(index, seg.id, { end: value })} />
                        <span class="ui-input">
                          <input aria-label={`${dayName} ${ct('schedSegName')}`} value={seg.label} maxLength={SEG_NAME_MAX} disabled={busy} onInput={(event) => patchSeg(index, seg.id, { label: event.currentTarget.value })} />
                        </span>
                        <button
                          type="button"
                          class="cps-iconbtn cps-iconbtn--flat"
                          aria-label={ct('removePlayer', { name: segName })}
                          disabled={busy}
                          onClick={() => patchDay(index, { segs: segs.filter((item) => item.id !== seg.id) })}
                        >
                          <CloseIcon />
                        </button>
                      </div>
                    );
                  })}
                  {segs.length >= SEG_MAX ? null : (
                    <div class="cph-trow">
                      <Button variant="ghost" size="sm" leading={<PlusIcon />} disabled={busy} onClick={() => addSeg(index)}>{ct('schedSegAdd')}</Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div class="cph-start">
          <Button variant="secondary" size="sm" leading={<PlusIcon />} disabled={busy} onClick={addDay}>{ct('schedAddDay')}</Button>
        </div>
      </section>
      {sheetOpen && preview ? (
        <Modal
          open
          class="d2-panel cph-flat"
          title={ct('schedPreviewTitle')}
          // 危險確認期間（lock）不准關：確認框掛在這個 dialog 裡，Tab 到 ✕ 再 Enter 會連確認框一起拆掉而卡住（Opus 審 P2-1）
          onClose={() => { if (!lock.current) setSheetOpen(false); }}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" onClick={() => { if (!lock.current) setSheetOpen(false); }}>{ct('schedClose')}</Button>
              {preview.kind === 'ok' ? (
                <Button variant="primary" onClick={() => { void generate(); }}>{ct('schedGenerateThis')}</Button>
              ) : null}
            </div>
          )}
        >
          {/* 站長 11-30：預覽只是模擬，要明示 */}
          <div class="cph-sim" role="note">
            <span class="cps-line">{ct('schedSimNote')}</span>
          </div>
          {preview.kind === 'ok' ? (
            <dl class="cps-rows">
              <CpRow k={ct('schedRowCount')}>{ct('schedNMatches', { n: preview.m })}</CpRow>
              <CpRow k={ct('schedMatchDay')}>{rangeText(ct, preview.days, scheduleLabels(ct).weekdays)}</CpRow>
              <CpRow k={ct('schedRowPerTeam')}>{ct('schedNMatches', { n: preview.p })}</CpRow>
              {/* 籤位模型 S2：籤位數＝報隊上限；核准數還不到時寫「目前核准 6／8」 */}
              <CpRow k={ct('schedRowTeams')}>
                {preview.a != null && preview.a !== preview.t ? ct('schedTeamsApproved', { a: preview.a, n: preview.t }) : ct('schedNTeams', { n: preview.t })}
              </CpRow>
              {/* 籤位模型 S3（1b 併入）：每個比賽日一列；有午休才分上下午 */}
              {(preview.perDay ?? []).map((day) => (
                <CpRow key={day.date} k={ymdLabel(day.date, scheduleLabels(ct).weekdays)}>
                  {day.am != null && day.pm != null ? ct('schedDayAmPm', { n: day.n, am: day.am, pm: day.pm }) : ct('schedNMatches', { n: day.n })}
                </CpRow>
              ))}
            </dl>
          ) : (
            <p class="cp3-result--bad">{ct('schedPreviewBad', { n: preview.n })}</p>
          )}
          {preview.kind === 'ok' && preview.rows && preview.rows.length > 0 ? (
            <PreviewRows ct={ct} rows={preview.rows} venues={competition.venues} weekdays={scheduleLabels(ct).weekdays} breaks={preview.breaks} />
          ) : null}
        </Modal>
      ) : null}
      {formError ? <CpError reason={formError.reason} params={formError.params} /> : null}
      {formError?.reason === 'SCHEDULE_REPLACE_TOO_LARGE' ? (
        <div class="cph-end">
          <Button variant="danger" disabled={busy} onClick={() => setClearOpen(true)}>{ct('schedClear')}</Button>
        </div>
      ) : null}
      {clearOpen ? (
        <Modal
          open
          class="d2-panel cph-flat"
          title={ct('schedClear')}
          onClose={() => { if (!lock.current) setClearOpen(false); }}
          busy={busy}
          footer={(
            <div class="cps-footer">
              <Button variant="secondary" disabled={busy} onClick={() => setClearOpen(false)}>{ct('cancel')}</Button>
              <Button variant="danger" disabled={busy} loading={acting === 'clear'} onClick={() => { void clearSchedule(); }}>{ct('schedClear')}</Button>
            </div>
          )}
        >
          <p class="cp3-modal-p">{ct('schedClearConfirm')}</p>
        </Modal>
      ) : null}
      {over ? (
        <CpCard>
          <div class="cps-sheet-body cph-why" data-sched-over>
            <p class="cps-note cps-del-warn"><AlertIcon /><span>{ct('schedOver16')}</span></p>
            {canEditCompetition(competition, { canHost: true, isAdmin: isCpAdmin(env.actor.role) }) ? (
              <div class="cph-start">
                <Button variant="secondary" size="sm" trailing={<NextIcon />} onClick={() => route(`/competitions/new?edit=${cid}`)}>{ct('editTitle')}</Button>
              </div>
            ) : null}
          </div>
        </CpCard>
      ) : null}
      {/* 預覽（窄、次要）｜產生賽程（寬、主要）並成一列，兩顆都能直接按（計畫書 §2.3）；名單沒鎖定也能產生（籤位模型 S2 不再一併鎖定）。黏底在第 2 批 */}
      <div class="cph-split" style={FORM_W}>
        <Button class="cph-narrow" variant="secondary" disabled={busy || over} loading={acting === 'preview'} onClick={() => { void previewSchedule(); }}>{ct('schedPreview')}</Button>
        <Button variant="primary" disabled={busy || over} loading={acting === 'generate'} onClick={() => { void generate(); }}>{ct('schedGenerate')}</Button>
      </div>
    </CpFrame>
  );
}

export default function HostSchedulePage(): JSX.Element {
  const injected = useInjectedEnv();
  const routed = useRoute();
  const cid = injected?.route?.cid ?? routed.params?.cid ?? '';
  if (injected) return <HostScheduleView env={injected} cid={cid} />;
  return (
    <LiveBoundary>
      {(actor, repo) => <HostScheduleView env={{ actor, repo, actions: liveCpActions }} cid={cid} />}
    </LiveBoundary>
  );
}
