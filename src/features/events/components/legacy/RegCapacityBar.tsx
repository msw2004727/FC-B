import type { JSX } from 'preact';
import type { RegBarLegendLabelKey, RegBarModel } from '../../data/reg-capacity-bar';
import { useEventFormT } from '../event-form/form-i18n';

const REG_BAR_LABEL_KEYS: Record<RegBarLegendLabelKey, string> = {
  preset: 'detail.regBar.preset',
  general: 'detail.regBar.general',
  joined: 'detail.regBar.joined',
  team: 'detail.regBar.team',
  teamOpen: 'detail.regBar.teamOpen',
  wait: 'detail.regBar.wait',
};

/**
 * 報名卡計量條（方案 C）。色條本身 aria-hidden（數字由上方「N/M · 剩 · 團隊保留 · 候補」提供）；
 * 圖例保留給讀屏，因為「團隊已報 N」只出現在圖例（審查 P2）。
 */
export function RegCapacityBar({ model }: { model: RegBarModel }): JSX.Element {
  const ft = useEventFormT();
  return (
    <div class="evd-regbar">
      <div class="evd-regbar-row" aria-hidden="true">
        <div class="evd-regbar-track" style={`flex-basis:${model.mainBasis}%`}>
          {model.segments.map(seg => (
            <i key={seg.key} class={`evd-regbar-seg is-${seg.key}`} style={`width:${seg.pct}%`} />
          ))}
        </div>
        {model.waitlist > 0 && (
          <div class="evd-regbar-track is-wait" style={`flex-basis:${model.waitBasis}%`}>
            <i class="evd-regbar-seg is-wait" style="width:100%" />
          </div>
        )}
      </div>
      {model.legend.length > 0 && (
        <div class={`evd-regbar-legend${model.legend[0]?.key === 'preset' ? ' is-wrap' : ''}`}>
          {model.legend.map(item => (
            <span key={item.key} data-regbar-legend={item.key}>
              <i class={`evd-regbar-dot is-${item.key}`} aria-hidden="true" />
              {`${ft(REG_BAR_LABEL_KEYS[item.labelKey])} ${item.count}`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
