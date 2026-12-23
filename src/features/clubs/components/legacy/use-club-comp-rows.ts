// 俱樂部活動清單裡的賽事列：頁首活動數與活動頁籤共用同一份，數字才會一致。
// 名稱來自頁面已讀的投影；日期、封面要讀賽事文件，第一次打開活動頁籤（呼叫 loadDocs）才讀，同一份投影只讀一次。
import { useCallback, useMemo, useRef, useState } from 'preact/hooks';
import type { ClubCompStats } from '../../comp-stats/club-comp-view';
import { buildClubCompRows, loadClubCompDocs, type ClubCompDocs, type ClubCompRow } from '../../data/club-activities';

const NO_COMPS: ClubCompStats['active'] = [];
const NO_DOCS: ClubCompDocs = new Map();

export function useClubCompRows(stats: ClubCompStats | null): { rows: readonly ClubCompRow[]; loadDocs: () => void } {
  const active = stats?.active ?? NO_COMPS;
  const [loaded, setLoaded] = useState<{ source: ClubCompStats['active']; docs: ClubCompDocs } | null>(null);
  const requested = useRef<ClubCompStats['active'] | null>(null);
  const current = useRef(active);
  current.current = active;
  const loadDocs = useCallback(() => {
    if (!active.length || requested.current === active) return;
    requested.current = active;
    void loadClubCompDocs(active.map((c) => c.cid)).then((docs) => {
      if (current.current === active) setLoaded({ source: active, docs });
    });
  }, [active]);
  const rows = useMemo(
    () => buildClubCompRows(active, loaded?.source === active ? loaded.docs : NO_DOCS, Date.now()),
    [active, loaded],
  );
  return { rows, loadDocs };
}
