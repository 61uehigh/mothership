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
  "secretary.name": "Secretary",
  "secretary.openFailed": "Could not open the secretary",
  "secretary.empty": "Tell the secretary what you need. It gives the work to the right team and tells you what came of it.",
  "secretary.newConversation": "New conversation",
  "secretary.newConversationTitle": "The secretary forgets the conversation so far and carries on from its notes. The conversation stays here as history. A change to the secretary's settings applies from here.",
  "secretary.newConversationFailed": "Could not start a new conversation",
  "secretary.row.notStarted": "Tell it what you need; it gives teams the work",
  "secretary.row.waiting.one": "{count} question waits for you",
  "secretary.row.waiting.other": "{count} questions wait for you",
  "secretary.row.working": "Working",
  "secretary.row.idle": "Ready",
  "secretary.board.label": "Teams and what they are doing",
  "secretary.board.idle": "idle",
  "secretary.board.noTeams": "No teams yet. The secretary gives work to teams, so make one first.",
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
  "secretary.name": "비서",
  "secretary.openFailed": "비서를 열지 못했습니다",
  "secretary.empty": "필요한 일을 비서에게 말하세요. 맞는 팀에 맡기고 결과를 정리해 알려 줍니다.",
  "secretary.newConversation": "새 대화",
  "secretary.newConversationTitle": "비서가 지금까지의 대화를 잊고 자기 메모에서 이어 갑니다. 대화는 기록으로 남습니다. 비서 설정을 바꿨다면 이때 적용됩니다.",
  "secretary.newConversationFailed": "새 대화를 시작하지 못했습니다",
  "secretary.row.notStarted": "필요한 일을 말하면 팀에 맡깁니다",
  "secretary.row.waiting.one": "질문 {count}개가 기다립니다",
  "secretary.row.waiting.other": "질문 {count}개가 기다립니다",
  "secretary.row.working": "일하는 중",
  "secretary.row.idle": "대기 중",
  "secretary.board.label": "팀별 상태",
  "secretary.board.idle": "한가함",
  "secretary.board.noTeams": "아직 팀이 없습니다. 비서는 팀에 일을 맡기므로 먼저 팀을 만드세요.",
};
