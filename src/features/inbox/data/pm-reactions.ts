// 表情回應的樂觀更新（私訊與群組共用）：按下立刻顯示，伺服器失敗就還原；每人每則一種，再按同一個＝取消。
// 本機覆寫只記「我自己」那一筆，其他人的回應一律以伺服器資料為準；伺服器資料追上後覆寫自動清掉。

import { useEffect, useState } from 'preact/hooks';

import { PM_REACTIONS, isPmReaction, type PmReaction, type PmReactionMap } from './pm-chat-api';

interface Override {
  value: PmReaction | null;
  state: 'pending' | 'done';
  token: number;
}

const overrides = new Map<string, Override>();
const listeners = new Set<() => void>();
let token = 0;

function emit(): void {
  Array.from(listeners).forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('[pm-reactions] listener failed', err);
    }
  });
}

export function reactionKey(scope: string, messageId: string): string {
  return `${scope}|${messageId}`;
}

function cleanMap(raw: unknown): PmReactionMap {
  const out: PmReactionMap = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.entries(raw as Record<string, unknown>).forEach(([uid, value]) => {
    if (uid && isPmReaction(value)) out[uid] = value;
  });
  return out;
}

/** 伺服器的 reactions 加上我這邊還沒同步的覆寫。 */
export function effectiveReactions(scope: string, messageId: string, server: unknown, myUid: string): PmReactionMap {
  const map = cleanMap(server);
  const ov = overrides.get(reactionKey(scope, messageId));
  if (!ov || !myUid) return map;
  if (ov.value) map[myUid] = ov.value;
  else delete map[myUid];
  return map;
}

export interface PmReactionSummary {
  key: PmReaction;
  emoji: string;
  count: number;
  mine: boolean;
}

/** 依固定順序（讚、倒讚、火、笑淚）列出有人按的表情與人數。 */
export function summarizeReactions(map: PmReactionMap, myUid: string): PmReactionSummary[] {
  const counts = new Map<PmReaction, number>();
  Object.values(map).forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return PM_REACTIONS
    .filter((r) => (counts.get(r.key) ?? 0) > 0)
    .map((r) => ({ key: r.key, emoji: r.emoji, count: counts.get(r.key) ?? 0, mine: map[myUid] === r.key }));
}

/**
 * 我按了某個表情：同一個＝取消，不同＝換成新的。先樂觀改畫面，再呼叫 send；失敗還原並回傳 false。
 * 連按兩次時只認最後一次（較早那次失敗不會把較新的覆寫清掉）。
 */
export async function toggleMyReaction(params: {
  scope: string;
  messageId: string;
  myUid: string;
  server: unknown;
  picked: PmReaction;
  send: (reaction: PmReaction | null) => Promise<void>;
}): Promise<boolean> {
  const { scope, messageId, myUid, server, picked, send } = params;
  const key = reactionKey(scope, messageId);
  const current = effectiveReactions(scope, messageId, server, myUid)[myUid] ?? null;
  const value = current === picked ? null : picked;
  token += 1;
  const mine = token;
  overrides.set(key, { value, state: 'pending', token: mine });
  emit();
  try {
    await send(value);
    const ov = overrides.get(key);
    if (ov && ov.token === mine) {
      overrides.set(key, { ...ov, state: 'done' });
      emit();
    }
    return true;
  } catch (err) {
    console.warn('[pm-reactions] send failed', err);
    const ov = overrides.get(key);
    if (ov && ov.token === mine) {
      overrides.delete(key);
      emit();
    }
    return false;
  }
}

/** 伺服器資料已經和我的覆寫一致：清掉覆寫（之後完全以伺服器為準）。 */
export function settleReactions(
  scope: string,
  messages: readonly { id: string; reactions?: unknown }[],
  myUid: string,
): void {
  let changed = false;
  messages.forEach((message) => {
    const key = reactionKey(scope, message.id);
    const ov = overrides.get(key);
    if (!ov || ov.state !== 'done') return;
    const server = cleanMap(message.reactions)[myUid] ?? null;
    if (server === ov.value) {
      overrides.delete(key);
      changed = true;
    }
  });
  if (changed) emit();
}

/** 覆寫有變就重畫（回傳遞增版本號）。 */
export function usePmReactionVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const fn = (): void => setVersion((n) => n + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return version;
}

export function _resetPmReactionsForTest(): void {
  overrides.clear();
  listeners.clear();
  token = 0;
}
