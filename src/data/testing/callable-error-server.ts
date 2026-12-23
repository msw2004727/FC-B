// 測試用：本機假的 Functions 伺服器，讓測試走真的 firebase/functions SDK（手寫的假錯誤不會有 SDK 加的狀態碼尾巴）。
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';

/** 伺服器 HttpsError 的狀態名 → HTTP 狀態碼（firebase-functions 的對照）。 */
const HTTP_STATUS = {
  INVALID_ARGUMENT: 400,
  FAILED_PRECONDITION: 400,
  UNAUTHENTICATED: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  ALREADY_EXISTS: 409,
  RESOURCE_EXHAUSTED: 429,
} as const;

export interface CallableErrorReply {
  status: keyof typeof HTTP_STATUS;
  message: string;
  details?: unknown;
}

export interface CallableErrorServer {
  functions: Functions;
  /** 依序收到的 Callable 名稱；每次 reply() 清空。 */
  calls: string[];
  reply(next: CallableErrorReply): void;
  close(): Promise<void>;
}

export async function startCallableErrorServer(): Promise<CallableErrorServer> {
  let current: CallableErrorReply = { status: 'FAILED_PRECONDITION', message: 'NOT_CONFIGURED' };
  const calls: string[] = [];
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls.push(String(req.url).split('/').pop() ?? '');
      res.writeHead(HTTP_STATUS[current.status], { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify({ error: current }));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const app = initializeApp({ projectId: 'demo-callable-error', apiKey: 'demo', appId: 'demo' }, `callable-error-${Date.now()}`);
  const functions = getFunctions(app, 'asia-east1');
  connectFunctionsEmulator(functions, '127.0.0.1', (server.address() as AddressInfo).port);
  return {
    functions,
    calls,
    reply(next) {
      current = next;
      calls.length = 0;
    },
    async close() {
      await deleteApp(app);
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    },
  };
}
