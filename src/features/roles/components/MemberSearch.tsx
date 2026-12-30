// 搜尋會員。輸入第一個字才開始讀名單（沿用用戶管理的載入方式）。
import { useState } from 'preact/hooks';
import type { AdminUser } from '@/features/admin-users/data/admin-users-model';
import { canGrantTo, roleName } from '../data/perm-model';
import { Empty, Loading, Retry, Row, Search, Tag } from './bits';
import { useGrantUsers } from './use-grant-users';

export function MemberSearch({ action, anyone = false, onPick, children }: {
  action: string;
  /** 總管也能選（查權限用）；個別授權不行。 */
  anyone?: boolean;
  onPick: (user: AdminUser) => void; children?: preact.ComponentChildren;
}) {
  const [query, setQuery] = useState('');
  const users = useGrantUsers(true, query);
  const names = users.users.map(user => user.name);
  return <>
    <Search label="搜尋會員" value={query} onInput={setQuery} />
    {!query.trim() ? children : users.failed ? <Retry onRetry={users.retry} />
      : users.busy && !users.users.length ? <Loading />
      : !users.users.length && !users.hasMore ? <Empty>找不到這位會員</Empty>
      : <div class="rcf-card">
        {users.users.map(user => <Row key={user._docId} title={<>{user.name || '未命名'}<Tag tone="gray">{roleName(user.role || 'user')}</Tag></>}
          detail={names.indexOf(user.name) !== names.lastIndexOf(user.name) ? `同名，代號末 4 碼 ${user.uid.slice(-4)}` : undefined}>
          {anyone || canGrantTo(user.role || 'user')
            ? <button type="button" class="rcf-btn acc" onClick={() => onPick(user)}>{action}</button>
            : <Tag tone="gray">不能調整</Tag>}
        </Row>)}
        {users.hasMore && <button type="button" class="rcf-btn rcf-more" disabled={users.busy} onClick={users.more}>{users.busy ? '載入中…' : '載入更多'}</button>}
      </div>}
  </>;
}
