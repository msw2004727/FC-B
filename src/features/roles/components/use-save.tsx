// 存檔流程：層級與個別授權的確認框、基本款、依權限四個入口共用。結果不明時只重讀比對，不重送。
import { useRef, useState } from 'preact/hooks';
import { toast } from '@/ui/Toast';
import { CHANGED, errorText, isStale, isUnsure } from '../data/perm-api';
import type { Outcome } from '../data/perm-model';

export interface SaveJob {
  /** 回 false＝已經存好，但畫面沒重讀成功。 */
  send: () => Promise<boolean | void>;
  /** 重讀並比對；重讀失敗就丟錯。 */
  check: () => Promise<Outcome>;
  onSaved: (fresh: boolean) => void;
  onStale: (message: string) => void;
}

export const savedToast = (fresh: boolean, message = '已儲存'): void => {
  toast.show({ message: fresh ? message : '已儲存，畫面還沒更新', tone: fresh ? 'success' : 'info' });
};

export function useSave() {
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const running = useRef(false);
  const job = useRef<SaveJob | null>(null);

  const verify = async (current: SaveJob): Promise<void> => {
    let outcome: Outcome;
    try { outcome = await current.check(); } catch { setUnsure(true); return; }
    setUnsure(false);
    if (outcome === 'saved') current.onSaved(true);
    else if (outcome === 'none') toast.show({ message: '沒有存到，請再按一次', tone: 'error' });
    else current.onStale(CHANGED);
  };
  const once = async (work: () => Promise<void>): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try { await work(); } finally { running.current = false; setBusy(false); }
  };
  return {
    busy, unsure,
    run: (next: SaveJob): Promise<void> => once(async () => {
      job.current = next;
      let fresh: boolean | void;
      try { fresh = await next.send(); } catch (error) {
        if (isStale(error)) next.onStale(errorText(error));
        else if (isUnsure(error)) await verify(next);
        else toast.show({ message: errorText(error), tone: 'error' });
        return;
      }
      next.onSaved(fresh !== false);
    }),
    recheck: (): Promise<void> => once(() => verify(job.current!)),
  };
}

export const UnsureBox = () => <div class="rcf-still" role="alert">
  <div class="rcf-sec">不確定有沒有存到</div><div class="rcf-line"><span class="c">連線中斷，按重新確認就知道</span></div>
</div>;

export function SaveButtons({ save, label, ready, onSave, onClose }: {
  save: ReturnType<typeof useSave>; label: string; ready: boolean; onSave: () => void; onClose: () => void;
}) {
  const { busy, unsure, recheck } = save;
  return <>
    <button type="button" class="outline-btn" disabled={busy} onClick={onClose}>{unsure ? '關閉' : '取消'}</button>
    <button type="button" class="primary-btn" disabled={busy || (!unsure && !ready)}
      onClick={() => { if (unsure) void recheck(); else onSave(); }}>{unsure ? '重新確認' : busy ? '儲存中…' : label}</button>
  </>;
}
