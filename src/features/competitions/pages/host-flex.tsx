// 賽程管理上的整天順延與兩場對調。改期仍留在場次列的底頁。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/Select';
import { Textarea } from '@/ui/Textarea';
import { toast } from '@/ui/Toast';
import { boundedReason } from '../data/host-write';
import { slotNamer } from '../data/side-label';
import {
  clashSentence,
  matchPickLabel,
  movableOnDay,
  nextCalendarDay,
  shiftDayChoices,
  shiftDayLabel,
  shiftMovesLater,
  swappableMatches,
  swapPreview,
  type ScheduleClash,
} from '../data/flex-schedule';
import type { MatchDoc } from '../data/types';
import type { CompetitionsT } from '../i18n';
import { reasonText } from '../ui/feedback';
import { DateField } from '../ui/fields';
import { CpCard } from '../ui/shell';

export interface ShiftRequest {
  fromDate: string;
  toDate: string;
  reason: string;
  force: boolean;
}

export interface SwapRequest {
  mtIdA: string;
  mtIdB: string;
  expectedRevA: number;
  expectedRevB: number;
  reason: string;
  force: boolean;
}

/** 順延、對調的結果。成功才清表單；撞期失敗把衝突帶回來畫警示。 */
export type FlexWriteResult =
  | { ok: true }
  | { ok: false; clash: ScheduleClash | null };

type FlexPanel = 'shift' | 'swap';
const FLEX_IDS: Record<FlexPanel, { toggle: string; card: string }> = {
  shift: { toggle: 'cp-flex-shift-toggle', card: 'cp-flex-shift' },
  swap: { toggle: 'cp-flex-swap-toggle', card: 'cp-flex-swap' },
};

function reject(ct: CompetitionsT, reason: string, params?: Record<string, number>): void {
  toast.show({ message: reasonText(ct, reason, params), tone: 'error' });
}

export function HostFlexCards({
  ct,
  matches,
  weekdays,
  busy,
  onShift,
  onSwap,
  onOpen,
  board,
}: {
  ct: CompetitionsT;
  matches: readonly MatchDoc[];
  weekdays: readonly string[];
  busy: boolean;
  onShift: (input: ShiftRequest) => Promise<FlexWriteResult>;
  onSwap: (input: SwapRequest) => Promise<FlexWriteResult>;
  /** 展開或點進順延、對調卡片時呼叫，父層用來清掉上一則成功公告。 */
  onOpen?: () => void;
  /** 矮板（新外觀卡 4-B）：與兩顆工具鈕放在同一片玻璃頂部；展開的卡接在這一片正下方。 */
  board?: JSX.Element | null;
}): JSX.Element {
  const choices = shiftDayChoices(matches);
  const rows = swappableMatches(matches);
  const [fromPick, setFromPick] = useState('');
  const [toDate, setToDate] = useState('');
  const [shiftReason, setShiftReason] = useState('');
  const [shiftClash, setShiftClash] = useState<ScheduleClash | null>(null);
  const [pickA, setPickA] = useState('');
  const [pickB, setPickB] = useState('');
  const [swapReason, setSwapReason] = useState('');
  const [swapClash, setSwapClash] = useState<ScheduleClash | null>(null);
  // 站長「畫面要簡潔」：兩張表單預設收合成按鈕，一次只開一張；送出成功或取消後收回。
  const [open, setOpen] = useState<FlexPanel | null>(null);
  // 送出中的是哪一顆（順延／強制順延／對調／強制對調）：只讓那顆轉圈，busy 只負責停用
  const [sending, setSending] = useState<'shift' | 'shift-force' | 'swap' | 'swap-force' | null>(null);
  const focusAfter = useRef<string | null>(null);

  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target) document.querySelector<HTMLElement>(target)?.focus();
  }, [open]);

  function openPanel(next: FlexPanel): void {
    if (open === next) {
      closePanel(next);
      return;
    }
    focusAfter.current = `#${FLEX_IDS[next].card} select`;
    setOpen(next);
    onOpen?.();
  }

  function closePanel(from: FlexPanel): void {
    focusAfter.current = `#${FLEX_IDS[from].toggle}`;
    setOpen(null);
  }

  function resetShift(): void {
    setFromPick('');
    setToDate('');
    setShiftReason('');
    setShiftClash(null);
  }

  function resetSwap(): void {
    setPickA('');
    setPickB('');
    setSwapReason('');
    setSwapClash(null);
  }

  const fromDate = choices.some((choice) => choice.date === fromPick) ? fromPick : (choices[0]?.date ?? '');
  const idA = rows.some((match) => match.id === pickA) ? pickA : (rows[0]?.id ?? '');
  const idB = rows.some((match) => match.id === pickB) ? pickB : (rows.find((match) => match.id !== idA)?.id ?? '');
  const affected = fromDate ? movableOnDay(matches, fromDate).length : 0;
  const matchA = rows.find((match) => match.id === idA) ?? null;
  const matchB = rows.find((match) => match.id === idB) ?? null;
  const shiftHit = shiftClash ? matches.find((match) => match.id === shiftClash.mtId) : undefined;
  const swapHit = swapClash ? matches.find((match) => match.id === swapClash.mtId) : undefined;

  // 送出鈕不算「打開面板」。成功後那一下點擊不該把剛發布的公告提示清掉。
  function opened(event: { target: EventTarget | null }): void {
    const node = event.target;
    if (node instanceof Element && node.closest('button')) return;
    onOpen?.();
  }

  async function sendShift(force: boolean): Promise<void> {
    if (busy || !fromDate) return;
    if (!toDate.trim()) {
      reject(ct, 'FIELD_REQUIRED');
      return;
    }
    if (!shiftMovesLater(fromDate, toDate)) {
      reject(ct, 'FIELD_RANGE');
      return;
    }
    const problem = boundedReason(shiftReason, 2, 100);
    if (problem) {
      reject(ct, problem, problem === 'FIELD_LENGTH' ? { min: 2, max: 100 } : undefined);
      return;
    }
    setSending(force ? 'shift-force' : 'shift');
    let result: FlexWriteResult;
    try {
      result = await onShift({
        fromDate,
        toDate,
        reason: shiftReason.trim(),
        force,
      });
    } finally {
      setSending(null);
    }
    // 成功後清掉來源、目標日與理由。否則再按一次會把下一天搬到同一個目標日，並再發一則公告。
    if (result.ok) {
      resetShift();
      closePanel('shift');
      return;
    }
    setShiftClash(result.clash);
  }

  async function sendSwap(force: boolean): Promise<void> {
    if (busy || !matchA || !matchB) return;
    if (matchA.id === matchB.id) {
      reject(ct, 'FIELD_RANGE');
      return;
    }
    const problem = boundedReason(swapReason, 2, 100);
    if (problem) {
      reject(ct, problem, problem === 'FIELD_LENGTH' ? { min: 2, max: 100 } : undefined);
      return;
    }
    setSending(force ? 'swap-force' : 'swap');
    let result: FlexWriteResult;
    try {
      result = await onSwap({
        mtIdA: matchA.id,
        mtIdB: matchB.id,
        expectedRevA: matchA.rev,
        expectedRevB: matchB.rev,
        reason: swapReason.trim(),
        force,
      });
    } finally {
      setSending(null);
    }
    // 對調成功後清掉理由與選取，避免同一對再送一次。
    if (result.ok) {
      resetSwap();
      closePanel('swap');
      return;
    }
    setSwapClash(result.clash);
  }

  const showShift = choices.length > 0;
  const showSwap = rows.length >= 2;

  return (
    <>
      {board || showShift || showSwap ? (
        <section class={showShift || showSwap ? 'd2-hero' : 'd2-hero d2-hero--bare'}>
        {board}
        {showShift || showSwap ? (
        <div class="d2-foot cph-tools">
          {showShift ? (
            <Button
              id={FLEX_IDS.shift.toggle}
              variant="secondary"
              size="sm"
              disabled={busy}
              aria-expanded={open === 'shift'}
              aria-controls={FLEX_IDS.shift.card}
              onClick={() => openPanel('shift')}
            >
              {ct('shiftDay')}
            </Button>
          ) : null}
          {showSwap ? (
            <Button
              id={FLEX_IDS.swap.toggle}
              variant="secondary"
              size="sm"
              disabled={busy}
              aria-expanded={open === 'swap'}
              aria-controls={FLEX_IDS.swap.card}
              onClick={() => openPanel('swap')}
            >
              {ct('swapTwo')}
            </Button>
          ) : null}
        </div>
        ) : null}
        </section>
      ) : null}
      {showShift && open === 'shift' ? (
        <div id={FLEX_IDS.shift.card} onClick={opened} onFocusCapture={opened}>
        <CpCard class="cph-flex">
          <h3 class="cpm-h">{ct('shiftDay')}</h3>
          <div class="cps-fields">
            <Select
              label={ct('schedMatchDay')}
              value={fromDate}
              disabled={busy}
              onValueChange={(value) => {
                setFromPick(value);
                setToDate((current) => (shiftMovesLater(value, current) ? current : ''));
                setShiftClash(null);
              }}
              options={choices.map((choice) => ({
                value: choice.date,
                label: shiftDayLabel(choice.date, choice.count, weekdays, ct('matchUnit')),
              }))}
            />
            <DateField
              id="cp-shift-date"
              label={ct('newDate')}
              value={toDate}
              disabled={busy}
              min={nextCalendarDay(fromDate)}
              onValueChange={(value) => {
                setToDate(value);
                setShiftClash(null);
              }}
            />
            <p class="cpm-preview cph-effect">{ct('affected', { n: affected })}</p>
            <Textarea
              label={ct('shiftReason')}
              hint={ct('flexReasonPublic')}
              required
              value={shiftReason}
              maxLength={100}
              rows={2}
              variant="fixed"
              disabled={busy}
              onValueChange={(value) => {
                setShiftReason(value);
                setShiftClash(null);
              }}
            />
            {shiftClash ? (
              <p class="cpm-warn" role="alert">
                {clashSentence(shiftHit, shiftClash.type, ct('clashTeam'), ct('clashVenue'), ct('vsWord'), slotNamer(ct))}
              </p>
            ) : null}
            <div class="cph-split">
              <Button variant="secondary" class="cph-narrow" disabled={busy} onClick={() => { resetShift(); closePanel('shift'); }}>{ct('cancel')}</Button>
              <Button variant="primary" disabled={busy} loading={sending === 'shift'} onClick={() => { void sendShift(false); }}>{ct('shiftOk')}</Button>
              {shiftClash ? (
                <Button variant="secondary" disabled={busy} loading={sending === 'shift-force'} onClick={() => { void sendShift(true); }}>{ct('forceShift')}</Button>
              ) : null}
            </div>
          </div>
        </CpCard>
        </div>
      ) : null}
      {showSwap && open === 'swap' ? (
        <div id={FLEX_IDS.swap.card} onClick={opened} onFocusCapture={opened}>
        <CpCard class="cph-flex">
          <h3 class="cpm-h">{ct('swapTwo')}</h3>
          <div class="cps-fields">
            <Select
              label={ct('swapFirst')}
              value={idA}
              disabled={busy}
              onValueChange={(value) => {
                setPickA(value);
                setSwapClash(null);
              }}
              options={rows.map((match) => ({ value: match.id, label: matchPickLabel(match, ct('vsWord'), slotNamer(ct)) }))}
            />
            <Select
              label={ct('swapSecond')}
              value={idB}
              disabled={busy}
              onValueChange={(value) => {
                setPickB(value);
                setSwapClash(null);
              }}
              options={rows.map((match) => ({ value: match.id, label: matchPickLabel(match, ct('vsWord'), slotNamer(ct)) }))}
            />
            {matchA && matchB && matchA.id !== matchB.id ? (
              <>
                <p class="cpm-swap">{swapPreview(matchA, matchB, ct('timeTbd'), ct('vsWord'), slotNamer(ct))}</p>
                <p class="cpm-swap">{swapPreview(matchB, matchA, ct('timeTbd'), ct('vsWord'), slotNamer(ct))}</p>
              </>
            ) : null}
            <Textarea
              label={ct('swapReason')}
              hint={ct('flexReasonPublic')}
              required
              value={swapReason}
              maxLength={100}
              rows={2}
              variant="fixed"
              disabled={busy}
              onValueChange={(value) => {
                setSwapReason(value);
                setSwapClash(null);
              }}
            />
            {swapClash ? (
              <p class="cpm-warn" role="alert">
                {clashSentence(swapHit, swapClash.type, ct('clashTeam'), ct('clashVenue'), ct('vsWord'), slotNamer(ct))}
              </p>
            ) : null}
            <div class="cph-split">
              <Button variant="secondary" class="cph-narrow" disabled={busy} onClick={() => { resetSwap(); closePanel('swap'); }}>{ct('cancel')}</Button>
              <Button variant="primary" disabled={busy} loading={sending === 'swap'} onClick={() => { void sendSwap(false); }}>{ct('swapOk')}</Button>
              {swapClash ? (
                <Button variant="secondary" disabled={busy} loading={sending === 'swap-force'} onClick={() => { void sendSwap(true); }}>{ct('forceSwap')}</Button>
              ) : null}
            </div>
          </div>
        </CpCard>
        </div>
      ) : null}
    </>
  );
}
