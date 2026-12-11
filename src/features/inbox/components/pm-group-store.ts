// 群組聊天浮層狀態（全站一個）。開群組時關掉 1:1 私訊，反之亦然：同一時間只有一個聊天室。
import { useEffect, useState } from 'preact/hooks';

import { closePmDialog, subscribePmDialog } from './pm-dialog-store';

export interface PmGroupTarget {
  groupId: string;
  name?: string;
}

type Listener = (target: PmGroupTarget | null) => void;

let current: PmGroupTarget | null = null;
const listeners = new Set<Listener>();

function notify(): void {
  Array.from(listeners).forEach((fn) => {
    try {
      fn(current);
    } catch (err) {
      console.error('[pm-group-store] listener failed', err);
    }
  });
}

export function openPmGroupDialog(target: PmGroupTarget): void {
  const groupId = String(target.groupId ?? '').trim();
  if (!groupId) return;
  closePmDialog();
  current = { groupId, ...(target.name ? { name: String(target.name) } : {}) };
  notify();
}

export function closePmGroupDialog(): void {
  if (current === null) return;
  current = null;
  notify();
}

export function usePmGroupTarget(): PmGroupTarget | null {
  const [target, setTarget] = useState<PmGroupTarget | null>(current);
  useEffect(() => {
    setTarget(current);
    listeners.add(setTarget);
    return () => {
      listeners.delete(setTarget);
    };
  }, []);
  return target;
}

// 1:1 私訊打開時收掉群組。
subscribePmDialog((target) => {
  if (target) closePmGroupDialog();
});
