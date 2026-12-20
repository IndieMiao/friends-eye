/**
 * 浏览器外壳用到的主题色：index.html 的 theme-color 和 PWA manifest 只能写颜色字面量，
 * 统一从这里取。必须和 tokens.css 里的 --color-bg 一致（有单测核对）。
 * 全站只有深色主题（项目记忆 ui/theme-dark-only）。
 */
export const THEME_BACKGROUND = "#0f1115";
