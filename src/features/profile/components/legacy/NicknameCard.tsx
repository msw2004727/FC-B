// 個人頁「暱稱」卡（只有 Apple 會員）：LINE 會員的名字每次登入由 LINE 帶入，不畫這張。
// 版面照站長同意的預覽：一列名字＋按鈕，按編輯後下方出現輸入框；換頭像另案，頭像先不畫。

import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { APPLE_NAME_MAX } from '@/data/apple-name';
import { TextHeldError, warmTextCheck, writeWithTextCheck, type TextHold } from '@/features/text-check/gate';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { toast } from '@/ui/Toast';

import { checkNickname, saveNickname } from '../../data/profile-writes';
import { useWebPushT } from '../../web-push/i18n';
import './nickname-card.css';

export function NicknameCard({ uid, current, disabled, onSaved }: {
  uid: string;
  current: string;
  /** 伺服器資料還沒到：先不能改。 */
  disabled: boolean;
  onSaved: (patch: Record<string, unknown>) => void;
}): JSX.Element | null {
  const text = useWebPushT();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** 送出前檢查擋下：沒有儲存，字留在框內。 */
  const [held, setHeld] = useState<TextHold | null>(null);
  const ring = useActionRingControl();
  const inputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const editing = draft !== null;

  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);
  useEffect(() => { if (held) inputRef.current?.focus(); }, [held]);

  if (!text) return null;

  function startEdit(): void {
    const now = checkNickname(current);
    setDraft('name' in now ? now.name : '');
  }

  async function save(): Promise<void> {
    if (!text || draft === null || saving) return;
    setHeld(null);
    const next = checkNickname(draft);
    if ('problem' in next) {
      toast.show({ message: text(`nickname.${next.problem}`) });
      inputRef.current?.focus();
      return;
    }
    if (next.name === current) {
      setDraft(null);
      return;
    }
    setSaving(true);
    ring.start();
    try {
      const displayName = await writeWithTextCheck('nickname', [next.name], () => saveNickname(uid, next.name));
      if (!alive.current) return;
      onSaved({ displayName, name: displayName });
      if (!(await ring.succeed())) return;
      setDraft(null);
      toast.show({ message: text('nickname.saved') });
    } catch (error) {
      if (!alive.current) return;
      if (error instanceof TextHeldError) setHeld(error.hold);
      else toast.show({ message: text('nickname.failed'), tone: 'error' });
    } finally {
      ring.fail();
      if (alive.current) setSaving(false);
    }
  }

  return (
    <form
      class="info-card nickname-card"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div class="info-title">{text('nickname.label')}</div>
      <div class="nickname-row">
        <span class="nickname-now">{draft?.trim() || current}</span>
        {editing ? (
          <ActionRingButton
            key="save"
            control={ring}
            busyLabel={text('nickname.saving')}
            type="submit"
            class="primary-btn profile-action-btn"
            disabled={saving}
          >
            {text('nickname.save')}
          </ActionRingButton>
        ) : (
          <button key="edit" type="button" class="outline-btn profile-action-btn" disabled={disabled} onClick={startEdit}>
            {text('nickname.edit')}
          </button>
        )}
      </div>
      {editing && (
        <input
          aria-invalid={held ? 'true' : undefined}
          aria-describedby={held ? 'nickname-held' : undefined}
          ref={inputRef}
          type="text"
          class="nickname-input"
          aria-label={text('nickname.label')}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={APPLE_NAME_MAX}
          value={draft}
          disabled={saving}
          onFocus={warmTextCheck}
          onInput={(event) => {
            setHeld(null);
            setDraft(event.currentTarget.value);
          }}
        />
      )}
      {editing && held && <held.Note id="nickname-held" code={held.code} />}
    </form>
  );
}
