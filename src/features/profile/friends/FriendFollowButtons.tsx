import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { emit } from '@/core/events';
import { lt, useT } from '@/i18n/i18n';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';

import type { SocialAction } from './social-callable';
import { socialFailText } from './social-messages';
import { loadFriendsModule, useFriends } from './use-friends';

/**
 * 名片「加好友」「關注」兩顆鈕（站長 12-08 預覽 05 A 版「兩顆各自變化」，plan-v2 §6.2、v2.1 §20.3）。
 * - 按下立即變新狀態（樂觀），處理中只在鈕下加細線、不轉圈；失敗回滾＋提示。
 * - 未登入：要求登入，不做樂觀改動。
 * - graph 還沒讀到前兩顆鈕淡化、不能按（避免用錯的起始狀態送出）。
 */

function Icon({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg class="pp-ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

const PERSON = (
  <>
    <circle cx="9.5" cy="8.5" r="3.3" />
    <path d="M3.5 19.5c.7-3.3 3-5.1 6-5.1 1.6 0 3 .5 4.1 1.5" />
  </>
);
const ICON_ADD = <Icon>{PERSON}<path d="M18 13.5v6M15 16.5h6" /></Icon>;
const ICON_SENT = <Icon>{PERSON}<circle cx="18" cy="16.5" r="3.2" /><path d="M18 15v1.6l1.1.8" /></Icon>;
const ICON_FRIEND = <Icon>{PERSON}<path d="M14.6 17.2l2.2 2.2 4.2-4.5" /></Icon>;
const STAR = 'M12 3.8l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.2l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z';
const ICON_STAR = <Icon><path d={STAR} /></Icon>;

export function FriendFollowButtons({
  viewerUid,
  peerUid,
  peerName,
  variant = 'card',
}: {
  viewerUid: string | null;
  peerUid: string;
  peerName: string;
  /** chat＝私訊對話框標題列上的兩顆圓鈕（同一組圖示與行為，只顯示圖示，文字放 aria-label／title）。 */
  variant?: 'card' | 'chat';
}): JSX.Element {
  const t = useT();
  const mod = useFriends(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(false);
    if (!viewerUid) {
      setReady(true);
      return undefined;
    }
    let alive = true;
    // graph 讀不到（Rules、離線）時維持等待狀態，不把空名單當真（Opus 審查 P2-2，取代原本失敗也解除淡化）。
    loadFriendsModule()
      .then((m) => m.loadGraph(viewerUid))
      .then(() => {
        if (alive) setReady(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [viewerUid]);

  const rel = mod && viewerUid ? mod.relationOf(mod.peekGraph(viewerUid), peerUid) : null;
  const wait = Boolean(viewerUid) && (!mod || !ready);

  const run = async (action: SocialAction): Promise<void> => {
    if (!viewerUid) {
      emit('auth:login-request', {});
      return;
    }
    const m = mod ?? (await loadFriendsModule());
    try {
      await m.runSocialAction(viewerUid, peerUid, action);
    } catch (err) {
      if (err instanceof m.SocialBusyError) return;
      const code = (err as { code?: Parameters<typeof socialFailText>[0] }).code ?? 'INTERNAL';
      toast.show({ message: socialFailText(code, action, peerName), tone: 'error' });
    }
  };

  const onFriend = async (): Promise<void> => {
    if (wait || rel?.busy) return;
    if (!rel) return void run('request');
    if (rel.fr) {
      const ok = await appConfirm(
        lt('解除與 {name} 的好友？\n你對他的關注也會取消。', '解除與 {name} 的好友？\n你對他的關注也會取消。', { name: peerName }),
        { okText: lt('解除好友', '解除好友'), danger: false },
      );
      if (ok) await run('unfriend');
      return;
    }
    if (rel.pendingIn) return void run('accept');
    if (rel.pendingOut) {
      // 取消後今天不能再對他送出（伺服器 REQ_TODAY 每人每天一次），所以先確認（站長 12-08 同意，取代原本按了直接取消）。
      const ok = await appConfirm(
        lt('取消對 {name} 的好友申請？\n今天就不能再對他送出。', '取消對 {name} 的好友申請？\n今天就不能再對他送出。', { name: peerName }),
        { okText: lt('取消申請', '取消申請'), danger: false },
      );
      if (ok) await run('cancel');
      return;
    }
    await run('request');
  };

  const onFollow = async (): Promise<void> => {
    if (wait || rel?.busy) return;
    if (rel?.f) {
      const ok = await appConfirm(lt('取消關注 {name}？', '取消關注 {name}？', { name: peerName }), {
        okText: lt('取消關注', '取消關注'),
        danger: false,
      });
      if (ok) await run('unfollow');
      return;
    }
    await run('follow');
  };

  let friendIcon = ICON_ADD;
  let friendText = t('profile.pp.addFriend');
  const base = variant === 'chat' ? 'pm-soc' : 'pp-ab';
  let friendClass = base;
  if (rel?.fr) {
    friendIcon = ICON_FRIEND;
    friendText = lt('好友', '好友');
    friendClass += ' ff-on';
  } else if (rel?.pendingIn) {
    friendText = lt('回覆申請', '回覆申請');
    friendClass += ' ff-on ff-dot';
  } else if (rel?.pendingOut) {
    friendIcon = ICON_SENT;
    friendText = lt('已送出', '已送出');
    friendClass += ' ff-muted';
  }
  const followed = Boolean(rel?.f);
  const followText = followed ? lt('已關注', '已關注') : t('profile.pp.follow');
  const iconOnly = variant === 'chat';
  let followClass = followed ? `${base} ff-star` : base;
  if (rel?.busy) {
    friendClass += ' ff-busy';
    followClass += ' ff-busy';
  }
  if (wait) {
    friendClass += ' ff-wait';
    followClass += ' ff-wait';
  }

  return (
    <>
      <button type="button" class={friendClass} data-action="friend" aria-busy={rel?.busy || wait ? 'true' : undefined}
        aria-pressed={rel?.fr ? 'true' : 'false'} onClick={() => void onFriend()}
        aria-label={iconOnly ? friendText : undefined} title={iconOnly ? friendText : undefined}>
        {friendIcon}
        {!iconOnly && <span>{friendText}</span>}
      </button>
      <button type="button" class={followClass} data-action="follow" aria-busy={rel?.busy || wait ? 'true' : undefined}
        aria-pressed={followed ? 'true' : 'false'} onClick={() => void onFollow()}
        aria-label={iconOnly ? followText : undefined} title={iconOnly ? followText : undefined}>
        {ICON_STAR}
        {!iconOnly && <span>{followText}</span>}
      </button>
    </>
  );
}

/**
 * 對方帳號已移除（名片讀不到 users）時的「已停用」與移除（plan-v2.1 §18、build-spec B.11；Opus 審查 P2-4）。
 * 只在你名單裡還有他（關注、好友或申請中）時出現；不顯示暱稱快照。移除時好友走 unfriend、只關注走 unfollow、申請中走 cancel，
 * 伺服器保證對方不存在時「減少關係」仍成功（§4.1.4）。
 */
export function DeactivatedPeer({ viewerUid, peerUid }: { viewerUid: string | null; peerUid: string }): JSX.Element | null {
  const mod = useFriends(viewerUid);
  if (!viewerUid || !mod) return null;
  const rel = mod.relationOf(mod.peekGraph(viewerUid), peerUid);
  if (!rel.f && !rel.fr && !rel.pendingOut) return null;
  const action: SocialAction = rel.fr ? 'unfriend' : rel.f ? 'unfollow' : 'cancel';
  const remove = async (): Promise<void> => {
    if (rel.busy) return;
    try {
      await mod.runSocialAction(viewerUid, peerUid, action);
    } catch (err) {
      if (err instanceof mod.SocialBusyError) return;
      toast.show({ message: lt('操作失敗，請重試。', '操作失敗，請重試。'), tone: 'error' });
    }
  };
  return (
    <div class="ff-gone">
      <span>{lt('此帳號已停用', '此帳號已停用')}</span>
      <button type="button" class="ff-gone-rm" aria-busy={rel.busy ? 'true' : undefined} onClick={() => void remove()}>
        {lt('從名單移除', '從名單移除')}
      </button>
    </div>
  );
}
