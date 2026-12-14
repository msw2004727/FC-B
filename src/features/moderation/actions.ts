import { h, render } from 'preact';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { SocialCallError } from '@/features/profile/friends/social-callable';
import { getModerationT } from './moderation-i18n';
import { blockUser, unblockUser } from './data/block-store';
import type { ReportTarget } from './data/report-api';
import { ReportSheet } from './components/ReportSheet';

export interface PeerRef {
  uid: string;
  name: string;
  photo?: string | null;
}

let openReportHost: HTMLDivElement | null = null;

export function openReportSheet(target: ReportTarget): void {
  if (openReportHost) {
    render(null, openReportHost);
    openReportHost.remove();
    openReportHost = null;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  openReportHost = host;
  const close = (): void => {
    if (openReportHost === host) {
      render(null, host);
      host.remove();
      openReportHost = null;
    }
  };
  render(h(ReportSheet, { target, onClose: close }), host);
}

function displayNameOf(name: string): string {
  return name.trim() ? name : '—';
}

export async function confirmBlock(peer: PeerRef): Promise<void> {
  const t = await getModerationT();
  const name = displayNameOf(peer.name);
  const ok = await appConfirm(t('blockConfirm', { name }), { okText: t('block'), danger: true });
  if (!ok) return;
  try {
    const result = await blockUser({ uid: peer.uid, name: peer.name, photo: peer.photo });
    if (result === 'ok') {
      toast.show({ message: t('blockedToast'), tone: 'success' });
    }
    // 'demo' → 不另提示
  } catch (err) {
    const code = err instanceof SocialCallError ? err.code : '';
    const key = code === 'BLOCK_LIST_FULL' ? 'err.blockFull' : 'err.block';
    toast.show({ message: t(key), tone: 'error' });
  }
}

export async function confirmUnblock(peer: PeerRef): Promise<void> {
  const t = await getModerationT();
  const name = displayNameOf(peer.name);
  const ok = await appConfirm(t('unblockConfirm', { name }), { okText: t('unblock'), danger: false });
  if (!ok) return;
  try {
    const result = await unblockUser(peer.uid);
    if (result === 'ok') {
      toast.show({ message: t('unblockedToast'), tone: 'success' });
    }
  } catch {
    toast.show({ message: t('err.unblock'), tone: 'error' });
  }
}
