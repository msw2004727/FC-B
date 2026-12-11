// 截圖台：callFn 換成本機假回應。私訊送出依 window.__DM_PLAN 依序決定：fail-rate（太頻繁）、hang（一直傳送中）、其他（0.6 秒後成功）。
export * from '../../data/callables';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let n = 0;

export async function callFn(name: string): Promise<unknown> {
  if (name === 'sendPrivateMessage') {
    const plan = (window as unknown as { __DM_PLAN?: string[] }).__DM_PLAN ?? [];
    const step = plan.shift();
    if (step === 'fail-rate') {
      await wait(10);
      throw Object.assign(new Error('rate'), { code: 'functions/resource-exhausted' });
    }
    if (step === 'hang') return new Promise(() => undefined);
    await wait(600);
    n += 1;
    return { conversationId: 'c', messageId: `pmmsg_fake_${n}` };
  }
  if (name === 'markPrivateConversationRead') return { readCount: 0, hasMore: false };
  return {};
}
