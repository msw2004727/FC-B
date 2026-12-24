// 個人頁編輯入口（T-019 第 2 段起改為照 A 的 legacy modal；ProfilePage 與建立活動入口仍由這裡載入）。
// M-123 IdentityEditor、M-127 PeopleEditor 已移除（改由 LegacyIdentityCard、LegacyCompanionsCard 行內編輯）；
// M-128 子女卡移除；M-130 首次登入與社群連結改用 LegacyFirstLoginModal／LegacySocialLinkModal。
import { useAppleMember } from '@/data/apple-member';
import { clearAppleName, readAppleName } from '@/data/apple-name';
import { missingSignupProfile, type SignupProfileGap } from '@/features/events/data/signup-gate';
import type { UserProfile } from '../data/profile-model';
import { checkNickname } from '../data/profile-writes';
import { useWebPushT } from '../web-push/i18n';
import { objectValue, stringValue, type Platform } from './shared';
import { hasBirthday, LegacyFirstLoginModal, type LegacyFirstLoginModalProps } from '../components/legacy/LegacyFirstLoginModal';
import { LegacySocialLinkModal } from '../components/legacy/LegacySocialLinkModal';

type Saved = (patch: Record<string, unknown>) => void;

/** 基本門檻沒過才自動跳；性別、生日、地區空著不再每次問。Apple 會員多看暱稱：還是預設的「新會員」（或沒有）就要填。 */
export function needsFirstLogin(profile: UserProfile, apple = false): boolean {
  return missingSignupProfile(profile).length > 0
    || (apple && 'problem' in checkNickname(profile['displayName']));
}

/** 賽事名單導來補生日（/profile?need=birthday）時用。 */
export const needsBirthday = (profile: UserProfile): boolean => !hasBirthday(stringValue(profile['birthday']));

interface FirstLoginEditorProps {
  uid: string;
  profile: UserProfile;
  /** 從活動打開時缺的項目；個人頁只有從賽事名單來補生日時才帶。 */
  needs?: readonly SignupProfileGap[];
  onClose: () => void;
  onSaved: Saved;
}

export function FirstLoginEditor(props: FirstLoginEditorProps) {
  const apple = useAppleMember(props.uid);
  if (apple === null) return null;
  return apple ? <AppleFirstLogin {...props} /> : <FirstLoginForm {...props} />;
}

/** 多一欄暱稱、不問電子郵件。Apple 給的姓名只在暱稱還是預設時拿來預填；存好或按稍後就丟掉。 */
function AppleFirstLogin(props: FirstLoginEditorProps) {
  const { uid, profile, needs, onClose, onSaved } = props;
  const text = useWebPushT();
  if (!text) return null;
  const current = checkNickname(profile['displayName']);
  return (
    <FirstLoginForm
      {...props}
      nickname={{ initial: 'name' in current ? current.name : readAppleName(uid) ?? '', text }}
      onSaved={(patch) => onSaved('displayName' in patch ? { ...patch, name: patch['displayName'] } : patch)}
      onClose={() => {
        // 只補活動要的那一欄時沒有問暱稱，姓名留著給之後的首次登入預填。
        if (!needs?.length || needs.includes('base')) clearAppleName();
        onClose();
      }}
    />
  );
}

function FirstLoginForm({
  uid,
  profile,
  needs,
  nickname,
  onClose,
  onSaved,
}: FirstLoginEditorProps & { nickname?: LegacyFirstLoginModalProps['nickname'] }) {
  // 等外語字典到了再畫，免得先閃繁中。
  if (!useWebPushT()) return null;
  // M-130：照 A #first-login-modal（profile-complete-modal），寫入仍走 saveFirstLoginProfile。
  return (
    <LegacyFirstLoginModal
      uid={uid}
      initial={{
        gender: stringValue(profile['gender']),
        birthday: stringValue(profile['birthday']),
        region: stringValue(profile['region']),
        email: stringValue(profile['email']),
      }}
      nickname={nickname}
      needs={needs}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

export function SocialEditor({
  uid,
  profile,
  platform,
  onClose,
  onSaved,
}: {
  uid: string;
  profile: UserProfile;
  platform: Platform;
  onClose: () => void;
  onSaved: Saved;
}) {
  // M-130：照 A #social-link-modal（網址前綴列），寫入仍走 saveSocialLink／clearSocialLink。
  return (
    <LegacySocialLinkModal
      uid={uid}
      platform={platform}
      socialLinks={objectValue(profile['socialLinks'])}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
