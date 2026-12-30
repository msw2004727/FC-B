import { beforeEach, expect, it } from 'vitest';

import { emit } from '@/core/events';

import { clearAppleName, readAppleName, setAppleName } from './apple-name';

beforeEach(clearAppleName);

it.each([
  ['  王 小明\n', '王 小明'], ['甲\n乙', '甲 乙'], ['好'.repeat(41), '好'.repeat(40)], ['a'.repeat(39) + '😀', 'a'.repeat(39)],
  ['   ', null], ['', null], [null, null], [undefined, null], [{ a: 1 }, null],
])('%j → %j', (raw, name) => {
  setAppleName('U1', raw);
  expect(readAppleName('U1')).toBe(name);
});

it('只給同一個會員；換人或登出就清掉，不進本機儲存', () => {
  setAppleName('U1', '假名');
  expect(readAppleName('U2')).toBeNull();
  emit('auth:changed', { uid: 'U1' });
  expect(readAppleName('U1')).toBe('假名');
  expect(localStorage.length + sessionStorage.length).toBe(0);
  emit('auth:changed', { uid: null });
  expect(readAppleName('U1')).toBeNull();
  setAppleName('U1', '假名');
  emit('auth:changed', { uid: 'U2' });
  expect(readAppleName('U1')).toBeNull();
});
