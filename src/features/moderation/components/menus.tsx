import type { JSX } from 'preact';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { getModerationT, useModerationT } from '../moderation-i18n';
import { useBlocks } from '../data/use-blocks';
import { useBlockedCount } from './BlockList';
import { openReportSheet, confirmBlock, confirmUnblock, type PeerRef } from '../actions';
import { MoreMenu, type MoreMenuItem } from './MoreMenu';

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
      onSelect: () => openReportSheet({ targetType, uid: peer.uid }),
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
      onSelect: () => openReportSheet(target),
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
}): JSX.Element | null {
  const { eventId, commentId, authorUid, authorName, authorPhoto, own, onDeleteOwn } = props;
  const t = useModerationT(true);
  const { isBlocked } = useBlocks(!own && !!authorUid);
  if (!t) return null;
  const items: MoreMenuItem[] = [];
  if (own) {
    items.push({
      key: 'delete',
      label: t('deleteComment'),
      icon: 'trash',
      danger: true,
      onSelect: () => onDeleteOwn(),
    });
  } else {
    items.push({
      key: 'report',
      label: t('reportComment'),
      icon: 'flag',
      onSelect: () => openReportSheet({ targetType: 'comment', eventId, commentId }),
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
  return <MoreMenu items={items} label={t('more')} />;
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

export function useIsBlocked(uid: string): boolean {
  return useBlocks(!!uid).isBlocked(uid);
}

export async function confirmDeleteOwnComment(): Promise<boolean> {
  const t = await getModerationT();
  return appConfirm(t('deleteConfirm'), { okText: t('deleteComment'), danger: true });
}

export async function toastCommentDeleted(ok: boolean): Promise<void> {
  const t = await getModerationT();
  if (ok) {
    toast.show({ message: t('deletedToast'), tone: 'success' });
  } else {
    toast.show({ message: t('err.delete'), tone: 'error' });
  }
}
