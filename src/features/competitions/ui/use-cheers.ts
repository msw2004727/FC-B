// 參賽隊伍支持（站長 12-10）狀態：open 第一次變 true 才讀一次；uid 改變時（若展開）重讀一次。
// 讀取不監聽、只 getDoc 一次；失敗維持 ready:false（不顯示按鈕）。
// press 切換（add／remove）樂觀更新 counts/mine，逾時／失敗還原＋onFail＋重讀；成功後冷卻 2200ms。

import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { CheerPorts, MyCheers } from '../data/cheer-repo';

const SEND_TIMEOUT_MS = 10000;
const COOLDOWN_MS = 2200;

export interface CheerView {
  ready: boolean;
  counts: Readonly<Record<string, number>>;
  mine: ReadonlySet<string>;
  busy: boolean;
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
  const [busy, setBusy] = useState(false);

  const mountedRef = useRef(true);
  const countsRef = useRef<Record<string, number>>({});
  const mineRef = useRef<Set<string>>(new Set());
  const existsRef = useRef(false);
  const sendingRef = useRef<Set<string>>(new Set());
  const busyRef = useRef(false);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const readKeyRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (cooldownTimerRef.current !== undefined) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = undefined;
      }
    };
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
    // 正在送出或冷卻中：不做。
    if (busyRef.current) return;
    if (sendingRef.current.size > 0) return;

    const op: 'add' | 'remove' = mineRef.current.has(enId) ? 'remove' : 'add';
    const first = !existsRef.current;

    sendingRef.current.add(enId);
    busyRef.current = true;
    setBusy(true);

    const reread = async () => {
      try {
        const [countsData, mineData] = await Promise.all([
          ports.readCounts(cid),
          ports.readMine(cid, uid),
        ]);
        if (!mountedRef.current) return;
        applyCounts(countsData);
        applyMine(mineData.ids, mineData.exists);
      } catch {
        // 重讀失敗就留著目前狀態。
      }
    };

    const revert = () => {
      if (op === 'add') {
        const cur = countsRef.current[enId] ?? 0;
        const next = { ...countsRef.current };
        if (cur <= 1) delete next[enId];
        else next[enId] = cur - 1;
        countsRef.current = next;
        setCounts(next);
        if (mineRef.current.has(enId)) {
          const m = new Set(mineRef.current);
          m.delete(enId);
          mineRef.current = m;
          setMine(m);
        }
      } else {
        const cur = countsRef.current[enId] ?? 0;
        const next = { ...countsRef.current, [enId]: cur + 1 };
        countsRef.current = next;
        setCounts(next);
        if (!mineRef.current.has(enId)) {
          const m = new Set(mineRef.current);
          m.add(enId);
          mineRef.current = m;
          setMine(m);
        }
      }
    };

    // 樂觀更新。
    if (op === 'add') {
      const cur = countsRef.current[enId] ?? 0;
      const next = { ...countsRef.current, [enId]: cur + 1 };
      countsRef.current = next;
      setCounts(next);
      const m = new Set(mineRef.current);
      m.add(enId);
      mineRef.current = m;
      setMine(m);
    } else {
      const cur = countsRef.current[enId] ?? 0;
      const next = { ...countsRef.current };
      if (cur <= 1) delete next[enId];
      else next[enId] = cur - 1;
      countsRef.current = next;
      setCounts(next);
      const m = new Set(mineRef.current);
      m.delete(enId);
      mineRef.current = m;
      setMine(m);
    }

    const promise = ports.toggle(cid, uid, enId, op, first);

    let timerId: ReturnType<typeof setTimeout> | undefined;
    let abandoned = false;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error('TIMEOUT')), SEND_TIMEOUT_MS);
    });

    void (async () => {
      try {
        await Promise.race([promise, timeoutPromise]);
        if (abandoned) return;
        if (timerId !== undefined) clearTimeout(timerId);
        if (!mountedRef.current) return;
        existsRef.current = true;
        sendingRef.current.delete(enId);
        // 成功：冷卻 2200ms（比伺服器 2 秒多一點緩衝），結束後 busy=false。
        cooldownTimerRef.current = setTimeout(() => {
          if (!mountedRef.current) return;
          busyRef.current = false;
          setBusy(false);
        }, COOLDOWN_MS);
      } catch (err) {
        if (abandoned) return;
        if (timerId !== undefined) clearTimeout(timerId);
        const isTimeout = err instanceof Error && err.message === 'TIMEOUT';
        if (isTimeout) {
          // 逾時視同失敗：還原、onFail、重讀。標成已放棄；晚到的 promise 再重讀一次不再提示。
          abandoned = true;
          sendingRef.current.delete(enId);
          if (!mountedRef.current) return;
          revert();
          busyRef.current = false;
          setBusy(false);
          onFail();
          promise.then(
            () => { if (mountedRef.current) void reread(); },
            () => { if (mountedRef.current) void reread(); },
          );
          await reread();
          return;
        }
        // 一般失敗：還原、onFail、重讀。不進冷卻。
        sendingRef.current.delete(enId);
        if (!mountedRef.current) return;
        revert();
        busyRef.current = false;
        setBusy(false);
        onFail();
        await reread();
      }
    })();
  }, [ports, cid, uid, onSignIn, onFail, applyCounts, applyMine]);

  return { ready, counts, mine, busy, press };
}
