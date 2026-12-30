import type { JSX } from 'preact';
import { useLocation, useRoute } from 'preact-iso';
import { useEffect, useState } from 'preact/hooks';
import { useGoBack } from '@/core/back-guard';
import { openExternal } from '@/core/open-external';
import { loadActiveBanners, safeBannerLinkUrl, type BannerDoc } from '@/features/home/data/banners';
import { fetchBannersViaRest } from '@/features/home/data/banners-rest';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { WebFrame } from '../components/WebFrame';
import { bannerInApp, loadInAppHosts } from '../data/hosts';

type State = { kind: 'loading' } | { kind: 'gone' } | { kind: 'frame' | 'external'; url: string; title: string };

/** 先走和首頁冷啟動同一支的 REST（4 秒上限），不必等資料庫 SDK；讀不到才退回 SDK。 */
async function readBanners(): Promise<BannerDoc[]> {
  return (await fetchBannersViaRest()) ?? loadActiveBanners();
}

/** 橫幅的外部網頁。代號查不到、下架、改過連結、網站不在清單，都不會內嵌。 */
export default function BannerWebPage(): JSX.Element {
  const t = useT();
  const { params } = useRoute();
  const { route } = useLocation();
  const goBack = useGoBack('/');
  const id = params.id ?? '';
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    setState({ kind: 'loading' });
    Promise.all([readBanners(), loadInAppHosts()]).then(([banners, hosts]) => {
      if (!alive) return;
      const banner = banners.find((b) => b._docId === id);
      const url = banner ? safeBannerLinkUrl(banner.linkUrl) : '';
      if (!banner || !url) setState({ kind: 'gone' });
      else setState({ kind: bannerInApp(banner, hosts) ? 'frame' : 'external', url, title: banner.slotName?.trim() ?? '' });
    }, () => { if (alive) setState({ kind: 'gone' }); });
    return () => { alive = false; };
  }, [id]);

  if (state.kind === 'loading') return <PageSpinner />;
  if (state.kind === 'frame') {
    return (
      <WebFrame
        key={state.url}
        title={state.title}
        url={state.url}
        onBack={(moved) => (moved ? route('/', true) : goBack())}
        onSitePath={(path) => {
          // 靜態頁（說明、文章等）不是站內路由，要整頁換。
          import('@/features/profile/web-push/boot').then(
            (m) => (m.isStaticSitePath(path) ? location.replace(path) : route(path, true)),
            () => location.replace(path),
          );
        }}
      />
    );
  }
  return (
    <div class="placeholder-page" style="text-align:center">
      <p>{t(state.kind === 'gone' ? 'admin-banners.inApp.gone' : 'admin-banners.inApp.blocked')}</p>
      {state.kind === 'external' ? <Button onClick={() => openExternal(state.url)}>{t('admin-banners.inApp.external')}</Button> : null}
      <Button variant="ghost" onClick={() => route('/', true)}>{t('admin-banners.inApp.home')}</Button>
    </div>
  );
}
