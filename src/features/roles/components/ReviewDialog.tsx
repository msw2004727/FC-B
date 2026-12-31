// 儲存前的確認：影響人數、高風險逐項勾選、開啟與關閉清單、原因。層級、個別授權、還原、補資料、關舊功能共用。
import { useRef, useState } from 'preact/hooks';
import { newRequestId } from '../data/perm-api';
import { isFixedFor, nameOf, orphans, riskOf, roleName, type Diff, type Outcome } from '../data/perm-model';
import { CodeLines, Dialog, LimitNotes, RiskBox, toggleIn } from './bits';
import { SaveButtons, UnsureBox, savedToast, useSave } from './use-save';

export interface ReviewSend { requestId: string; confirmed: string[]; reason: string; saveBaseline: boolean }
export interface Review {
  verb: string; who: string; diff: Diff;
  /** 層級代號：用來標「關了仍可用」；個別授權不帶。 */
  role?: string;
  /** 影響人數；null＝人數讀不到，不帶＝不顯示。 */
  count?: number | null;
  /** 儲存後開著的項目：入口關了但功能還開著時提醒。 */
  after?: ReadonlySet<string>;
  /** 新開以外也要勾選的高風險（延長期限、恢復）。 */
  alsoRisk?: readonly string[];
  days?: string; renew?: readonly string[]; notes?: readonly string[];
  /** 範圍受限的提醒句（兩行顯示）。 */
  limitNotes?: readonly string[];
  /** 恢復授權時會帶回與不帶回的項目。 */
  revive?: { back: readonly string[]; lost: readonly string[] };
  /** 原因的預填值（衝突合併後保留）。 */
  reason?: string;
  /** 有值就出現「同時存成基本款」，值是預設勾不勾。 */
  baseline?: boolean;
  /** 回 false＝已經存好，但畫面沒重讀成功。 */
  send: (input: ReviewSend) => Promise<boolean | void>;
  /** 結果不明時重讀比對。 */
  check: (input: ReviewSend) => Promise<Outcome>;
  /** 內容已被別人改過：重讀並決定下一步。 */
  onStale: (message: string, input: ReviewSend) => void;
}

export function ReviewDialog({ review, onClose }: { review: Review; onClose: () => void }) {
  const { diff, role } = review;
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [reason, setReason] = useState(review.reason ?? '');
  const [baseline, setBaseline] = useState(review.baseline === true);
  const save = useSave();
  const { busy, unsure } = save;
  // 同一次確認重送用同一個代號，後端才認得是重送，不會存兩次；內容改了就換新的。
  const request = useRef({ id: newRequestId(), body: '' });

  const risky = [...new Set([...diff.on, ...(review.alsoRisk ?? [])])].filter(riskOf);
  const plainOn = diff.on.filter(code => !riskOf(code));
  const fixed = role ? diff.off.filter(code => isFixedFor(code, role)) : [];
  const off = diff.off.filter(code => !fixed.includes(code));
  const lost = review.after ? orphans(review.after).filter(o => diff.off.includes(o.entry)) : [];
  const ready = risky.every(code => ticked.has(code));

  const submit = (): void => {
    if (!ready) return;
    const input = { confirmed: risky, reason: reason.trim(), saveBaseline: baseline };
    const body = JSON.stringify(input);
    if (request.current.body && request.current.body !== body) request.current.id = newRequestId();
    request.current.body = body;
    const sent = { requestId: request.current.id, ...input };
    void save.run({
      send: () => review.send(sent),
      check: () => review.check(sent),
      onSaved: fresh => { savedToast(fresh); onClose(); },
      onStale: message => review.onStale(message, sent),
    });
  };
  return <Dialog title={`${review.verb}「${review.who}」`} busy={busy} onClose={onClose}
    footer={<SaveButtons save={save} label={review.verb} ready={ready} onSave={submit} onClose={onClose} />}>
    {unsure && <UnsureBox />}
    {review.count !== undefined && <p class="rcf-sub">{review.count === null ? '存了馬上生效' : `影響 ${review.count.toLocaleString()} 人，存了馬上生效`}</p>}
    <RiskBox disabled={unsure} ticked={ticked} onTick={code => setTicked(prev => toggleIn(prev, code))}
      rows={risky.map(code => ({ key: code, title: nameOf(code), detail: riskOf(code)! }))} />
    {!!review.revive?.back.length && <><div class="rcf-sec">會恢復 {review.revive.back.length} 項</div><CodeLines kind="on" codes={review.revive.back} /></>}
    {!!review.revive?.lost.length && <><div class="rcf-sec">不會恢復 {review.revive.lost.length} 項</div><CodeLines kind="off" codes={review.revive.lost} /></>}
    {plainOn.length > 0 && <><div class="rcf-sec">開啟 {plainOn.length} 項</div><CodeLines kind="on" codes={plainOn} /></>}
    {off.length > 0 && <><div class="rcf-sec">關閉 {off.length} 項</div><CodeLines kind="off" codes={off} /></>}
    {!!review.renew?.length && <><div class="rcf-sec">更新期限 {review.renew.length} 項</div><CodeLines kind="on" codes={review.renew} /></>}
    {role && fixed.length > 0 && <div class="rcf-still"><div class="rcf-sec">{roleName(role)}關了仍可用 {fixed.length} 項</div><CodeLines kind="wa" codes={fixed} /></div>}
    {lost.length > 0 && <div class="rcf-still"><div class="rcf-sec">入口關了，這些還開著</div><CodeLines kind="wa" codes={lost.flatMap(o => o.codes)} /></div>}
    {review.days && <div class="rcf-line rcf-gap"><span class="c">期限</span><b>{review.days}</b></div>}
    {review.notes?.map(note => <div key={note} class="rcf-line rcf-gap"><span class="c">{note}</span></div>)}
    <LimitNotes notes={review.limitNotes ?? []} />
    {review.baseline !== undefined && <label class="rcf-pick rcf-gap"><input type="checkbox" checked={baseline} disabled={unsure} onChange={() => setBaseline(!baseline)} /><span>同時存成基本款</span></label>}
    <input class="rcf-in rcf-gap" placeholder="原因（選填）" aria-label="原因" maxLength={100} value={reason} disabled={unsure} onInput={event => setReason(event.currentTarget.value)} />
  </Dialog>;
}
