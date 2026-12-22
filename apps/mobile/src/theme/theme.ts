/**
 * 浏览器外壳用到的主题色：index.html 的 theme-color 和 PWA manifest 只能写颜色字面量，
 * 统一从这里取。必须和 tokens.css 里的 --color-bg 一致（有单测核对）。
 * 全站只有浅色主题，不跟随系统切换（项目记忆 ui/theme-dark-only）。
 */
export const THEME_BACKGROUND = "#ffffff";

/**
 * 聊天模式里照片的最高高度（px）：照片按原图比例缩到这个高度来占位，再由样式按气泡宽度上限缩小（FEY-C-58）。
 * 必须和 tokens.css 里的 --chat-photo-max-height 一致（有单测核对）。
 */
export const CHAT_PHOTO_MAX_HEIGHT = 320;
