import { h, render } from 'preact';
import { appConfirm } from '@/ui/AppConfirm';
import { toast } from '@/ui/Toast';
import { getModerationT } from './moderation-i18n';
import { BlockCallError, blockUser, unblockUser } from './data/block-store';
import type { ReportTarget } from './data/report-api';
import { ReportSheet } from './components/ReportSheet';

export interface PeerRef {
  uid: string;
  name: string;
  photo?: string | null;
}

let openReportHost: HTMLDivElement | null = null;

/**
 * 表單掛在 body、不在頁面元件樹裡；比照分享選單（ShareActionSheet 的 AbortSignal），
 * 開啟它的「⋯」選單卸載（換頁）時 signal 中止，表單跟著關。返回鍵由 BottomSheet 的 pushOverlay 處理。
 */
export function openReportSheet(target: ReportTarget, signal?: AbortSignal): void {
  if (signal?.aborted) return;
  if (openReportHost) {
    render(null, openReportHost);
    openReportHost.remove();
    openReportHost = null;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  openReportHost = host;
  const close = (): void => {
    signal?.removeEventListener('abort', close);
    if (openReportHost === host) {
      render(null, host);
      host.remove();
      openReportHost = null;
    }
  };
  signal?.addEventListener('abort', close, { once: true });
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
    const code = err instanceof BlockCallError ? err.code : '';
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
