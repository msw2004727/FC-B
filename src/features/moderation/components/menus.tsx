import type { ComponentChildren, JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { getModerationT, useModerationT } from '../moderation-i18n';
import { useBlocks } from '../data/use-blocks';
import { useBlockedCount } from './BlockList';
import { openReportSheet, confirmBlock, confirmUnblock, type PeerRef } from '../actions';
import { BlockedBar } from './BlockedBar';
import { MoreMenu, type MoreMenuItem } from './MoreMenu';

export { CollapsedRow } from './CollapsedRow';

export function PersonMoreMenu(props: {
  peer: PeerRef;
  targetType: 'user' | 'pmPeer';
  triggerClass?: string;
}): JSX.Element | null {
  const { peer, targetType, triggerClass } = props;
  const t = useModerationT(true);
  const { isBlocked } = useBlocks(true);
  if (!t) return null;
  const blocked = isBlocked(peer.uid);
  const items: MoreMenuItem[] = [
    {
      key: 'report',
      label: t('report'),
      icon: 'flag',
      onSelect: (signal) => openReportSheet({ targetType, uid: peer.uid }, signal),
    },
    blocked
      ? {
          key: 'unblock',
          label: t('unblock'),
          icon: 'unblock',
          sep: true,
          onSelect: () => {
            void confirmUnblock(peer);
          },
        }
      : {
          key: 'block',
          label: t('block'),
          icon: 'block',
          danger: true,
          sep: true,
          onSelect: () => {
            void confirmBlock(peer);
          },
        },
  ];
  return <MoreMenu items={items} label={t('more')} triggerClass={triggerClass} />;
}

export function ReportOnlyMenu(props: {
  target: { targetType: 'event'; eventId: string } | { targetType: 'team'; teamId: string };
  triggerClass?: string;
}): JSX.Element | null {
  const { target, triggerClass } = props;
  const t = useModerationT(true);
  if (!t) return null;
  const items: MoreMenuItem[] = [
    {
      key: 'report',
      label: target.targetType === 'event' ? t('reportEvent') : t('reportClub'),
      icon: 'flag',
      onSelect: (signal) => openReportSheet(target, signal),
    },
  ];
  return <MoreMenu items={items} label={t('more')} triggerClass={triggerClass} />;
}

export function CommentMoreMenu(props: {
  eventId: string;
  commentId: string;
  authorUid: string;
  authorName: string;
  authorPhoto?: string | null;
  own: boolean;
  onDeleteOwn: () => void;
  /** 有值＝回覆列的選單（站長 12-15：跟留言同一套，檢舉類型 reply）。 */
  replyId?: string;
  triggerClass?: string;
}): JSX.Element | null {
  const { eventId, commentId, authorUid, authorName, authorPhoto, own, onDeleteOwn, replyId, triggerClass } = props;
  const t = useModerationT(true);
  const { isBlocked } = useBlocks(!own && !!authorUid);
  if (!t) return null;
  const items: MoreMenuItem[] = [];
  if (own) {
    items.push({
      key: 'delete',
      label: replyId ? t('deleteReply') : t('deleteComment'),
      icon: 'trash',
      danger: true,
      onSelect: () => onDeleteOwn(),
    });
  } else {
    items.push({
      key: 'report',
      label: replyId ? t('reportReply') : t('reportComment'),
      icon: 'flag',
      onSelect: (signal) => openReportSheet(replyId
        ? { targetType: 'reply', eventId, commentId, replyId }
        : { targetType: 'comment', eventId, commentId }, signal),
    });
    if (authorUid) {
      const peer: PeerRef = { uid: authorUid, name: authorName, photo: authorPhoto ?? null };
      if (isBlocked(authorUid)) {
        items.push({
          key: 'unblock',
          label: t('unblock'),
          icon: 'unblock',
          sep: true,
          onSelect: () => {
            void confirmUnblock(peer);
          },
        });
      } else {
        items.push({
          key: 'block',
          label: t('blockName', { name: authorName }),
          icon: 'block',
          danger: true,
          sep: true,
          onSelect: () => {
            void confirmBlock(peer);
          },
        });
      }
    }
  }
  return <MoreMenu items={items} label={t('more')} triggerClass={triggerClass} />;
}

/**
 * 群組訊息：點別人的氣泡展開的選單（站長 12-15：檢舉發訊者，類型 pmPeer、不附訊息內容）。
 * 外觀沿用自己訊息的「編輯／撤回」列（.pm-menu .pm-message-actions）；選了就收合。
 */
export function PeerMessageActions(props: { peer: PeerRef; onDone: () => void }): JSX.Element | null {
  const { peer, onDone } = props;
  const t = useModerationT(true);
  const { isBlocked } = useBlocks(!!peer.uid);
  if (!t) return null;
  const blocked = isBlocked(peer.uid);
  return (
    <div class="pm-menu" role="menu">
      <div class="pm-message-actions">
        <button type="button" role="menuitem" data-pm-action="report"
          onClick={() => { onDone(); openReportSheet({ targetType: 'pmPeer', uid: peer.uid }); }}>
          {t('report')}
        </button>
        {blocked ? (
          <button type="button" role="menuitem" data-pm-action="unblock"
            onClick={() => { onDone(); void confirmUnblock(peer); }}>
            {t('unblock')}
          </button>
        ) : (
          <button type="button" role="menuitem" data-pm-action="block"
            onClick={() => { onDone(); void confirmBlock(peer); }}>
            {t('blockName', { name: peer.name.trim() || '—' })}
          </button>
        )}
      </div>
    </div>
  );
}

export function BlockedTag(props: { uid: string; class?: string }): JSX.Element | null {
  const { uid, class: extraClass } = props;
  const t = useModerationT(true);
  const { isBlocked } = useBlocks(!!uid);
  if (!t) return null;
  if (!isBlocked(uid)) return null;
  const cls = extraClass ? `${extraClass} mod-tag-blocked` : 'pm-dialog-tag mod-tag-blocked';
  return <span class={cls}>{t('blockedTag')}</span>;
}

export function useBlockedTab(enabled: boolean): { label: string; count: number | null } | null {
  const t = useModerationT(enabled);
  const count = useBlockedCount(enabled);
  if (!t) return null;
  return { label: t('seg.blocked'), count };
}

/**
 * 入口用的封鎖閘：對方在我的封鎖名單時，showBar 就換成封鎖列、否則不畫；沒封鎖照畫 children。
 * 入口以 lazy() 載入本元件、Suspense 的 fallback 給 children，所以載入前畫面與現在相同（入口 +0）。
 */
export function BlockGate(props: { peer: PeerRef; showBar?: boolean; children: ComponentChildren }): JSX.Element | null {
  const blocked = useIsBlocked(props.peer.uid);
  if (!blocked) return <>{props.children}</>;
  return props.showBar ? <BlockedBar peer={props.peer} /> : null;
}

/** 入口用：封鎖名單 uid 集合（群組摺疊）；以 lazy() 載入的元件回呼給入口，入口不靜態引入 block-store。 */
export function BlockedSetProbe(props: { onChange: (blocked: ReadonlySet<string>) => void }): null {
  const { list } = useBlocks(true);
  const key = list.map((p) => p.uid).join(',');
  useEffect(() => {
    props.onChange(new Set(key ? key.split(',') : []));
    // onChange 由入口用 useState 的 setter 傳入，穩定；只在名單變動時回報。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return null;
}

export function useIsBlocked(uid: string): boolean {
  return useBlocks(!!uid).isBlocked(uid);
}

export async function confirmDeleteOwnComment(reply = false): Promise<boolean> {
  const t = await getModerationT();
  return reply
    ? appConfirm(t('deleteReplyConfirm'), { okText: t('deleteReply'), danger: true })
    : appConfirm(t('deleteConfirm'), { okText: t('deleteComment'), danger: true });
}

export async function toastCommentDeleted(ok: boolean, reply = false): Promise<void> {
  const t = await getModerationT();
  if (ok) {
    toast.show({ message: t(reply ? 'deletedReplyToast' : 'deletedToast'), tone: 'success' });
  } else {
    toast.show({ message: t('err.delete'), tone: 'error' });
  }
}
