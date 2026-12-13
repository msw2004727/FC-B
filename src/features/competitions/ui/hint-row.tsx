// 主辦專用卡入口列＋說明小字（站長 12-08 看預覽選寫法 A「關鍵字」並同意施工）。
// Button 的 children 只收字串，這裡用 Action 組同一套 ui-button 外觀，標題下多一行 .cph-hint 小字。
// 說明是「・」分隔的關鍵字；每個詞包 .ui-nobr，真的放不下（放大字級）時只在「・」處換行，不拆詞
// （.cps-root 的按鈕標題是 nowrap，小字在 competitions.css 改回 normal 才換得了行）。
// 可及名稱維持只有標題（aria-label），小字用 aria-describedby 當說明，讀屏照樣會念。
// state（主辦卡開賽前四步，站長 12-09）：「已完成／尚未完成」放在 hidden 節點，只接進 aria-describedby 讓讀屏唸，畫面不顯示（CSS 0 B）。
// need（站長 12-09 看預覽選 A）：說明是「還差：…」時加 .cph-need，小字包成淡琥珀色膠囊（沿用 --color-warning-bg／-fg）。
import type { JSX } from 'preact';
import { useId } from 'preact/hooks';
import { Action } from '@/ui/action';
import { Text } from '@/ui/Text';
import { NextIcon } from './shell';

export function HintRow({ label, hint, icon, onClick, style, state, need, id }: {
  label: string;
  hint: string;
  icon: JSX.Element;
  onClick: () => void;
  /** 行內樣式（主辦卡「賽前設定」展開後的子層導線，cp-host 第 2 批） */
  style?: string;
  /** 讀屏額外唸的完成狀態（看不到） */
  state?: string;
  /** 說明是缺項（「還差：…」），畫成淡色膠囊 */
  need?: boolean;
  /** 給收合鈕的 aria-controls 指向（主辦卡「賽前設定」的子項） */
  id?: string;
}): JSX.Element {
  const hintId = useId();
  const stateId = useId();
  const words = hint.split('・');
  return (
    <Action id={id} class="ui-button ui-button--ghost ui-button--md" style={style} aria-label={label} aria-describedby={state ? `${stateId} ${hintId}` : hintId} onClick={onClick}>
      <span class="ui-button__icon" aria-hidden="true">{icon}</span>
      <span class="ui-button__label">
        <Text>{label}</Text>
        <span class={need ? 'cph-hint cph-need' : 'cph-hint'} id={hintId}>
          <span class="cps-line">
            {words.map((word, i) => <span class="ui-nobr" key={i}>{word}{i < words.length - 1 ? '・' : ''}</span>)}
          </span>
        </span>
      </span>
      <span class="ui-button__icon" aria-hidden="true"><NextIcon /></span>
      {state ? <span id={stateId} hidden>{state}</span> : null}
    </Action>
  );
}
