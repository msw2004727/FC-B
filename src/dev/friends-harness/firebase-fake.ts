// 截圖台：不初始化 Firebase SDK，db 是假的（firestore-fake 只看 path）。
export * from '../../data/firebase';

const FAKE = { app: {}, db: { __fakeDb: true }, auth: { currentUser: null }, functions: {} } as never;

export function getFirebase(): Promise<never> {
  return Promise.resolve(FAKE);
}
export function getFirebaseCore(): Promise<never> {
  return Promise.resolve(FAKE);
}
export function trackPublicRead<T>(read: Promise<T>): Promise<T> {
  return read;
}
