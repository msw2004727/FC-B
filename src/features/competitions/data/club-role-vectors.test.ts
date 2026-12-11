// 俱樂部職位口徑一致（顧問 §3.1582 第 3 點）：FC functions/cp-club-mirror.js 鏡像與前端 inviterRoleLabel 跑同一份向量。
// 向量檔複製自 FC tests/fixtures/cp-club-role-vectors.json，改一邊要同步另一邊。
import { describe, expect, it } from 'vitest';
import { inviterRoleLabel } from '@/features/clubs/data/subgroup-invites';
import type { TeamDoc } from '@/features/clubs/data/types';
import vectors from './__fixtures__/cp-club-role-vectors.json';

const LABEL_TO_ROLE: Record<string, 'captain' | 'leader' | 'coach' | null> = { 主席: 'captain', 經理: 'leader', 教練: 'coach', '': null };

describe('俱樂部職位共用向量 × inviterRoleLabel', () => {
  it('每一案的職位與 FC 鏡像預期相同', () => {
    expect(vectors.cases.length).toBeGreaterThanOrEqual(14);
    for (const c of vectors.cases) {
      const label = inviterRoleLabel(c.team as unknown as TeamDoc, c.uid);
      expect({ name: c.name, role: LABEL_TO_ROLE[label] }).toEqual({ name: c.name, role: c.expected });
    }
  });
});
