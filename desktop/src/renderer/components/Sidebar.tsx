import { menuOf, useApp, type MenuKey, type Route } from "../app-state";
import { Icon, type IconName } from "./Icon";

const MAIN_MENU: { key: MenuKey; label: string; icon: IconName; route: Route }[] = [
  { key: "work", label: "작업", icon: "work", route: { name: "work" } },
  { key: "schedule", label: "일정", icon: "calendar", route: { name: "schedule" } },
  { key: "files", label: "내 자료", icon: "folder", route: { name: "files" } },
  { key: "history", label: "처리 기록", icon: "history", route: { name: "history" } },
];

/** Figma "사이드바": 로고, 주 메뉴 4개, 아래쪽 설정. */
export function Sidebar() {
  const { route, go } = useApp();
  const current = menuOf(route);
  return (
    <nav className="sidebar" aria-label="주 메뉴">
      <div className="sidebar-top">
        <div className="brand">
          <span className="brand-name">RObY</span>
          <span className="brand-sub">로비</span>
        </div>
        <div className="menu">
          {MAIN_MENU.map((m) => (
            <button
              key={m.key}
              type="button"
              className="menu-item"
              aria-current={current === m.key ? "page" : undefined}
              onClick={() => go(m.route)}
            >
              <Icon name={m.icon} />
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="menu-item"
        aria-current={current === "settings" ? "page" : undefined}
        onClick={() => go({ name: "settings" })}
      >
        <Icon name="settings" />
        설정
      </button>
    </nav>
  );
}
