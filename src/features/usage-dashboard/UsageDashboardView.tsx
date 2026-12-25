// 使用分析頁的畫面（資料由外面給）：五個頁籤，沿用營運儀表的卡片與按鈕樣式。
import '../ops-dashboard/ops-dashboard.css';
import './usage-dashboard.css';
import type { ComponentChildren, JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PageSpinner } from '@/ui/PageSpinner';
import {
  delta, failRows, featureRows, flows, get, pageRows, platformRows, PLATFORMS, reasonRows, returnRate, scoped, show, staticRows,
  type CatalogEvents, type Flow, type Platform, type Row, type UsageWindow,
} from './usage-view';
import { NotifyCards, TextBlockedCard, type NotifyStats, type TextBlocked } from './NotifyCards';
import { boardT } from '../ops-dashboard/board/board-strings';
import { usageT as t, useUsageT, type UsageStringKey } from './usage-strings';

export type UsageTab = 'home' | 'pages' | 'flows' | 'features' | 'notify' | 'fails';
const TABS: UsageTab[] = ['home', 'pages', 'flows', 'features', 'notify', 'fails'];
export const PERIODS = [7, 28, 90] as const;
export type Period = (typeof PERIODS)[number];

export interface UsageHealth { when: string; batches: number; stale: boolean }
export interface UsageViewProps {
  /** undefined＝讀取中；null＝還沒有任何一份彙總（剛開始統計）。 */
  window: UsageWindow | null | undefined;
  failed: boolean;
  onRetry: () => void;
  events: CatalogEvents;
  health: UsageHealth | null;
  period: Period;
  onPeriod: (period: Period) => void;
  initialTab?: UsageTab;
  /** 後端開始提供推播統計才有「通知」分頁；undefined＝沒有這一頁。 */
  notify?: NotifyStats;
  /** 文字被擋的次數；undefined＝後端還沒提供，不顯示。 */
  textBlocked?: TextBlocked | null;
  /** 新的期間列（7～90 天、全部、自訂）；沒給就用原本三顆。 */
  rangeBar?: ComponentChildren;
}

function Delta({ value, goodUp = true }: { value: number | null; goodUp?: boolean }): JSX.Element {
  if (value === null) return <span class="od-delta na">—</span>;
  if (value === 0) return <span class="od-delta flat">{t('flat')}</span>;
  return <span class={value > 0 === goodUp ? 'od-delta good' : 'od-delta bad'}>{value > 0 ? '▲' : '▼'}{Math.abs(value)}%</span>;
}

function Card({ title, right, children }: { title: string; right?: ComponentChildren; children: ComponentChildren }): JSX.Element {
  return (
    <section class="od-card ua-card">
      <div class="ua-head"><h3>{title}</h3>{right}</div>
      {children}
    </section>
  );
}

const Bar = ({ ratio }: { ratio: number }): JSX.Element => (
  <span class="ua-bar" aria-hidden="true"><i style={{ width: `${Math.max(ratio > 0 ? 1.5 : 0, ratio * 100)}%` }} /></span>
);

/** 先列 10 筆，其餘按了才展開。 */
function Rows({ rows, empty, showDelta = true, goodUp }: { rows: Row[]; empty: string; showDelta?: boolean; goodUp?: boolean }): JSX.Element {
  const [all, setAll] = useState(false);
  if (!rows.length) return <div class="od-note">{empty}</div>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <>
      <ul class={showDelta ? 'ua-rows' : 'ua-rows ua-plain'}>
        {(all ? rows : rows.slice(0, 10)).map((r) => (
          <li key={r.key}>
            <span class="ua-name">{r.name}</span>
            <span class="ua-val">{show(r.value)}</span>
            {showDelta && <Delta value={r.delta} goodUp={goodUp} />}
            {r.stay ? <Stay parts={r.stay} width={r.value / max} /> : <Bar ratio={Math.max(0, r.value) / max} />}
          </li>
        ))}
      </ul>
      {rows.length > 10 && <button type="button" class="ua-more" onClick={() => setAll(!all)}>{all ? t('collapse') : t('showAll', { count: rows.length })}</button>}
    </>
  );
}

function Names({ names }: { names: string[] }): JSX.Element {
  const [all, setAll] = useState(false);
  if (!names.length) return <div class="od-note">{t('allUsed')}</div>;
  return (
    <>
      <ul class="ua-none">{(all ? names : names.slice(0, 10)).map((n) => <li key={n}>{n}</li>)}</ul>
      {names.length > 10 && <button type="button" class="ua-more" onClick={() => setAll(!all)}>{all ? t('collapse') : t('showAll', { count: names.length })}</button>}
    </>
  );
}

function Stay({ parts, width }: { parts: [number, number, number]; width: number }): JSX.Element {
  const names = [t('stay.a'), t('stay.b'), t('stay.c')];
  const sum = parts[0] + parts[1] + parts[2];
  const text = parts.map((v, i) => `${names[i]} ${Math.round((v / sum) * 100)}%`).join(', ');
  return (
    <span class="ua-bar" role="img" aria-label={text} title={text}>
      <span class="ua-stay" style={{ width: `${Math.max(1.5, width * 100)}%` }}>
        {parts.map((v, i) => <i key={names[i]} data-stay={i} style={{ flexGrow: v }} />)}
      </span>
    </span>
  );
}

const METRICS = ['visit', 'dev_day'] as const;
const H = 132;

function Trend({ series }: { series: UsageWindow['series'] }): JSX.Element {
  const [metric, setMetric] = useState<(typeof METRICS)[number]>('visit');
  const [at, setAt] = useState<number | null>(null);
  // 依實際寬度畫，寬螢幕時字才不會跟著放大。
  const box = useRef<SVGSVGElement>(null);
  const [W, setW] = useState(328);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = (): void => setW(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    fit();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const vals = series.map((p) => (p.m ? get(p.m, metric) : null));
  const top = Math.max(4, ...vals.map((v) => v ?? 0));
  const step = 10 ** Math.floor(Math.log10(top));
  const max = [1, 2, 4, 6, 8, 10].map((m) => m * step).find((m) => m >= top) ?? top;
  const x = (i: number): number => 34 + (i / Math.max(1, vals.length - 1)) * (W - 42);
  const y = (v: number): number => 10 + (1 - Math.max(0, v) / max) * (H - 32);
  // 缺一天就斷開，不連過去。
  let pen = false;
  const line = vals.map((v, i) => {
    if (v === null) { pen = false; return ''; }
    const cmd = `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
    return cmd;
  }).join('');
  const last = vals.length - 1;
  const pos = at ?? last;
  const day = (i: number): string => (series[i]?.d ?? '').slice(5).replace('-', '/');
  const move = (e: JSX.TargetedPointerEvent<SVGSVGElement>): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round((((e.clientX - r.left) / r.width) * W - 34) / (W - 42) * last);
    setAt(Math.min(last, Math.max(0, i)));
  };
  return (
    <section class="od-card ua-card">
      <div class="ua-head">
        <div class="ua-chips" role="group" aria-label={t('metric')}>
          {METRICS.map((k) => <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}>{t(`metric.${k}`)}</button>)}
        </div>
        <span class="ua-read" aria-live="polite">{day(pos)}<b>{vals[pos] === null ? '—' : show(vals[pos] ?? 0)}</b></span>
      </div>
      <svg ref={box} class="ua-trend" style={{ height: `${H}px` }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('trend')} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        {[0, max / 2, max].map((v) => (
          <g key={v}>
            <line x1="34" x2={W - 8} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x="29" y={y(v) + 3.5} text-anchor="end">{v.toLocaleString('en-US')}</text>
          </g>
        ))}
        <path d={line} fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        {at !== null && <line x1={x(pos)} x2={x(pos)} y1="10" y2={H - 22} stroke="var(--text-muted)" />}
        {vals[pos] !== null && <circle cx={x(pos)} cy={y(vals[pos] ?? 0)} r="4" fill="var(--accent)" stroke="var(--bg-card)" stroke-width="2" />}
        <text x="34" y={H - 5}>{day(0)}</text>
        <text x={x(Math.round(last / 2))} y={H - 5} text-anchor="middle">{day(Math.round(last / 2))}</text>
        <text x={W - 8} y={H - 5} text-anchor="end">{day(last)}</text>
      </svg>
    </section>
  );
}

function Home({ w, platform }: { w: UsageWindow; platform: Platform }): JSX.Element {
  const cur = scoped(w.cur, platform);
  const prev = scoped(w.prev, platform);
  const views = (c: typeof cur): number => Object.keys(c).reduce((n, k) => (k.startsWith('pv_') ? n + Math.max(0, c[k] ?? 0) : n), 0);
  const kpis: [string, string, number | null][] = [
    [t('kpi.visit'), show(get(cur, 'visit')), delta(w, get(cur, 'visit'), get(prev, 'visit'))],
    [t('kpi.dev'), show(get(cur, 'dev_day') < 0 ? -1 : Math.round(get(cur, 'dev_day') / Math.max(1, w.curDays))), delta(w, get(cur, 'dev_day'), get(prev, 'dev_day'))],
    [t('kpi.views'), show(views(cur)), delta(w, views(cur), views(prev))],
    [t('kpi.new'), show(get(cur, 'dev_new')), delta(w, get(cur, 'dev_new'), get(prev, 'dev_new'))],
  ];
  const plats = platformRows(w);
  const total = Math.max(1, get(w.cur.all, 'visit'));
  const r1 = returnRate(w, 'ret_1');
  const r7 = returnRate(w, 'ret_7');
  return (
    <>
      <div class="od-summary ua-kpis">
        {kpis.map(([label, value, d]) => (
          <div key={label} class="od-kpi">
            <div class="od-kpi-label">{label}</div>
            <div class="od-kpi-row"><span class="od-num">{value}</span><Delta value={d} /></div>
          </div>
        ))}
      </div>
      {platform === 'all' && (
        <>
          {w.series.length > 0 && <Trend series={w.series} />}
          <Card title={t('whereFrom')}>
            <ul class="ua-rows">
              {plats.map((p) => (
                <li key={p.key}>
                  <span class="ua-name">{t(`platform.${p.key}`)}</span>
                  <span class="ua-val">{show(p.value)}</span>
                  <span class="ua-pct">{p.share === null ? '—' : `${p.share}%`}</span>
                  <Bar ratio={Math.max(0, p.value) / total} />
                </li>
              ))}
            </ul>
          </Card>
          {(r1 !== null || r7 !== null) && (
            <Card title={t('back')}>
              <div class="ua-pair">
                <div><span>{t('back.1')}</span><b>{r1 === null ? '—' : `${r1}%`}</b></div>
                <div><span>{t('back.7')}</span><b>{r7 === null ? '—' : `${r7}%`}</b></div>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}

function FlowCard({ flow, open, onToggle }: { flow: Flow; open: boolean; onToggle: () => void }): JSX.Element {
  return (
    <section class="od-card ua-flow" data-open={open ? '1' : '0'}>
      <button type="button" class="ua-flow-head" aria-expanded={open} onClick={onToggle}>
        <span class="ua-name">{flow.name}</span>
        <span class="ua-rate"><small>{t('done')}</small>{flow.rate === null ? '—' : `${flow.rate}%`}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      {open && (
        <ol class="ua-steps">
          {flow.steps.map((s) => (
            <li key={s.key}>
              <span class="ua-name">{s.name}</span>
              <span class="ua-val">{show(s.value)}</span>
              <span class={s.worst ? 'ua-drop worst' : 'ua-drop'}>{s.drop === null ? '' : t('lost', { pct: s.drop })}</span>
              <Bar ratio={s.ofFirst ?? 0} />
            </li>
          ))}
        </ol>
      )}
      {open && flow.extras.length > 0 && (
        <ul class="ua-extras">{flow.extras.map((x) => <li key={x.key}><span>{x.name}</span><b>{show(x.value)}</b></li>)}</ul>
      )}
    </section>
  );
}

function Fails({ w, events, textBlocked }: { w: UsageWindow; events: CatalogEvents; textBlocked?: TextBlocked | null }): JSX.Element {
  const rows = failRows(w, events);
  return (
    <>
      <Card title={t('errors')}>
        {rows.length === 0 ? <div class="od-note">{t('noErrors')}</div> : (
          <ul class="ua-rows ua-fails">
            {rows.slice(0, 12).map((r) => (
              <li key={r.key}>
                <span class="ua-name">{r.name}</span>
                <span class="ua-val">{r.errors}<small>{t('times', { count: show(r.total) })}</small></span>
                <span class={r.high ? 'ua-pct high' : 'ua-pct'}>{r.rate >= 10 ? Math.round(r.rate) : r.rate.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {textBlocked !== undefined && <TextBlockedCard stats={textBlocked} />}
      <Card title={t('blocked')}><Rows rows={reasonRows(w, events)} empty={t('noBlocked')} goodUp={false} /></Card>
    </>
  );
}

const NOTES: Record<UsageTab, UsageStringKey[]> = {
  home: ['note.home.1', 'note.home.2', 'note.home.3', 'note.home.4'],
  pages: ['note.pages.1', 'note.pages.2'],
  flows: ['note.flows.1', 'note.flows.2', 'note.flows.3', 'note.flows.4', 'note.flows.5', 'note.flows.6', 'note.flows.7'],
  features: ['note.features.1', 'note.features.2', 'note.features.3'],
  notify: [],
  fails: ['note.fails.1', 'note.fails.2', 'note.fails.3'],
};

interface TabProps {
  w: UsageWindow;
  events: CatalogEvents;
  tab: UsageTab;
  platform: Platform;
  mode: 'top' | 'none' | 'staff';
  setMode: (mode: 'top' | 'none' | 'staff') => void;
  open: string;
  setOpen: (id: string) => void;
  notify?: NotifyStats;
  textBlocked?: TextBlocked | null;
}

function Tab({ w, events, tab, platform, mode, setMode, open, setOpen, notify, textBlocked }: TabProps): JSX.Element {
  const statics = tab === 'pages' ? staticRows(w, events) : [];
  return (
    <div class="od-grid">
      {tab === 'home' && <Home w={w} platform={platform} />}
      {tab === 'pages' && (
        <Card
          title={t('views')}
          right={platform === 'all' ? (
            <span class="ua-legend">{t('stay')}{[t('stay.a'), t('stay.b'), t('stay.c')].map((n, i) => <span key={n}><i data-stay={i} />{n}</span>)}</span>
          ) : undefined}
        >
          <Rows rows={pageRows(w, events, platform)} empty={t('noViews')} />
        </Card>
      )}
      {tab === 'pages' && platform === 'all' && statics.length > 0 && <Card title={t('statics')}><Rows rows={statics} empty="" /></Card>}
      {tab === 'flows' && flows(w, events, platform).map((f) => <FlowCard key={f.id} flow={f} open={open === f.id} onToggle={() => setOpen(open === f.id ? '' : f.id)} />)}
      {tab === 'features' && (
        <section class="od-card ua-card">
          <div class="ua-chips" role="group" aria-label={t('list')}>
            {(['top', 'none', 'staff'] as const).map((id) => (
              <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>{t(`mode.${id}`)}</button>
            ))}
          </div>
          {mode === 'none' ? (
            <Names names={featureRows(w, events, 'none').map((r) => r.name)} />
          ) : mode === 'staff' && !w.staff ? (
            <div class="od-note">{t('staff28')}</div>
          ) : (
            <Rows key={mode} rows={featureRows(w, events, mode)} empty={t('noUse')} showDelta={mode === 'top'} />
          )}
        </section>
      )}
      {tab === 'notify' && notify && <NotifyCards stats={notify} />}
      {tab === 'fails' && <Fails w={w} events={events} textBlocked={textBlocked} />}
    </div>
  );
}

export function UsageDashboardView({ window: w, failed, onRetry, events, health, period, onPeriod, initialTab = 'home', notify, textBlocked, rangeBar }: UsageViewProps): JSX.Element {
  useUsageT();
  const [tab, setTab] = useState<UsageTab>(initialTab);
  const [platform, setPlatform] = useState<Platform>('all');
  const [mode, setMode] = useState<'top' | 'none' | 'staff'>('top');
  const [open, setOpen] = useState<string>('signup');
  if (w === null && !failed) {
    return (
      <div class="od-card ua-empty">
        <b>{t('empty')}</b>
        <span>{t('emptyNote')}</span>
      </div>
    );
  }
  const tabs = notify ? TABS : TABS.filter((id) => id !== 'notify');
  // 功能與失敗只有總量，不分平台。
  const byPlatform = tab === 'home' || tab === 'pages' || tab === 'flows';
  return (
    <>
      <div class="ua-top">
        <span class={health?.stale ? 'od-updated stale' : 'od-updated'}>{health && t('updated', { when: health.when, count: health.batches.toLocaleString('en-US') })}</span>
        {byPlatform && (
          <select class="ua-select" aria-label={t('platform')} value={platform} onChange={(e) => setPlatform(e.currentTarget.value as Platform)}>
            {(['all', ...PLATFORMS] as Platform[]).map((p) => <option key={p} value={p}>{t(`platform.${p}`)}</option>)}
          </select>
        )}
      </div>
      {rangeBar ?? (
        <div class="od-seg ua-seg" role="group" aria-label={t('period')}>
          {PERIODS.map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => onPeriod(p)}>{t('days', { count: p })}</button>)}
        </div>
      )}
      <div class="ua-tabs" role="tablist" data-count={tabs.length}>
        {tabs.map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{t(`tab.${id}`)}</button>)}
      </div>
      {failed ? (
        <div class="od-card od-failed" role="alert">
          <span>{t('readFailed')}</span>
          <button type="button" class="od-btn" onClick={onRetry}>{t('retry')}</button>
        </div>
      ) : !w ? <PageSpinner /> : (
        <>
          {w.curDays < period && <div class="ua-sofar">{t('soFar', { count: w.curDays })}</div>}
          <Tab w={w} events={events} tab={tab} platform={platform} mode={mode} setMode={setMode} open={open} setOpen={setOpen} notify={notify} textBlocked={textBlocked} key={`${tab}-${period}-${platform}`} />
        </>
      )}
      <details class="ua-notes">
        <summary>{t('how')}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg></summary>
        <ul>{NOTES[tab].map((n) => <li key={n}>{t(n)}</li>)}
          {tab === 'notify' && (['note.push.1', 'note.push.2', 'note.push.3'] as const).map((n) => <li key={n}>{boardT(n)}</li>)}
          {tab === 'fails' && textBlocked !== undefined && <li>{boardT('note.text.1')}</li>}
        </ul>
      </details>
    </>
  );
}

