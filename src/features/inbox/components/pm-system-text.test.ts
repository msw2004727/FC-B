// 群組系統訊息：外語介面換成該語言，中文介面與對不上的句子逐字照舊。
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@/i18n/i18n';
import { userRoleLabel } from '@/ui/UserTag';
import { buildGroupRows } from '../dock/dm-dock-model';
import { pmSystemText } from './pm-system-text';

const LINES = ['建立了群組', '群組改名為「週六 Football」', '加入了 Sam、Amy', 'Sam 退出群組', 'Sam 退出群組，並將群組轉移給新擁有者'];
const row = (lastMessageStatus: string, lastMessageBody: string) =>
  buildGroupRows([{ groupId: 'g', name: 'G', memberCount: 2, lastSenderName: 'Sam', lastMessageBody, lastMessageStatus, lastMessageAt: 1 }], '訊息已撤回')[0]!.lastLine;

afterEach(() => setLocale('zh-TW'));

describe('pmSystemText', () => {
  it('中文逐字相同', () => {
    expect(LINES.map(pmSystemText)).toEqual(LINES);
    expect(row('system', '建立了群組')).toBe('Sam：建立了群組');
    expect(userRoleLabel('coach')).toBe('教練');
  });

  it('英文換句，名字與群組名照原文', async () => {
    await setLocale('en');
    expect(LINES.map(pmSystemText)).toEqual([
      'Group created', 'Group renamed to "週六 Football"', 'Added Sam、Amy', 'Sam left the group', 'Sam left and transferred the group',
    ]);
    expect(userRoleLabel('coach')).toBe('Coach');
  });

  it('對不上的句子照原文', async () => {
    await setLocale('en');
    expect(pmSystemText('其他新句型')).toBe('其他新句型');
  });

  it('會員自己打的同樣字句不翻', async () => {
    await setLocale('en');
    expect(row('system', '建立了群組')).toBe('Sam: Group created');
    expect(row('active', '建立了群組')).toBe('Sam: 建立了群組');
  });
});
