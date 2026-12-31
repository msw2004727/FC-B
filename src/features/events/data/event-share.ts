import { lineShareUrl, openWindow } from '@/core/open-external';
import { copyToClipboard } from './activity-share';
import {
  buildEventFlexMessage,
  buildEventLiffUrl,
  buildEventShareAltText,
  buildEventShareOgUrl,
  getExplicitShareImageUrl,
  type ShareBuilderContext,
  type ShareEvent,
} from './event-share-builders';
import { nextShareCard } from './event-share-card';
import type { ShareChoice, ShareSheetLabels } from '../components/legacy/ShareActionSheet';
import type { EventFormT } from '../components/event-form/form-i18n';

type Liff = typeof import('@line/liff').default;
export type ShareLiff = Pick<Liff, 'isLoggedIn' | 'isApiAvailable' | 'shareTargetPicker'>;

interface ShareOptions extends ShareBuilderContext {
  loggedIn: boolean;
  signal: AbortSignal;
  showToast: (message: string) => void;
  ft?: EventFormT;
}

interface ShareDependencies {
  loadLiff: () => Promise<ShareLiff | null>;
  showSheet: (canPicker: boolean, signal: AbortSignal, title?: string, labels?: ShareSheetLabels) => Promise<ShareChoice>;
  copy: (text: string) => Promise<boolean>;
  nativeShare: ((data: ShareData) => Promise<void>) | undefined;
  /** 回 false＝被瀏覽器擋下，改成複製連結。 */
  openLine: (text: string, url: string) => boolean | void;
}

let shareInProgress = false;

// 照 A _canUseShareTargetPicker；沿用 auth.ts 的 SDK singleton，不重新 init。
export async function loadShareLiff(): Promise<Liff | null> {
  try {
    return (await import('@line/liff')).default;
  } catch {
    return null;
  }
}

export function canUseShareTargetPicker(liff: ShareLiff | null): boolean {
  try {
    // 照 A LineAuth.hasLiffSession（liff.isLoggedIn()）＋ _canUseShareTargetPicker。
    return Boolean(
      liff?.isLoggedIn()
      && liff.isApiAvailable
      && liff.isApiAvailable('shareTargetPicker'),
    );
  } catch {
    return false;
  }
}

function dependencies(): ShareDependencies {
  return {
    loadLiff: loadShareLiff,
    showSheet: async (canPicker, signal, title, labels) => {
      const module = await import('../components/legacy/ShareActionSheet');
      if (signal.aborted) return 'cancel';
      return module.showShareActionSheet(canPicker, signal, title, labels);
    },
    copy: copyToClipboard,
    nativeShare: typeof navigator !== 'undefined' && typeof navigator.share === 'function'
      ? (data) => navigator.share(data)
      : undefined,
    openLine: (text, url) => openWindow(lineShareUrl(text, url), '_blank'),
  };
}

// 照 A shareEvent／_doShareEvent。
export async function shareEvent(
  event: ShareEvent,
  options: ShareOptions,
  overrides: Partial<ShareDependencies> = {},
): Promise<void> {
  if (shareInProgress || options.signal.aborted) return;
  shareInProgress = true;
  const deps = { ...dependencies(), ...overrides };
  const current = (): boolean => !options.signal.aborted;
  const notify = (message: string): void => {
    if (current()) options.showToast(message);
  };
  const say = (key: string, zh: string): string => (options.ft ? options.ft(key) : zh);

  try {
    const url = buildEventLiffUrl(event.id || '');
    // 名額以按下分享的這一刻為準，替代文字、卡片、複製文字共用同一個時間。
    const sharedAt = Date.now();
    // 好友／群組卡片用 Mini App 網址；社群、系統分享與複製用自己網域的分享頁，才能換縮圖。
    const altText = buildEventShareAltText(event, url, sharedAt);
    // 同步選圖（系統分享要保留使用者手勢）；真的要分享時才呼叫一次。活動自己指定分享圖時不換。
    const buildLink = (): { link: string; text: string } => {
      const link = buildEventShareOgUrl(event.id || '', getExplicitShareImageUrl(event) ? '' : nextShareCard());
      return { link, text: buildEventShareAltText(event, link, sharedAt) };
    };
    // 訪客且不在 LINE App 內：A 也沒有 LIFF session，不先等 SDK，保留 navigator.share 的使用者手勢。
    const maybeInLine = typeof navigator !== 'undefined' && /\bLine\//i.test(navigator.userAgent || '');
    const liff = options.loggedIn || maybeInLine || overrides.loadLiff
      ? await deps.loadLiff()
      : null;
    if (!current()) return;
    const canPicker = canUseShareTargetPicker(liff);

    if (canPicker || options.loggedIn) {
      const sheetLabels: ShareSheetLabels | undefined = options.ft ? {
        friends: options.ft('detail.share.friends'),
        friendsSub: options.ft('detail.share.friendsSub'),
        community: options.ft('detail.share.community'),
        communitySub: options.ft('detail.share.communitySub'),
        toLine: options.ft('detail.share.toLine'),
        copy: options.ft('detail.share.copy'),
        copySub: options.ft('detail.share.copySub'),
        cancel: options.ft('detail.share.cancel'),
      } : undefined;
      const sheetTitle = options.ft ? options.ft('detail.share.sheetTitle') : undefined;
      const choice = await deps.showSheet(canPicker, options.signal, sheetTitle, sheetLabels);
      if (!current()) return;

      if (choice === 'line') {
        if (!canPicker || !liff || !canUseShareTargetPicker(liff)) {
          notify(say('detail.share.lineOnly', '請在 LINE 中開啟以使用此功能'));
          return;
        }
        try {
          const result = await liff.shareTargetPicker([{
            type: 'flex',
            altText,
            contents: buildEventFlexMessage(event, url, { ...options, sharedAt }),
          }]);
          notify(result
            ? say('detail.share.sharedToLine', '活動已分享到 LINE')
            : say('detail.share.shared', '分享已完成'));
        } catch {
          notify(say('detail.share.failed', '分享失敗，請稍後再試'));
        }
        return;
      }
      // 開窗被電腦瀏覽器擋下時改成複製連結。
      if (choice === 'copy' || choice === 'line-share') {
        const { link, text } = buildLink();
        if (choice === 'line-share' && deps.openLine(text, link) !== false) return;
        const ok = await deps.copy(text);
        notify(ok
          ? say('detail.share.copied', '連結已複製')
          : say('detail.share.copyFailed', '複製失敗'));
      }
      return;
    }

    const { text: guestText } = buildLink();
    if (deps.nativeShare) {
      try {
        await deps.nativeShare({ text: guestText });
        return;
      } catch (error) {
        if (
          error && typeof error === 'object'
          && 'name' in error && error.name === 'AbortError'
        ) return;
      }
    }
    if (!current()) return;
    const ok = await deps.copy(guestText);
    notify(ok
      ? say('detail.share.contentCopied', '分享內容已複製到剪貼簿')
      : say('detail.share.manualCopyFailed', '複製失敗，請手動複製'));
  } catch {
    notify(say('detail.share.failed', '分享失敗，請稍後再試'));
  } finally {
    shareInProgress = false;
  }
}
