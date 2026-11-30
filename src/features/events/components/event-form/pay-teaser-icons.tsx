/**
 * 「線上支付」預告卡圖示（站長 11-30）：一律自繪通用線條圖形，不用任何品牌官方商標。
 * 18px、currentColor、stroke 1.8（R-UI-002）。名稱文字在表單字典 `form.pay.method.<key>`。
 */
import type { JSX } from 'preact';

function Svg({ children }: { children: JSX.Element | JSX.Element[] }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      {children}
    </svg>
  );
}

export const PAY_ICON_MAIN = (
  <Svg>
    <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
    <path d="M2.5 10h19" />
    <path d="M6.5 15h4" />
  </Svg>
);

export const PAY_METHODS: ReadonlyArray<{ key: 'linepay' | 'card' | 'bank' | 'crypto' | 'thirdparty'; icon: JSX.Element }> = [
  {
    key: 'linepay',
    // 手機＋對話泡泡（通用行動支付意象，非 LINE 商標）
    icon: (
      <Svg>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M9.5 9.5h5a1.5 1.5 0 0 1 1.5 1.5v1.5a1.5 1.5 0 0 1-1.5 1.5H12l-2 1.5v-1.5h-.5A1.5 1.5 0 0 1 8 12.5V11a1.5 1.5 0 0 1 1.5-1.5z" />
        <path d="M11 18.5h2" />
      </Svg>
    ),
  },
  {
    key: 'card',
    icon: (
      <Svg>
        <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
        <path d="M2.5 10h19" />
        <path d="M6.5 15h3" />
        <path d="M14 15h3.5" />
      </Svg>
    ),
  },
  {
    key: 'bank',
    icon: (
      <Svg>
        <path d="M3 9.5 12 4l9 5.5" />
        <path d="M5 10v7.5M9.5 10v7.5M14.5 10v7.5M19 10v7.5" />
        <path d="M3 20h18" />
      </Svg>
    ),
  },
  {
    key: 'crypto',
    icon: (
      <Svg>
        <path d="M12 2.8 20 7.4v9.2l-8 4.6-8-4.6V7.4z" />
        <path d="M9.5 8.5h3.8a1.8 1.8 0 0 1 0 3.5H9.5h4.3a1.8 1.8 0 0 1 0 3.5H9.5zM11 7v1.5M11 15.5V17" />
      </Svg>
    ),
  },
  {
    key: 'thirdparty',
    icon: (
      <Svg>
        <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
        <rect x="4" y="8" width="16" height="11" rx="2.5" />
        <path d="M16 13.5h1.5" />
      </Svg>
    ),
  },
];
