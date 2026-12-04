const PUBLIC_ID = /^[A-Za-z0-9_-]{1,120}$/;
// 賽事分享 `?competition={cid}`（CP-SHARE）：只收後端 CID_RE 的形狀。
const CID = /^cp_[A-Za-z0-9]{20}$/;
// 邀請登錄 `?competition={cid}&entry={enId}`：entry 只收 en_＋20 碼；不合法或重複就退回只開賽事頁。
const ENTRY = /^en_[A-Za-z0-9]{20}$/;
// 俱樂部邀請連結 `?team={id}&sgi={token}`：sgi 為 20 碼＋「.」＋22 碼。
const SGI_RE = /^[A-Za-z0-9]{20}\.[A-Za-z0-9_-]{22}$/;

export function resolveShareLink(url: string): string | null {
  const parsed = new URL(url, 'https://toosterx.invalid');
  if (parsed.pathname !== '/') return null;

  // ASSUMPTION: 同時提供 event/team/competition/profile 時，依序 event → team → competition → profile 優先；重複參數拒絕解析。
  // profile：A 名片分享與 B 自己的球員卡 QR 都產生 `?profile={uid}`（換站前必修，換站計畫書 D-3）。
  for (const [parameter, destination] of [
    ['event', 'events'],
    ['team', 'teams'],
    ['competition', 'competitions'],
    ['profile', 'profile'],
  ] as const) {
    const values = parsed.searchParams.getAll(parameter);
    if (values.length !== 1) {
      if (values.length > 1) return null;
      continue;
    }
    const id = values[0];
    if (id === undefined || !(parameter === 'competition' ? CID : PUBLIC_ID).test(id)) return null;
    // `/profile/qr` 是固定頁面，不當 uid。
    if (parameter === 'profile' && id === 'qr') return null;
    if (parameter === 'team') {
      const sgiValues = parsed.searchParams.getAll('sgi');
      const sgi = sgiValues.length === 1 && SGI_RE.test(sgiValues[0]!) ? sgiValues[0] : null;
      return `/${destination}/${id}${sgi ? `?sgi=${encodeURIComponent(sgi)}` : ''}`;
    }
    if (parameter === 'competition') {
      const entries = parsed.searchParams.getAll('entry');
      if (entries.length === 1 && ENTRY.test(entries[0]!)) return `/${destination}/${id}/entries/${entries[0]}/join`;
    }
    return `/${destination}/${id}`;
  }
  return null;
}
