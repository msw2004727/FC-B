// 照 A index.html#first-login-modal（`profile-form.js#saveFirstLoginProfile`／`dismissFirstLoginModal`）。
// DOM、class、id、inline style 逐字對齊 A；資料層呼叫 `saveFirstLoginProfile`（不改寫入）。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { APPLE_NAME_MAX } from '@/data/apple-name';
import { useLegacyT } from '@/i18n/i18n';
import { lockBody } from '@/ui/Modal';
import { toast } from '@/ui/Toast';
import { tally } from '@/core/tally';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import type { SignupProfileGap } from '@/features/events/data/signup-gate';
import { useSportPrefsEnabled } from '@/features/sport-prefs/data';
import { TextHeldError, warmTextCheck, writeWithTextCheck, type TextHold } from '@/features/text-check/gate';

import { checkNickname, saveFirstLoginProfile, type FirstLoginInput } from '../../data/profile-writes';
import { useWebPushT } from '../../web-push/i18n';
import { TW_REGIONS, regionSelectOptions } from './profile-legacy-helpers';
import './profile-modal-glass.css';
import './profile-complete-viewport.css';

export interface FirstLoginInitial {
  gender: string;
  birthday: string;
  region: string;
  email: string;
}

export interface LegacyFirstLoginModalProps {
  uid: string;
  initial: FirstLoginInitial;
  /** 有給才多出第一欄暱稱，並收起電子郵件（只有 Apple 會員）。 */
  nickname?: { initial: string; text: (key: string) => string };
  /**
   * 從活動打開時缺的項目：gender／birthday 標必填並排前面。
   * 不含 'base' 表示以前同意過條款，這次只補活動要的欄位：不再問同意與暱稱。個人頁不帶。
   */
  needs?: readonly SignupProfileGap[];
  onClose: () => void;
  onSaved: (patch: Record<string, unknown>) => void;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 照 A profile-form.js#_populateBirthdaySelects 的預填：`YYYY/MM/DD` 或 `YYYY-M-D`。 */
function parseBirthday(raw: string): { year: string; month: string; day: string } {
  const normalized = raw.replace(/\//g, '-');
  const parts = normalized.split('-');
  // 認不得的舊值當空白：帶進選單會看不見，卻被當成只填了一部分。
  const digits = (raw: string | undefined, size: number): string =>
    raw && /^\d+$/.test(raw) && raw.length <= size ? raw.padStart(size, '0') : '';
  return { year: digits(parts[0], 4), month: digits(parts[1], 2), day: digits(parts[2], 2) };
}

/** 年月日都認得才算有生日；其餘在視窗裡會顯示成空白。 */
export function hasBirthday(raw: string): boolean {
  const { year, month, day } = parseBirthday(raw);
  return !!year && !!month && !!day;
}

/** 對齊 A：月份未選時 day 列表用預設 31。 */
function daysInMonth(year: string, month: string): number {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < 1 || !Number.isInteger(m) || m < 1 || m > 12) return 31;
  return new Date(y, m, 0).getDate();
}

type RequiredFieldKey = 'nickname' | 'gender' | 'birthday';

/** 捲動到底的誤差。jsdom 與實機的次像素不要讓提示閃一下。 */
const SCROLL_EDGE_PX = 1;

function prefersReducedMotion(): boolean {
  try {
    return typeof matchMedia === 'function'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

/** 內容比可視區高，而且還沒捲到下緣。 */
function contentNeedsHint(el: HTMLElement): boolean {
  const maxScroll = el.scrollHeight - el.clientHeight;
  if (maxScroll <= SCROLL_EDGE_PX) return false;
  return maxScroll - el.scrollTop > SCROLL_EDGE_PX;
}

export function LegacyFirstLoginModal(props: LegacyFirstLoginModalProps): JSX.Element {
  const { uid, initial, needs, onClose, onSaved } = props;
  const lt = useLegacyT();
  const text = useWebPushT() ?? (() => '\u00a0'); // 字典還沒到先留空白
  const notifiesByRegion = useSportPrefsEnabled() === true;

  const eventOnly = Boolean(needs?.length) && !needs?.includes('base');
  const nickname = eventOnly ? undefined : props.nickname;
  const needsGender = needs?.includes('gender') === true;
  const needsBirthday = needs?.includes('birthday') === true;

  const parsed = parseBirthday(initial.birthday);
  const [name, setName] = useState(nickname?.initial ?? '');
  const [gender, setGender] = useState(initial.gender);
  const [year, setYear] = useState(parsed.year);
  const [month, setMonth] = useState(parsed.month);
  const [day, setDay] = useState(parsed.day);
  const [region, setRegion] = useState(initial.region);
  const [email, setEmail] = useState(initial.email);
  const [legalConsent, setLegalConsent] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [pending, setPending] = useState(false);
  const [showScrollHint, setShowScrollHint] = useState(false);
  const [invalidKey, setInvalidKey] = useState<RequiredFieldKey | null>(null);
  /** 送出前檢查擋下暱稱：沒有儲存，字留在框內。 */
  const [held, setHeld] = useState<TextHold | null>(null);
  // 「同意並送出」進度環：本地檢查全過才轉，儲存成功打勾後才關窗。
  const submitRing = useActionRingControl();

  const aliveRef = useRef(true);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const consentRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const genderRef = useRef<HTMLSelectElement>(null);
  const yearRef = useRef<HTMLSelectElement>(null);
  const monthRef = useRef<HTMLSelectElement>(null);
  const dayRef = useRef<HTMLSelectElement>(null);
  // 捲動容器是 #first-login-modal 本身（.modal 的 overflow-y:auto），不是 .modal-body。
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const nameFieldRef = useRef<HTMLDivElement>(null);
  const genderFieldRef = useRef<HTMLDivElement>(null);
  const birthdayFieldRef = useRef<HTMLDivElement>(null);

  function syncScrollHint(): void {
    const el = scrollRef.current;
    if (!el) return;
    const actions = el.querySelector('.fl-actions');
    if (actions instanceof HTMLElement) {
      el.style.setProperty('--fl-actions-h', `${Math.ceil(actions.offsetHeight)}px`);
    }
    setShowScrollHint(contentNeedsHint(el));
  }

  function scheduleScrollHint(): void {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      syncScrollHint();
    });
  }

  // 2026-11-17 站長 iPhone 實測：Safari 網址列展開時蓋住「稍後填寫」。彈窗原本用 88vh（大視窗高）貼 bottom:0，
  // 網址列展開時可見區比 vh 小、底部被工具列蓋住。改以 visualViewport（實際可見區）算高度與底部被遮的距離，
  // 交給 profile-complete-viewport.css 的 [data-vv] 規則；不支援 visualViewport 時退回 CSS 的 dvh／vh。
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!el || !vv) return undefined;
    // 2026-11-27 站長 SE 實測：鍵盤開著時底部同意欄＋按鈕（sticky）佔掉大半可見區，地區欄被蓋住。
    // 可見高明顯小於開過的最大高（iOS 鍵盤疊上去、Android 整頁縮小都適用）視為鍵盤開著，加 data-kb 讓底部改跟著表單捲。
    let tallest = 0;
    const sync = (): void => {
      // 使用者雙指放大時可見區會跟著縮，不跟著縮彈窗。
      if (vv.scale > 1.01) return;
      const hidden = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      el.style.setProperty('--fl-vv-h', `${Math.round(vv.height)}px`);
      el.style.setProperty('--fl-vv-bottom', `${hidden}px`);
      el.setAttribute('data-vv', '1');
      tallest = Math.max(tallest, vv.height, window.innerHeight);
      const keyboard = vv.height < tallest * 0.75;
      if (keyboard === el.hasAttribute('data-kb')) return;
      if (!keyboard) {
        el.removeAttribute('data-kb');
        return;
      }
      el.setAttribute('data-kb', '1');
      const active = document.activeElement;
      if (active instanceof HTMLElement && el.contains(active)) {
        // 整個欄位捲到上緣，下面留給地區建議清單。
        try {
          (active.closest('.fl-field') ?? active).scrollIntoView({ block: 'start' });
        } catch {
          // noop
        }
      }
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    syncScrollHint();
    let observer: ResizeObserver | null = null;
    let listening = false;
    const onResize = (): void => syncScrollHint();
    const armWindowResize = (): void => {
      if (listening) return;
      listening = true;
      window.addEventListener('resize', onResize);
    };
    if (typeof ResizeObserver === 'function') {
      try {
        observer = new ResizeObserver(() => syncScrollHint());
        observer.observe(el);
        const form = el.querySelector('.fl-form');
        if (form) observer.observe(form);
        const actions = el.querySelector('.fl-actions');
        if (actions) observer.observe(actions);
      } catch {
        observer?.disconnect();
        observer = null;
        armWindowResize();
      }
    } else {
      armWindowResize();
    }
    return () => {
      observer?.disconnect();
      if (listening) window.removeEventListener('resize', onResize);
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (invalidKey === 'nickname' && 'name' in checkNickname(name)) setInvalidKey(null);
    else if (invalidKey === 'gender' && gender) setInvalidKey(null);
    else if (invalidKey === 'birthday' && (year && month && day || !(needsBirthday || year || month || day))) setInvalidKey(null);
  }, [invalidKey, name, gender, year, month, day, needsBirthday]);

  useEffect(() => {
    if (!held) return;
    // 錯誤在上面的欄位，送出鈕在底部：捲回去再把焦點放進欄位。
    try {
      nameFieldRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    } catch {
      // jsdom 不一定接受 scrollIntoView 的 options。
    }
    nameRef.current?.focus({ preventScroll: true });
  }, [held]);

  // 返回鍵照既有關閉規則「不關」：攔下這一下（回傳 false），不讓它換頁而丟掉已填內容。
  useLayoutEffect(() => pushOverlay(() => false), []);

  useEffect(() => {
    aliveRef.current = true;
    tally('fl_login_3');
    const unlock = lockBody(document.body);
    // 照 A `data-no-backdrop-close="1"`：不關遮罩、不關 Esc、不關返回鍵。
    return () => {
      aliveRef.current = false;
      unlock();
    };
  }, []);

  const currentYear = new Date().getFullYear();
  const yearOptions: string[] = [];
  for (let y = currentYear; y >= 1930; y -= 1) yearOptions.push(String(y));

  const maxDay = daysInMonth(year, month);
  const dayOptions: string[] = [];
  for (let d = 1; d <= maxDay; d += 1) dayOptions.push(pad2(d));

  function changeYear(value: string): void {
    setYear(value);
    if (Number(day) > daysInMonth(value, month)) setDay('');
  }

  function changeMonth(value: string): void {
    setMonth(value);
    if (Number(day) > daysInMonth(year, value)) setDay('');
  }

  function scrollFormToEnd(): void {
    const el = scrollRef.current;
    if (!el) return;
    const behavior = scrollBehavior();
    try {
      el.scrollTo({ top: el.scrollHeight, behavior });
    } catch {
      el.scrollTop = el.scrollHeight;
    }
    setShowScrollHint(contentNeedsHint(el));
  }

  function fieldNode(key: RequiredFieldKey): HTMLDivElement | null {
    if (key === 'nickname') return nameFieldRef.current;
    if (key === 'gender') return genderFieldRef.current;
    return birthdayFieldRef.current;
  }

  function focusMissingControl(key: RequiredFieldKey): void {
    const target = key === 'nickname'
      ? nameRef.current
      : key === 'gender'
      ? genderRef.current
      : !year ? yearRef.current : !month ? monthRef.current : dayRef.current;
    try {
      target?.focus();
    } catch {
      // noop
    }
  }

  function handleDismiss(): void {
    if (pending) return;
    setErrorText('');
    onCloseRef.current();
  }

  function handleSubmit(): void {
    if (pending) return;
    setErrorText('');
    setHeld(null);

    const birthday = year && month && day ? `${year}/${month}/${day}` : '';
    const birthdayPartial = !birthday && Boolean(year || month || day);
    const checkedName = nickname ? checkNickname(name) : null;
    const nameProblem = checkedName && 'problem' in checkedName ? checkedName.problem : null;
    const missing: RequiredFieldKey | null = nameProblem
      ? 'nickname'
      : needsGender && !gender
      ? 'gender'
      : birthdayPartial || (needsBirthday && !birthday)
        ? 'birthday'
        : null;

    // 純視覺：有漏填就先捲到並標紅。後面的驗證、toast 文字與順序不改。
    if (missing) {
      setInvalidKey(missing);
      const field = fieldNode(missing);
      if (field && typeof field.scrollIntoView === 'function') {
        try {
          field.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
        } catch {
          // jsdom 不一定接受 scrollIntoView 的 options。
        }
      }
    }

    // 照 A `_requireFirstLoginLegalConsent`：未勾選同意先跳 toast。
    // 同時有漏填時不 focus 同意框，否則瀏覽器會把捲動帶去底部、蓋掉剛捲到的漏填欄位。
    // 只有未勾同意時才 focus（照舊）。同意框樣式與錯誤文字都不改。
    if (!eventOnly && !legalConsent) {
      toast.show({
        message: lt(
          '請先勾選同意服務條款與隱私權政策。',
          '請先勾選同意服務條款與隱私權政策。',
        ),
      });
      if (!missing) {
        try {
          consentRef.current?.focus();
        } catch {
          // noop
        }
      }
      return;
    }

    if (missing) {
      toast.show({
        message: nickname && nameProblem ? nickname.text(`nickname.${nameProblem}`)
          : text(missing === 'birthday' && birthdayPartial ? 'firstLogin.birthdayPartial' : 'firstLogin.eventMissing'),
      });
      focusMissingControl(missing);
      return;
    }

    // ASSUMPTION: A 未提供地區無效的專屬錯誤文字，沿用 A 錯誤欄位顯示「請輸入有效的縣市名稱」。
    const normalizedRegion = region.trim().replace(/臺/g, '台');
    if (normalizedRegion && !TW_REGIONS.includes(normalizedRegion)) {
      setErrorText(lt('請輸入有效的縣市名稱', '請輸入有效的縣市名稱'));
      return;
    }

    const emailTrimmed = props.nickname ? '' : email.trim();
    if (emailTrimmed && !EMAIL_RE.test(emailTrimmed)) {
      setErrorText(
        lt('請輸入有效的電子郵件，或留空略過。', '請輸入有效的電子郵件，或留空略過。'),
      );
      return;
    }

    const input: FirstLoginInput = {
      ...(checkedName && 'name' in checkedName ? { displayName: checkedName.name } : {}),
      // 空欄不帶：不寫進資料庫，也不蓋掉既有值。
      ...(gender ? { gender } : {}),
      ...(birthday ? { birthday } : {}),
      ...(region.trim() ? { region: region.trim() } : {}),
      ...(emailTrimmed ? { email: emailTrimmed } : {}),
      legalConsent: !eventOnly,
    };

    setPending(true);
    submitRing.start();
    persist(input).catch(() => {});
  }

  // 原 .then／.catch 鏈改 async/await（加進度環 ✓ 停留），成功與失敗的處理順序不變。
  async function persist(input: FirstLoginInput): Promise<void> {
    try {
      const name = input.displayName;
      const original = nickname ? checkNickname(nickname.initial) : null;
      const changed = name !== undefined && !(original && 'name' in original && original.name === name);
      const accepted = await writeWithTextCheck('nickname', changed ? [name] : [], () => saveFirstLoginProfile(uid, input));
      if (!aliveRef.current) return;
      // 等 ✓ 期間卸載（succeed 回 false）就不再跑後續的關窗、回填、提示。
      if (!(await submitRing.succeed())) return;
      // legalConsent 是提交條件，不回填為已保存的個資。
      const { legalConsent: _consent, ...patch } = input;
      onSaved({ ...patch, ...accepted });
      toast.show({ message: lt('個人資料已儲存', '個人資料已儲存') });
      onCloseRef.current();
    } catch (error) {
      submitRing.fail();
      if (!aliveRef.current) return;
      if (error instanceof TextHeldError) {
        setHeld(error.hold);
        setPending(false);
        return;
      }
      setErrorText(
        lt(
          '儲存失敗，請檢查網路後重試。若持續失敗可重新整理頁面。',
          '儲存失敗，請檢查網路後重試。若持續失敗可重新整理頁面。',
        ),
      );
      setPending(false);
    } finally {
      submitRing.fail();
    }
  }

  // 只缺生日時生日排前面。
  const birthdayFirst = needsBirthday && !needsGender;
  const requiredMark = <span class="required">{lt('*必填', '*必填')}</span>;
  // 活動要用的欄位標必填並寫原因，其餘標非必填。
  const fieldMark = (needed: boolean): JSX.Element => (needed
    ? <>{requiredMark}<span class="fl-event-need">{text('firstLogin.eventNeeds')}</span></>
    : <span class="fl-optional">{lt('非必填', '非必填')}</span>);

  const genderField = (
    <div
      class={invalidKey === 'gender' ? 'ce-row fl-field fl-field--error' : 'ce-row fl-field'}
      ref={genderFieldRef}
    >
      <label for="fl-gender">
        {lt('性別', '性別')} {fieldMark(needsGender)}
      </label>
      <select
        id="fl-gender"
        class={invalidKey === 'gender' ? 'fl-field--error' : undefined}
        ref={genderRef}
        value={gender}
        disabled={pending}
        onChange={(event) => setGender(event.currentTarget.value)}
      >
        <option value="">{lt('請選擇', '請選擇')}</option>
        <option value="男">{lt('男', '男')}</option>
        <option value="女">{lt('女', '女')}</option>
        <option value="其他">{lt('其他', '其他')}</option>
      </select>
    </div>
  );

  return createPortal(
    <div class="legacy-ui">
      <div
        class="modal profile-complete-modal open"
        id="first-login-modal"
        ref={scrollRef}
        onScroll={scheduleScrollHint}
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-login-title"
        data-no-backdrop-close="1"
      >
        <div class="modal-header">
          <h3 id="first-login-title">{lt('完善個人資料', '完善個人資料')}</h3>
        </div>
        <div class="modal-body">
          {eventOnly ? null : <>
            <p class="fl-hint">
              {lt(
                '完成基本資料後，即可報名活動、加入俱樂部與使用互動功能。',
                '完成基本資料後，即可報名活動、加入俱樂部與使用互動功能。',
              )}
            </p>
            <p class="fl-alert">{text('firstLogin.alert')}</p>
          </>}
          <div class="ce-form fl-form">
            {nickname ? (
              <div
                class={invalidKey === 'nickname' || held ? 'ce-row fl-field fl-field--error' : 'ce-row fl-field'}
                ref={nameFieldRef}
              >
                <label for="fl-nickname">
                  {nickname.text('nickname.label')} {requiredMark}
                </label>
                <input
                  type="text"
                  id="fl-nickname"
                  class={invalidKey === 'nickname' || held ? 'fl-field--error' : undefined}
                  ref={nameRef}
                  aria-invalid={held ? 'true' : undefined}
                  aria-describedby={held ? 'fl-nickname-held fl-nickname-hint' : 'fl-nickname-hint'}
                  autoComplete="off"
                  maxLength={APPLE_NAME_MAX}
                  value={name}
                  disabled={pending}
                  onFocus={warmTextCheck}
                  onInput={(event) => {
                    setHeld(null);
                    setName(event.currentTarget.value);
                  }}
                />
                {held && <held.Note id="fl-nickname-held" code={held.code} />}
                <p class="fl-field-hint" id="fl-nickname-hint">{nickname.text('nickname.hint')}</p>
              </div>
            ) : null}
            {birthdayFirst ? null : genderField}
            <div
              class={invalidKey === 'birthday' ? 'ce-row fl-field fl-field--error' : 'ce-row fl-field'}
              ref={birthdayFieldRef}
            >
              <label>
                {lt('生日', '生日')} {fieldMark(needsBirthday)}
              </label>
              <div class="fl-birthday-row">
                <select
                  id="fl-birthday-y"
                  class={invalidKey === 'birthday' ? 'fl-field--error' : undefined}
                  ref={yearRef}
                  value={year}
                  disabled={pending}
                  onChange={(event) => changeYear(event.currentTarget.value)}
                >
                  <option value="">{lt('年', '年')}</option>
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>{lt('{n}年', undefined, { n: y })}</option>
                  ))}
                </select>
                <select
                  id="fl-birthday-m"
                  class={invalidKey === 'birthday' ? 'fl-field--error' : undefined}
                  ref={monthRef}
                  value={month}
                  disabled={pending}
                  onChange={(event) => changeMonth(event.currentTarget.value)}
                >
                  <option value="">{lt('月', '月')}</option>
                  {Array.from({ length: 12 }, (_, i) => {
                    const n = i + 1;
                    return (
                      <option key={n} value={pad2(n)}>
                        {lt('{n}月', undefined, { n: n })}
                      </option>
                    );
                  })}
                </select>
                <select
                  id="fl-birthday-d"
                  class={invalidKey === 'birthday' ? 'fl-field--error' : undefined}
                  ref={dayRef}
                  value={day}
                  disabled={pending}
                  onChange={(event) => setDay(event.currentTarget.value)}
                >
                  <option value="">{lt('日', '日')}</option>
                  {dayOptions.map((d) => (
                    <option key={d} value={d}>{lt('{n}日', undefined, { n: Number(d) })}</option>
                  ))}
                </select>
              </div>
            </div>
            {birthdayFirst ? genderField : null}
            <div class="ce-row fl-field">
              <label for="fl-region">
                {lt('地區', '地區')} {fieldMark(false)}
              </label>
              <select
                id="fl-region"
                aria-describedby={notifiesByRegion ? 'fl-region-hint' : undefined}
                value={region}
                disabled={pending}
                onChange={(event) => setRegion(event.currentTarget.value)}
              >
                <option value="">{lt('請選擇', '請選擇')}</option>
                {regionSelectOptions(region).map((name) => (
                  <option key={name} value={name}>{lt(name)}</option>
                ))}
              </select>
              {notifiesByRegion ? <p class="fl-field-hint" id="fl-region-hint">{text('firstLogin.regionHint')}</p> : null}
            </div>
            {props.nickname ? null : <div class="ce-row fl-field fl-email-field">
              <label for="fl-email">
                {lt('電子郵件', '電子郵件')}{' '}
                <span class="fl-optional">{lt('非必填', '非必填')}</span>
              </label>
              <input
                type="email"
                id="fl-email"
                placeholder="you@example.com"
                autoComplete="email"
                inputMode="email"
                spellcheck={false}
                maxLength={254}
                value={email}
                disabled={pending}
                onInput={(event) => setEmail(event.currentTarget.value)}
              />
              <p class="fl-field-hint">
                {lt(
                  '填寫 Email 後，未來可收到第一手運動活動通知、早鳥名額提醒、候補釋出與平台重要訊息；不填也可以完成資料。',
                  '填寫 Email 後，未來可收到第一手運動活動通知、早鳥名額提醒、候補釋出與平台重要訊息；不填也可以完成資料。',
                )}
              </p>
            </div>}
          </div>
        </div>
        <div id="fl-error-msg" style={{ display: errorText ? 'block' : 'none' }}>
          {errorText}
        </div>
        <div class="modal-actions fl-actions">
          {eventOnly ? null : <div class="fl-legal-consent">
            <input
              type="checkbox"
              id="fl-legal-consent"
              ref={consentRef}
              autoComplete="off"
              checked={legalConsent}
              disabled={pending}
              onChange={(event) => setLegalConsent(event.currentTarget.checked)}
            />
            <div class="fl-legal-copy">
              <label for="fl-legal-consent">
                {lt('我已閱讀並同意', '我已閱讀並同意')}
              </label>
              {/* 條款／隱私維持另開：同分頁會丟掉這張尚未送出的首次登入表單。不用 openExternal（那是外站共用分頁）。 */}
              <a href="/terms" target="_blank" rel="noopener noreferrer">
                {lt('服務條款', '服務條款')}
              </a>{' '}
              {lt('與', '與')}{' '}
              <a href="/privacy" target="_blank" rel="noopener noreferrer">
                {lt('隱私權政策', '隱私權政策')}
              </a>
              <p>
                {lt(
                  '包含個人資料蒐集、處理與利用告知；勾選後按下下方按鈕，即表示同意平台依上述條款處理資料。',
                  '包含個人資料蒐集、處理與利用告知；勾選後按下下方按鈕，即表示同意平台依上述條款處理資料。',
                )}
              </p>
            </div>
          </div>}
          <div class="fl-action-buttons">
            <button
              type="button"
              class="fl-secondary-btn"
              disabled={pending}
              onClick={handleDismiss}
            >
              {lt('稍後填寫', '稍後填寫')}
            </button>
            <ActionRingButton
              control={submitRing}
              busyLabel={lt('儲存中...', '儲存中...')}
              type="button"
              class="primary-btn fl-submit-btn"
              disabled={pending}
              onClick={handleSubmit}
            >
              {pending ? lt('儲存中...', '儲存中...') : eventOnly ? lt('儲存', '儲存') : lt('同意並送出', '同意並送出')}
            </ActionRingButton>
          </div>
        </div>
        {showScrollHint ? (
          <div class="fl-scroll-hint">
            <button type="button" class="fl-scroll-hint__btn" onClick={scrollFormToEnd}>
              <svg
                class="fl-scroll-hint__arrow"
                viewBox="0 0 12 12"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M2 4.25 L6 8.25 L10 4.25"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span class="fl-scroll-hint__label">{lt('還有欄位', '還有欄位')}</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
