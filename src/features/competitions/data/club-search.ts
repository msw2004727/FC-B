// 編輯補充規則時 @俱樂部 的搜尋：用全站俱樂部清單快取（loadTeams，同一個 session 只讀一次）。
// query 去頭尾空白轉小寫；空字串回 []。名稱包含 q 的前 8 筆。id 用 team._docId ?? team.id，沒有就略過。

export async function searchClubs(query: string): Promise<Array<{ id: string; name: string; sub?: string }>> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const { loadTeams } = await import('@/features/clubs/data/teams-repo');
  const teams = await loadTeams();
  const out: Array<{ id: string; name: string; sub?: string }> = [];
  for (const raw of teams) {
    if (out.length >= 8) break;
    const team = raw as { name?: string; id?: string; _docId?: string };
    const name = team.name ?? '';
    if (!name) continue;
    if (!name.toLowerCase().includes(q)) continue;
    const id = team._docId ?? team.id;
    if (!id) continue;
    out.push({ id, name });
  }
  return out;
}
