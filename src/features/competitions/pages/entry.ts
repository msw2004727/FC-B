// 十六個頁面同一個 chunk。入口只留一次動態 import，避免每條路由各帶一份預載清單。
export { default as NewCompetitionPage } from './NewCompetitionPage';
export { default as CompetitionManagePage } from './CompetitionManagePage';
export { default as JoinRosterPage } from './JoinRosterPage';
export { default as AddRosterPage } from './AddRosterPage';
export { default as RosterPage } from './RosterPage';
export { default as CompetitionDetailPage } from './CompetitionDetailPage';
export { default as HostSchedulePage } from './HostSchedulePage';
export { default as HostMatchesPage } from './HostMatchesPage';
export { default as ScoringPage } from './ScoringPage';
export { default as LiveMatchPage } from './LiveMatchPage';
export { default as StaffPage } from './StaffPage';
export { default as StaffAssignPage } from './StaffAssignPage';
export { default as ScorerMatchesPage } from './ScorerMatchesPage';
export { default as StaffInvitePage } from './StaffInvitePage';
export { default as InviteAcceptPage } from './InviteAcceptPage';
export { default as CompetitionRulesPage } from './CompetitionRulesPage';
