// 依序送出、對帳、被拒原因。S1／S2／S3 見 decideRetry。

import type { ActionLog } from './action-log';
import { buildBatch } from './batch';
import { eventFromApplied, linkModeFor, mergedEvents } from './derive';
import type {
  DecideEntry,
  DecideServer,
  LogEntry,
  LogPatch,
  RejectReason,
  RetryDecision,
  ScoringPort,
  ServerControl,
  ServerEvent,
  ServerMatch,
  ServerRead,
} from './types';

/**
 * 第 7 案：拒絕走寫入通道、別人的更新走監聽通道，各自到達。同文件有監聽時 getDoc 拿監聽手上的快照，
 * 拒絕先到就讀到舊 rev（剛好 seq-1）而錯判 rules。判成 rules 時隔一下重讀再判，最多 4 次（約 1 秒）。
 */
export const RULES_SETTLE_TRIES = 4;
export const RULES_SETTLE_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

/** 第 7 案等待用：rev、resetRev、pending、control 都沒變時，分類與決策不會變（理由見設計書 §1.6）。 */
function sameView(a: ServerRead, b: ServerRead): boolean {
  return a.match.rev === b.match.rev
    && a.match.resetRev === b.match.resetRev
    && (a.pending === true) === (b.pending === true)
    && (a.control?.uid ?? null) === (b.control?.uid ?? null)
    && (a.control?.sid ?? null) === (b.control?.sid ?? null);
}

/**
 * S1：已取號就沿用原 seq。
 * 重置分界排在 S2 之前：伺服器 resetRev 比項目建立時的 baseResetRev 大，一律丟棄，不換號、不重送。
 * S2：只有 rev >= seq 且 e{seq} 不存在或 op 不是自己，才換新 seq。rev < seq-1 時等前一號；
 *     但讀取來自伺服器（confirmed）且沒有未確認寫入時，前一號不會再來，改為換號（CP-PO-02）。
 * S3：原 commit 還沒結束就 inflight，不得重送。已經對到自己的 op 則直接 applied。
 */
export function decideRetry(entry: DecideEntry, server: DecideServer, inflight: boolean): RetryDecision {
  const resetRev = server.resetRev ?? 0;
  if (resetRev > (entry.baseResetRev ?? 0)) return { kind: 'discard', reason: 'reset' };
  if (server.matchedSeq != null) return { kind: 'applied', seq: server.matchedSeq };
  if (entry.seq != null && server.eventAtSeq?.op === entry.op) return { kind: 'applied', seq: entry.seq };
  // 讀到本機未確認的寫入（同一個 SDK 的進行中寫入、重整後的持久化佇列）：等 SDK 結果，不換號、不重送（第 4 步 A F2）。
  if (inflight || server.pending === true) return { kind: 'inflight' };
  if (entry.seq == null) return { kind: 'assign' };
  const seq = entry.seq;
  if (server.rev >= seq && (server.eventAtSeq == null || server.eventAtSeq.op !== entry.op)) {
    return { kind: 'resequence' };
  }
  if (server.rev < seq - 1) return server.confirmed === true ? { kind: 'resequence' } : { kind: 'wait' };
  return { kind: 'reuse' };
}

/** §4.2 的順序：接手、鎖、上限、衝突，其餘當規則錯。 */
export function classifyReject(input: {
  entrySeq: number;
  localSid: string;
  uid: string;
  match: ServerMatch;
  control: ServerControl | null;
}): RejectReason {
  const control = input.control;
  if (!control || control.uid !== input.uid || control.sid !== input.localSid) return 'takenOver';
  if (input.match.status === 'finished' || input.match.status === 'confirmed' || input.match.lock.locked) {
    return 'locked';
  }
  if (input.match.rev - input.match.resetRev >= 200) return 'limit';
  if (input.match.rev !== input.entrySeq - 1) return 'conflict';
  return 'rules';
}

export function isOfflineError(err: unknown): boolean {
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  return code === 'unavailable' || code === 'deadline-exceeded'
    || code.endsWith('/unavailable') || code.endsWith('/deadline-exceeded');
}

function resolvedIntent(entry: LogEntry, plan: { event: Record<string, unknown> }): LogEntry['intent'] {
  if (entry.intent.kind === 'card' && typeof plan.event.refSeq === 'number') {
    return { ...entry.intent, refSeq: plan.event.refSeq };
  }
  if (entry.intent.kind === 'void' && typeof plan.event.targetSeq === 'number') {
    return { ...entry.intent, targetSeq: plan.event.targetSeq };
  }
  return entry.intent;
}

function predecessorReady(entry: LogEntry, all: readonly LogEntry[]): boolean {
  if (entry.group) {
    for (const other of all) {
      if (other.group?.id !== entry.group.id) continue;
      if (other.group.index < entry.group.index && other.state !== 'applied') return false;
    }
  }
  const intent = entry.intent;
  if (intent.kind === 'card' && intent.refOp && intent.refSeq == null) {
    const ref = all.find((item) => item.op === intent.refOp);
    if (!ref || ref.state !== 'applied' || ref.seq == null) return false;
  }
  if (intent.kind === 'void' && intent.targetOp && intent.targetSeq == null) {
    const ref = all.find((item) => item.op === intent.targetOp);
    if (!ref || ref.state !== 'applied' || ref.seq == null) return false;
  }
  return true;
}

export type Pick =
  | { kind: 'entry'; entry: LogEntry }
  | { kind: 'rejected' }
  | { kind: 'wait' }
  | { kind: 'none' };

/** 最舊的一筆。前置沒好就暫停，不跳過後面的。有被拒的也先暫停。 */
export function pickNext(entries: readonly LogEntry[]): Pick {
  const open = entries.filter((entry) => entry.state !== 'applied' && entry.state !== 'discarded');
  if (open.length === 0) return { kind: 'none' };
  if (open.some((entry) => entry.state === 'rejected')) return { kind: 'rejected' };
  const queue = open.filter((entry) => entry.state === 'pending' || entry.state === 'sending');
  queue.sort((a, b) => (a.createdAt - b.createdAt) || ((a.group?.index ?? 0) - (b.group?.index ?? 0)));
  const entry = queue[0];
  if (!entry) return { kind: 'none' };
  if (!predecessorReady(entry, entries)) return { kind: 'wait' };
  return { kind: 'entry', entry };
}

export interface SenderOptions {
  log: ActionLog;
  port: ScoringPort;
  uid: string;
  cid: string;
  mtId: string;
  localSid: () => string;
  now: () => number;
  /** 日誌被 sender 改過（applied、discarded、被拒、送出中）。工作階段據此重讀日誌並更新畫面（第 4 步 A F4）。 */
  onChange?: () => void;
  /** 判成規則拒絕後每次重讀前等幾毫秒。省略為 RULES_SETTLE_MS。測試用。 */
  settleMs?: number;
}

type Step = 'continue' | 'stop' | 'wait' | 'queued';

type Confirmed = { decision: RetryDecision; server: ServerRead };

export class Sender {
  /** 原 commit 還沒結束的 op。S3：這段時間不得再送同一項。 */
  private readonly inflight = new Set<string>();
  private tail: Promise<void> = Promise.resolve();
  private dead = false;
  /** 第一次發現 sid 不符的時間。這之後新記的動作維持 pending，不標被拒。 */
  blockedAt: number | null = null;
  needsTakeover = false;
  /** 最近一次讀到的伺服器 resetRev。丟棄重置前項目時用。 */
  private serverResetRev = 0;

  constructor(private readonly options: SenderOptions) {}

  stop(): void {
    this.dead = true;
  }

  whenIdle(): Promise<void> {
    return this.tail;
  }

  flush(): Promise<void> {
    if (this.dead) return Promise.resolve();
    const run = this.tail.then(() => this.pump());
    this.tail = run.then(() => undefined, () => undefined);
    return run;
  }

  /** 恢復連線時對進行中的寫入只對帳，不另外 commit。 */
  async reconcileInflight(): Promise<void> {
    const ops = [...this.inflight];
    if (ops.length === 0 || this.dead) return;
    let server: ServerRead;
    try {
      server = await this.options.port.loadServer();
    } catch {
      return;
    }
    for (const op of ops) {
      if (this.dead) return;
      const entry = await this.options.log.get(op);
      if (!entry?.seq) continue;
      try {
        // 自己的進行中寫入在確認前一定是 pending（decideRetry 回 inflight），只有已確認的資料才會標 applied。
        const view = await this.look(entry, server);
        const decision = decideRetry(entry, view, true);
        if (decision.kind === 'discard') {
          await this.markDiscarded(entry.op);
          continue;
        }
        if (decision.kind === 'applied') await this.markApplied(entry.op, decision.seq);
      } catch {
        // 讀取失敗就留給原 commit。
      }
    }
  }

  /** 重整後：對 sending／已取號的 pending 先對帳，S2 才清 seq。 */
  async recover(): Promise<void> {
    if (this.dead) return;
    let server: ServerRead;
    try {
      server = await this.options.port.loadServer();
    } catch {
      return;
    }
    this.noteServer(server.match);
    this.noteControl(server.control);
    await this.discardReset(server.match.resetRev);
    const entries = await this.options.log.list(this.options.cid, this.options.mtId);
    for (const entry of entries) {
      if (this.dead) return;
      if (entry.state !== 'sending' && entry.state !== 'pending') continue;
      if (entry.seq == null && entry.state === 'pending') continue;
      if (this.inflight.has(entry.op)) continue;
      let view: DecideServer;
      try {
        view = await this.look(entry, server);
      } catch {
        continue;
      }
      const decision = decideRetry(entry, view, false);
      if (decision.kind === 'discard') {
        await this.markDiscarded(entry.op);
        continue;
      }
      // 重整後持久化佇列還有寫入（或別分頁的）：維持原狀與 seq。結果出來時場次快照的 pending 會轉 false，監聽觸發 flush 再決策（F2-6）。
      if (decision.kind === 'inflight') continue;
      if (decision.kind === 'applied') {
        await this.markApplied(entry.op, decision.seq);
        continue;
      }
      if (decision.kind === 'resequence') {
        await this.patchOpen(entry.op, { state: 'pending', seq: null });
        continue;
      }
      await this.patchOpen(entry.op, { state: 'pending' });
    }
  }

  private noteServer(match: ServerMatch): void {
    this.serverResetRev = match.resetRev;
  }

  /** 重置線以下的項目一律 discarded，原因 reset。已丟棄的不重寫。 */
  private async discardReset(resetRev: number): Promise<void> {
    this.serverResetRev = resetRev;
    if (resetRev <= 0) return;
    const entries = await this.options.log.list(this.options.cid, this.options.mtId);
    for (const entry of entries) {
      if (this.dead) return;
      if (entry.state === 'discarded') continue;
      if (resetRev > (entry.baseResetRev ?? 0)) await this.markDiscarded(entry.op);
    }
  }

  private noteControl(control: ServerControl | null): void {
    const sid = this.options.localSid();
    if (!sid || !control || control.uid !== this.options.uid || control.sid !== sid) {
      this.needsTakeover = true;
      if (this.blockedAt == null) this.blockedAt = this.options.now();
      return;
    }
    this.needsTakeover = false;
  }

  private async pump(): Promise<void> {
    if (this.dead) return;
    await this.recover();
    for (let guard = 0; guard < 80; guard += 1) {
      if (this.dead) return;
      const entries = await this.options.log.list(this.options.cid, this.options.mtId);
      const next = pickNext(entries);
      if (next.kind === 'none' || next.kind === 'rejected' || next.kind === 'wait') return;
      const step = await this.sendOne(next.entry);
      if (step !== 'continue') return;
    }
  }

  private async sendOne(entry: LogEntry): Promise<Step> {
    if (this.dead) return 'stop';
    if (this.inflight.has(entry.op)) return 'wait';
    let server: ServerRead;
    try {
      server = await this.options.port.loadServer();
    } catch {
      return 'queued';
    }
    this.noteServer(server.match);
    await this.discardReset(server.match.resetRev);
    this.noteControl(server.control);
    let working = (await this.options.log.get(entry.op)) ?? entry;
    if (working.state === 'discarded') return 'continue';
    if (this.needsTakeover) {
      await this.rejectStaleTakenOver(server);
      return 'stop';
    }
    // 顧問 §3.446 取代 P3-1「場次有未確認寫入就先等」：同文件有常駐監聽時，寫入確認後監聽還沒跟上的短暫空窗也讀成未確認，
    // 造成 e2e 8 偶發與群組第二步延遲。順序已由 pickNext（最舊先送）＋recover／look（已取號且未確認就維持送出中）保護；
    // 日誌沒有的 SDK 未確認寫入只會讓新項目的寫入被規則擋下再依 S2 處理，不會寫錯號。
    // CP-PO-02（顧問 §3.448 已知問題，§3.1112 採方案 B）：那筆 SDK 寫入被拒時，新項目的 seq 2 也被拒，S2 看到 rev < seq-1 回 wait，
    // 原本沒有人會補 seq 1，就一直停在 pending、不出紅列。現在遇到 wait 先確認一次（confirmWait，getDocFromServer）：
    // 讀到的場次不是來自快取（fromCache 為假；離線會丟錯）、rev < seq-1 且沒有未確認寫入才換號；快取讀到的照舊等。正常路徑不多讀。
    // 注意 getDocFromServer 在監聽已同步時拿的是監聽手上的快照，不保證比監聽新（第 7 案的落後它一樣擋不住）；
    // rev < seq-1 在單一記分端只會發生在本機疊加的寫入被撤回之後，所以這樣就夠（Opus 審 P3-1）。

    if (working.seq != null) {
      let view: DecideServer;
      try {
        view = await this.look(working, server);
      } catch {
        return 'queued';
      }
      let decision = decideRetry(working, view, this.inflight.has(working.op));
      if (decision.kind === 'wait') {
        let confirmed: Confirmed | null;
        try {
          confirmed = await this.confirmWait(working);
        } catch {
          return 'queued';
        }
        if (this.dead) return 'stop';
        if (confirmed) {
          decision = confirmed.decision;
          server = confirmed.server;
          this.noteServer(server.match);
        }
      }
      if (decision.kind === 'applied') {
        await this.markApplied(working.op, decision.seq);
        return 'continue';
      }
      if (decision.kind === 'inflight' || decision.kind === 'wait') return 'wait';
      if (decision.kind === 'discard') {
        await this.markDiscarded(working.op);
        return 'continue';
      }
      if (decision.kind === 'resequence') {
        const cleared = await this.patchOpen(working.op, { seq: null, state: 'pending' });
        if (cleared) working = cleared;
        try {
          server = await this.options.port.loadServer();
        } catch {
          return 'queued';
        }
        this.noteServer(server.match);
        if (server.match.resetRev > (working.baseResetRev ?? 0)) {
          await this.markDiscarded(working.op);
          return 'continue';
        }
      }
    }

    const seq = working.seq ?? server.match.rev + 1;
    const all = await this.options.log.list(this.options.cid, this.options.mtId);
    const plan = this.planFor(working, seq, server.match, all);
    if (!plan) return 'wait';
    const sid = this.options.localSid();
    const intent = resolvedIntent(working, plan);
    const saved = await this.options.log.patch(working.op, {
      state: 'sending',
      seq,
      attempts: working.attempts + 1,
      sid,
      intent,
    });
    if (!saved || saved.state === 'discarded' || this.dead) {
      return saved?.state === 'discarded' ? 'continue' : 'stop';
    }
    this.changed();

    const commitP = this.options.port.commit(plan);
    this.inflight.add(saved.op);
    try {
      await commitP;
      if (this.dead) return 'stop';
      await this.markApplied(saved.op, seq);
      return 'continue';
    } catch (err) {
      if (this.dead) return 'stop';
      // commit 被拒是最終結果。日誌先前被標 applied 也不採信（那是推定），一律以已確認資料重新分類（第 4 步 A F2-4，
      // 取代「已 applied 就 continue」：它把伺服器的拒絕吞掉，不分類、不換號、不標被拒）。
      const current = await this.options.log.get(saved.op);
      if (current?.state === 'discarded') return 'continue';
      let looked: DecideServer | null = null;
      try {
        const fresh = await this.options.port.loadServer();
        looked = await this.look({ ...saved, seq }, fresh);
        server = fresh;
      } catch {
        return 'queued';
      }
      let decision = decideRetry(
        { op: saved.op, seq, baseResetRev: saved.baseResetRev },
        looked,
        false,
      );
      if (decision.kind === 'discard') {
        await this.markDiscarded(saved.op);
        return 'continue';
      }
      if (decision.kind === 'applied') {
        await this.markApplied(saved.op, decision.seq);
        return 'continue';
      }
      // 同一個 SDK 還有別筆未確認（例如另一分頁）：疊加過的 rev 不能拿來判衝突。維持送出中，
      // 等那筆結果出來（場次快照 pending 轉 false → 監聽觸發 flush）再分類（F2-5）。
      if (decision.kind === 'inflight') return 'queued';
      if (isOfflineError(err)) return 'queued';
      let reason = classifyReject({
        entrySeq: seq,
        localSid: sid,
        uid: this.options.uid,
        match: server.match,
        control: server.control,
      });
      // 第 7 案（顧問 §3.889、§3.960）：判成 rules 先等監聽追上再判，連決策一起重算（只重分類不重算會沿用舊 rev 的決策）。
      // 跟上一份比 rev、resetRev、pending、control uid／sid 都沒變就不重讀 timeline、不重算（不增讀取；理由見 §1.6）。
      let prev = server;
      for (let i = 0; reason === 'rules' && i < RULES_SETTLE_TRIES; i += 1) {
        await sleep(this.options.settleMs ?? RULES_SETTLE_MS);
        if (this.dead) return 'stop';
        const again = await this.options.log.get(saved.op);
        if (again?.state === 'discarded') return 'continue';
        let fresh: ServerRead;
        try {
          fresh = await this.options.port.loadServer();
        } catch {
          return 'queued';
        }
        if (this.dead) return 'stop';
        if (sameView(prev, fresh)) continue;
        prev = fresh;
        try {
          looked = await this.look({ ...saved, seq }, fresh);
        } catch {
          return 'queued';
        }
        if (this.dead) return 'stop';
        server = fresh;
        decision = decideRetry({ op: saved.op, seq, baseResetRev: saved.baseResetRev }, looked, false);
        if (decision.kind === 'discard') {
          await this.markDiscarded(saved.op);
          return 'continue';
        }
        if (decision.kind === 'applied') {
          await this.markApplied(saved.op, decision.seq);
          return 'continue';
        }
        if (decision.kind === 'inflight') return 'queued';
        reason = classifyReject({
          entrySeq: seq,
          localSid: sid,
          uid: this.options.uid,
          match: server.match,
          control: server.control,
        });
      }
      // CP-PO-02：前一號看起來還沒來。確認一次（不是快取讀到的），確認不會來就換號（交給下面的自動重試或紅列），不再靜靜停住。
      if (reason === 'conflict' && decision.kind === 'wait') {
        let confirmed: Confirmed | null;
        try {
          confirmed = await this.confirmWait({ op: saved.op, seq, baseResetRev: saved.baseResetRev });
        } catch {
          return 'queued';
        }
        if (this.dead) return 'stop';
        if (confirmed) {
          decision = confirmed.decision;
          server = confirmed.server;
          this.noteServer(server.match);
          if (decision.kind === 'discard') {
            await this.markDiscarded(saved.op);
            return 'continue';
          }
          if (decision.kind === 'applied') {
            await this.markApplied(saved.op, decision.seq);
            return 'continue';
          }
          if (decision.kind === 'inflight') return 'queued';
          reason = classifyReject({
            entrySeq: seq,
            localSid: sid,
            uid: this.options.uid,
            match: server.match,
            control: server.control,
          });
        }
      }
      if (reason === 'conflict' && decision.kind === 'wait') {
        await this.patchOpen(saved.op, { state: 'pending', seq });
        return 'wait';
      }
      if (reason === 'conflict' && !saved.autoRetried && (decision.kind === 'resequence' || decision.kind === 'reuse')) {
        await this.patchOpen(saved.op, {
          state: 'pending',
          autoRetried: true,
          seq: decision.kind === 'resequence' ? null : seq,
        });
        return 'continue';
      }
      if (reason === 'rules') {
        console.error('[live-scoring] 規則拒絕', { op: saved.op, seq, rev: server.match.rev });
      }
      await this.patchOpen(saved.op, { state: 'rejected', rejectReason: reason, seq });
      if (reason === 'takenOver') await this.rejectStaleTakenOver(server);
      return 'stop';
    } finally {
      this.inflight.delete(saved.op);
    }
  }

  private planFor(entry: LogEntry, seq: number, match: ServerMatch, all: readonly LogEntry[]) {
    const known = mergedEvents(this.options.port.knownEvents(), all);
    let refSeq: number | undefined;
    let targetSeq: number | undefined;
    let target: ServerEvent | null = null;
    const intent = entry.intent;
    if (intent.kind === 'card' && intent.cardType === 'second_yellow') {
      refSeq = intent.refSeq;
      if (refSeq == null && intent.refOp) {
        const host = all.find((item) => item.op === intent.refOp);
        if (host?.seq == null) return null;
        refSeq = host.seq;
      }
      if (refSeq == null) return null;
    }
    if (intent.kind === 'void') {
      targetSeq = intent.targetSeq;
      if (targetSeq == null && intent.targetOp) {
        const host = all.find((item) => item.op === intent.targetOp);
        if (host?.seq == null) return null;
        targetSeq = host.seq;
      }
      if (targetSeq == null) return null;
      target = known.find((event) => event.seq === targetSeq) ?? null;
      if (!target) {
        const host = all.find((item) => item.seq === targetSeq || item.op === intent.targetOp);
        if (host) target = eventFromApplied({ ...host, seq: targetSeq, state: 'applied' });
      }
    }
    return buildBatch({
      entry,
      seq,
      match,
      sid: this.options.localSid(),
      refSeq,
      targetSeq,
      target,
      cardLinkMode: refSeq == null ? undefined : linkModeFor(refSeq, known, all),
    });
  }

  /**
   * CP-PO-02：S2 等待時用 loadServerConfirmed 再讀一次（場次不是來自快取）並重讀時間軸，再決策（confirmed）。
   * 後端沒有 loadServerConfirmed 就回 null，照舊等待。
   * 讀取失敗（離線）往外丟，呼叫端回 queued，恢復連線時的 flush 再試。
   */
  private async confirmWait(entry: DecideEntry): Promise<Confirmed | null> {
    const port = this.options.port;
    if (!port.loadServerConfirmed) return null;
    const fresh = await port.loadServerConfirmed();
    const view = await this.look(entry, fresh);
    return { decision: decideRetry(entry, { ...view, confirmed: true }, false), server: fresh };
  }

  /**
   * 決策用的伺服器視圖。eventAtSeq、matchedSeq 只來自已確認文件（loadTimelineFrom 已排除未確認）；
   * 場次或時間軸任一有本機未確認寫入就帶 pending（第 4 步 A F2-1）。
   */
  private async look(entry: DecideEntry, server: ServerRead): Promise<DecideServer> {
    const match = server.match;
    const matchPending = server.pending === true;
    if (entry.seq == null) {
      return { rev: match.rev, resetRev: match.resetRev, eventAtSeq: null, matchedSeq: null, pending: matchPending };
    }
    const read = await this.options.port.loadTimelineFrom(entry.seq, match.resetRev);
    const at = read.events.find((event) => event.seq === entry.seq) ?? null;
    const matched = read.events.find((event) => event.op === entry.op) ?? null;
    return {
      rev: match.rev,
      resetRev: match.resetRev,
      eventAtSeq: at ? { op: at.op } : null,
      matchedSeq: matched ? matched.seq : null,
      pending: matchPending || read.pending,
    };
  }

  private changed(): void {
    if (this.dead) return;
    try {
      this.options.onChange?.();
    } catch {
      // 通知失敗不影響送出。
    }
  }

  /** 已是 discarded 就不動。重置後原 commit 成功，狀態維持 discarded。 */
  private async markApplied(op: string, seq: number): Promise<void> {
    if (this.dead) return;
    const current = await this.options.log.get(op);
    if (!current || current.state === 'discarded') return;
    if (this.serverResetRev > (current.baseResetRev ?? 0)) {
      await this.markDiscarded(op);
      return;
    }
    await this.options.log.patch(op, { state: 'applied', seq, rejectReason: null });
    this.changed();
  }

  private async markDiscarded(op: string): Promise<void> {
    if (this.dead) return;
    const current = await this.options.log.get(op);
    if (!current || current.state === 'discarded') return;
    await this.options.log.patch(op, { state: 'discarded', rejectReason: 'reset' });
    this.changed();
  }

  /** 改狀態前再看一次。discarded 或已過重置線就不覆寫。 */
  private async patchOpen(op: string, patch: LogPatch): Promise<LogEntry | null> {
    const current = await this.options.log.get(op);
    if (!current || current.state === 'discarded') return current;
    if (patch.state !== undefined && patch.state !== 'discarded' && this.serverResetRev > (current.baseResetRev ?? 0)) {
      await this.markDiscarded(op);
      return this.options.log.get(op);
    }
    const next = await this.options.log.patch(op, patch);
    this.changed();
    return next;
  }

  /**
   * 被接手：接手前記的待送標被拒。已取號的項目先以已確認資料對帳（Opus 審 P2-1，取代只看 control 就標被拒）：
   * 伺服器已有自己的 op → applied；還有本機未確認的寫入（重整後持久化佇列）→ 維持原狀，等快照 pending 轉 false 後再分類。
   */
  private async rejectStaleTakenOver(server?: ServerRead): Promise<void> {
    this.needsTakeover = true;
    if (this.blockedAt == null) this.blockedAt = this.options.now();
    const blockedAt = this.blockedAt;
    const entries = await this.options.log.list(this.options.cid, this.options.mtId);
    for (const entry of entries) {
      if (entry.state !== 'pending' && entry.state !== 'sending') continue;
      if (this.inflight.has(entry.op)) continue;
      if (this.serverResetRev > (entry.baseResetRev ?? 0)) {
        await this.markDiscarded(entry.op);
        continue;
      }
      if (entry.createdAt >= blockedAt) continue;
      if (entry.seq != null && server) {
        let view: DecideServer;
        try {
          view = await this.look(entry, server);
        } catch {
          continue;
        }
        const decision = decideRetry(entry, view, false);
        if (decision.kind === 'applied') {
          await this.markApplied(entry.op, decision.seq);
          continue;
        }
        if (decision.kind === 'discard') {
          await this.markDiscarded(entry.op);
          continue;
        }
        if (decision.kind === 'inflight') continue;
      }
      await this.patchOpen(entry.op, { state: 'rejected', rejectReason: 'takenOver' });
    }
  }
}
