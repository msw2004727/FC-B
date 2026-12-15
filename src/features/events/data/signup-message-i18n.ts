// 報名錯誤訊息顯示層翻譯。
// 只改「畫面顯示」，不改報名流程——`data/signup.ts`、`data/signup-context.ts` 為報名鎖定域，
// 其寫死的中文 `SignupError.message` 會直接 toast 顯示。
// 這裡改用「整句中文訊息比對」的原因：
//   1) 訊息來自鎖定域資料層，部分訊息並沒有獨立的錯誤碼；
//   2) 同一個錯誤碼可能對應多種訊息（例如性別／年齡限制的各種字句）；
//   3) 用整句比對才能保證繁中輸出與原始訊息逐字相同，對照不到的訊息原樣顯示。
// 因此比對表只覆蓋「會員看得到、且需要翻譯」的已知訊息，其餘訊息原樣回傳。
import type { EventFormT } from '../components/event-form/form-i18n';

export const SIGNUP_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  '請先登入': 'detail.signupErr.loginRequired',
  '請先完善個人資料後再報名': 'detail.signupErr.profileIncomplete',
  '此活動目前無法報名': 'detail.signupMsg.unavailable',
  '活動已開始，報名已結束': 'detail.signupMsg.ended',
  '活動已於開始時間結束，無法報名': 'detail.signupMsg.started',
  '報名尚未開放，請稍後再試': 'detail.signupMsg.notOpen',
  '俱樂部限定活動，僅限該隊成員報名': 'detail.signupMsg.teamOnly',
  '請先選擇隊伍': 'detail.signupErr.teamRequired',
  '此活動不符合目前性別限制': 'detail.signupErr.genderRestricted',
  '此活動有年齡限制': 'detail.restrict.ageMsg',
  '請先確認早鳥報名扣點說明': 'detail.signupErr.earlyBirdConfirm',
  '早鳥報名僅支援本人報名': 'detail.signupErr.earlyBirdSelfOnly',
  '你已經報名這場活動': 'detail.signupMsg.alreadyRegistered',
  '登入狀態已變更，請重新操作': 'detail.signupErr.authChanged',
  '活動資料已變更，請重新載入': 'detail.signupErr.eventChanged',
  '報名前檢查資料尚未完整，請重新載入': 'detail.signupErr.contextIncomplete',
  '報名需要最新活動、使用者及認證資料': 'detail.signupErr.signupContextRequired',
  '取消需要最新活動及認證資料': 'detail.signupErr.cancelContextRequired',
  '使用者資料與登入身分不符': 'detail.signupErr.userMismatch',
  '活動已開始，無法再取消報名': 'detail.cancel.eventEnded',
  '活動已於開始時間結束，無法取消報名': 'detail.cancel.eventEndedStartTime',
  '連線逾時，請檢查網路後重新整理再試': 'detail.cancel.timeout',
  '找不到此活動': 'detail.shell.notFound',
  '用戶資料同步中，請稍後再試': 'detail.restrict.syncingMsg',
  '請先補齊生日資料後再報名': 'detail.restrict.birthdayMsg',
};

export function localizeSignupMessage(message: string, ft: EventFormT): string {
  // 只認自有屬性：伺服器訊息若剛好是 constructor 等字樣，不得取到原型上的函式。
  if (Object.prototype.hasOwnProperty.call(SIGNUP_MESSAGE_KEYS, message)) return ft(SIGNUP_MESSAGE_KEYS[message] as string);

  let m = message.match(/^(限男性報名|限女性報名)，請先到個人資料填寫性別$/);
  if (m) {
    const detail = ft(m[1] === '限男性報名' ? 'detail.restrict.maleOnly' : 'detail.restrict.femaleOnly');
    return ft('detail.restrict.genderMissing', { detail });
  }

  m = message.match(/^(限男性報名|限女性報名)，目前無法報名$/);
  if (m) {
    const detail = ft(m[1] === '限男性報名' ? 'detail.restrict.maleOnly' : 'detail.restrict.femaleOnly');
    return ft('detail.restrict.genderMismatch', { detail });
  }

  m = message.match(/^此活動限 (\d+) 歲以上報名$/);
  if (m) {
    return ft('detail.restrict.minAgeMsg', { n: m[1] ?? '' });
  }

  m = message.match(/^所選夥伴不符合此活動的(男性限制|女性限制)$/);
  if (m) {
    const label = ft(m[1] === '男性限制' ? 'detail.signupErr.maleLimit' : 'detail.signupErr.femaleLimit');
    return ft('detail.signupErr.partnerGender', { label });
  }

  m = message.match(/^(.+) 不符合此活動的(男性限制|女性限制)$/);
  if (m) {
    const label = ft(m[2] === '男性限制' ? 'detail.signupErr.maleLimit' : 'detail.signupErr.femaleLimit');
    return ft('detail.signupErr.namedPartnerGender', { name: m[1] ?? '', label });
  }

  return message;
}
