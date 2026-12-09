import { describe, expect, it } from 'vitest';

// T-041：getFirebaseCore() 只保證 app＋firestore 就緒，auth／functions 可能還在下載。
// 需要 auth／functions 的呼叫端必須走 getFirebase()（會 await 兩段都就緒），否則會出現「第一次點沒反應」。
// 這份清單是「只用 db、不碰 auth／functions」的呼叫端；新增者要先確認這一點，再更新這份清單。
// `paths.ts` 的 `resolveEventDocSnapshot` 讀 `events`（allow read: if true），只用 db。
// 報名子集合（allow read: if isAuth()）不在這份清單，仍走 `getFirebase()`。
// `teams-repo.ts` 的 `loadTeams`／`loadTeam` 讀 `teams`（allow read: if true），只用 db。
// 同檔的 `loadTeamMembers` 讀 `users`（allow read: if isAuth()），仍走 `getFirebase()`。
// 允許清單以檔案為單位，所以整檔在清單內；該檔不得從 context 取出 auth／functions。
// 例外（不是「只讀公開資料」）：`activity-map-config.ts` 讀 `siteConfig/featureFlags`，Rules 是 `allow read: if isAuth()`
// （FC/firestore.rules 的「Site Config」段）——需要登入身分，但 Firestore 客戶端自己附 token，程式不取 auth。
// 呼叫鏈：`loadActivityMapLocationPickerEnabled` ← `use-event-location.ts` 的 `useEventLocation` effect ← `EventFormModal`；
// `EventFormModal` 的 hook 在 `if (!open …) return null` 之前執行，所以 ActivitiesPage／MyActivitiesPage／TeamDetailPage
// 一掛載就會呼叫（訪客在 `/activities` 也會呼叫：讀取被 Rules 拒絕時視為 false，與修前相同的結果）。
const ALLOWED_CORE_USERS = [
  'src/data/firebase.ts',
  'src/data/paths.ts',
  'src/features/events/data/activity-map-config.ts',
  'src/features/events/data/events-repo.ts',
  'src/features/clubs/data/teams-repo.ts',
  'src/features/home/data/announcements.ts',
  'src/features/home/pages/HomePage.tsx',
  // 季節裝飾閘門讀 `siteThemes/xmasSeason`（allow read: if true），只用 db；首頁訪客也要讀得到，不等 auth。
  'src/features/seasonal/seasonal-gate.ts',
  // 聖誕裝飾截圖台的假模組（不進正式建置）：getFirebaseCore 回假 db，不是執行期呼叫端。
  'src/dev/xmas-stubs/firebase.ts',
  // 營運儀表板 W6 截圖台的假模組（不進正式建置）：把 getFirebaseCore 換成一律拒絕，不是執行期呼叫端。
  'src/dev/ops-w6-firebase-fake.ts',
  // 好友／關注截圖台的假模組（不進正式建置）：getFirebaseCore 回假 db，不是執行期呼叫端。
  'src/dev/friends-harness/firebase-fake.ts',
];

describe('getFirebaseCore 的使用者', () => {
  it('只有清單內的檔案（非測試）引用 getFirebaseCore', () => {
    // test-setup.ts 是測試基礎設施（全域把 getFirebaseCore 換成 reject），不是執行期呼叫端。
    const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../test-setup.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;

    const users = Object.entries(sources)
      .filter(([, source]) => /\bgetFirebaseCore\b/.test(source))
      // glob 的 key 是相對本檔（src/data）的路徑：'./x' 在 src/data，'../x' 在 src
      .map(([file]) => (file.startsWith('./') ? `src/data/${file.slice(2)}` : `src/${file.replace(/^\.\.\//, '')}`))
      .sort();

    expect(users).toEqual([...ALLOWED_CORE_USERS].sort());
  });

  it('清單內的呼叫端沒有取用 auth 或 functions', () => {
    const sources = import.meta.glob(
      [
        './paths.ts',
        '../features/events/data/activity-map-config.ts',
        '../features/events/data/events-repo.ts',
        '../features/clubs/data/teams-repo.ts',
        '../features/home/data/announcements.ts',
        '../features/home/pages/HomePage.tsx',
        '../features/seasonal/seasonal-gate.ts',
      ],
      { query: '?raw', import: 'default', eager: true },
    ) as Record<string, string>;

    expect(Object.keys(sources)).toHaveLength(7);
    for (const [file, source] of Object.entries(sources)) {
      expect(source, file).not.toMatch(/\{[^}]*\b(auth|functions)\b[^}]*\}\s*=\s*await\s+\w*[Ff]irebase/);
      expect(source, file).not.toMatch(/\bctx\.(auth|functions)\b/);
    }
  });

  it('需要 auth／functions 的核心模組仍走完整的 getFirebase（會等兩段就緒）', () => {
    const sources = import.meta.glob(['./auth.ts', './callables.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;

    expect(Object.keys(sources)).toHaveLength(2);
    for (const [file, source] of Object.entries(sources)) {
      expect(source, file).toMatch(/\bgetFirebase\b/);
      expect(source, file).not.toMatch(/\bgetFirebaseCore\b/);
    }
  });
});
