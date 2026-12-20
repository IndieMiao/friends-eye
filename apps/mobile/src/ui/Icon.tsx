import type { ReactNode } from "react";

export type IconName =
  "photos" | "chats" | "camera" | "me" | "back" | "chevron" | "down" | "plus" | "more" | "settings" | "close";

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
