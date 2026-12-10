// 參賽隊伍支持（站長 12-10）狀態：open 第一次變 true 才讀一次；uid 改變時（若展開）重讀一次。
// 讀取不監聽、只 getDoc 一次；失敗維持 ready:false（不顯示按鈕）。
// press 樂觀更新 counts/mine，失敗還原＋onFail＋重讀。

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { CheerPorts, MyCheers } from '../data/cheer-repo';

export interface CheerView {
  ready: boolean;
  counts: Readonly<Record<string, number>>;
  mine: ReadonlySet<string>;
  press(enId: string): void;
}

export function useCheers(opts: {
  ports: CheerPorts | null;
  cid: string;
  uid: string | null;
  open: boolean;
  onSignIn: () => void;
  onFail: () => void;
}): CheerView {
  const { ports, cid, uid, open, onSignIn, onFail } = opts;

  const [ready, setReady] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [mine, setMine] = useState<ReadonlySet<string>>(() => new Set());

  const mountedRef = useRef(true);
  const countsRef = useRef<Record<string, number>>({});
  const mineRef = useRef<Set<string>>(new Set());
  const existsRef = useRef(false);
  const sendingRef = useRef<Set<string>>(new Set());
  const readKeyRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const applyCounts = useCallback((next: Record<string, number>) => {
    countsRef.current = next;
    setCounts(next);
  }, []);

  const applyMine = useCallback((ids: Iterable<string>, exists: boolean) => {
    const s = new Set(ids);
    mineRef.current = s;
    existsRef.current = exists;
    setMine(s);
  }, []);

  useEffect(() => {
    if (!open) return;
    if (!ports) return;
    const key = `${cid}\u0000${uid ?? ''}`;
    if (readKeyRef.current === key) return;
    readKeyRef.current = key;
    let cancelled = false;
    void (async () => {
      try {
        const [countsData, mineData] = await Promise.all([
          ports.readCounts(cid),
          uid ? ports.readMine(cid, uid) : Promise.resolve<MyCheers>({ exists: false, ids: [] }),
        ]);
        if (cancelled || !mountedRef.current) return;
        applyCounts(countsData);
        applyMine(mineData.ids, mineData.exists);
        setReady(true);
      } catch {
        // 讀取失敗：維持 ready:false（不顯示按鈕），不提示、不丟錯。
      }
    })();
    return () => { cancelled = true; };
  }, [open, ports, cid, uid, applyCounts, applyMine]);

  const press = useCallback((enId: string) => {
    if (!uid) {
      onSignIn();
      return;
    }
    if (!ports) return;
    if (mineRef.current.has(enId)) return;
    // 一次只送一筆：第一筆還沒回來前，first 旗標還不確定，連按別隊會兩筆都當「第一次」而被 Rules 拒。
    if (sendingRef.current.size > 0) return;

    sendingRef.current.add(enId);
    const first = !existsRef.current;

    applyCounts({ ...countsRef.current, [enId]: (countsRef.current[enId] ?? 0) + 1 });
    const optimisticMine = new Set(mineRef.current);
    optimisticMine.add(enId);
    mineRef.current = optimisticMine;
    setMine(optimisticMine);

    void (async () => {
      try {
        await ports.cast(cid, uid, enId, first);
        if (!mountedRef.current) return;
        existsRef.current = true;
        sendingRef.current.delete(enId);
      } catch {
        sendingRef.current.delete(enId);
        if (!mountedRef.current) return;
        const cur = countsRef.current[enId] ?? 0;
        const revertedCounts = { ...countsRef.current };
        if (cur <= 1) delete revertedCounts[enId];
        else revertedCounts[enId] = cur - 1;
        countsRef.current = revertedCounts;
        setCounts(revertedCounts);
        if (mineRef.current.has(enId)) {
          const revertedMine = new Set(mineRef.current);
          revertedMine.delete(enId);
          mineRef.current = revertedMine;
          setMine(revertedMine);
        }
        onFail();
        try {
          const [countsData, mineData] = await Promise.all([
            ports.readCounts(cid),
            ports.readMine(cid, uid),
          ]);
          if (!mountedRef.current) return;
          applyCounts(countsData);
          applyMine(mineData.ids, mineData.exists);
        } catch {
          // 重讀失敗就留著已還原的狀態。
        }
      }
    })();
  }, [ports, cid, uid, onSignIn, onFail, applyCounts, applyMine]);

  return { ready, counts, mine, press };
}
