// 俱樂部小組邀請連結——受邀者確認彈窗（FC-B）。
// 掛載時呼叫一次 peekInvite，依回傳狀態渲染 app-confirm-* 版型；同意後呼叫 acceptInvite。
// 外觀沿用全站 AppConfirm 樣式；焦點先放取消鈕；Esc 與實體返回鍵視為取消／關閉。
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { pushOverlay } from '@/core/overlay-back';
import { toast } from '@/ui/Toast';
import {
  acceptInvite,
  clearPendingSgi,
  inviteErrorKey,
  peekInvite,
  type PeekResult,
} from '../../data/subgroup-invites';
import { useSubgroupT } from '../../subgroups-i18n';

export interface SubgroupInviteAcceptDialogProps {
  teamId: string;
  sgi: string;
  onJoinClub: () => void;
  onDone: () => void;
}

/** 彈窗內部視圖狀態（不直接存 PeekResult，方便 accept 失敗時切換終態）。 */
type View =
  | { kind: 'ok'; teamName: string; sgName: string }
  | { kind: 'alreadyMember'; sgName: string }
  | { kind: 'notMember' }
  | { kind: 'revoked' }
  | { kind: 'expired' }
  | { kind: 'deleted' }
  | { kind: 'full' }
  | { kind: 'error' };

/** PeekResult → 視圖。 */
function viewFromPeek(r: PeekResult): View {
  switch (r.status) {
    case 'OK':
      return { kind: 'ok', teamName: r.teamName, sgName: r.sgName };
    case 'ALREADY_MEMBER':
      return { kind: 'alreadyMember', sgName: r.sgName };
    case 'FULL':
      return { kind: 'full' };
    case 'NOT_MEMBER':
      return { kind: 'notMember' };
    case 'REVOKED':
    case 'INVALID':
      return { kind: 'revoked' };
    case 'EXPIRED':
      return { kind: 'expired' };
    case 'SUBGROUP_DELETED':
      return { kind: 'deleted' };
  }
}

/** accept 失敗時：若 e.message 帶終態錯誤碼，回對應視圖；否則回 null（保留 OK 可再按）。 */
function terminalFromError(error: unknown): View | null {
  const raw = error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : '';
  if (!raw) return null;
  if (raw.includes('INVITE_REVOKED')) return { kind: 'revoked' };
  if (raw.includes('INVITE_EXPIRED')) return { kind: 'expired' };
  if (raw.includes('SUBGROUP_DELETED')) return { kind: 'deleted' };
  if (raw.includes('NOT_MEMBER')) return { kind: 'notMember' };
  if (raw.includes('SUBGROUP_FULL')) return { kind: 'full' };
  return null;
}

/** 同 AppConfirm：掛到最上層 dialog 或 body，避免被其他 dialog 蓋住。 */
function portalTarget(): HTMLElement {
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return (dialogs.length > 0 ? dialogs[dialogs.length - 1] : null) ?? document.body;
}

export function SubgroupInviteAcceptDialog({
  teamId,
  sgi,
  onJoinClub,
  onDone,
}: SubgroupInviteAcceptDialogProps): JSX.Element | null {
  const st = useSubgroupT(true);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const firstBtnRef = useRef<HTMLButtonElement>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  const busyRef = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onJoinClubRef = useRef(onJoinClub);
  onJoinClubRef.current = onJoinClub;

  // peek 一次（依 teamId/sgi；StrictMode 風險不用管）。
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await peekInvite(teamId, sgi);
        if (alive) setView(viewFromPeek(r));
      } catch {
        if (alive) setView({ kind: 'error' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [teamId, sgi]);

  // 終態一顯示就清掉暫存（NOT_MEMBER 等使用者按下「加入俱樂部」再清）。
  useEffect(() => {
    if (!view) return;
    const k = view.kind;
    if (k === 'alreadyMember' || k === 'revoked' || k === 'expired' || k === 'deleted' || k === 'full') {
      clearPendingSgi();
    }
  }, [view]);

  // 焦點先放取消／關閉鈕（第一個按鈕）。
  useLayoutEffect(() => {
    if (view && st) firstBtnRef.current?.focus();
  }, [view, st]);

  // Esc 與實體返回鍵：視為取消／關閉。
  useLayoutEffect(() => {
    if (!view) return;
    const cancel = (): void => {
      if (viewRef.current?.kind === 'ok') clearPendingSgi();
      onDoneRef.current();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    const releaseBack = pushOverlay(() => {
      cancel();
      return true;
    });
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      releaseBack();
    };
  }, [view]);

  if (!st) return null;
  if (!view) return null;
  if (typeof document === 'undefined') return null;

  const handleCancel = (): void => {
    if (viewRef.current?.kind === 'ok') clearPendingSgi();
    onDoneRef.current();
  };

  const handleJoinClub = (): void => {
    onJoinClubRef.current();
    clearPendingSgi();
    onDoneRef.current();
  };

  const submitAccept = async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let finished = false;
    try {
      const r = await acceptInvite(teamId, sgi);
      const msg = r.status === 'JOINED'
        ? st('subgroups.invite.joined', { sg: r.sgName })
        : st('subgroups.invite.already', { sg: r.sgName });
      toast.show({ message: msg, tone: 'success' });
      clearPendingSgi();
      finished = true;
      onDoneRef.current();
    } catch (e) {
      const terminal = terminalFromError(e);
      if (terminal) setView(terminal);
      toast.show({ message: st(inviteErrorKey(e)), tone: 'error' });
    } finally {
      busyRef.current = false;
      // 成功後父層會卸載本元件；避免對已卸載元件 setState。
      if (!finished) setBusy(false);
    }
  };

  const renderBody = (): JSX.Element => {
    if (view.kind === 'ok') {
      return (
        <>
          <div class="app-confirm-msg">
            <span id="sg-invite-body">
              {st('subgroups.invite.acceptTitle', { club: view.teamName, sg: view.sgName })}
            </span>
          </div>
          <div class="app-confirm-btns">
            <button
              ref={firstBtnRef}
              type="button"
              class="app-confirm-cancel"
              onClick={handleCancel}
            >
              {st('subgroups.invite.acceptCancel')}
            </button>
            <button
              type="button"
              class="app-confirm-ok"
              disabled={busy}
              aria-busy={busy}
              onClick={() => {
                void submitAccept();
              }}
            >
              {st('subgroups.invite.acceptOk')}
            </button>
          </div>
        </>
      );
    }
    if (view.kind === 'notMember') {
      return (
        <>
          <div class="app-confirm-msg">
            <span id="sg-invite-body">{st('subgroups.invite.notMember')}</span>
          </div>
          <div class="app-confirm-btns">
            <button
              ref={firstBtnRef}
              type="button"
              class="app-confirm-cancel"
              onClick={() => onDoneRef.current()}
            >
              {st('subgroups.invite.close')}
            </button>
            <button type="button" class="app-confirm-ok" onClick={handleJoinClub}>
              {st('subgroups.invite.joinClub')}
            </button>
          </div>
        </>
      );
    }
    if (view.kind === 'alreadyMember') {
      return (
        <>
          <div class="app-confirm-msg">
            <span id="sg-invite-body">{st('subgroups.invite.already', { sg: view.sgName })}</span>
          </div>
          <div class="app-confirm-btns">
            <button
              ref={firstBtnRef}
              type="button"
              class="app-confirm-cancel"
              onClick={() => onDoneRef.current()}
            >
              {st('subgroups.invite.close')}
            </button>
          </div>
        </>
      );
    }

    let bodyText = '';
    switch (view.kind) {
      case 'revoked':
        bodyText = st('subgroups.invite.revoked');
        break;
      case 'expired':
        bodyText = st('subgroups.invite.expiredBody');
        break;
      case 'deleted':
        bodyText = st('subgroups.invite.deleted');
        break;
      case 'full':
        bodyText = st('subgroups.invite.full');
        break;
      case 'error':
        bodyText = st('subgroups.invite.error');
        break;
    }
    return (
      <>
        <div class="app-confirm-msg">
          <span id="sg-invite-body">{bodyText}</span>
        </div>
        <div class="app-confirm-btns">
          <button
            ref={firstBtnRef}
            type="button"
            class="app-confirm-cancel"
            onClick={() => onDoneRef.current()}
          >
            {st('subgroups.invite.close')}
          </button>
        </div>
      </>
    );
  };

  return createPortal(
    <div id="sg-invite-accept" class="app-confirm-overlay open">
      <div
        class="app-confirm-box"
        role="alertdialog"
        aria-modal="true"
        aria-describedby="sg-invite-body"
      >
        {renderBody()}
      </div>
    </div>,
    portalTarget(),
  );
}
