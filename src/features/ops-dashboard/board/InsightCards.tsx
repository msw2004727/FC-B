// 營運儀表板的新卡片：新會員回流、主辦人留存、供需缺口、額滿與候補、取消時點。
// 每張只畫一種圖形，先給結論數字；資料還沒有就寫一句，不畫空圖。
import './board.css';
import type { ComponentChildren, JSX } from 'preact';

import { getSportOption } from '@/features/events/data/sports';

import { boardT as t, type BoardStringKey } from './board-strings';
import type { CancelStats, CapacityStats, HostReturnStats, LooseCell, NewcomerStats, OpsInsights, ShortCell, SupplyStats } from './board-types';

/** 分母少於 20 不給百分比，和使用分析同一條規則。 */
export const MIN_BASE = 20;
export const shown = (n: number): string => (n < 0 ? t('few') : n.toLocaleString('en-US'));
export const ratio = (part: number, base: number): number | null => (part < 0 || base < MIN_BASE ? null : Math.round((part / base) * 100));
const pctText = (pct: number | null): string => (pct === null ? '—' : `${pct}%`);

function BoardCard({ name, title, base, children }: { name: string; title: string; base?: string; children: ComponentChildren }): JSX.Element {
  return (
    <section class="od-card bd-card" data-board={name}>
      <div class="bd-head"><h3>{title}</h3>{base && <span>{base}</span>}</div>
      {children}
    </section>
  );
}

const Empty = ({ text = t('notEnough') }: { text?: string }): JSX.Element => <p class="bd-empty">{text}</p>;

/** 一條長條代表全部新會員，深色一段段往左縮：報名過、報名兩場以上。 */
export function NewcomerCard({ stats }: { stats: NewcomerStats | null }): JSX.Element {
  if (!stats || stats.matured === 0) return <BoardCard name="newcomer" title={t('newcomer')}><Empty /></BoardCard>;
  const { matured, first, second } = stats;
  const a = ratio(first, matured);
  const b = ratio(second, matured);
  return (
    <BoardCard name="newcomer" title={t('newcomer')} base={t('newcomer.base', { count: shown(matured) })}>
      <div class="bd-duo">
        {([['first', a, first], ['second', b, second]] as const).map(([key, pct, count]) => (
          <div key={key}>
            <b class="bd-big">{pct === null ? shown(count) : pctText(pct)}</b>
            <span>{t(`newcomer.${key}`)}{pct !== null && <em>{t('people', { count: shown(count) })}</em>}</span>
          </div>
        ))}
      </div>
      {a !== null && (
        <div class="bd-nest" aria-hidden="true">
          <i style={{ width: `${a}%` }} />
          {b !== null && <i style={{ width: `${b}%` }} />}
        </div>
      )}
    </BoardCard>
  );
}

/** 十個圓點，看得出「十個主辦人裡有幾個再辦」。 */
export function HostReturnCard({ stats }: { stats: HostReturnStats | null }): JSX.Element {
  if (!stats || stats.matured === 0) return <BoardCard name="hosts" title={t('hosts')}><Empty /></BoardCard>;
  const pct = ratio(stats.again, stats.matured);
  return (
    <BoardCard name="hosts" title={t('hosts')} base={t('hosts.base', { count: shown(stats.matured) })}>
      <div class="bd-duo">
        <div>
          <b class="bd-big">{pct === null ? shown(stats.again) : pctText(pct)}</b>
          <span>{t('hosts.again')}{pct !== null && <em>{t('people', { count: shown(stats.again) })}</em>}</span>
        </div>
      </div>
      {pct !== null && (
        <div class="bd-dots" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => <i key={i} data-on={i < Math.round(pct / 10) ? '1' : '0'} />)}
        </div>
      )}
    </BoardCard>
  );
}

function SupplyList({ title, column, empty, cells }: { title: string; column: string; empty: string; cells: { cell: ShortCell | LooseCell; value: string }[] }): JSX.Element {
  return (
    <div class="bd-supply">
      <div class="bd-head"><h3>{title}</h3>{cells.length > 0 && <span>{column}</span>}</div>
      {cells.length === 0 ? <Empty text={empty} /> : (
        <ol>
          {cells.slice(0, 5).map(({ cell, value }) => (
            <li key={`${cell.sport}|${cell.region}|${cell.slot}`}>
              <span class="bd-what"><b>{getSportOption(cell.sport)?.label ?? t('otherSport')}</b><span>{cell.region || t('anywhere')}・{t(`slot.${cell.slot}` as BoardStringKey)}</span></span>
              <span class="bd-of">{t('events', { count: shown(cell.events) })}</span>
              <b class="bd-num">{value}</b>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function SupplyCard({ stats }: { stats: SupplyStats | null }): JSX.Element {
  return (
    <section class="od-card bd-card bd-supplies" data-board="supply">
      <SupplyList title={t('short')} column={t('short.col')} empty={stats ? t('short.empty') : t('notEnough')} cells={(stats?.short ?? []).map((cell) => ({ cell, value: shown(cell.waiting) }))} />
      <SupplyList title={t('loose')} column={t('loose.col')} empty={stats ? t('loose.empty') : t('notEnough')} cells={(stats?.loose ?? []).map((cell) => ({ cell, value: `${cell.fillPct}%` }))} />
    </section>
  );
}

export function CapacityCard({ stats }: { stats: CapacityStats | null }): JSX.Element {
  if (!stats || stats.capped === 0) return <BoardCard name="capacity" title={t('capacity')}><Empty /></BoardCard>;
  const rows = [
    { key: 'full', part: stats.full, base: stats.capped, of: 'ofEvents' },
    { key: 'promoted', part: stats.promoted, base: stats.waited, of: 'ofTimes' },
  ] as const;
  return (
    <BoardCard name="capacity" title={t('capacity')}>
      <dl class="bd-lines">
        {rows.map((r) => (
          <div key={r.key}>
            <dt>{t(r.key)}<small>{r.base === 0 ? t('notEnough') : t(r.of, { part: shown(r.part), base: shown(r.base) })}</small></dt>
            <dd class="bd-big">{pctText(ratio(r.part, r.base))}</dd>
          </div>
        ))}
      </dl>
    </BoardCard>
  );
}

/** 四根直條由早到晚；最靠近開始的一根用警示色。 */
export function CancelCard({ stats }: { stats: CancelStats | null }): JSX.Element {
  const total = stats ? stats.buckets.reduce((sum, n) => sum + Math.max(0, n), 0) : 0;
  if (!stats || stats.buckets.every((n) => n === 0)) return <BoardCard name="cancel" title={t('cancel')}><Empty /></BoardCard>;
  const max = Math.max(...stats.buckets, 1);
  const most = stats.buckets.indexOf(max);
  return (
    <BoardCard name="cancel" title={t('cancel')}>
      {total >= MIN_BASE && <p class="bd-say">{t('cancel.most', { when: t(`cancel.when.${most}` as BoardStringKey) })}</p>}
      <ol class="bd-cols">
        {stats.buckets.map((n, i) => (
          <li key={i} data-late={i === 3 ? '1' : '0'}>
            <b>{shown(n)}</b>
            <i style={{ height: `${n > 0 ? Math.max(6, (n / max) * 100) : 0}%` }} aria-hidden="true" />
            <span>{t(`cancel.${i}` as BoardStringKey)}</span>
          </li>
        ))}
      </ol>
      {stats.refilledPct !== null && <p class="bd-foot"><span>{t('refilled')}</span><b>{stats.refilledPct}%</b></p>}
    </BoardCard>
  );
}

/** 照設計的順序排；寬螢幕兩張一列。 */
export function InsightCards({ data }: { data: OpsInsights }): JSX.Element {
  return (
    <>
      <div class="bd-pair"><NewcomerCard stats={data.newcomer} /><HostReturnCard stats={data.hosts} /></div>
      <SupplyCard stats={data.supply} />
      <div class="bd-pair"><CapacityCard stats={data.capacity} /><CancelCard stats={data.cancel} /></div>
    </>
  );
}
