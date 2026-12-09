import bell from "../assets/icons/bell.svg";
import calendar from "../assets/icons/calendar.svg";
import findSchedule from "../assets/icons/find-schedule.svg";
import folder from "../assets/icons/folder.svg";
import history from "../assets/icons/history.svg";
import search from "../assets/icons/search.svg";
import settings from "../assets/icons/settings.svg";
import work from "../assets/icons/work.svg";

// Figma "화면 구성 요소 › 원본 아이콘"에서 받은 SVG를 그대로 쓴다. bell은 Figma에 없어 같은 선 굵기·색으로 그렸다.
const ICONS = { work, calendar, folder, history, settings, search, findSchedule, bell } as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  return <img className="icon" src={ICONS[name]} alt="" aria-hidden="true" />;
}
