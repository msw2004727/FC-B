import { Fragment } from 'preact';
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { toast } from '@/ui/Toast';
import { appConfirm } from '@/ui/AppConfirm';
import { ActionRingButton, useActionRingControl, type ActionRingControl } from '@/ui/action-ring';
import { CommentMoreMenu, confirmDeleteOwnComment, toastCommentDeleted } from '@/features/moderation/components/menus';
import { CollapsedRow } from '@/features/moderation/components/CollapsedRow';
import { useBlocks } from '@/features/moderation/data/use-blocks';
import { isTextCheckActive, TextHeldError, warmTextCheck, writeWithTextCheck, type TextHold } from '@/features/text-check/gate';
import {
  buildLikerSummary,
  canManageComments,
  canReplyToComment,
  CommentActionError,
  deleteEventComment,
  deleteOwnEventComment,
  eventCommentTimeLabel,
  isEventCommentsClosed,
  loadEventComments,
  setEventCommentReplyLocked,
  submitEventComment,
  submitEventCommentReply,
  writeEventCommentLike,
  type CommentContext,
  type CommentItem,
  type Liker,
  commentEventEndMs,
} from '../../data/event-comments';
import {
  getEventCommentAuthor,
  type PublicIdentitySnapshot,
} from '../../data/identity-snapshot';
import { useEventFormT, type EventFormT } from '../event-form/form-i18n';

const COMMENT_ACTION_ERROR_KEYS: Record<string, string> = {
  '請先登入': 'detail.comments.loginFirst',
  '權限不足': 'detail.comments.noPermission',
  '活動已結束，無法新增留言': 'detail.comments.commentClosed',
  '請輸入留言': 'detail.comments.enterComment',
  '留言最多 300 字': 'detail.comments.commentTooLong',
  '活動已結束，無法新增回覆': 'detail.comments.replyClosed',
  '請輸入回覆': 'detail.comments.enterReply',
  '回覆最多 100 字': 'detail.comments.replyTooLong',
};

export interface EventCommentsSectionProps extends CommentContext {
  canLoad: boolean;
}

const RETRY_DELAYS = [3000, 15000] as const;
const LOAD_TIMEOUT = 9000;
const HARD_STOP = 45000;

function Crown(): JSX.Element {
  return (
    <svg class="identity-crown" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="identityCrownGold" x1="3" y1="5" x2="20" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="#fff4c2" />
          <stop offset=".42" stop-color="#ffd24a" />
          <stop offset=".72" stop-color="#f2a517" />
          <stop offset="1" stop-color="#b5710b" />
        </linearGradient>
        <clipPath id="identityCrownClip">
          <path d="M2.7 9.1 6.8 13 12 5.6 17.2 13 21.3 9.1V16.4q0 1.7-1.7 1.7H4.4Q2.7 18.1 2.7 16.4Z" />
        </clipPath>
      </defs>
      <path class="identity-crown-body" d="M2.7 9.1 6.8 13 12 5.6 17.2 13 21.3 9.1V16.4q0 1.7-1.7 1.7H4.4Q2.7 18.1 2.7 16.4Z" />
      <path class="identity-crown-band" d="M4 15.3h16" />
      <circle class="identity-crown-gem" cx="12" cy="5.9" r="1.6" />
      <circle class="identity-crown-gem" cx="2.9" cy="9.1" r="1.3" />
      <circle class="identity-crown-gem" cx="21.1" cy="9.1" r="1.3" />
      <g clip-path="url(#identityCrownClip)">
        <rect class="identity-crown-shine" x="-9" y="-5" width="7" height="34" />
      </g>
    </svg>
  );
}

function OfficialBadge({
  snapshot, ft,
}: {
  snapshot: PublicIdentitySnapshot | null;
  ft: EventFormT;
}): JSX.Element | null {
  if (snapshot?.identityId !== 'secondary') return null;
  return (
    <span class="event-comment-audit-trace event-comment-official-badge" title={ft('detail.comments.officialAccountTitle')}>
      <svg class="event-comment-official-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="10" />
        <path d="M10.4 15.3 6.9 11.8 8 10.7l2.4 2.4 5.6-5.6 1.1 1.1z" fill="#fff" />
      </svg>
      <span>{ft('detail.comments.officialBadge')}</span>
    </span>
  );
}

function Avatar({
  name, photo, snapshot = null, liker, index = 0, ft,
}: {
  name: string;
  photo: string;
  snapshot?: PublicIdentitySnapshot | null;
  liker?: Liker;
  index?: number;
  ft: EventFormT;
}): JSX.Element {
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const base = liker ? 'event-comment-like-avatar' : 'event-comment-avatar';
  const initial = name.trim().charAt(0) || '?';
  const style = liker ? `--i:${index};z-index:${80 - index}` : undefined;
  const avatar = photo && failedPhoto !== photo ? (
    <img
      class={base}
      src={photo}
      alt={name || ft('detail.comments.userFallback')}
      title={liker ? name : undefined}
      data-uid={liker?.uid}
      data-author-photo={liker ? photo : undefined}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding={liker ? 'async' : undefined}
      style={style}
      onError={() => setFailedPhoto(photo)}
    />
  ) : (
    <span
      class={`${base} ${base}-fallback`}
      title={liker ? name : undefined}
      data-uid={liker?.uid}
      style={style}
    >{initial}</span>
  );
  return snapshot?.identityId === 'secondary' ? (
    <span class="event-comment-avatar-wrap is-official-identity" title={ft('detail.comments.officialStaffTitle')}>
      <Crown />{avatar}
    </span>
  ) : avatar;
}

function LikeIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3v11Zm3 0h7.1a2 2 0 0 0 2-1.6l1.2-6.4A2 2 0 0 0 18.3 11H14l.8-4.3a3 3 0 0 0-.8-2.7L13 3l-5 8v10a1 1 0 0 0 1 1Z" />
    </svg>
  );
}

function LikeAvatars({ item, ft }: { item: CommentItem; ft: EventFormT }): JSX.Element | null {
  const likers = item.likers.slice(0, 32);
  if (!likers.length) return null;
  const step = likers.length > 6 ? 8 : 26;
  const width = 24 + Math.max(0, likers.length - 1) * step;
  return (
    <div
      class="event-comment-like-avatars"
      aria-label={`${item.likeCount || likers.length} likes`}
      style={`--stack-width:${width}px;--step:${step}px`}
    >
      {likers.map((liker, index) => (
        <Avatar
          key={liker.uid}
          name={liker.authorName}
          photo={liker.authorPhoto}
          liker={liker}
          index={index}
          ft={ft}
        />
      ))}
    </div>
  );
}

/** 照 A _resizeEventCommentInput。 */
export function resizeEventCommentInput(input: HTMLTextAreaElement): void {
  input.style.height = 'auto';
  const max = parseFloat(window.getComputedStyle(input).maxHeight) || 160;
  input.style.height = `${Math.min(input.scrollHeight || input.offsetHeight || max, max)}px`;
  input.style.overflowY = input.scrollHeight > max ? 'auto' : 'hidden';
}

export default function EventCommentsSection(props: EventCommentsSectionProps): JSX.Element {
  const manage = canManageComments(props);
  // 身份／讀取範圍變更當次 render 即隔離私密資料。
  return (
    <CommentsSession
      key={`${props.eventDocId}:${props.event.id}:${props.viewer.uid || 'guest'}:${manage}:${props.canLoad}`}
      {...props}
    />
  );
}

function CommentsSession(props: EventCommentsSectionProps): JSX.Element {
  const ft = useEventFormT();
  const location = useLocation();
  const current = useRef(props);
  current.current = props;
  const alive = useRef(true);
  const sequence = useRef(0);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const writeBusy = useRef(false);
  const likeBusy = useRef(new Set<string>());
  const input = useRef<HTMLTextAreaElement>(null);
  const replyInputs = useRef(new Map<string, HTMLInputElement>());
  const commentsRef = useRef<CommentItem[]>([]);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'reloading' | 'ready' | 'slow' | 'failed'>('loading');
  const [body, setBody] = useState('');
  const [privateComment, setPrivateComment] = useState(false);
  const [replyBodies, setReplyBodies] = useState<Record<string, string>>({});
  const [openReplies, setOpenReplies] = useState<ReadonlySet<string>>(new Set());
  const [busyKey, setBusyKey] = useState('');
  // 送出前檢查擋下的欄位；鍵同 write 的 key（comment、reply:<留言代號>）。
  const [held, setHeld] = useState<Record<string, TextHold>>({});
  const blocks = useBlocks(!!props.viewer.uid);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleFold = (key: string): void => setUnfolded((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const foldedAuthor = (authorUid: string | undefined, deleted: boolean): boolean =>
    !deleted && !!authorUid && authorUid !== props.viewer.uid && blocks.isBlocked(authorUid);
  // 「送出」進度環：留言一個、回覆共用一個（同時只會有一筆寫入），replyRingId 指向正在送出的回覆框。
  const commentRing = useActionRingControl();
  const replyRing = useActionRingControl();
  const idleRing = useActionRingControl();
  const [replyRingId, setReplyRingId] = useState('');
  const [, setClock] = useState(0);

  function commit(next: CommentItem[]): void {
    if (!alive.current) return;
    commentsRef.current = next;
    setComments(next);
  }

  function clearTimers(): void {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
  }

  function schedule(fn: () => void, delay: number): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      if (alive.current) fn();
    }, delay);
    timers.current.add(timer);
    return timer;
  }

  function message(text: string): void {
    if (alive.current) toast.show({ message: text });
  }

  /** 照 A _renderEventComments／_scheduleEventCommentAutoRetry。 */
  function load(attempt = 0, startedAt = Date.now(), retry = false): void {
    if (!alive.current || !current.current.canLoad || !current.current.viewer.uid) return;
    clearTimers();
    const request = ++sequence.current;
    const valid = (): boolean => alive.current && request === sequence.current;
    setStatus(retry ? 'reloading' : 'loading');
    let timedOut = false;
    const timeout = schedule(() => {
      if (!valid()) return;
      timedOut = true;
      setStatus('slow');
      const delay = RETRY_DELAYS[attempt];
      const elapsed = Date.now() - startedAt;
      if (delay === undefined || elapsed >= HARD_STOP) {
        setStatus('failed');
        return;
      }
      schedule(() => {
        if (!valid()) return;
        if (Date.now() - startedAt >= HARD_STOP) setStatus('failed');
        else load(attempt + 1, startedAt, true);
      }, Math.min(delay, HARD_STOP - elapsed));
    }, LOAD_TIMEOUT);

    loadEventComments(current.current).then(
      (result) => {
        if (!valid()) return;
        clearTimers();
        commit(result);
        setStatus('ready');
      },
      () => {
        if (!valid()) return;
        clearTimeout(timeout);
        timers.current.delete(timeout);
        // 照 A：timeout 後的晚到失敗保留既定背景重試。
        if (!timedOut) {
          clearTimers();
          setStatus('failed');
        }
      },
    ).catch(() => {
      if (valid()) setStatus('failed');
    });
  }

  useEffect(() => {
    alive.current = true;
    load();
    // A 沒有每秒重繪；只在活動結束那一刻重算一次「留言已關閉」（Gemini 審查 P3）。
    const endMs = commentEventEndMs(current.current.event.date);
    const remain = endMs !== null ? endMs - Date.now() : -1;
    if (remain > 0 && remain < 2_147_483_647) {
      schedule(() => setClock((value) => value + 1), remain + 50);
    }
    return () => {
      alive.current = false;
      sequence.current += 1;
      clearTimers();
      replyInputs.current.clear();
    };
  }, []);

  useEffect(() => {
    if (status === 'ready' && input.current) resizeEventCommentInput(input.current);
  }, [status, body]);

  function requireUser(): boolean {
    if (current.current.viewer.uid?.trim()) return true;
    message(ft('detail.comments.loginFirst'));
    return false;
  }

  function clearHeld(key: string): void {
    setHeld((previous) => {
      if (!previous[key]) return previous;
      const { [key]: _gone, ...rest } = previous;
      return rest;
    });
  }

  /** 文字被擋下：沒有寫入，文字留在框內，焦點回到輸入框。 */
  function showHeld(key: string, hold: TextHold): void {
    if (!alive.current) return;
    setHeld((previous) => ({ ...previous, [key]: hold }));
    const replyTo = key.startsWith('reply:') ? key.slice(6) : '';
    if (replyTo) setOpenReplies((previous) => new Set(previous).add(replyTo));
    schedule(() => (replyTo ? replyInputs.current.get(replyTo) : input.current)?.focus(), 0);
  }

  /** 送出時要多等（checked）而且等的期間又改過字：框內已經不是送出去的那份，不清掉。確定關著時照舊一律清。 */
  const editedSince = (checked: boolean, field: { value: string } | null | undefined, sent: string): boolean =>
    checked && !!field && field.value !== sent;

  /** ring：送出鈕的進度環；holdCheck＝成功後會收起輸入框，先等 ✓ 停留完再收。 */
  async function write(
    key: string, task: () => Promise<void>, success: string, failure: string,
    after?: () => void, ring?: ActionRingControl, holdCheck = false,
  ): Promise<void> {
    if (!requireUser()) return;
    if (writeBusy.current) {
      message(ft('detail.comments.busy'));
      return;
    }
    writeBusy.current = true;
    setBusyKey(key);
    ring?.start();
    try {
      await task();
      if (!alive.current) return;
      const shown = ring ? ring.succeed() : Promise.resolve(true);
      // 等 ✓ 期間卸載（false）就不再收框、提示、重讀。
      if (holdCheck && !(await shown)) return;
      after?.();
      message(success);
      load(0, Date.now(), true);
    } catch (error) {
      ring?.fail();
      if (error instanceof TextHeldError) {
        showHeld(key, error.hold);
        return;
      }
      const raw = error instanceof CommentActionError ? error.message : failure;
      const errorKey = COMMENT_ACTION_ERROR_KEYS[raw];
      message(errorKey ? ft(errorKey) : raw);
    } finally {
      ring?.fail();
      writeBusy.current = false;
      if (alive.current) setBusyKey('');
    }
  }

  function submit(): void {
    clearHeld('comment');
    const checked = isTextCheckActive();
    write('comment', () => writeWithTextCheck('comment', [body.trim()],
      () => submitEventComment(current.current, body, privateComment)),
      ft('detail.comments.commentSent'), ft('detail.comments.commentFailed'), () => {
        if (editedSince(checked, input.current, body)) return;
        setBody('');
        setPrivateComment(false);
      }, commentRing).catch(() => message(ft('detail.comments.commentFailed')));
  }

  function submitReply(commentId: string): void {
    const comment = commentsRef.current.find((entry) => entry.id === commentId);
    if (!comment || !requireUser()) return;
    if (isEventCommentsClosed(current.current.event)) {
      message(ft('detail.comments.replyClosed'));
      return;
    }
    if (!canReplyToComment(current.current.event, comment)) {
      message(ft('detail.comments.noPermission'));
      return;
    }
    const text = replyBodies[commentId] || '';
    clearHeld(`reply:${commentId}`);
    const checked = isTextCheckActive();
    setReplyRingId(commentId);
    write(`reply:${commentId}`,
      () => writeWithTextCheck('reply', [text.trim()], () => submitEventCommentReply(current.current, comment, text)),
      ft('detail.comments.replySent'), ft('detail.comments.replyFailed'), () => {
        if (editedSince(checked, replyInputs.current.get(commentId), text)) return;
        setReplyBodies((previous) => ({ ...previous, [commentId]: '' }));
        setOpenReplies((previous) => {
          const next = new Set(previous);
          next.delete(commentId);
          return next;
        });
      }, replyRing, true).catch(() => message(ft('detail.comments.replyFailed')));
  }

  function toggleReply(commentId: string): void {
    const comment = commentsRef.current.find((entry) => entry.id === commentId);
    if (!comment || !canReplyToComment(current.current.event, comment)) return;
    const opening = !openReplies.has(commentId);
    setOpenReplies((previous) => {
      const next = new Set(previous);
      if (opening) next.add(commentId);
      else next.delete(commentId);
      return next;
    });
    if (opening) schedule(() => replyInputs.current.get(commentId)?.focus(), 0);
  }

  function patchLike(
    commentId: string, replyId: string, patch: Pick<CommentItem, 'likedByMe' | 'likeCount' | 'likers'>,
  ): void {
    commit(commentsRef.current.map((comment) => comment.id !== commentId ? comment : replyId
      ? { ...comment, replies: comment.replies.map((reply) => reply.id === replyId ? { ...reply, ...patch } : reply) }
      : { ...comment, ...patch }));
  }

  async function like(commentId: string, replyId = ''): Promise<void> {
    if (!requireUser()) return;
    const key = `${commentId}:${replyId}`;
    if (likeBusy.current.has(key)) return;
    const parent = commentsRef.current.find((entry) => entry.id === commentId);
    const target = replyId ? parent?.replies.find((entry) => entry.id === replyId) : parent;
    if (!target) return;
    likeBusy.current.add(key);
    const liked = !target.likedByMe;
    const old = { likedByMe: target.likedByMe, likeCount: target.likeCount, likers: target.likers };
    const summary = buildLikerSummary(getEventCommentAuthor(current.current.viewer));
    const likers = target.likers.filter((entry) => entry.uid !== summary.uid);
    if (liked) likers.unshift(summary);
    patchLike(commentId, replyId, {
      likedByMe: liked,
      likeCount: Math.max(0, target.likeCount + (liked ? 1 : -1)),
      likers: target.likers,
    });
    try {
      await writeEventCommentLike(current.current, commentId, liked, replyId);
      if (!alive.current) return;
      patchLike(commentId, replyId, {
        likedByMe: liked,
        likeCount: Math.max(0, old.likeCount + (liked ? 1 : -1)),
        likers: likers.slice(0, 32),
      });
    } catch {
      if (alive.current) patchLike(commentId, replyId, old);
      message(ft('detail.comments.likeFailed'));
    } finally {
      likeBusy.current.delete(key);
    }
  }

  function lock(commentId: string, locked: boolean): void {
    if (!requireUser()) return;
    if (!canManageComments(current.current)) {
      message(ft('detail.comments.noPermission'));
      return;
    }
    write(`lock:${commentId}`,
      () => setEventCommentReplyLocked(current.current, commentId, locked),
      locked ? ft('detail.comments.locked') : ft('detail.comments.unlocked'), ft('detail.comments.updateFailed'),
    ).catch(() => message(ft('detail.comments.updateFailed')));
  }

  async function remove(commentId: string, replyId = ''): Promise<void> {
    if (!requireUser()) return;
    if (!canManageComments(current.current)) {
      message(ft('detail.comments.noPermission'));
      return;
    }
    const confirmed = await appConfirm(replyId ? ft('detail.comments.confirmDeleteReply') : ft('detail.comments.confirmDeleteComment'));
    if (!alive.current || !confirmed) return;
    if (!canManageComments(current.current)) {
      message(ft('detail.comments.noPermission'));
      return;
    }
    await write(`delete:${commentId}:${replyId}`,
      () => deleteEventComment(current.current, commentId, replyId),
      replyId ? ft('detail.comments.replyDeleted') : ft('detail.comments.commentDeleted'), ft('detail.comments.deleteFailed'));
  }

  async function removeOwn(commentId: string, replyId = ''): Promise<void> {
    if (!requireUser()) return;
    if (!(await confirmDeleteOwnComment(!!replyId)) || !alive.current) return;
    if (writeBusy.current) {
      message(ft('detail.comments.busy'));
      return;
    }
    writeBusy.current = true;
    try {
      await deleteOwnEventComment(current.current, commentId, replyId);
      if (!alive.current) return;
      void toastCommentDeleted(true, !!replyId);
      load(0, Date.now(), true);
    } catch {
      if (alive.current) void toastCommentDeleted(false, !!replyId);
    } finally {
      writeBusy.current = false;
    }
  }

  function likeButton(commentId: string, item: CommentItem, reply = false): JSX.Element {
    return (
      <button
        type="button"
        class={`event-comment-action event-comment-like${reply ? ' event-comment-reply-like' : ''}${item.likedByMe ? ' active' : ''}`}
        aria-pressed={item.likedByMe}
        onClick={() => {
          like(commentId, reply ? item.id : '').catch(() => message(ft('detail.comments.likeFailed')));
        }}
      >
        <LikeIcon /><span>+{item.likeCount || 0}</span>
      </button>
    );
  }

  function heldNote(key: string, id: string): JSX.Element | null {
    const hold = held[key];
    return hold ? <hold.Note id={id} code={hold.code} /> : null;
  }

  const manage = canManageComments(props);
  const closed = isEventCommentsClosed(props.event);

  let content: JSX.Element;
  if (!props.canLoad) {
    content = <div class="reg-loading">{ft('detail.comments.waitRoster')}</div>;
  } else if (!props.viewer.uid && props.viewer.authPending) {
    // L-43：登入狀態還沒判定時顯示載入中，不先閃「登入後可查看與留言」。
    content = <div class="reg-loading">{ft('detail.comments.loading')}</div>;
  } else if (!props.viewer.uid) {
    content = <div class="event-comments-empty">{ft('detail.comments.loginToView')}</div>;
  } else if (status === 'loading' || status === 'reloading') {
    content = <div class="reg-loading">{status === 'loading' ? ft('detail.comments.loading') : ft('detail.comments.reloading')}</div>;
  } else if (status === 'slow' || status === 'failed') {
    content = (
      <div class="event-comments-empty event-comments-load-state">
        <div class="event-comments-load-title">{status === 'failed' ? ft('detail.comments.failedTitle') : ft('detail.comments.slowTitle')}</div>
        <div class="event-comments-load-note">
          {status === 'failed'
            ? ft('detail.comments.failedNote')
            : ft('detail.comments.slowNote')}
        </div>
        <div class="event-comments-load-actions">
          <button type="button" class="event-comment-retry-btn" onClick={() => load(0, Date.now(), true)}>
            {ft('detail.comments.retry')}
          </button>
        </div>
      </div>
    );
  } else {
    content = (
      <>
        {closed ? (
          <div class="event-comments-closed">{ft('detail.comments.closed')}</div>
        ) : (
          <form class="event-comment-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <textarea
              ref={input}
              id="event-comment-input"
              maxLength={300}
              rows={1}
              placeholder={ft('detail.comments.placeholder')}
              value={body}
              aria-invalid={held['comment'] ? 'true' : undefined}
              aria-describedby={held['comment'] ? 'event-comment-held' : undefined}
              onFocus={warmTextCheck}
              onInput={(e) => {
                clearHeld('comment');
                setBody(e.currentTarget.value);
                resizeEventCommentInput(e.currentTarget);
              }}
            />
            {heldNote('comment', 'event-comment-held')}
            <div class="event-comment-form-foot">
              <label class="event-comment-private-toggle">
                <input
                  type="checkbox"
                  id="event-comment-private"
                  checked={privateComment}
                  onChange={(e) => setPrivateComment(e.currentTarget.checked)}
                />{' ' + ft('detail.comments.privateToggle')}
              </label>
              <ActionRingButton control={commentRing} busyLabel={ft('detail.comments.sending')} type="submit"
                class="event-comment-submit" disabled={busyKey === 'comment'}>
                {busyKey === 'comment' ? ft('detail.comments.sending') : ft('detail.comments.send')}
              </ActionRingButton>
            </div>
          </form>
        )}
        <div class="event-comments-list">
          {!comments.length ? <div class="event-comments-empty">{ft('detail.comments.empty')}</div> : comments.map((comment) => {
            const fold = foldedAuthor(comment.authorUid, comment.deleted);
            const open = unfolded.has(`c:${comment.id}`);
            const replyKey = `reply:${comment.id}`;
            if (fold && !open) {
              return (
                <article class="event-comment-card mod-fold-card" data-comment-id={comment.id} key={comment.id}>
                  <CollapsedRow kind="comment" expanded={false} onToggle={() => toggleFold(`c:${comment.id}`)} />
                </article>
              );
            }
            return (
            <article class={fold && open ? 'event-comment-card mod-unfolded' : 'event-comment-card'} data-comment-id={comment.id} key={comment.id}>
              {fold && open && <CollapsedRow kind="comment" expanded onToggle={() => toggleFold(`c:${comment.id}`)} />}
              {!comment.deleted && (
              <div class="event-comment-head">
                <Avatar name={comment.authorName} photo={comment.authorPhoto} snapshot={comment.identitySnapshot} ft={ft} />
                {comment.identitySnapshot?.identityId === 'secondary' ? (
                  <span class="event-comment-author event-comment-author-static">{comment.authorName}</span>
                ) : (
                  <button
                    type="button"
                    class="event-comment-author"
                    onClick={() => {
                      if (comment.authorUid) location.route(`/profile/${encodeURIComponent(comment.authorUid)}`);
                    }}
                  >{comment.authorName}</button>
                )}
                <span class="event-comment-time">{eventCommentTimeLabel(comment.createdAt)}</span>
                {comment.visibility === 'private' && <span class="event-comment-badge private">{ft('detail.comments.private')}</span>}
                {comment.replyLocked && <span class="event-comment-badge locked">{ft('detail.comments.replyLockedBadge')}</span>}
                <OfficialBadge snapshot={comment.identitySnapshot} ft={ft} />
                <span class="event-comment-manage">
                  {manage && (
                    <>
                      <button
                        type="button"
                        class="event-comment-mini-btn"
                        onClick={() => lock(comment.id, !comment.replyLocked)}
                      >{comment.replyLocked ? ft('detail.comments.unlock') : ft('detail.comments.lockReply')}</button>
                      <button
                        type="button"
                        class="event-comment-mini-btn danger"
                        onClick={() => { remove(comment.id).catch(() => message(ft('detail.comments.deleteFailed'))); }}
                      >{ft('detail.comments.delete')}</button>
                    </>
                  )}
                </span>
                {!comment.deleted && props.viewer.uid && (
                  <CommentMoreMenu
                    eventId={props.eventDocId}
                    commentId={comment.id}
                    authorUid={comment.authorUid || ''}
                    authorName={comment.authorName}
                    authorPhoto={comment.authorPhoto || null}
                    own={!!comment.authorUid && comment.authorUid === props.viewer.uid}
                    onDeleteOwn={() => { removeOwn(comment.id).catch(() => undefined); }}
                  />
                )}
              </div>
              )}
              {comment.deleted
                ? <div class="event-comment-deleted">{ft('detail.comments.commentDeleted')}</div>
                : <div class="event-comment-body">{comment.body}</div>}
              <div class="event-comment-actions">
                {likeButton(comment.id, comment)}
                <LikeAvatars item={comment} ft={ft} />
                {canReplyToComment(props.event, comment) && (
                  <button type="button" class="event-comment-action" onClick={() => toggleReply(comment.id)}>{ft('detail.comments.reply')}</button>
                )}
              </div>
              {canReplyToComment(props.event, comment) && (
                <form
                  class={held[replyKey] ? 'event-comment-reply-form is-held' : 'event-comment-reply-form'}
                  id={`event-comment-reply-${comment.id}`}
                  hidden={!openReplies.has(comment.id)}
                  onSubmit={(e) => { e.preventDefault(); submitReply(comment.id); }}
                >
                  <input
                    ref={(node) => {
                      if (node) replyInputs.current.set(comment.id, node);
                      else replyInputs.current.delete(comment.id);
                    }}
                    maxLength={100}
                    placeholder={ft('detail.comments.replyPlaceholder')}
                    value={replyBodies[comment.id] || ''}
                    aria-invalid={held[replyKey] ? 'true' : undefined}
                    aria-describedby={held[replyKey] ? `event-comment-held-${comment.id}` : undefined}
                    onFocus={warmTextCheck}
                    onInput={(e) => {
                      clearHeld(replyKey);
                      const value = e.currentTarget.value;
                      setReplyBodies((previous) => ({ ...previous, [comment.id]: value }));
                    }}
                  />
                  <ActionRingButton control={replyRingId === comment.id ? replyRing : idleRing}
                    busyLabel={ft('detail.comments.sending')} type="submit" disabled={busyKey === `reply:${comment.id}`}>
                    {busyKey === `reply:${comment.id}` ? ft('detail.comments.sending') : ft('detail.comments.send')}
                  </ActionRingButton>
                  {heldNote(replyKey, `event-comment-held-${comment.id}`)}
                </form>
              )}
              {!!comment.replies.length && (
                <div class="event-comment-replies">
                  {comment.replies.map((reply) => {
                    const rFold = foldedAuthor(reply.authorUid, reply.deleted);
                    const rOpen = unfolded.has(`r:${comment.id}:${reply.id}`);
                    if (rFold && !rOpen) {
                      return <CollapsedRow key={reply.id} kind="reply" expanded={false} onToggle={() => toggleFold(`r:${comment.id}:${reply.id}`)} />;
                    }
                    return (
                      <Fragment key={reply.id}>
                        {rFold && rOpen && <CollapsedRow kind="reply" expanded onToggle={() => toggleFold(`r:${comment.id}:${reply.id}`)} />}
                        <div class="event-comment-reply" data-comment-id={comment.id} data-reply-id={reply.id}>
                          <Avatar name={reply.authorName} photo={reply.authorPhoto} snapshot={reply.identitySnapshot} ft={ft} />
                          <div class="event-comment-reply-main">
                        <div class="event-comment-reply-meta">
                          <span>{reply.authorName}</span>
                          <small>{eventCommentTimeLabel(reply.createdAt)}</small>
                          {manage && !reply.deleted && (
                            <button
                              type="button"
                              class="event-comment-mini-btn danger"
                              onClick={() => {
                                remove(comment.id, reply.id).catch(() => message(ft('detail.comments.deleteFailed')));
                              }}
                            >{ft('detail.comments.delete')}</button>
                          )}
                        </div>
                        {reply.identitySnapshot?.identityId === 'secondary' && (
                          <div class="event-comment-reply-badge-line"><OfficialBadge snapshot={reply.identitySnapshot} ft={ft} /></div>
                        )}
                        <div class="event-comment-reply-body">
                          {reply.deleted ? <span class="event-comment-deleted">{ft('detail.comments.replyDeleted')}</span> : reply.body}
                        </div>
                        {!reply.deleted && (
                          <div class="event-comment-reply-actions">
                            {likeButton(comment.id, reply, true)}
                            <LikeAvatars item={reply} ft={ft} />
                          </div>
                        )}
                          </div>
                          {!reply.deleted && props.viewer.uid && (
                            <CommentMoreMenu
                              eventId={props.eventDocId}
                              commentId={comment.id}
                              replyId={reply.id}
                              authorUid={reply.authorUid || ''}
                              authorName={reply.authorName}
                              authorPhoto={reply.authorPhoto || null}
                              own={!!reply.authorUid && reply.authorUid === props.viewer.uid}
                              onDeleteOwn={() => { removeOwn(comment.id, reply.id).catch(() => undefined); }}
                            />
                          )}
                        </div>
                      </Fragment>
                    );
                  })}
                </div>
              )}
            </article>
            );
          })}
        </div>
      </>
    );
  }
  return (
    <div class="detail-section event-comments-section">
      <div class="detail-section-title">{ft('detail.comments.title')}</div>
      {content}
    </div>
  );
}
