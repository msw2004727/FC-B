/**
 * 名單球衣手動分隊選單：照 A `event-team-split.js#_tsToggleJerseyPicker`。
 * 點球衣不開名片，改在球衣右側滑出各隊球衣＋「✕ 取消分配」；右側放不下時往左翻。
 * 站長 12-14：改直式選單（球衣＋隊名，每列 44px），隊名依色票八色六語；上下超出畫面時往內推。
 * 選單掛在 body（A 2026-04-30：避免被名單表格裁切），外框加 .legacy-ui 讓 activity.css 的 .jersey-picker 樣式套得到。
 */
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { SplitTeam } from '../data/team-split';
import { teamLabel, teamSplitText } from '../data/team-split-labels';
import { Jersey } from './legacy/TeamSplitSection';
import { lt } from '@/i18n/i18n';

// 照 A：全站同時只開一個選單；開新的先收起舊的。
let closeOpenPicker: (() => void) | null = null;

interface PickerAnchor {
  left: number;
  right: number;
  mid: number;
}

export function RosterJerseyPicker({ teams, children, onPick }: {
  teams: readonly SplitTeam[];
  /** 名單上原本的球衣圖示。 */
  children: JSX.Element;
  /** null＝取消分配。 */
  onPick: (teamKey: string | null) => void;
}): JSX.Element {
  const [anchor, setAnchor] = useState<PickerAnchor | null>(null);
  const [flip, setFlip] = useState(false);
  const [top, setTop] = useState(0);
  const [shown, setShown] = useState(false);
  const tapRef = useRef<HTMLSpanElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  function close(): void {
    setAnchor(null);
    setShown(false);
    setFlip(false);
    setTop(0);
  }

  function toggle(event: Event): void {
    event.stopPropagation();
    if (anchor) {
      close();
      return;
    }
    const rect = tapRef.current?.getBoundingClientRect();
    if (!rect) return;
    closeOpenPicker?.();
    setAnchor({ left: rect.left, right: rect.right, mid: rect.top + rect.height / 2 });
  }

  useLayoutEffect(() => {
    if (!anchor) return undefined;
    const width = pickerRef.current?.scrollWidth || 0;
    const spaceRight = window.innerWidth - anchor.right - 8;
    setFlip(width > spaceRight && anchor.left > width + 8);
    // 選單以球衣為中心；碰到畫面上下緣時往內推，不讓選項被切掉。
    const height = pickerRef.current?.offsetHeight || 0;
    const centered = anchor.mid - height / 2;
    setTop(Math.max(8, Math.min(centered, window.innerHeight - height - 8)));
    // 鍵盤開啟時焦點移進選單（選單掛在 body 最後，否則 Tab 很難到）。
    pickerRef.current?.querySelector<HTMLElement>('.jersey-pick-item')?.focus({ preventScroll: true });
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, [anchor]);

  useEffect(() => {
    if (!anchor) return undefined;
    const onDocumentClick = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (layerRef.current?.contains(target) || tapRef.current?.contains(target))) return;
      close();
    };
    // 選單是 fixed 定位，頁面捲動或改變視窗大小後位置會偏，直接收起；選單本身的橫向捲動不算。
    const onMove = (event: Event): void => {
      // resize／視窗捲動的 target 是 window，不是 Node。
      const target = event.target;
      if (target instanceof Node && layerRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      close();
      tapRef.current?.focus();
    };
    closeOpenPicker = close;
    const timer = setTimeout(() => document.addEventListener('click', onDocumentClick), 0);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    document.addEventListener('keydown', onKey);
    return () => {
      if (closeOpenPicker === close) closeOpenPicker = null;
      clearTimeout(timer);
      document.removeEventListener('click', onDocumentClick);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor]);

  function pick(event: Event, teamKey: string | null): void {
    event.stopPropagation();
    close();
    onPick(teamKey);
  }

  function item(key: string, title: string, teamKey: string | null, jersey: JSX.Element): JSX.Element {
    return (
      <div
        key={key}
        class={`jersey-pick-item${teamKey === null ? ' jersey-pick-item--cancel' : ''}`}
        role="button"
        tabIndex={0}
        title={title}
        aria-label={title}
        onClick={event => pick(event, teamKey)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            pick(event, teamKey);
          }
        }}
      >
        {jersey}
        <span class="jersey-pick-label" aria-hidden="true">{title}</span>
      </div>
    );
  }

  return (
    <>
      <span
        ref={tapRef}
        class="uc-jersey-tap"
        role="button"
        tabIndex={0}
        aria-label={lt('選擇隊伍')}
        aria-haspopup="true"
        aria-expanded={anchor ? 'true' : 'false'}
        onClick={toggle}
        onKeyDown={event => {
          // 其他鍵（含 Esc）照常冒泡；外層名片只認 Enter／Space。
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggle(event);
          }
        }}
      >
        {children}
      </span>
      {anchor && createPortal(
        <div ref={layerRef} class="legacy-ui legacy-chrome">
          <div
            class="jersey-picker-anchor"
            style={`left:${Math.round(flip ? anchor.left : anchor.right)}px;top:${Math.round(top || anchor.mid)}px`}
          >
            <div
              ref={pickerRef}
              class={`jersey-picker${flip ? ' flip' : ''}${shown ? ' open' : ''}`}
              data-testid="roster-jersey-picker"
            >
              {teams.map(team => item(
                team.key,
                teamLabel(team),
                team.key,
                <Jersey color={team.color} letter={team.key} width={26} ariaLabel={teamLabel(team)} />,
              ))}
              {item('__cancel', teamSplitText('unassign'), null,
                <Jersey color="" letter="✕" width={26} ariaLabel={teamSplitText('unassign')} />)}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
