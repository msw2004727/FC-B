import { describe, expect, it } from 'vitest';
import { applyFormPatch, autoEndTime, buildAutoTitle, shortenLocation, startCreateForm, weekdayLabel } from './event-form-autofill';
import { detectRegion } from './event-region-detect';
import { createDefaultFormState, EVENT_TITLE_LIMIT, REGION_MAP, type EventFormState } from './event-form-model';
import { SPORTS } from './sports';
import { TW_DISTRICTS } from './tw-districts';

const start = (initial: Partial<EventFormState> = {}): EventFormState => startCreateForm(createDefaultFormState(), initial);
const run = (state: EventFormState, ...patches: Partial<EventFormState>[]): EventFormState => patches.reduce(applyFormPatch, state);

describe('autoEndTime：開始＋2 小時，不跨日', () => {
  it.each([
    ['19:00', '21:00'], ['09:30', '11:30'], ['21:59', '23:59'], ['22:00', '23:59'], ['23:30', '23:59'], ['00:00', '02:00'],
    ['', ''], ['9:00', ''],
  ])('%s → %s', (from, to) => expect(autoEndTime(from)).toBe(to));
});

describe('buildAutoTitle：星期＋地點＋運動', () => {
  it('星期用台北日期，不受裝置時區影響', () => {
    expect(weekdayLabel('2027-01-02')).toBe('週六');
    expect(weekdayLabel('2027-01-03')).toBe('週日');
    expect(weekdayLabel('')).toBe('');
    expect(weekdayLabel('2027-02-30')).toBe('');
  });

  it.each([
    ['2027-01-02', '大安運動中心', 'football', '週六 大安運動中心 足球'],
    ['', '大安運動中心', 'football', '大安運動中心 足球'],
    ['2027-01-02', '', 'football', '週六 足球'],
    ['', '', 'football', '足球'],
    ['2027-01-02', '大安運動中心', '', '週六 大安運動中心'],
    ['', '', '', ''],
    ['2027-01-02', '台北市大安區辛亥路三段55號大安運動中心', 'basketball', '週六 大安運動中心 籃球'],
    ['2027-01-02', '106 台北市大安區辛亥路三段55號', 'football', '週六 辛亥路三段55號 足球'],
    ['2027-01-02', '新北市板橋區文化路一段188巷44號3樓', 'football', '週六 文化路一段 足球'],
    ['2027-01-02', '臺中市北屯區崇德路二段100號 極限足球場 A場', 'football', '週六 極限足球場 A場 足球'],
    ['2027-01-02', '大安運動中心（3樓綜合球場，請走側門）', 'football', '週六 大安運動中心 足球'],
    ['2027-01-02', '國立臺灣師範大學公館校區體育館羽球場', 'badminton', '週六 國立臺灣師範大學 羽球'],
    ['2027-01-02', 'Taipei Main Station Arena', 'football', '週六 Taipei 足球'],
    ['2027-01-02', '這是一個完全沒有分隔也沒有詞尾的超長地點名稱', 'football', '週六 足球'],
    ['2027-01-02', '新北市立新莊體育場田徑場', 'football', '週六 新北市立新莊體育場 足球'],
    ['2027-01-02', '臺北市立大學天母校區足球場', 'football', '週六 臺北市立大學天母校區 足球'],
    ['2027-01-02', '高雄市立楠梓高級中學操場', 'football', '週六 高雄市立楠梓高級中學 足球'],
    ['2027-01-02', 'https://maps.app.goo.gl/AbCdEf123', 'football', '週六 足球'],
    ['2027-01-02', '大安運動中心 https://maps.app.goo.gl/AbC', 'football', '週六 大安運動中心 足球'],
    ['2027-01-02', '海邊餐酒館', 'restaurant', '週六 海邊餐酒館 餐廳'],
  ])('%s／%s／%s → %s', (dateVal, location, sportTag, title) => {
    expect(buildAutoTitle({ dateVal, location, sportTag })).toBe(title);
  });

  it('任何運動配長地點都不超過名稱上限', () => {
    for (const { sportTag } of SPORTS) {
      for (const location of ['台北市大安運動中心', '新北市板橋區文化路一段188巷44號板橋國民運動中心', 'a'.repeat(40)]) {
        expect(buildAutoTitle({ dateVal: '2027-01-02', location, sportTag }).length).toBeLessThanOrEqual(EVENT_TITLE_LIMIT);
      }
    }
  });

  it.each([
    ['台北市大安運動中心', '大安運動中心'], ['臺中市 極限足球場', '極限足球場'], ['台灣台北市大安森林公園', '大安森林公園'], ['台北市民生社區活動中心', '民生社區活動中心'],
    // 去掉就只剩通稱、剩半截字或什麼都不剩：保留縣市
    ['台中市體育館', '台中市體育館'], ['高雄市運動公園', '高雄市運動公園'], ['台北市網球中心', '台北市網球中心'], ['台北市民廣場', '台北市民廣場'],
    ['台中市場', '台中市場'], ['台北市', '台北市'], ['高雄市立體育場', '高雄市立體育場'],
    ['台中市政公園', '台中市政公園'], ['台北市場足球場', '台北市場足球場'], ['台北市中心', '台北市中心'], ['台北市政府', '台北市政府'], ['台中市區球場', '台中市區球場'],
    ['台北市活動中心', '台北市活動中心'], ['台中市北區', '台中市北區'], ['台中市1號球場', '台中市1號球場'], ['台北市(大安森林)', '台北市(大安森林)'],
    // 三、五開頭的地名、縣市後有標點
    ['新北市三重綜合體育場', '三重綜合體育場'], ['高雄市三民區籃球場', '三民區籃球場'], ['台中市五權國中', '五權國中'], ['新北市五股區球場', '五股區球場'],
    ['台北市，大安運動中心', '大安運動中心'], ['台北市-大安運動中心', '大安運動中心'],
    // 沒寫「市／縣」的是地名的一部分，不動
    [' 台中公園 ', '台中公園'], ['大安運動中心', '大安運動中心'],
  ])('縣市 %s → %s', (from, to) => expect(shortenLocation(from, 10)).toBe(to));
});

describe('TW_DISTRICTS', () => {
  it('22 縣市與 REGION_MAP 完全相同、368 個鄉鎮市區、縣市內不重複', () => {
    expect(TW_DISTRICTS.map(([city]) => city).sort()).toEqual(Object.values(REGION_MAP).flat().sort());
    expect(TW_DISTRICTS.flatMap(([, list]) => list)).toHaveLength(368);
    for (const [city, list] of TW_DISTRICTS) {
      expect(new Set(list).size, city).toBe(list.length);
      for (const name of list) expect(name).toMatch(/^[\u4e00-\u9fff]{1,3}[區鎮鄉市]$/);
    }
  });
});

describe('detectRegion', () => {
  it('每個唯一的鄉鎮市區全名都對到自己的縣市', () => {
    const owners = new Map<string, string[]>();
    for (const [city, list] of TW_DISTRICTS) for (const name of list) owners.set(name, [...(owners.get(name) ?? []), city]);
    for (const [name, cities] of owners) {
      const found = detectRegion(`${name}運動場`);
      if (cities.length === 1) expect(found?.cities, name).toEqual(cities);
      else expect(found, name).toBeNull();
    }
  });

  it.each([
    ['台北市大安運動中心', '北部', ['台北市']],
    ['臺北市 大安區', '北部', ['台北市']],
    ['臺中市大安區', '中部', ['台中市']],
    ['台中東區運動場', '中部', ['台中市']],
    ['板橋國民運動中心', '北部', ['新北市']],
    ['中壢光明公園', '北部', ['桃園市']],
    ['高雄鳳山體育館', '南部', ['高雄市']],
    ['信義鄉公所', '中部', ['南投縣']],
    ['新竹東區', '北部', ['新竹市']],
    ['新竹體育館', '北部', ['新竹市', '新竹縣']],
    ['嘉義公園', '南部', ['嘉義市', '嘉義縣']],
    ['台北 板橋體育場', '北部', ['台北市', '新北市']],
    ['花蓮德興棒球場', '東部&外島', ['花蓮縣']],
    ['馬祖南竿', '東部&外島', ['連江縣']],
    ['桃園縣中壢市', '北部', ['桃園市']],
    ['台中市台北路 1 號', '中部', ['台中市']],
    ['台中三民國中', '中部', ['台中市']],
    ['南投信義鄉', '中部', ['南投縣']],
    ['捷運台北車站', '北部', ['台北市']],
    ['國立台北大學', '北部', ['台北市']],
    ['106 台北大安運動中心', '北部', ['台北市']],
    ['極限足球場（板橋店）', '北部', ['新北市']],
    ['林口新市區足球場', '北部', ['新北市']],
    ['台北河濱公園', '北部', ['台北市']],
    ['高雄鳳山溪', '南部', ['高雄市']],
  ])('%s → %s %j', (location, region, cities) => {
    expect(detectRegion(location)).toEqual({ region, cities });
  });

  it.each([
    '', '   ', '大安運動中心', '大安區', '中正紀念堂', '東區籃球場', '信義區', '仁愛國小', '和平籃球館', '成功大學', '三民國中', '光復國小',
    '基隆路二段 100 號', '板橋路 5 號', '高雄一路', '河濱公園 3 號球場', '台中 鳳山區',
    // 只是剛好含有同樣的字
    '舞台中央', '看台中間', '舞台東側', '陽台東側', '看台北側', '國光大社區籃球場', '遠雄大社區', '森林園區', '華山森林園區', '森林內球場',
    '國泰武道館', '汽車城', '鹽水游泳池', '中央花壇', '小橋頭', '杉林溪', '後壁湖', '鳳山溪', '基隆河河濱公園', '基隆河濱公園',
    '大雅國小', '內埔國小', '鳳林國小', '北投國小', '土城高中', '土城高級中學',
  ])('%j 判斷不出，不猜', (location) => {
    expect(detectRegion(location)).toBeNull();
  });

  it('寫了好幾個縣市：開頭那個為準，開頭不是縣市就不猜', () => {
    expect(detectRegion('台北市（原高雄市隊主場）')?.cities).toEqual(['台北市']);
    expect(detectRegion('介於台北市與高雄市')).toBeNull();
  });
});

describe('applyFormPatch：自動值與手動值', () => {
  it('新建：逐欄填寫時名稱、結束時間、地區跟著帶入', () => {
    let state = start({ sportTag: 'football' });
    expect(state).toMatchObject({ title: '足球', endTime: '', region: '', cities: [] });
    state = run(state, { dateVal: '2027-01-02' }, { startTime: '19:00' }, { location: '台北市大安運動中心' });
    expect(state).toMatchObject({ title: '週六 大安運動中心 足球', endTime: '21:00', region: '北部', cities: ['台北市'] });
    state = run(state, { dateVal: '2027-01-03' }, { startTime: '22:30' }, { location: '鳳山體育館' });
    expect(state).toMatchObject({ title: '週日 鳳山體育館 足球', endTime: '23:59', region: '南部', cities: ['高雄市'] });
  });

  it('名稱手動改過就不再覆蓋；清空先留空，之後恢復自動', () => {
    let state = run(start({ sportTag: 'football' }), { title: '老朋友踢球' }, { location: '大安運動中心' });
    expect(state.title).toBe('老朋友踢球');
    state = run(state, { title: '' });
    expect(state.title).toBe('');
    expect(run(state, {}).title).toBe('大安運動中心 足球');
    expect(run(state, { title: '新' }, {}).title).toBe('新');
  });

  it('結束時間手動改過就不再動；清空後恢復自動', () => {
    let state = run(start(), { startTime: '19:00' }, { endTime: '22:00' }, { startTime: '18:00' });
    expect(state.endTime).toBe('22:00');
    state = run(state, { endTime: '' });
    expect(state.endTime).toBe('');
    expect(run(state, { startTime: '17:00' }).endTime).toBe('19:00');
  });

  it('地區：判斷不出就清空；手動選過（地區或縣市）就不再覆蓋', () => {
    let state = run(start(), { location: '台北市大安運動中心' }, { location: '大安運動中心' });
    expect(state).toMatchObject({ region: '', cities: [] });
    state = run(state, { region: '中部', cities: ['台中市'] }, { location: '高雄市立體育場' });
    expect(state).toMatchObject({ region: '中部', cities: ['台中市'] });
    state = run(start(), { location: '台北市' }, { cities: ['台北市', '新北市'] }, { location: '高雄市' });
    expect(state.cities).toEqual(['台北市', '新北市']);
  });

  it('範本：有帶的值視為手動；範本沒帶的欄位照舊自動', () => {
    let state = run(start({ sportTag: 'football' }), { title: '週三夜踢', location: '台中市三村公園', region: '中部', cities: ['台中市'] });
    state = run(state, { dateVal: '2027-01-02' }, { startTime: '19:00' }, { location: '高雄市' });
    expect(state).toMatchObject({ title: '週三夜踢', region: '中部', endTime: '21:00' });
    // 舊範本沒有地區：用範本的地點判斷，不留舊值。
    state = run(start(), { location: '花蓮市德興棒球場', region: '', cities: [] });
    expect(state).toMatchObject({ region: '東部&外島', cities: ['花蓮縣'] });
  });

  it('編輯舊活動（auto=null）：只合併改到的欄位', () => {
    const editing: EventFormState = { ...createDefaultFormState(), auto: null, title: '舊名稱', endTime: '12:00', region: '中部', cities: ['台中市'] };
    expect(run(editing, { location: '高雄市', startTime: '08:00', dateVal: '2027-01-02' }, {}))
      .toEqual({ ...editing, location: '高雄市', startTime: '08:00', dateVal: '2027-01-02' });
  });
});
