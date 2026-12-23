import { openStaticPage, shouldLeaveAnchorClick } from '@/core/open-external';
import { useT } from '@/i18n/i18n';
import './home-company-footer.css';

/** 隱私／條款是靜態頁：同 SideDrawer，停掉冒泡以免被 SPA 路由接走。 */
function openStatic(event: MouseEvent, path: string): void {
  if (shouldLeaveAnchorClick(event)) return;
  event.preventDefault();
  event.stopPropagation();
  openStaticPage(path);
}

/** 首頁底部的經營公司資訊。 */
export function HomeCompanyFooter() {
  const t = useT();
  return (
    <footer class="home-company-footer">
      <div>
        <span>© 2026 昇域運動科技有限公司</span>
        {' · '}
        <a href="/privacy" onClick={(e) => openStatic(e, '/privacy')}>{t('ui.homeFooter.privacy')}</a>
        {' · '}
        <a href="/terms" onClick={(e) => openStatic(e, '/terms')}>{t('ui.homeFooter.terms')}</a>
      </div>
      <div>
        <a href="mailto:msw741121@toosterx.com">msw741121@toosterx.com</a>
      </div>
    </footer>
  );
}
