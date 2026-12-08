import type { JSX } from 'preact';

import { friendRankOf } from '@/core/friend-rank';
import { lt } from '@/i18n/i18n';

/**
 * 找人建議列名字前的關係小圖示（2026-12-08 預覽 08）：好友＝人像勾（主色）、關注＝星（暖色）、其他＝同寬留白（名字對齊）。
 * 不帶 CSS 檔（尺寸與筆畫寫在屬性上），放進賽事協辦人選單也不動賽事 CSS 預算。
 */
const BOX = { display: 'inline-block', flex: 'none', width: '14px', height: '14px', marginRight: '6px', verticalAlign: '-2px' };

export function FriendMark({ uid }: { uid: string }): JSX.Element {
  const rank = friendRankOf(uid);
  if (rank === 2) return <span aria-hidden="true" style={BOX} />;
  const friend = rank === 0;
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
      stroke={friend ? 'var(--accent)' : 'var(--warning)'} style={BOX} role="img" aria-label={friend ? lt('好友', '好友') : lt('關注', '關注')}>
      {friend ? (
        <>
          <circle cx="9.5" cy="8.5" r="3.3" />
          <path d="M3.5 19.5c.7-3.3 3-5.1 6-5.1 1.6 0 3 .5 4.1 1.5" />
          <path d="M14.6 17.2l2.2 2.2 4.2-4.5" />
        </>
      ) : (
        <path d="M12 3.8l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.2l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" />
      )}
    </svg>
  );
}
