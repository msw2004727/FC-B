// 審查帳號的說明與示範回應（3b，站長 12-14 定案）：兩行文字＋「知道了」，沿用全站 appAlert。
// 只由審查模式載入（data/reviewer-mode.ts 的 showReviewerDemo、登入頁成功後），一般使用者不下載。
// 封鎖、解除封鎖、刪自己留言三種的文字放 locales-lazy/（3c，避免進首頁字典）。
import type { ReviewerDemoKind } from '@/data/reviewer-mode';
import { getCurrentLocale, t } from '@/i18n/i18n';
import { appAlert, appConfirm } from '@/ui/AppConfirm';

const lazyLoaders = import.meta.glob<Record<string, string>>('./locales-lazy/*.json', { import: 'default' });
const LAZY_KINDS: ReadonlySet<ReviewerDemoKind> = new Set(['block', 'unblock', 'deleteComment']);
async function lazyDemoText(kind: ReviewerDemoKind): Promise<string> {
  const loader = lazyLoaders[`./locales-lazy/${getCurrentLocale()}.json`] ?? lazyLoaders['./locales-lazy/zh-TW.json'];
  const dict = loader ? await loader() : {};
  return dict[`demo.${kind}`] ?? '';
}

export async function openReviewerDemo(kind: ReviewerDemoKind): Promise<void> {
  const text = LAZY_KINDS.has(kind) ? await lazyDemoText(kind) : t(`review-login.demo.${kind}`);
  await appAlert(text, { okText: t('review-login.ok') });
}

/** 其他活動按報名：兩行說明＋「取消／前往示範活動」。前往回 true。 */
export async function openReviewerDemoEventOnly(): Promise<boolean> {
  return appConfirm(t('review-login.demo.eventOnly'), { okText: t('review-login.openDemoEvent'), danger: false });
}

/** 登入成功後跳一次的說明。 */
export async function openReviewerWelcome(): Promise<void> {
  await appAlert(t('review-login.welcome'), { okText: t('review-login.ok') });
}
