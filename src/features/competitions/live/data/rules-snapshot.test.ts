import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 只比對已進版本的檔案。取代原本另讀 .grok-input 凍結檔的比對：那個檔案不進 Git，乾淨工作樹與 CI 會失敗（PM 收 U3 基底時發現）。
describe('asia-main 規則快照', () => {
  it('sha256 與 RULES_SOURCE、FC work/cp-cheer-be 5020535db（參賽隊伍支持；推 main 後要改記 main 上的 commit）前 16 碼一致', () => {
    const rules = readFileSync('emulator/asia-main.rules');
    const recorded = JSON.parse(readFileSync('emulator/RULES_SOURCE.json', 'utf8')) as {
      asiaMainRules: { sha256: string; fcCommit: string };
    };
    const hash = createHash('sha256').update(rules).digest('hex');
    expect(hash).toBe(recorded.asiaMainRules.sha256);
    expect(recorded.asiaMainRules.fcCommit).toBe('5020535db');
    expect(hash.slice(0, 16)).toBe('f5f6e60fc2c26b42');
  });
});
