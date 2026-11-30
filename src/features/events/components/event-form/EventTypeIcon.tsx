import type { JSX } from 'preact';

/** 活動類型圖示（站長 11-30 第 4 項）：PLAY＝兩人、教學＝學士帽、觀賽＝眼睛、友誼（舊資料）＝愛心。線性、與分類圖示同規格。 */
export function EventTypeIcon({ type }: { type: string }): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
      {type === 'camp' ? (
        <>
          <path d="M2 9.5 12 5l10 4.5-10 4.5z" />
          <path d="M6 11.5v4.5c3.3 2.4 8.7 2.4 12 0v-4.5" />
          <path d="M22 9.5v5" />
        </>
      ) : type === 'watch' ? (
        <>
          <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
        </>
      ) : type === 'friendly' ? (
        <path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z" />
      ) : (
        <>
          <circle cx="9" cy="8" r="3.3" />
          <path d="M2.5 20c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8" />
          <circle cx="17" cy="8.5" r="2.7" />
          <path d="M21.5 19.5c0-2.8-1.8-4.8-4.5-5" />
        </>
      )}
    </svg>
  );
}
