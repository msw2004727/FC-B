/** 批次退件工作的自動續跑（定稿 5.4）：done:false 時每 2 秒呼叫 continueWithdrawJob，最多 5 次，之後交給「繼續處理」鈕。 */
export const WITHDRAW_AUTO_MAX = 5;
export const WITHDRAW_AUTO_GAP_MS = 2000;

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function runWithdrawProgress(
  cid: string,
  first: { done: boolean },
  call: (cid: string) => Promise<{ done: boolean }>,
  opts?: { onTick?: (n: number) => void; sleep?: (ms: number) => Promise<void>; isCancelled?: () => boolean },
): Promise<{ done: boolean; attempts: number }> {
  if (first.done) return { done: true, attempts: 0 };
  const sleep = opts?.sleep ?? defaultSleep;
  for (let n = 1; n <= WITHDRAW_AUTO_MAX; n++) {
    opts?.onTick?.(n);
    await sleep(WITHDRAW_AUTO_GAP_MS);
    if (opts?.isCancelled?.()) return { done: false, attempts: n - 1 };
    try {
      const result = await call(cid);
      if (result.done) return { done: true, attempts: n };
    } catch {
      // 續跑失敗不往外丟：畫面看到 done:false 就顯示「繼續處理」鈕。
      return { done: false, attempts: n };
    }
  }
  return { done: false, attempts: WITHDRAW_AUTO_MAX };
}
