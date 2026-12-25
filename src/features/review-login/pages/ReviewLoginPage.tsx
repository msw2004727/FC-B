import '@/features/qa-login/qa-login.css';
import '@/ui/button.css';
import '../review-login.css';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { signInWithReviewer } from '@/data/auth';
import { useT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { Input } from '@/ui/Input';
import { Text } from '@/ui/Text';
import { openReviewerWelcome } from '../demo';

// 審查專用登入頁（3b，站長 12-14 定案版面＝B4a 預覽）：標題、一行說明、帳號、密碼、登入。
// 錯誤一律只顯示「無法登入」並清空密碼（伺服器也不透露原因）。版面沿用 QA 登入頁（qa-login.css）。

const ERROR_ID = 'review-login-error';

// Input 的 type 聯集沒有 password；與 QaLoginPage 同一個放寬法。
function passwordFieldType(revealed: boolean): 'text' {
  return revealed ? 'text' : ('password' as 'text');
}

function applyPasswordGuards(input: HTMLInputElement, failed: boolean): void {
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('spellcheck', 'false');
  input.removeAttribute('name');
  if (failed) {
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', ERROR_ID);
    return;
  }
  if (input.getAttribute('aria-invalid') === 'true') input.removeAttribute('aria-invalid');
  if (input.getAttribute('aria-describedby') === ERROR_ID) input.removeAttribute('aria-describedby');
}

function useNoindex(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const existing = document.head.querySelector('meta[name="robots"]');
    if (existing instanceof HTMLMetaElement) {
      const previous = existing.getAttribute('content');
      existing.setAttribute('content', 'noindex');
      return () => {
        if (previous === null) existing.removeAttribute('content');
        else existing.setAttribute('content', previous);
      };
    }
    const meta = document.createElement('meta');
    meta.setAttribute('name', 'robots');
    meta.setAttribute('content', 'noindex');
    document.head.appendChild(meta);
    return () => {
      meta.remove();
    };
  }, []);
}

export default function ReviewLoginPage(): JSX.Element {
  const t = useT();
  const { route } = useLocation();
  const agentWrapRef = useRef<HTMLDivElement>(null);
  const passwordWrapRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const [agent, setAgent] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  const ring = useActionRingControl();

  useNoindex();

  // 等待中轉圈；結束不打勾直接展開（成功就離開這頁）
  useLayoutEffect(() => {
    if (pending) ring.start();
    else ring.fail();
  }, [pending]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    const input = agentWrapRef.current?.querySelector('input');
    if (!(input instanceof HTMLInputElement)) return;
    input.setAttribute('autocapitalize', 'none');
    input.setAttribute('autocorrect', 'off');
    input.setAttribute('spellcheck', 'false');
  }, []);

  useLayoutEffect(() => {
    const input = passwordWrapRef.current?.querySelector('input');
    if (!(input instanceof HTMLInputElement)) return;
    applyPasswordGuards(input, failed);
  }, [failed, revealed]);

  async function submit(): Promise<void> {
    if (pendingRef.current) return;
    if (agent.trim() === '') {
      const input = agentWrapRef.current?.querySelector('input');
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    if (password === '') {
      const input = passwordWrapRef.current?.querySelector('input');
      if (input instanceof HTMLInputElement) input.focus();
      return;
    }
    pendingRef.current = true;
    const value = password;
    const passwordInput = passwordWrapRef.current?.querySelector('input');
    if (passwordInput instanceof HTMLInputElement) passwordInput.value = '';
    setPassword('');
    setPending(true);
    setFailed(false);
    try {
      await signInWithReviewer(agent, value);
      if (mountedRef.current) {
        route('/');
        openReviewerWelcome().catch(() => undefined);
      }
    } catch {
      if (mountedRef.current) setFailed(true);
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  return (
    <div class={failed ? 'qa-login qa-login--error rv-login action-ring-spin' : 'qa-login rv-login action-ring-spin'}>
      <Text as="h1" class="qa-login__title">{t('review-login.title')}</Text>
      <Text as="p" class="qa-login__lede">{t('review-login.lede')}</Text>
      <form
        autoComplete="off"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit().catch(() => undefined);
        }}
      >
        <div class="qa-login__field" ref={agentWrapRef}>
          <Input
            id="review-agent"
            label={t('review-login.agent.label')}
            value={agent}
            onValueChange={setAgent}
            placeholder={t('review-login.agent.placeholder')}
            autoComplete="off"
          />
        </div>
        <div class="qa-login__field">
          <div class="qa-login__password" ref={passwordWrapRef}>
            <Input
              id="review-password"
              label={t('review-login.password.label')}
              type={passwordFieldType(revealed)}
              value={password}
              onValueChange={setPassword}
              placeholder={t('review-login.password.placeholder')}
              autoComplete="off"
            />
            <button
              type="button"
              class="qa-login__password-toggle"
              aria-pressed={revealed}
              aria-label={revealed ? t('review-login.password.hideLabel') : t('review-login.password.showLabel')}
              onClick={() => setRevealed((current) => !current)}
            >
              <Text>{revealed ? t('review-login.password.hide') : t('review-login.password.show')}</Text>
            </button>
          </div>
          {failed && (
            <p id={ERROR_ID} class="qa-login__error" role="alert">
              <span class="qa-login__error-icon" aria-hidden="true">{'⚠\uFE0E'}</span>
              <Text>{t('review-login.error')}</Text>
            </p>
          )}
        </div>
        <ActionRingButton
          type="submit"
          class="ui-button ui-button--primary ui-button--md qa-login__submit"
          control={ring}
          busyLabel={t('review-login.submitting')}
          disabled={pending}
          aria-busy={pending}
        >
          <Text class="ui-button__label">{t('review-login.submit')}</Text>
        </ActionRingButton>
        <p class="rv-login__wait" role="status">{pending ? t('review-login.submitting') : ''}</p>
      </form>
    </div>
  );
}
