/**
 * 俱樂部改運動的確認框（站長 2026-12-24 看過圖同意）：編輯俱樂部、運動真的改變時，按儲存先問一次。
 * 站內賽事只有運動和俱樂部相同的才計入戰績，所以改運動後戰績頁會整頁變動。
 * 外觀沿用成員升降確認框（TeamRoleConfirmDialog）；返回鍵、Esc、焦點循環與它相同。不執行寫入，儲存由表單負責。
 */
import type { JSX } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { pushOverlay } from '@/core/overlay-back';
import { lockBody } from '@/ui/Modal';

import '../../legacy/team.css';

export interface SportChangeConfirmDialogProps {
  /** 原本的運動名稱。 */
  from: string;
  /** 新選的運動名稱。 */
  to: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function SportChangeConfirmDialog(props: SportChangeConfirmDialogProps): JSX.Element {
  const latest = useRef(props);
  latest.current = props;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const previousFocus = document.activeElement;
    const unlock = lockBody(document.body);

    const cancel = (): boolean => {
      latest.current.onCancel();
      return true;
    };
    const releaseBack = pushOverlay(cancel);

    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        cancel();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [cancelRef.current, confirmRef.current].filter(
        (element): element is HTMLButtonElement => element !== null && !element.disabled,
      );
      if (controls.length === 0) return;

      event.preventDefault();
      const index = controls.findIndex((element) => element === document.activeElement);
      const next = index < 0
        ? (event.shiftKey ? controls.length - 1 : 0)
        : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
      controls[next]?.focus();
    };

    document.addEventListener('keydown', handleKey, true);
    cancelRef.current?.focus();

    return () => {
      document.removeEventListener('keydown', handleKey, true);
      releaseBack();
      unlock();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, []);

  const { from, to } = props;

  return createPortal(
    <div class="legacy-ui">
      <div
        id="sport-change-confirm-modal"
        class="app-confirm-overlay open td-role-confirm-open"
        onClick={(event) => {
          if (event.target === event.currentTarget) latest.current.onCancel();
        }}
      >
        <div
          class="app-confirm-box td-role-confirm-box"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sport-change-confirm-title"
          aria-describedby="sport-change-confirm-desc"
        >
          <div class="app-confirm-msg">
            <div class="td-role-confirm-card">
              <div class="td-role-confirm-heading">
                <span class="td-role-confirm-kicker" id="sport-change-confirm-title">更改運動類型</span>
              </div>
              <div class="td-role-confirm-flow">
                <span class="td-role-confirm-role-pill role-default">{from}</span>
                <span class="td-role-confirm-arrow promote" aria-hidden="true">→</span>
                <span class="td-role-confirm-role-pill role-leader">{to}</span>
              </div>
              <div class="td-role-confirm-meta" id="sport-change-confirm-desc">
                <div>{`戰績改為只計${to}賽事`}</div>
                <div>{`改回${from}，原本的戰績會恢復`}</div>
              </div>
            </div>
          </div>
          <div class="app-confirm-btns">
            <button
              ref={cancelRef}
              type="button"
              class="app-confirm-cancel"
              style={{ minWidth: '44px', minHeight: '44px' }}
              onClick={() => latest.current.onCancel()}
            >
              取消
            </button>
            <button
              ref={confirmRef}
              type="button"
              class="app-confirm-ok"
              style={{ minWidth: '44px', minHeight: '44px' }}
              onClick={() => latest.current.onConfirm()}
            >
              確認更改
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
