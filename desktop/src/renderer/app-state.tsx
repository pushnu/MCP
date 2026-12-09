import { createContext, useContext } from "react";
import type { MailItem } from "./api/types";

export type Route =
  | { name: "work" }
  /** 메일에서 일정 찾기. candidateId가 있으면 그 후보를 바로 연다("열고 수정"). */
  | { name: "findSchedule"; sourceId: string | null; candidateId?: string }
  /** 분석한 메일로 서류 준비 상태를 보고 초안을 만든다(D-01~D-05). */
  | { name: "prepare"; analysisId: string; sourceTitle: string }
  | { name: "schedule" }
  | { name: "compose"; date: string }
  | { name: "files" }
  | { name: "trash" }
  | { name: "history" }
  | { name: "notifications" }
  | { name: "settings" };

export type MenuKey = "work" | "schedule" | "files" | "history" | "notifications" | "settings";

export function menuOf(route: Route): MenuKey {
  switch (route.name) {
    case "work":
    case "findSchedule":
    case "prepare":
      return "work";
    case "schedule":
    case "compose":
      return "schedule";
    case "files":
    case "trash":
      return "files";
    case "history":
      return "history";
    case "notifications":
      return "notifications";
    case "settings":
      return "settings";
  }
}

/** 작업(메일) 화면의 검색 상태. 일정 찾기에 갔다 돌아와도 남아 있게 앱이 들고 있는다. */
export interface MailState {
  keywords: string;
  hasAttachment: boolean;
  searchedKeywords: string | null;
  items: MailItem[];
  nextCursor: string | null;
  selectedMessageId: string | null;
  selectedSourceId: string | null;
}

export const EMPTY_MAIL_STATE: MailState = {
  keywords: "",
  hasAttachment: false,
  searchedKeywords: null,
  items: [],
  nextCursor: null,
  selectedMessageId: null,
  selectedSourceId: null,
};

export interface AppState {
  route: Route;
  go(route: Route): void;
  /** 이번 앱 실행이 시작된 시각(UTC ISO). 처리 기록과 '이번 실행' 표시에 쓴다. */
  startedAt: string;
  aiConfigured: boolean;
  /** 이번 실행 중 저장한 일정 후보 ID(달력의 '이번 실행의 초안'). */
  savedCandidateIds: string[];
  markSaved(candidateId: string): void;
  mail: MailState;
  setMail(update: (prev: MailState) => MailState): void;
  /** 읽지 않은 알림 수(I-01·I-02 응답의 unreadCount). 사이드바에 보여준다. */
  unreadCount: number;
  setUnreadCount(count: number): void;
  /** 보관함을 잠그고 잠금 해제 화면으로 간다. */
  locked(): void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (ctx === null) throw new Error("AppContext가 없습니다.");
  return ctx;
}
