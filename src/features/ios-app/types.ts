// iPhone App 功能通道（window.webkit.messageHandlers.toosterxApp）的型別。只有型別，不進打包。
// 格式以 App 端為準；名稱與欄位只能增加，不改、不刪。

export interface AppHandler {
  postMessage(message: unknown): Promise<unknown>;
}

export type AppWindow = Window & {
  webkit?: { messageHandlers?: { toosterxApp?: AppHandler } };
  fcbIosApp?: unknown;
};

export interface AppReply {
  ok?: boolean;
  reason?: string;
  features?: unknown;
  result?: unknown;
  installed?: unknown;
  // push.status
  permission?: unknown;
  enabled?: unknown;
  refresh?: unknown;
  // push.enable：只能轉交後端，不可記錄或存下
  token?: unknown;
  releaseHash?: unknown;
  appVersion?: unknown;
}
