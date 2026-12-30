import type { JSX } from 'preact';
import { useLocation, useRoute } from 'preact-iso';
import { useEffect, useState } from 'preact/hooks';
import { useGoBack } from '@/core/back-guard';
import { openExternal } from '@/core/open-external';
import { loadActiveBanners, safeBannerLinkUrl } from '@/features/home/data/banners';
import { useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { PageSpinner } from '@/ui/PageSpinner';
import { WebFrame } from '../components/WebFrame';
import { canOpenInApp, loadInAppHosts } from '../data/hosts';

type State = { kind: 'loading' } | { kind: 'gone' } | { kind: 'frame' | 'external'; url: string; title: string };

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
    Promise.all([loadActiveBanners(), loadInAppHosts()]).then(([banners, hosts]) => {
      if (!alive) return;
      const banner = banners.find((b) => b._docId === id);
      const url = banner ? safeBannerLinkUrl(banner.linkUrl) : '';
      if (!banner || !url) setState({ kind: 'gone' });
      else setState({ kind: banner.inApp && canOpenInApp(url, hosts) ? 'frame' : 'external', url, title: banner.slotName?.trim() ?? '' });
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
        labels={{ back: t('banner-page.back'), external: t('banner-page.external'), blocked: t('banner-page.blocked') }}
        onBack={(moved) => (moved ? route('/', true) : goBack())}
        onSitePath={(path) => route(path, true)}
      />
    );
  }
  return (
    <div class="placeholder-page" style="text-align:center">
      <p>{t(state.kind === 'gone' ? 'banner-page.gone' : 'banner-page.blocked')}</p>
      {state.kind === 'external' ? <Button onClick={() => openExternal(state.url)}>{t('banner-page.external')}</Button> : null}
      <Button variant="ghost" onClick={() => route('/', true)}>{t('banner-page.home')}</Button>
    </div>
  );
}
