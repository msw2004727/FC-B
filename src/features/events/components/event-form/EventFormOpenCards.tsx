/**
 * 私密活動、費用、社群連結（站長 12-30 從「進階功能」移到外面）：私密與費用並排，社群連結整列、開關在右側。
 * 欄位 id、值與加值權限的擋法（guardAddon）都跟原本在進階功能卡裡一樣。
 */
import type { ComponentChildren, JSX } from 'preact';
import { useLegacyT } from '@/i18n/i18n';
import {
  normalizeEventSocialLinks,
  normalizeEventSocialUrl,
  renderEventSocialIcon,
} from '../../data/event-social-links';
import type { CeInfoKey } from './ce-info';
import { keepControlled, type EventFormAddonsProps } from './EventFormAddons';
import { useEventFormT } from './form-i18n';

const SOCIAL_LINKS_MAX = 5;

/** children＝接在社群連結下方的卡（站長 12-30：委託人、注意事項、線上支付），由 EventFormFields 產生。 */
export function EventFormOpenCards({ state, onPatch, guardAddon, onInfo, children }: Pick<
  EventFormAddonsProps, 'state' | 'onPatch' | 'guardAddon' | 'onInfo'
> & { children?: ComponentChildren }): JSX.Element {
  const lt = useLegacyT();
  const ft = useEventFormT();
  const socialRows = state.socialLinkInputs.length > 0 ? state.socialLinkInputs : [''];

  function handleFeeToggle(checked: boolean): void {
    if (!checked) {
      onPatch({ feeEnabled: false });
      return;
    }
    if (!guardAddon()) return;
    const fee = (parseInt(state.fee, 10) || 0) <= 0 ? '0' : state.fee;
    onPatch({ feeEnabled: true, fee });
  }

  function handlePrivateToggle(checked: boolean): void {
    if (checked && !guardAddon()) return;
    onPatch({ privateEvent: checked });
  }

  function handleSocialLinksToggle(checked: boolean): void {
    if (!checked) {
      onPatch({ socialLinksEnabled: false });
      return;
    }
    if (!guardAddon()) return;
    if (state.socialLinkInputs.length === 0) {
      onPatch({ socialLinksEnabled: true, socialLinkInputs: [''] });
      return;
    }
    onPatch({ socialLinksEnabled: true });
  }

  function updateSocialLink(index: number, value: string): void {
    const next = [...socialRows];
    next[index] = value;
    onPatch({ socialLinkInputs: next });
  }

  function addSocialLink(): void {
    if (socialRows.length >= SOCIAL_LINKS_MAX) return;
    onPatch({ socialLinkInputs: [...socialRows, ''] });
  }

  function removeSocialLink(index: number): void {
    if (socialRows.length <= 1) return;
    onPatch({ socialLinkInputs: socialRows.filter((_, i) => i !== index) });
  }

  function renderSocialPreview(value: string): JSX.Element {
    const normalized = normalizeEventSocialUrl(value);
    const link = normalized
      ? normalizeEventSocialLinks([{ url: normalized }])[0]
      : undefined;
    if (!link) {
      return <span class="ce-social-link-empty">{lt('待判斷')}</span>;
    }
    return (
      <>
        <span dangerouslySetInnerHTML={{ __html: renderEventSocialIcon(link) }} />
        <span>{link.label}</span>
      </>
    );
  }

  const head = (info: CeInfoKey, inputId: string, title: string): JSX.Element => (
    <div class="ce-label-row">
      <button type="button" class="edu-info-btn" title={lt('說明')} onClick={() => onInfo(info)}>?</button>
      <label for={inputId}>{title}</label>
    </div>
  );

  const toggle = (id: string, checked: boolean, onToggle: (next: boolean) => void, status: ComponentChildren): JSX.Element => (
    <div class="ce-toggle-control">
      <label class="toggle-switch" style={{ margin: 0 }}>
        <input
          type="checkbox"
          id={id}
          aria-describedby={`${id}-label`}
          checked={checked}
          onChange={(ev) => keepControlled(ev.currentTarget, checked, () => onToggle(ev.currentTarget.checked))}
        />
        <span class="toggle-slider"></span>
      </label>
      <span id={`${id}-label`} class={`ce-toggle-status${checked ? ' on' : ''}`}>{status}</span>
    </div>
  );

  return (
    <div class="ce-open-cards">
      <div class="ce-row ce-open-card">
        {head('private', 'ce-private-event', lt('私密活動'))}
        {toggle('ce-private-event', state.privateEvent, handlePrivateToggle, ft(`form.private.${state.privateEvent ? 'on' : 'off'}`))}
        <div class="ce-addon-desc">{ft('form.desc.private')}</div>
      </div>

      <div class="ce-row ce-open-card">
        {head('fee', 'ce-fee-enabled', ft('form.fee.title'))}
        {toggle('ce-fee-enabled', state.feeEnabled, handleFeeToggle, ft(`form.fee.${state.feeEnabled ? 'on' : 'off'}`))}
        {/* 開啟後說明換成金額欄 */}
        {!state.feeEnabled && <div class="ce-addon-desc">{ft('form.desc.fee')}</div>}
        <div
          id="ce-fee-input-wrap"
          class="ce-fee-input-wrap"
          style={{ display: state.feeEnabled ? '' : 'none' }}
        >
          <input
            type="number"
            id="ce-fee"
            aria-label={ft('form.fee.title')}
            placeholder="0"
            value={state.fee}
            min={0}
            inputMode="numeric"
            disabled={!state.feeEnabled}
            onInput={(ev) => onPatch({ fee: ev.currentTarget.value })}
          />
        </div>
      </div>

      <div class="ce-row ce-open-card ce-open-wide ce-social-links-row">
        <div class="ce-open-wide-head">
          <div class="ce-open-wide-text">
            {head('socialLinks', 'ce-social-links-enabled', lt('社群連結'))}
            <div class="ce-addon-desc">{ft('form.desc.socialLinks')}</div>
          </div>
          {toggle('ce-social-links-enabled', state.socialLinksEnabled, handleSocialLinksToggle,
            state.socialLinksEnabled ? lt('開啟') : lt('關閉'))}
        </div>
        <div
          id="ce-social-links-options"
          class="ce-social-links-options"
          style={{ display: state.socialLinksEnabled ? '' : 'none' }}
        >
          <div id="ce-social-links-list" class="ce-social-links-list">
            {socialRows.map((value, index) => (
              <div class="ce-social-link-row" data-index={index} key={index}>
                <input
                  type="url"
                  class="ce-social-link-input"
                  value={value}
                  placeholder={lt('貼上社群網址，例如 https://line.me/...')}
                  onInput={(ev) => updateSocialLink(index, ev.currentTarget.value)}
                />
                <span class="ce-social-link-preview">{renderSocialPreview(value)}</span>
                <button
                  type="button"
                  class="ce-social-link-remove"
                  disabled={socialRows.length <= 1}
                  onClick={() => removeSocialLink(index)}
                >
                  {lt('移除')}
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            id="ce-social-links-add"
            class="ce-social-links-add"
            disabled={socialRows.length >= SOCIAL_LINKS_MAX}
            onClick={addSocialLink}
          >
            {lt('+ 新增連結')}
          </button>
        </div>
      </div>
      {children}
    </div>
  );
}
