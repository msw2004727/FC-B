// 放大成員卡的「賽事數據」區（計畫書 v2.1 §5.3、§4.6）：六邊形＋一列小數字。
// 內嵌 SVG，不引入圖表套件；軸名用 HTML 疊在圖上，才能放「?」按鈕（站長 12-07；下方數字列不放）。
// reg = 0 照畫底網與軸名、不畫落點，中央一行「尚無站內賽事紀錄」（站長 12-07）。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { useT } from '@/i18n/i18n';
// 站內說明按鈕與說明彈窗（.edu-info-overlay／.edu-info-dialog）；樣式限定在 .legacy-ui 內，彈窗外包一層。
import '@/styles/legacy/edu-info-btn.css';
import { MEMBER_FIGURES, memberStat, type HexAxisView, type MemberStats } from '../../comp-stats/member-hex';
import { compStatHelpKeys, type CompStatHelpKeys } from '../../comp-stats/comp-stat-help';
import { HoloLayers } from '@/ui/HoloFoil';

export interface TeamMemberCompView {
  stats: MemberStats;
  axes: readonly HexAxisView[];
}

const W = 280;
const H = 222;
const CX = 140;
const CY = 110;
const R = 66;

function pt(i: number, n: number, r: number): [number, number] {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return [CX + Math.cos(a) * R * r, CY + Math.sin(a) * R * r];
}

const poly = (n: number, rs: (i: number) => number): string =>
  Array.from({ length: n }, (_, i) => pt(i, n, rs(i)).map((v) => v.toFixed(1)).join(',')).join(' ');

const pct = (v: number, of: number): string => `${((v / of) * 100).toFixed(2)}%`;

function formatValue(code: string, v: number | null): string {
  if (v === null) return '—';
  if (code === 'gpa') return v.toFixed(2);
  if (code === 'wr' || code === 'csr') return `${v}%`;
  return String(v);
}

function HelpButton({ label, onOpen }: { label: string; onOpen: () => void }): JSX.Element {
  return (
    <button type="button" class="mz-help" aria-label={label} title={label} onClick={onOpen}>?</button>
  );
}

function HelpDialog({ help, host, onClose }: { help: CompStatHelpKeys; host: Element; onClose: () => void }): JSX.Element {
  const t = useT();
  const title = t(help.titleKey);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const okRef = useRef<HTMLButtonElement>(null);
  // useLayoutEffect：彈窗畫出來的同一刻就攔 Esc；改用 useEffect 會晚一幀，那一幀按 Esc 會變成關掉放大卡（無頭 Chromium 實測）。
  useLayoutEffect(() => {
    // 關閉後焦點回到按下的「?」（Flash 審 F7）。
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    okRef.current?.focus();
    const release = pushOverlay(() => {
      closeRef.current();
      return true;
    });
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        closeRef.current();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      release();
      document.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  // 掛在放大卡面板裡：放大卡是 showModal 的最上層，掛 body 會被蓋住且不能點。
  return createPortal(
    <div class="legacy-ui mz-help-layer">
      <div class="edu-info-overlay" onClick={(ev) => { if (ev.target === ev.currentTarget) onClose(); }}>
        <div class="edu-info-dialog" role="dialog" aria-modal="true" aria-label={title}>
          <div class="edu-info-dialog-title">{title}</div>
          <div class="edu-info-dialog-body">
            {help.formulaKey && <p class="mz-help-formula">{t(help.formulaKey)}</p>}
            {t(help.bodyKey).split('\n').map((line) => <p key={line} class="mz-help-line">{line}</p>)}
          </div>
          <button ref={okRef} type="button" class="primary-btn mz-help-ok" onClick={onClose}>{t('clubs.compStats.ok')}</button>
        </div>
      </div>
    </div>,
    host,
  );
}

function HexChart({ axes, label, onHelp }: { axes: readonly HexAxisView[]; label: string; onHelp: (code: string) => void }): JSX.Element {
  const t = useT();
  const n = axes.length;
  const empty = axes.every((a) => a.value === null);
  return (
    <div class="mz-hex-wrap">
      <svg class="mz-hex" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[1 / 3, 2 / 3, 1].map((r) => (
          <polygon key={r} class={`mz-hex-ring${r === 1 ? ' is-outer' : ''}`} points={poly(n, () => r)} />
        ))}
        {axes.map((_, i) => {
          const [x, y] = pt(i, n, 1);
          return <line key={i} class="mz-hex-spoke" x1={CX} y1={CY} x2={x.toFixed(1)} y2={y.toFixed(1)} />;
        })}
        {!empty && <polygon class="mz-hex-area" points={poly(n, (i) => axes[i]?.r ?? 0)} />}
        {!empty && axes.map((a, i) => {
          if (a.value === null) return null;
          const [x, y] = pt(i, n, a.r);
          return <circle key={a.code} class="mz-hex-dot" cx={x.toFixed(1)} cy={y.toFixed(1)} r="2.75" />;
        })}
      </svg>
      {empty && <span class="mz-hex-empty">{t('clubs.compStats.empty')}</span>}
      {axes.map((a, i) => {
        const [vx, vy] = pt(i, n, 1);
        const dx = vx - CX;
        const side = Math.abs(dx) < 1 ? (vy < CY ? 'top' : 'bottom') : dx > 0 ? 'right' : 'left';
        const x = side === 'right' ? vx + 8 : side === 'left' ? vx - 8 : vx;
        const y = side === 'top' ? vy - 6 : side === 'bottom' ? vy + 6 : vy;
        const name = t(`clubs.compStats.stat.${a.code}`);
        return (
          <div key={a.code} class={`mz-hex-label is-${side}`} style={{ left: pct(x, W), top: pct(y, H) }}>
            <span class="mz-hex-name">
              {name}
              {compStatHelpKeys(a.code) && <HelpButton label={name} onOpen={() => onHelp(a.code)} />}
            </span>
            <span class="mz-hex-value">{formatValue(a.code, a.value)}</span>
          </div>
        );
      })}
    </div>
  );
}

export function TeamMemberCompStats({ view }: { view: TeamMemberCompView }): JSX.Element {
  const t = useT();
  const title = t('clubs.compStats.title');
  const ref = useRef<HTMLElement>(null);
  const [helpKey, setHelpKey] = useState<string | null>(null);
  const help = helpKey ? compStatHelpKeys(helpKey) : null;
  const host = ref.current?.closest('.ui-modal__panel') ?? (typeof document !== 'undefined' ? document.body : null);
  return (
    <section ref={ref} class="mz-comp holo-host" aria-label={title}>
      <h3 class="mz-comp-title">
        {title}
        <HelpButton label={title} onOpen={() => setHelpKey('hex')} />
      </h3>
      <HexChart axes={view.axes} label={title} onHelp={setHelpKey} />
      <dl class="mz-figs">
        {MEMBER_FIGURES.map((code) => (
          <div key={code} class={`mz-fig is-${code}`}>
            <dt class="mz-fig-k">{t(`clubs.compStats.fig.${code}`)}</dt>
            <dd class="mz-fig-v">{memberStat(code, view.stats) ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <HoloLayers />
      {help && host && <HelpDialog help={help} host={host} onClose={() => setHelpKey(null)} />}
    </section>
  );
}
