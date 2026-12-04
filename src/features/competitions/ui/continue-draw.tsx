// 籤位模型 S2「繼續抽籤」列（顧問 §3.1111 條件①）：已鎖定但還有組待抽籤時，報隊管理頁與主辦卡都畫這一列，
// 按下呼叫 lockRosters（已鎖定時＝接續補位）。沿用既有 class，不加新樣式。
import type { JSX } from 'preact';
import { Button } from '@/ui/Button';

export function ContinueDraw({ label, count, busy, disabled, onDraw }: {
  label: (key: string, params?: Record<string, string | number>) => string;
  /** 待抽籤的組數（>0 才畫）。 */
  count: number;
  busy: boolean;
  disabled?: boolean;
  onDraw: () => void;
}): JSX.Element {
  return (
    <div class="cps-head-row" data-continue-draw>
      <span class="cps-note">{label('drawPendingN', { n: count })}</span>
      <Button variant="primary" size="sm" loading={busy} disabled={disabled} onClick={onDraw}>{label('drawContinue')}</Button>
    </div>
  );
}
