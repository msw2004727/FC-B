// 俱樂部「賽事」頁籤（俱樂部接賽事數據第二期，計畫書 v2.1 §5.2、§5.4；站長 12-09 選甲版六張卡）。
// 由上到下：戰績／攻守／榮譽／紀律／個人榜／參賽賽事。勝率環只在競技類出現；個人榜只給登入者（成員數據登入才可讀）。
// 足球以外的俱樂部（含沒填運動）用精簡版（站長 12-23 選甲）：記分仍是足球規則，攻守、紀律、進球榜、比分字面不合，先不顯示。
// 資料只用頁面已讀的 clubCompStats 與成員卡已讀的 clubCompMembers，本元件不讀任何資料。
import type { JSX } from 'preact';
import { getSportLabelByKey } from '@/features/events/data/sports';
import { useT } from '@/i18n/i18n';
import { useSubgroupT, type SubgroupT } from '../../subgroups-i18n';
import { clubWinRate, hasCompRecord, type ClubCompCard, type ClubCompStats, type LeaderRow } from '../../comp-stats/club-comp-view';
import '../../legacy/team-comp-tab.css';

// 頁籤文字放俱樂部按需字典（locales-lazy 的 compTab.*），不進首頁預載的 i18n 包；空狀態沿用主字典 clubs.compStats.empty。
type T = SubgroupT;

export interface TeamCompTabProps {
  stats: ClubCompStats | null;
  competitive: boolean;
  /** 俱樂部運動是足球。 */
  football: boolean;
  /** 進球榜、登錄榜；未登入或讀不到成員數據時為 null（不出個人榜）。 */
  leaders: { g: LeaderRow[]; reg: LeaderRow[] } | null;
  onOpenComp: (cid: string) => void;
}

type Glyph = 'crown' | 'medal' | 'flag' | 'card' | 'chev';

function Ico({ name }: { name: Glyph }): JSX.Element {
  switch (name) {
    case 'crown':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></svg>;
    case 'medal':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3l4 6 4-6" /><circle cx="12" cy="15" r="6" /></svg>;
    case 'flag':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4h11l-2 4 2 4H5" /></svg>;
    case 'card':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="2" /></svg>;
    case 'chev':
      return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>;
  }
}

const n = (s: ClubCompStats, k: string): number => {
  const v = s.club[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};
const signed = (v: number): string => (v > 0 ? `+${v}` : String(v));

function Head({ title, aside }: { title: string; aside?: string }): JSX.Element {
  return (
    <div class="td-v2-section-head">
      <h3>{title}</h3>
      {aside ? <span>{aside}</span> : null}
    </div>
  );
}

/** 勝率環＋勝和負長條；非競技類只出長條。 */
function RecordBody({ s, competitive, t }: { s: ClubCompStats; competitive: boolean; t: T }): JSX.Element {
  const mp = n(s, 'mp');
  const rate = clubWinRate(s);
  const rows = [['w', n(s, 'w')], ['d', n(s, 'd')], ['l', n(s, 'l')]] as const;
  const list = (
    <div class="td-v2-record-list">
      {rows.map(([cls, val]) => (
        <div key={cls} class="td-v2-record-row">
          <span class={cls}>{t(`compTab.${cls}`)}</span>
          <div><i class={cls} style={{ width: `${mp > 0 ? Math.round((val / mp) * 100) : 0}%` }} /></div>
          <strong>{val}</strong>
        </div>
      ))}
    </div>
  );
  if (!competitive || rate === null) return <div class="tc-record-plain">{list}</div>;
  const arc = Math.round((rate / 100) * 289);
  return (
    <div class="td-v2-record-hero tc-record-hero">
      <div class="td-v2-donut">
        <svg viewBox="0 0 110 110">
          <circle cx="55" cy="55" r="46" />
          <circle cx="55" cy="55" r="46" style={{ strokeDasharray: `${arc} 289` }} />
        </svg>
        <div>
          <strong>{`${rate}%`}</strong>
          <span>{t('compTab.winRate')}</span>
        </div>
      </div>
      {list}
    </div>
  );
}

interface TileItem { k: string; v: string | number; ico?: Glyph; tone?: string }

function Tiles({ items, cols }: { items: readonly TileItem[]; cols: number }): JSX.Element {
  return (
    <div class={`tc-tiles tc-cols-${cols}`}>
      {items.map((it) => (
        <div key={it.k} class={`tc-tile${it.tone ? ` is-${it.tone}` : ''}`}>
          <strong>{it.v}</strong>
          <span>
            {it.ico ? <Ico name={it.ico} /> : null}
            <span class="tc-tile-k">{it.k}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function LeaderCol({ title, rows, unitKey, t }: { title: string; rows: LeaderRow[]; unitKey: string; t: T }): JSX.Element {
  return (
    <div class="tc-leader-col">
      <h4>{title}</h4>
      {rows.length ? (
        <ol>
          {rows.map((r, i) => (
            <li key={`${i}-${r.name}`}>
              <b class={`tc-rank r${i + 1}`}>{i + 1}</b>
              <span class="tc-leader-name">{r.name}</span>
              <em>{t(unitKey, { count: r.value })}</em>
            </li>
          ))}
        </ol>
      ) : <p class="tc-leader-none">—</p>}
    </div>
  );
}

function CompRow({ c, football, onOpen, t }: { c: ClubCompCard; football: boolean; onOpen: (cid: string) => void; t: T }): JSX.Element {
  const place = c.champ ? t('compTab.champion') : c.rank ? t('compTab.place', { rank: c.rank }) : '';
  return (
    <button type="button" class="tc-comp-row" data-cid={c.cid} onClick={() => onOpen(c.cid)}>
      <span class="tc-comp-main">
        <span class="tc-comp-name">
          <span class="tc-comp-title">{c.name}</span>
          <i class={`tc-st is-${c.st}`}>{t(c.st === 'active' ? 'compTab.stActive' : 'compTab.stEnded')}</i>
        </span>
        <span class="tc-comp-sub">
          {place ? <b class={c.champ ? 'is-champ' : ''}>{c.champ ? <Ico name="crown" /> : null}{place}</b> : null}
          {c.sportTag ? <span>{getSportLabelByKey(c.sportTag)}</span> : <span>{t('compTab.wdl', { w: c.w, d: c.d, l: c.l })}</span>}
          {football && !c.sportTag ? <span>{`${c.gf}:${c.ga}`}</span> : null}
        </span>
      </span>
      <span class="tc-chev"><Ico name="chev" /></span>
    </button>
  );
}

export function TeamCompTab({ stats, competitive, football, leaders, onOpenComp }: TeamCompTabProps): JSX.Element {
  const mainT = useT();
  const record = hasCompRecord(stats);
  const lt = useSubgroupT(record);
  if (!record) {
    return (
      <div class="tc-wrap">
        <div class="td-v2-card tc-card tc-empty">{mainT('clubs.compStats.empty')}</div>
      </div>
    );
  }
  // 按需字典還沒到（通常成員卡已先載過）：先不畫卡片，避免閃出 key。
  if (!lt) return <div class="tc-wrap" aria-busy="true" />;
  const t = lt;
  const s = stats;
  const games = (count: number): string => t('compTab.games', { count });
  const showLeaders = !!leaders && ((football && leaders.g.length > 0) || leaders.reg.length > 0);
  const best = s.club.best;
  const honors = (
    <div class="td-v2-card tc-card">
      <Head title={t('compTab.honors')} />
      <Tiles
        cols={3}
        items={[
          { k: t('compTab.champ'), v: n(s, 'champ'), ico: 'crown', tone: 'gold' },
          { k: t('compTab.best'), v: typeof best === 'number' && best >= 1 ? t('compTab.bestValue', { rank: best }) : '—', ico: 'medal' },
          { k: t('compTab.compsCount'), v: n(s, 'comps'), ico: 'flag' },
        ]}
      />
    </div>
  );
  return (
    <div class="tc-wrap">
      {s.incomplete ? <p class="tc-note">{t('compTab.incomplete')}</p> : null}
      <div class="td-v2-card tc-card">
        <Head title={t('compTab.record')} aside={games(n(s, 'mp'))} />
        <RecordBody s={s} competitive={competitive} t={t} />
      </div>
      {football ? (
        <>
          <div class="td-v2-card tc-card">
            <Head title={t('compTab.attack')} />
            <Tiles
              cols={4}
              items={[
                { k: t('compTab.gf'), v: n(s, 'gf') },
                { k: t('compTab.ga'), v: n(s, 'ga') },
                { k: t('compTab.gd'), v: signed(n(s, 'gf') - n(s, 'ga')) },
                { k: t('compTab.cs'), v: n(s, 'cs') },
              ]}
            />
          </div>
          <div class="tc-pair">
            {honors}
            <div class="td-v2-card tc-card">
              <Head title={t('compTab.discipline')} />
              <Tiles
                cols={2}
                items={[
                  { k: t('compTab.y'), v: n(s, 'y'), ico: 'card', tone: 'yellow' },
                  { k: t('compTab.r'), v: n(s, 'r'), ico: 'card', tone: 'red' },
                ]}
              />
            </div>
          </div>
        </>
      ) : honors}
      {showLeaders ? (
        <div class="td-v2-card tc-card">
          <Head title={t('compTab.leaders')} />
          <div class="tc-leaders">
            {football ? <LeaderCol title={t('compTab.leaderGoals')} rows={leaders.g} unitKey="compTab.unitGoals" t={t} /> : null}
            <LeaderCol title={t('compTab.leaderReg')} rows={leaders.reg} unitKey="compTab.unitReg" t={t} />
          </div>
        </div>
      ) : null}
      {s.comps.length ? (
        <div class="td-v2-card tc-card">
          <Head title={t('compTab.comps')} aside={t('compTab.compsAside', { count: s.comps.length })} />
          <div class="tc-comp-list">
            {s.comps.map((c) => <CompRow key={c.cid} c={c} football={football} onOpen={onOpenComp} t={t} />)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
