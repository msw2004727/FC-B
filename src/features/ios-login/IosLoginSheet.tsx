// iOS App 登入框（暫用既有元件與文字；版面與各代號的說明另行補上）。狀態與動作都在 controller.ts。

import type { JSX } from 'preact';
import { useLocation } from 'preact-iso';

import { lt, useT } from '@/i18n/i18n';
import { Button } from '@/ui/Button';
import { Modal } from '@/ui/Modal';
import { Text } from '@/ui/Text';

import { cancelIosLogin, startIosLogin } from './controller';
import { useIosLogin } from './useIosLogin';

export function IosLoginSheet({ onClose }: { onClose: () => void }): JSX.Element {
  const t = useT();
  const { route } = useLocation();
  const view = useIosLogin(onClose);
  const busy = view.phase === 'waiting' || view.phase === 'finishing';
  const title = lt('lineLoginHint.title', '用 LINE 登入');
  const code = view.phase === 'error' ? view.code : '';

  return (
    <Modal open title={title} size="sm" busy={view.phase === 'finishing'} closeOnOverlay={false} onClose={cancelIosLogin}>
      {(view.phase === 'error' || view.phase === 'unsupported') && (
        <p role="alert" data-code={code || undefined}>
          <Text>{`${t('ui.shell.loginError')} ${code}`.trim()}</Text>
        </p>
      )}
      {view.phase !== 'unsupported' && (
        <Button loading={busy} onClick={() => void startIosLogin()}>{title}</Button>
      )}
      <Button variant="ghost" disabled={view.phase === 'finishing'} onClick={cancelIosLogin}>
        {lt('common.cancel', '取消')}
      </Button>
      <div class="rv-hint-foot">
        <button
          type="button"
          class="rv-hint-link"
          disabled={busy}
          onClick={() => {
            if (cancelIosLogin()) route('/review-login');
          }}
        >
          {lt('lineLoginHint.reviewerSignIn', 'Reviewer sign-in')}
        </button>
      </div>
    </Modal>
  );
}
