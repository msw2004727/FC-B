// 使用分析頁的畫面（資料由外面給）：五個頁籤，沿用營運儀表的卡片與按鈕樣式。
import '../ops-dashboard/ops-dashboard.css';
import './usage-dashboard.css';
import type { ComponentChildren, JSX } from 'preact';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  delta, failRows, featureRows, flows, get, pageRows, platformRows, PLATFORM_NAME, PLATFORMS, reasonRows, returnRate, scoped, show,
  type CatalogEvents, type Flow, type Platform, type Row, type UsageWindow,
} from './usage-view';

export type UsageTab = 'home' | 'pages' | 'flows' | 'features' | 'fails';
const TABS: [UsageTab, string][] = [['home', '總覽'], ['pages', '頁面'], ['flows', '流程'], ['features', '功能'], ['fails', '失敗']];
export const PERIODS = [7, 28, 90] as const;
export type Period = (typeof PERIODS)[number];

export interface UsageHealth { updated: string; batches: number; stale: boolean }
interface ViewProps {
  /** null＝還沒有任何一份彙總（剛打開開關）。 */
  windows: Record<Period, UsageWindow> | null;
  events: CatalogEvents;
  health: UsageHealth;
  initialTab?: UsageTab;
  initialPeriod?: Period;
}

function Delta({ value, goodUp = true }: { value: number | null; goodUp?: boolean }): JSX.Element {
  if (value === null) return <span class="od-delta na">—</span>;
  if (value === 0) return <span class="od-delta flat">持平</span>;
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
      {rows.length > 10 && <button type="button" class="ua-more" onClick={() => setAll(!all)}>{all ? '收合' : `顯示全部 ${rows.length} 項`}</button>}
    </>
  );
}

function Names({ names }: { names: string[] }): JSX.Element {
  const [all, setAll] = useState(false);
  if (!names.length) return <div class="od-note">每個功能都有人用</div>;
  return (
    <>
      <ul class="ua-none">{(all ? names : names.slice(0, 10)).map((n) => <li key={n}>{n}</li>)}</ul>
      {names.length > 10 && <button type="button" class="ua-more" onClick={() => setAll(!all)}>{all ? '收合' : `顯示全部 ${names.length} 項`}</button>}
    </>
  );
}

function Stay({ parts, width }: { parts: [number, number, number]; width: number }): JSX.Element {
  const names = ['未滿 10 秒', '10～60 秒', '60 秒以上'];
  const sum = parts[0] + parts[1] + parts[2];
  const text = parts.map((v, i) => `${names[i]} ${Math.round((v / sum) * 100)}%`).join('、');
  return (
    <span class="ua-bar" role="img" aria-label={text} title={text}>
      <span class="ua-stay" style={{ width: `${Math.max(1.5, width * 100)}%` }}>
        {parts.map((v, i) => <i key={names[i]} data-stay={i} style={{ flexGrow: v }} />)}
      </span>
    </span>
  );
}

const METRICS = [['visit', '造訪'], ['dev_day', '裝置'], ['signup_ok', '報名成功']] as const;
const H = 132;

function Trend({ series }: { series: UsageWindow['series'] }): JSX.Element {
  const [metric, setMetric] = useState<(typeof METRICS)[number][0]>('visit');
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
  const y = (v: number): number => 10 + (1 - v / max) * (H - 32);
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
        <div class="ua-chips" role="group" aria-label="指標">
          {METRICS.map(([k, n]) => <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)}>{n}</button>)}
        </div>
        <span class="ua-read" aria-live="polite">{day(pos)}<b>{vals[pos] === null ? '—' : show(vals[pos] ?? 0)}</b></span>
      </div>
      <svg ref={box} class="ua-trend" style={{ height: `${H}px` }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="每日趨勢" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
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
    ['造訪', show(get(cur, 'visit')), delta(w, get(cur, 'visit'), get(prev, 'visit'))],
    ['平均每天裝置', show(get(cur, 'dev_day') < 0 ? -1 : Math.round(get(cur, 'dev_day') / Math.max(1, w.curDays))), delta(w, get(cur, 'dev_day'), get(prev, 'dev_day'))],
    ['頁面瀏覽', show(views(cur)), delta(w, views(cur), views(prev))],
    ['新裝置', show(get(cur, 'dev_new')), delta(w, get(cur, 'dev_new'), get(prev, 'dev_new'))],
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
          <Trend series={w.series} />
          <Card title="從哪裡打開">
            <ul class="ua-rows">
              {plats.map((p) => (
                <li key={p.key}>
                  <span class="ua-name">{p.name}</span>
                  <span class="ua-val">{show(p.value)}</span>
                  <span class="ua-pct">{p.share === null ? '—' : `${p.share}%`}</span>
                  <Bar ratio={Math.max(0, p.value) / total} />
                </li>
              ))}
            </ul>
          </Card>
          <Card title="新裝置回來的比例">
            <div class="ua-pair">
              <div><span>隔天</span><b>{r1 === null ? '—' : `${r1}%`}</b></div>
              <div><span>第 7 天</span><b>{r7 === null ? '—' : `${r7}%`}</b></div>
            </div>
          </Card>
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
        <span class="ua-rate"><small>完成</small>{flow.rate === null ? '—' : `${flow.rate}%`}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
      {open && (
        <ol class="ua-steps">
          {flow.steps.map((s) => (
            <li key={s.key}>
              <span class="ua-name">{s.name}</span>
              <span class="ua-val">{show(s.value)}</span>
              <span class={s.worst ? 'ua-drop worst' : 'ua-drop'}>{s.drop === null ? '' : `流失 ${s.drop}%`}</span>
              <Bar ratio={s.ofFirst ?? 0} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Fails({ w, events }: { w: UsageWindow; events: CatalogEvents }): JSX.Element {
  const rows = failRows(w, events);
  return (
    <>
      <Card title="系統錯誤">
        {rows.length === 0 ? <div class="od-note">這段期間沒有系統錯誤</div> : (
          <ul class="ua-rows ua-fails">
            {rows.slice(0, 12).map((r) => (
              <li key={r.key}>
                <span class="ua-name">{r.name}</span>
                <span class="ua-val">{r.errors}<small>／{show(r.total)} 次</small></span>
                <span class={r.high ? 'ua-pct high' : 'ua-pct'}>{r.rate >= 10 ? Math.round(r.rate) : r.rate.toFixed(1)}%</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="被規則擋下的原因"><Rows rows={reasonRows(w, events)} empty="這段期間沒有人被擋下" goodUp={false} /></Card>
    </>
  );
}

const NOTES: Record<UsageTab, string[]> = {
  home: ['一台裝置每天只算一次；同一個人用兩支手機會算兩台。', '離開超過 30 分鐘再回來，算新的一次造訪。', '頁面還沒載入完就離開的不計。', '回來的比例只供參考，不含 iPhone 瀏覽器：Safari 會清掉太久沒用的紀錄。'],
  pages: ['停留只算畫面看得見的時間，切到背景就停止。', '後台頁面不在這裡，管理員的操作另外放在「功能」。'],
  flows: ['流失是和上一步相比，紅字是流失最多的一步。', '次數不是人數，也不是報名筆數。', '30 分鐘沒動作就重新開始，填表太久再送出不會接上。', '登入會跳去 LINE，換到另一個 App 就接不上，數字偏低。', '只有新會員會看到資料視窗，不和上一步相比。', '從分享連結自動登入時，看不出中途離開。'],
  features: ['只計成功的次數。', '移除簽到依紀錄筆數計，可能比按下的次數多。', '管理員的操作只統計 28 天。'],
  fails: ['系統錯誤包含逾時與斷線。', '次數少於 20 的不列，避免一兩次就變成很高的比例。', '失敗不到 3 次的排在後面，不標紅。'],
};

export function UsageDashboardView({ windows, ...rest }: ViewProps): JSX.Element {
  if (!windows) {
    return (
      <div class="od-card ua-empty">
        <b>還沒有數字</b>
        <span>每天凌晨 03:20 整理前一天的使用情形</span>
      </div>
    );
  }
  return <Loaded windows={windows} {...rest} />;
}

function Loaded({ windows, events, health, initialTab = 'home', initialPeriod = 28 }: ViewProps & { windows: Record<Period, UsageWindow> }): JSX.Element {
  const [tab, setTab] = useState<UsageTab>(initialTab);
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [platform, setPlatform] = useState<Platform>('all');
  const [mode, setMode] = useState<'top' | 'none' | 'staff'>('top');
  const [open, setOpen] = useState<string>('signup');
  const w = windows[period];
  // 功能與失敗只有總量，不分平台。
  const byPlatform = tab === 'home' || tab === 'pages' || tab === 'flows';
  const list = useMemo(() => (tab === 'flows' ? flows(w, events, platform) : []), [tab, w, events, platform]);
  const none = tab === 'features' && mode === 'none' ? featureRows(w, events, 'none') : [];
  return (
    <>
      <div class="ua-top">
        <span class={health.stale ? 'od-updated stale' : 'od-updated'}>更新於 {health.updated}・昨天 {health.batches.toLocaleString('en-US')} 筆回報</span>
        {byPlatform && (
          <select class="ua-select" aria-label="平台" value={platform} onChange={(e) => setPlatform(e.currentTarget.value as Platform)}>
            {(['all', ...PLATFORMS] as Platform[]).map((p) => <option key={p} value={p}>{PLATFORM_NAME[p]}</option>)}
          </select>
        )}
      </div>
      <div class="od-seg ua-seg" role="group" aria-label="期間">
        {PERIODS.map((p) => <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>{p} 天</button>)}
      </div>
      <div class="ua-tabs" role="tablist">
        {TABS.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name}</button>)}
      </div>
      <div class="od-grid" key={`${tab}-${period}-${platform}`}>
        {tab === 'home' && <Home w={w} platform={platform} />}
        {tab === 'pages' && (
          <Card
            title="瀏覽次數"
            right={platform === 'all' ? (
              <span class="ua-legend">停留{['＜10 秒', '～60 秒', '60 秒＋'].map((n, i) => <span key={n}><i data-stay={i} />{n}</span>)}</span>
            ) : undefined}
          >
            <Rows rows={pageRows(w, events, platform)} empty="這段期間沒有瀏覽" />
          </Card>
        )}
        {tab === 'flows' && list.map((f) => <FlowCard key={f.id} flow={f} open={open === f.id} onToggle={() => setOpen(open === f.id ? '' : f.id)} />)}
        {tab === 'features' && (
          <section class="od-card ua-card">
            <div class="ua-chips" role="group" aria-label="列出">
              {([['top', '最常用'], ['none', '沒人用'], ['staff', '管理員']] as const).map(([id, n]) => (
                <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}>{n}</button>
              ))}
            </div>
            {mode === 'none' ? (
              <Names names={none.map((r) => r.name)} />
            ) : mode === 'staff' && !w.staff ? (
              <div class="od-note">管理員的操作只有 28 天的統計，請把上方改成 28 天</div>
            ) : (
              <Rows key={mode} rows={featureRows(w, events, mode)} empty="這段期間沒有使用" showDelta={mode === 'top'} />
            )}
          </section>
        )}
        {tab === 'fails' && <Fails w={w} events={events} />}
      </div>
      <details class="ua-notes">
        <summary>數字怎麼算<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg></summary>
        <ul>{NOTES[tab].map((n) => <li key={n}>{n}</li>)}</ul>
      </details>
    </>
  );
}

