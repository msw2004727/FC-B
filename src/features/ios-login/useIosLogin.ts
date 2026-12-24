import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { getIosLoginView, openIosLogin, subscribeIosLogin, type IosLoginView } from './controller';

/** 登入框掛載時開始、卸載時結束；onClose 可以每次重繪都不同。 */
export function useIosLogin(onClose: () => void): IosLoginView {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [view, setView] = useState(getIosLoginView);
  // 先訂閱再打開，第一個畫面就是正確狀態
  useLayoutEffect(() => subscribeIosLogin(() => setView(getIosLoginView())), []);
  useLayoutEffect(() => openIosLogin(() => closeRef.current()), []);
  return view;
}
