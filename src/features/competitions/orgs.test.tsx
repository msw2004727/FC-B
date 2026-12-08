// @vitest-environment jsdom
// 協辦方／指導單位／贊助商（站長 12-08 選 B 版）：讀取、首頁名錄列＋贊助記分板、表單、送出內容。
import { act, cleanup, fireEvent, render, within } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { competitionFromDoc } from './data/cp-repo';
import { NO_ORGS, ORG_LIMITS, type CompetitionOrgs } from './data/types';
import { OrgRows, SPONSOR_PEEK, orgsShown } from './ui/org-rows';
import { OrgsField } from './ui/orgs-field';
import { buildCreateInput, buildUpdateInput, orgsPayload, type EditDraft, type WizardDraft } from './payload';

const ct = (k: string, p?: Record<string, unknown>): string => (p ? `${k}:${JSON.stringify(p)}` : k);

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: '春季賽', sport: 'football', hostType: 'personal', hostDisplay: '主辦', visibility: 'public', status: 'published', hidden: false,
  regOpenAt: 11, regCloseAt: 22, firstMatchAt: 33, lastMatchAt: 44, timezone: 'Asia/Taipei', venues: [{ name: '場地一' }], liveLinks: [], stateVersion: 2,
  ...over,
});

afterEach(() => cleanup());

describe('competitionFromDoc orgs', () => {
  it('沒有、空殼、格式不對：不放 orgs 鍵', () => {
    expect(competitionFromDoc('c', raw())).not.toHaveProperty('orgs');
    expect(competitionFromDoc('c', raw({ orgs: { co: [], guide: [], sponsors: [] } }))).not.toHaveProperty('orgs');
    expect(competitionFromDoc('c', raw({ orgs: 'x' }))).not.toHaveProperty('orgs');
  });
  it('只收字串名稱與 title／major；壞資料略過；超過上限截掉', () => {
    const doc = competitionFromDoc('c', raw({
      orgs: {
        co: ['甲', 1, '  ', '乙'],
        guide: 'x',
        sponsors: [{ name: '冠', tier: 'title' }, { name: '主', tier: 'major' }, { name: '一', tier: 'gold' }, { tier: 'title' }, '字串', ...Array.from({ length: 50 }, (_, i) => ({ name: `s${i}` }))],
      },
    }));
    expect(doc?.orgs?.co).toEqual(['甲', '乙']);
    expect(doc?.orgs?.guide).toEqual([]);
    expect(doc?.orgs?.sponsors.slice(0, 3)).toEqual([{ name: '冠', tier: 'title' }, { name: '主', tier: 'major' }, { name: '一' }]);
    expect(doc?.orgs?.sponsors.length).toBeLessThanOrEqual(ORG_LIMITS.sponsors);
    // 壞資料同名：只留第一筆
    const dup = competitionFromDoc('c', raw({ orgs: { co: ['甲', '甲'], guide: [], sponsors: [{ name: '乙', tier: 'title' }, { name: '乙' }] } }));
    expect(dup?.orgs).toEqual({ co: ['甲'], guide: [], sponsors: [{ name: '乙', tier: 'title' }] });
  });
});

const sponsors = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `贊${i + 1}` }));

describe('OrgRows（首頁主辦列下面）', () => {
  it('三類都空不畫', () => {
    expect(orgsShown(undefined)).toBe(false);
    expect(orgsShown(NO_ORGS)).toBe(false);
    const { container } = render(<OrgRows ct={ct} orgs={NO_ORGS} />);
    expect(container.innerHTML).toBe('');
  });

  it('只有協辦：只有名錄列，沒有贊助板；只有贊助：沒有名錄列', () => {
    const a = render(<OrgRows ct={ct} orgs={{ co: ['新北市足委會'], guide: [], sponsors: [] }} />);
    expect(a.container.querySelector('.d2-orgs dt')?.textContent).toBe('orgCo');
    expect(a.container.querySelectorAll('.d2-orgs dt')).toHaveLength(1);
    expect(a.container.querySelector('.d2-spons')).toBeNull();
    cleanup();
    const b = render(<OrgRows ct={ct} orgs={{ co: [], guide: [], sponsors: [{ name: '晨光' }] }} />);
    expect(b.container.querySelector('.d2-orgs')).toBeNull();
    const board = b.container.querySelector('.d2-spons')!;
    expect(board.querySelector('.d2-num')?.textContent).toBe('1');
    // 只有一般贊助：不寫「一般」兩字
    expect(board.textContent).not.toContain('sponsorTierGeneral');
  });

  it('三級分列、家數、一般超過上限收起可展開', () => {
    const orgs: CompetitionOrgs = {
      co: ['甲'], guide: ['乙'],
      sponsors: [{ name: '冠一', tier: 'title' }, { name: '主一', tier: 'major' }, ...sponsors(SPONSOR_PEEK + 3)],
    };
    const { container } = render(<OrgRows ct={ct} orgs={orgs} />);
    const board = container.querySelector('.d2-spons') as HTMLElement;
    expect(board.querySelector('.d2-num')?.textContent).toBe(String(SPONSOR_PEEK + 5));
    expect(board.querySelector('.d2-spons__tier--title p')?.textContent).toBe('冠一');
    expect(board.querySelector('.d2-spons__tier--major p')?.textContent).toBe('主一');
    const general = () => board.querySelectorAll('.d2-spons__tier:not([class*="--"]) p span');
    expect(general()).toHaveLength(SPONSOR_PEEK);
    const more = within(board).getByRole('button');
    expect(more.textContent).toBe(`sponsorAll:{"n":${SPONSOR_PEEK + 3}}`);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(general()).toHaveLength(SPONSOR_PEEK + 3);
    expect(more.textContent).toBe('orgLess');
  });

  it('剛好上限不出現展開鈕', () => {
    const { container } = render(<OrgRows ct={ct} orgs={{ co: [], guide: [], sponsors: sponsors(SPONSOR_PEEK) }} />);
    expect(container.querySelector('.d2-spons__more')).toBeNull();
  });
});

function Form({ initial, onValue }: { initial: CompetitionOrgs; onValue: (v: CompetitionOrgs) => void }) {
  const [value, setValue] = useState(initial);
  return <OrgsField ct={ct} value={value} onChange={(next) => { setValue(next); onValue(next); }} />;
}

describe('OrgsField（主辦表單）', () => {
  it('加入（按鈕與 Enter）、去空白、同名不重複加、移除', () => {
    let last: CompetitionOrgs = NO_ORGS;
    render(<Form initial={NO_ORGS} onValue={(v) => { last = v; }} />);
    const input = document.getElementById('cpf-org-co') as HTMLInputElement;
    fireEvent.input(input, { target: { value: '  新北市   足委會 ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(last.co).toEqual(['新北市 足委會']);
    expect(input.value).toBe('');
    fireEvent.input(input, { target: { value: '新北市 足委會' } });
    fireEvent.click(input.closest('.cpog-add')!.querySelector('button')!);
    expect(last.co).toEqual(['新北市 足委會']);
    // 選字中按 Enter 不加
    fireEvent.input(input, { target: { value: '三重' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(last.co).toEqual(['新北市 足委會']);
    expect(document.querySelector('form')).toBeNull();
    fireEvent.click(document.querySelector('.cpco .ui-chip__remove')!);
    expect(last.co).toEqual([]);
  });

  it('打了名稱沒按加入就離開這一列：自動加入（Opus 審 P2-2）；點同一列的加入不重複加；全形轉半形', async () => {
    // 真瀏覽器裡打字與離開是不同事件循環，中間已重畫；這裡用 act 讓每個輸入後先重畫
    const type = async (el: HTMLInputElement, value: string) => { await act(() => { fireEvent.input(el, { target: { value } }); }); };
    let last: CompetitionOrgs = NO_ORGS;
    render(<Form initial={NO_ORGS} onValue={(v) => { last = v; }} />);
    const input = document.getElementById('cpf-org-guide') as HTMLInputElement;
    const other = document.getElementById('cpf-org-sponsor') as HTMLInputElement;
    await type(input, 'ＡＢＣ體育署');
    fireEvent.blur(input, { relatedTarget: other });
    expect(last.guide).toEqual(['ABC體育署']);
    const add = input.closest('.cpog-add')!.querySelector('button')!;
    await type(input, '教育部');
    fireEvent.blur(input, { relatedTarget: add });
    expect(last.guide).toEqual(['ABC體育署']);
    fireEvent.click(add);
    expect(last.guide).toEqual(['ABC體育署', '教育部']);
    // 送出鈕在頁面別處：離開時一樣加入
    await type(other, '晨光');
    fireEvent.blur(other, { relatedTarget: null });
    expect(last.sponsors).toEqual([{ name: '晨光' }]);
  });

  it('贊助商一家一列，可改級別；冠名滿 3 家時其他列的冠名選項停用；滿 40 家輸入列收起', () => {
    let last: CompetitionOrgs = NO_ORGS;
    const initial: CompetitionOrgs = { co: [], guide: [], sponsors: [{ name: 'A', tier: 'title' }, { name: 'B', tier: 'title' }, { name: 'C' }, { name: 'D' }] };
    render(<Form initial={initial} onValue={(v) => { last = v; }} />);
    const selects = () => [...document.querySelectorAll<HTMLSelectElement>('select.cpog-tier')];
    expect(selects()).toHaveLength(4);
    fireEvent.change(selects()[2]!, { target: { value: 'title' } });
    expect(last.sponsors[2]).toEqual({ name: 'C', tier: 'title' });
    const dTitle = [...selects()[3]!.options].find((o) => o.value === 'title')!;
    expect(dTitle.disabled).toBe(true);
    fireEvent.change(selects()[0]!, { target: { value: '' } });
    expect(last.sponsors[0]).toEqual({ name: 'A' });
    cleanup();
    render(<Form initial={{ co: [], guide: [], sponsors: sponsors(ORG_LIMITS.sponsors) }} onValue={() => undefined} />);
    expect(document.getElementById('cpf-org-sponsor')).toBeNull();
    expect(document.getElementById('cpf-org-co')).not.toBeNull();
  });
});

const wizard = (orgs?: CompetitionOrgs): WizardDraft => ({
  name: '春季賽', category: 'league', hostType: 'personal', hostTeamId: '', hostDisplay: '', feeNote: '',
  regOpenAt: 1, regCloseAt: 2, firstMatchAt: 3, lastMatchAt: 4, venues: [{ name: '場', address: '' }], divisions: [],
  ...(orgs ? { orgs } : {}),
});
const edit = (orgs?: CompetitionOrgs): EditDraft => ({
  name: '春季賽', category: 'league', hostType: 'personal', hostDisplay: '主', feeNote: '', contactNote: '',
  regOpen: '', regClose: '', firstMatch: '', lastMatch: '', venues: [{ name: '場', address: '' }], divisions: [], cover: null,
  ...(orgs ? { orgs } : {}),
});

describe('送出內容', () => {
  it('orgsPayload：去空白、丟空名稱、三類都空回 null', () => {
    expect(orgsPayload(undefined)).toBeNull();
    expect(orgsPayload(NO_ORGS)).toBeNull();
    expect(orgsPayload({ co: [' 甲 ', ''], guide: [], sponsors: [{ name: ' 乙 ', tier: 'major' }, { name: ' ' }] }))
      .toEqual({ co: ['甲'], guide: [], sponsors: [{ name: '乙', tier: 'major' }] });
  });

  it('建立：全空不帶 orgs 鍵（舊 cpHost 不會回 UNKNOWN_FIELD）；有填才帶', () => {
    expect(buildCreateInput(wizard())).not.toHaveProperty('orgs');
    expect(buildCreateInput(wizard(NO_ORGS))).not.toHaveProperty('orgs');
    expect(buildCreateInput(wizard({ co: ['甲'], guide: [], sponsors: [] })).orgs).toEqual({ co: ['甲'], guide: [], sponsors: [] });
  });

  it('編輯：沒變不送；改了送整份；清空送 null', () => {
    const before = edit({ co: ['甲'], guide: [], sponsors: [] });
    expect(buildUpdateInput('cp_x', before, edit({ co: ['甲'], guide: [], sponsors: [] }))).toBeNull();
    expect(buildUpdateInput('cp_x', edit(), edit(NO_ORGS))).toBeNull();
    expect(buildUpdateInput('cp_x', before, edit({ co: ['甲'], guide: [], sponsors: [{ name: '乙' }] }))?.orgs)
      .toEqual({ co: ['甲'], guide: [], sponsors: [{ name: '乙' }] });
    const cleared = buildUpdateInput('cp_x', before, edit(NO_ORGS));
    expect(cleared).toHaveProperty('orgs', null);
  });
});
