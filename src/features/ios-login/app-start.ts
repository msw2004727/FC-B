// iOS App 啟動時要裝的東西（App.tsx 只在 iOS App 內載入）：登入接點，以及回傳同意框元件。
import { installIosLogin } from './bridge';
import { IosConsentGate } from './IosConsentGate';

export function startIosApp(): typeof IosConsentGate {
  installIosLogin();
  return IosConsentGate;
}
