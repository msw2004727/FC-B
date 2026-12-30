// 個人頁「暱稱與頭像」卡（只有 Apple 會員）：LINE 會員的名字與頭像每次登入由 LINE 帶入，不畫這張。
// 版面照站長同意的預覽：一列頭像、名字＋按鈕，按編輯後下方出現輸入框與兩顆頭像按鈕。
// 「儲存」只存暱稱；頭像裁切後立刻上傳生效，打到一半的暱稱留在框內。

import type { ComponentType, JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { APPLE_NAME_MAX } from '@/data/apple-name';
import type {
  ImageCropperOptions,
  ImageCropperProps,
} from '@/features/events/components/event-form/ImageCropper';
import { TextHeldError, warmTextCheck, writeWithTextCheck, type TextHold } from '@/features/text-check/gate';
import { useLegacyT } from '@/i18n/i18n';
import { ActionRingButton, useActionRingControl } from '@/ui/action-ring';
import { toast } from '@/ui/Toast';

import { isAllowedSecondaryAvatarFile, SECONDARY_AVATAR_ACCEPT } from '../../data/identity-avatar';
import {
  AvatarReloginError,
  clearMainAvatar,
  MAIN_AVATAR_MAX_BYTES,
  uploadMainAvatarDataUrl,
} from '../../data/main-avatar';
import { checkNickname, saveNickname } from '../../data/profile-writes';
import { useWebPushT } from '../../web-push/i18n';
import { loadImageCropper, readFileAsDataUrl } from './avatar-crop';
import { LegacyAvatar } from './LegacyProfileHeader';
import './nickname-card.css';

export function NicknameCard({ uid, current, pictureUrl, disabled, onSaved }: {
  uid: string;
  current: string;
  /** 沒有頭像時是空字串。 */
  pictureUrl: string;
  /** 伺服器資料還沒到：先不能改。 */
  disabled: boolean;
  onSaved: (patch: Record<string, unknown>) => void;
}): JSX.Element | null {
  const text = useWebPushT();
  const lt = useLegacyT();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState<'upload' | 'clear' | null>(null);
  const [crop, setCrop] = useState<{ src: string; Component: ComponentType<ImageCropperProps> } | null>(null);
  /** 送出前檢查擋下：沒有儲存，字留在框內。 */
  const [held, setHeld] = useState<TextHold | null>(null);
  const ring = useActionRingControl();
  const uploadRing = useActionRingControl();
  const clearRing = useActionRingControl();
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const editing = draft !== null;
  const busy = saving || avatarBusy !== null;

  useEffect(() => () => { alive.current = false; }, []);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);
  useEffect(() => { if (held) inputRef.current?.focus(); }, [held]);

  if (!text) return null;

  function startEdit(): void {
    const now = checkNickname(current);
    setDraft('name' in now ? now.name : '');
  }

  async function save(): Promise<void> {
    if (!text || draft === null || busy) return;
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

  async function pickFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    // 清空才能重選同一張。
    input.value = '';
    if (!text || !file || busy) return;
    if (!isAllowedSecondaryAvatarFile(file)) {
      toast.show({ message: text('nickname.avatarBadType') });
      return;
    }
    if (file.size > MAIN_AVATAR_MAX_BYTES) {
      toast.show({ message: text('nickname.avatarTooBig') });
      return;
    }
    try {
      const [src, mod] = await Promise.all([readFileAsDataUrl(file), loadImageCropper()]);
      if (alive.current) setCrop({ src, Component: mod.ImageCropper });
    } catch {
      if (alive.current) toast.show({ message: text('nickname.avatarFailed'), tone: 'error' });
    }
  }

  /** 上傳（帶裁好的圖）或清除。失敗時畫面維持原本的頭像。 */
  async function changeAvatar(dataUrl: string | null): Promise<void> {
    if (!text || busy) return;
    const avatarRing = dataUrl === null ? clearRing : uploadRing;
    setAvatarBusy(dataUrl === null ? 'clear' : 'upload');
    avatarRing.start();
    try {
      let next = '';
      if (dataUrl === null) await clearMainAvatar(uid);
      else next = await uploadMainAvatarDataUrl(uid, dataUrl);
      if (!alive.current) return;
      onSaved({ pictureUrl: next });
      if (!(await avatarRing.succeed())) return;
      toast.show({ message: text(next ? 'nickname.avatarSaved' : 'nickname.avatarCleared') });
    } catch (error) {
      if (!alive.current) return;
      const key = error instanceof AvatarReloginError ? 'avatarRelogin' : 'avatarFailed';
      toast.show({ message: text(`nickname.${key}`), tone: 'error' });
    } finally {
      avatarRing.fail();
      if (alive.current) setAvatarBusy(null);
    }
  }

  // 尺寸、品質與縮影和第二身份頭像相同。
  const cropOptions: ImageCropperOptions = {
    aspectRatio: 1,
    outputWidth: 512,
    outputHeight: 512,
    outputType: 'image/webp',
    quality: 0.88,
    title: text('nickname.avatar'),
    subtitle: lt('拖曳調整位置，使用滑桿或滾輪放大縮小', '拖曳調整位置，使用滑桿或滾輪放大縮小'),
    targetLabel: text('nickname.avatar'),
    recommendedSize: '512 x 512',
    aspectLabel: '1:1',
    confirmText: lt('使用此頭像', '使用此頭像'),
    cancelText: lt('取消', '取消'),
    previews: [
      { label: lt('個人頁身份卡'), layout: 'avatar', aspect: 1, size: 58, radius: 'round' },
      { label: lt('頂欄'), layout: 'avatar', aspect: 1, size: 32, radius: 'round' },
      { label: lt('活動留言'), layout: 'avatar', aspect: 1, size: 30, radius: 'round' },
    ],
  };
  const shownName = draft?.trim() || current;

  return (
    <>
    <form
      class="info-card nickname-card"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div class="info-title">{text('nickname.cardTitle')}</div>
      <div class="nickname-row">
        <LegacyAvatar url={pictureUrl || null} name={shownName} baseClass="profile-identity-avatar" />
        <span class="nickname-now">{shownName}</span>
        {editing ? (
          <ActionRingButton
            key="save"
            control={ring}
            busyLabel={text('nickname.saving')}
            type="submit"
            class="primary-btn profile-action-btn"
            disabled={busy}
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
      {editing && (
        <div class="nickname-avatar-actions">
          <ActionRingButton
            control={uploadRing}
            busyLabel={text('nickname.avatarUploading')}
            type="button"
            class="outline-btn"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {text(avatarBusy === 'upload' ? 'nickname.avatarUploading' : 'nickname.avatarUpload')}
          </ActionRingButton>
          <ActionRingButton
            control={clearRing}
            busyLabel={text('nickname.avatarClear')}
            type="button"
            class="outline-btn"
            disabled={busy || !pictureUrl}
            onClick={() => void changeAvatar(null)}
          >
            {text('nickname.avatarClear')}
          </ActionRingButton>
          <input
            ref={fileRef}
            type="file"
            accept={SECONDARY_AVATAR_ACCEPT}
            hidden
            onChange={(event) => void pickFile(event.currentTarget)}
          />
        </div>
      )}
    </form>
    {crop && (
      <crop.Component
        src={crop.src}
        options={cropOptions}
        onConfirm={(dataUrl) => {
          setCrop(null);
          void changeAvatar(dataUrl);
        }}
        onCancel={() => setCrop(null)}
      />
    )}
    </>
  );
}
