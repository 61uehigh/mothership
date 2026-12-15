/**
 * ### teamsEn
 *
 * The Teams section: teams, the work given to them, and their sub-agents.
 */
export const teamsEn = {
  "teams.pane.manage": "Manage teams",
  "teams.pane.manageTitle": "Make and change teams in Settings",
  "teams.pane.reading": "Reading your teams…",
  "teams.pane.empty": "No teams yet. A team is a lead, a charter, and notes for a project or a function you keep giving work to.",
  "teams.pane.create": "Create a team",
  "teams.pane.noWork": "No work yet. Give it some with +.",
  "teams.pane.noWorkClosed": "No work in the list.",
  "teams.pane.giveWork": "Give {name} work",
  "teams.pane.giveWorkTitle": "New work for this team",
  "teams.pane.paused": "Paused",
  "teams.pane.archived": "Archived",
  "teams.pane.removedTeam": "Removed team",
  "teams.pane.removedTeamTitle": "This work's team is no longer in teams.json",
  "teams.summary.none": "No work",
  "teams.summary.working": "{count} working",
  "teams.summary.needsYou.one": "{count} needs you",
  "teams.summary.needsYou.other": "{count} need you",
  "teams.summary.idle": "{count} idle",
} as const;

/**
 * ### teamsKo
 *
 * Korean for {@link teamsEn}.
 */
export const teamsKo: Record<keyof typeof teamsEn, string> = {
  "teams.pane.manage": "팀 관리",
  "teams.pane.manageTitle": "설정에서 팀을 만들고 고칩니다",
  "teams.pane.reading": "팀을 읽는 중…",
  "teams.pane.empty": "아직 팀이 없습니다. 팀은 계속 일을 맡기는 프로젝트나 기능 하나의 리드, 담당 범위, 메모입니다.",
  "teams.pane.create": "팀 만들기",
  "teams.pane.noWork": "아직 업무가 없습니다. +로 맡기세요.",
  "teams.pane.noWorkClosed": "목록에 업무가 없습니다.",
  "teams.pane.giveWork": "{name}에 업무 맡기기",
  "teams.pane.giveWorkTitle": "이 팀에 새 업무",
  "teams.pane.paused": "멈춤",
  "teams.pane.archived": "보관됨",
  "teams.pane.removedTeam": "없어진 팀",
  "teams.pane.removedTeamTitle": "이 업무의 팀이 teams.json에 더 이상 없습니다",
  "teams.summary.none": "업무 없음",
  "teams.summary.working": "{count}개 진행 중",
  "teams.summary.needsYou.one": "{count}개 확인 필요",
  "teams.summary.needsYou.other": "{count}개 확인 필요",
  "teams.summary.idle": "{count}개 대기",
};
