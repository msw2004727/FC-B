// iOS App 啟動時要裝的東西（App.tsx 只在 iOS App 內載入）：登入接點，以及回傳同意框元件。
import { loadAppleFlag } from './apple-flag';
import { installIosLogin } from './bridge';
import { IosConsentGate } from './IosConsentGate';

export function startIosApp(): typeof IosConsentGate {
  installIosLogin();
  // 先讀好，開登入框時 Apple 鈕不會晚出現
  void loadAppleFlag();
  return IosConsentGate;
}
