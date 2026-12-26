import type { ReactNode } from "react";

export type IconName =
  | "photos"
  | "chats"
  | "camera"
  | "me"
  | "back"
  | "chevron"
  | "down"
  | "plus"
  | "more"
  | "settings"
  | "close"
  | "search"
  | "reply"
  | "home"
  | "copy"
  | "download"
  | "withdraw"
  | "flag"
  | "send"
  | "image"
  | "inbox"
  | "offline"
  | "alert"
  | "check"
  | "refresh"
  | "eye"
  | "comment"
  | "stack"
  | "react-add"
  | "game"
  | "clock"
  | "lock"
  | "quote"
  | "hide";

const PATHS: Record<IconName, ReactNode> = {
  photos: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </>
  ),
  chats: (
    <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4 3.5V17A2 2 0 0 1 4 15z" />
  ),
  camera: (
    <>
      <path d="M3.5 9A2.5 2.5 0 0 1 6 6.5h1.8L9.3 4.5h5.4l1.5 2H18A2.5 2.5 0 0 1 20.5 9v8.5A2.5 2.5 0 0 1 18 20H6a2.5 2.5 0 0 1-2.5-2.5z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  me: (
    <>
      <circle cx="12" cy="8.5" r="3.75" />
      <path d="M4.5 20.5c.9-3.7 3.8-5.75 7.5-5.75s6.6 2.05 7.5 5.75" />
    </>
  ),
  back: <path d="M15 4.5 7.5 12l7.5 7.5" />,
  chevron: <path d="m9.5 6 6 6-6 6" />,
  down: <path d="m6 9.5 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  more: (
    <>
      <circle cx="5.5" cy="12" r="1.25" />
      <circle cx="12" cy="12" r="1.25" />
      <circle cx="18.5" cy="12" r="1.25" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7.5h9M18 7.5h2M4 16.5h3M11 16.5h9" />
      <circle cx="15.5" cy="7.5" r="2.25" />
      <circle cx="9" cy="16.5" r="2.25" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="m15.5 15.5 4 4" />
    </>
  ),
  reply: <path d="M9.5 6 4.5 11l5 5M5 11h9a5.5 5.5 0 0 1 5.5 5.5V18" />,
  home: (
    <>
      <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" />
      <path d="M9.5 20.5v-6h5v6" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5" />
    </>
  ),
  download: <path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" />,
  withdraw: <path d="M8 4.5 4 8.5l4 4M4.5 8.5h9a6 6 0 0 1 0 12H9" />,
  flag: <path d="M5.5 20.5v-16M5.5 4.5h11l-2 4 2 4h-11" />,
  send: <path d="M20.5 3.5 10 14M20.5 3.5l-6.5 17-4-6.5-6.5-4z" />,
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.75" />
      <path d="m20.5 16-5-5-8.5 8.5" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 13.5 6 5.5h12l2.5 8v5h-17z" />
      <path d="M3.5 13.5h5l1 2h5l1-2h5" />
    </>
  ),
  offline: (
    <>
      <path d="M2.5 9a14 14 0 0 1 5-3M11 5.05A14 14 0 0 1 21.5 9M5.5 12.5a9 9 0 0 1 4-2.2M15 10.8a9 9 0 0 1 3.5 1.7M9 16a4.5 4.5 0 0 1 6 0" />
      <path d="m4 4 16 16" />
      <circle cx="12" cy="19.25" r="0.5" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5.5M12 16.25v.25" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  comment: <path d="M4.5 5.5h15v10.5H10l-4.5 3.5V16h-1z" />,
  stack: (
    <>
      <rect x="7.5" y="7.5" width="13" height="12" rx="2" />
      <path d="M16.5 4.5h-11a2 2 0 0 0-2 2v9" />
    </>
  ),
  // 群活动「这关怎么过？」：一扇门和往外走的箭头（FEY-C-99，不用 emoji）。
  game: (
    <>
      <path d="M10.5 4.5h-5v15h5" />
      <path d="M10 12h9.5M16 8.5l3.5 3.5-3.5 3.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  // 引用到群聊（FEY-C-105）：对话框里一道横线，和“评论”的空对话框区分开。
  quote: (
    <>
      <path d="M5 6h14v9h-8l-4 3.5V15H5z" />
      <path d="M9 10.5h6" />
    </>
  ),
  // 被隐藏的内容（FEY-C-105）：划掉的眼睛。
  hide: (
    <>
      <path d="m3.5 3.5 17 17" />
      <path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16 16 0 0 1-3 3.6M6.4 7.6A16 16 0 0 0 2.5 12S6 18 12 18c1.4 0 2.7-.3 3.8-.8" />
    </>
  ),
  // 回应条末尾的“添加”：虚线外圈的笑脸，表示“这里还能放一个表情”（FEY-C-94）。和输入栏的实线笑脸表情键区分开。
  "react-add": (
    <>
      <circle cx="12" cy="12" r="9.25" strokeWidth="1.7" strokeDasharray="2 3.2" />
      <circle cx="9" cy="10" r="0.6" fill="currentColor" />
      <circle cx="15" cy="10" r="0.6" fill="currentColor" />
      <path d="M8.5 14a4 4 0 0 0 7 0" />
    </>
  ),
};

/** 线条图标，颜色跟随文字颜色。只做装饰，含义由外层按钮或文字说明。 */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
