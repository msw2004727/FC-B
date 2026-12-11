import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import { RosterNameTags } from './roster-name-tags';

const baseRow = { displayName: '阿範' };

const clubRoleCases = [
  { clubRole: 'captain', role: 'admin', expected: 'uc-captain' },
  { clubRole: 'leader', role: 'super_admin', expected: 'uc-team-leader' },
  { clubRole: 'coach', role: 'venue_owner', expected: 'uc-coach' },
  { clubRole: 'captain', role: 'captain', expected: 'uc-captain' },
  { clubRole: 'leader', role: 'captain', expected: 'uc-team-leader' },
  { clubRole: 'coach', role: 'admin', expected: 'uc-coach' },
];

const noClubRoleCases = [
  { clubRole: undefined, role: 'venue_owner', expected: 'uc-venue_owner' },
  { clubRole: null, role: 'venue_owner', expected: 'uc-venue_owner' },
  { clubRole: '', role: 'venue_owner', expected: 'uc-venue_owner' },
  { clubRole: 'x', role: 'venue_owner', expected: 'uc-venue_owner' },
  { clubRole: 'bogus', role: 'venue_owner', expected: 'uc-venue_owner' },
  { clubRole: undefined, role: 'user', expected: 'uc-user' },
  { clubRole: null, role: 'coach', expected: 'uc-user' },
  { clubRole: '', role: 'captain', expected: 'uc-user' },
  { clubRole: 'x', role: 'team_leader', expected: 'uc-user' },
  { clubRole: undefined, role: 'admin', expected: 'uc-user' },
  { clubRole: null, role: 'super_admin', expected: 'uc-user' },
  { clubRole: undefined, role: null, expected: 'uc-user' },
  { clubRole: null, role: undefined, expected: 'uc-user' },
  { clubRole: '', role: 'bogus', expected: 'uc-user' },
];

describe('RosterNameTags', () => {
  afterEach(cleanup);

  it.each(clubRoleCases)(
    '有 clubRole $clubRole 時以 clubRole 為準（role $role）→ $expected',
    ({ clubRole, role, expected }) => {
      const { container } = render(<RosterNameTags row={{ ...baseRow, role, clubRole }} />);
      const el = container.querySelector('[data-roster-name]') as HTMLElement;
      expect(el).toBeTruthy();
      expect(el.classList.contains('user-capsule')).toBe(true);
      expect(el.classList.contains('cpn-tag')).toBe(true);
      expect(el.classList.contains(expected)).toBe(true);
      for (const c of ['uc-user', 'uc-venue_owner', 'uc-captain', 'uc-team-leader', 'uc-coach']) {
        if (c !== expected) expect(el.classList.contains(c)).toBe(false);
      }
    },
  );

  it.each(noClubRoleCases)(
    '沒有有效 clubRole（$clubRole）時 role $role → $expected',
    ({ clubRole, role, expected }) => {
      const { container } = render(<RosterNameTags row={{ ...baseRow, role, clubRole }} />);
      const el = container.querySelector('[data-roster-name]') as HTMLElement;
      expect(el).toBeTruthy();
      expect(el.classList.contains('user-capsule')).toBe(true);
      expect(el.classList.contains('cpn-tag')).toBe(true);
      expect(el.classList.contains(expected)).toBe(true);
      for (const c of ['uc-user', 'uc-venue_owner', 'uc-captain', 'uc-team-leader', 'uc-coach']) {
        if (c !== expected) expect(el.classList.contains(c)).toBe(false);
      }
    },
  );

  it('外層 span 一律含 user-capsule、cpn-tag，並附加 class prop', () => {
    const { container } = render(<RosterNameTags row={{ ...baseRow, role: 'user' }} class="x-extra" />);
    const el = container.querySelector('[data-roster-name]') as HTMLElement;
    expect(el).toBeTruthy();
    expect(el.classList.contains('user-capsule')).toBe(true);
    expect(el.classList.contains('cpn-tag')).toBe(true);
    expect(el.classList.contains('x-extra')).toBe(true);
    expect(el.classList.contains('uc-user')).toBe(true);
  });

  it('改過暱稱時有 .cpn-seg 且顯示原名', () => {
    const { container } = render(
      <RosterNameTags row={{ ...baseRow, nickname: '阿範', originalName: '王示範' }} />,
    );
    const seg = container.querySelector('.cpn-seg');
    expect(seg).toBeTruthy();
    expect(seg?.textContent).toBe('王示範');
  });

  it('沒改暱稱時沒有 .cpn-seg', () => {
    const { container } = render(
      <RosterNameTags row={{ ...baseRow, nickname: '王示範', originalName: '王示範' }} />,
    );
    expect(container.querySelector('.cpn-seg')).toBeNull();
  });
});
