/**
 * 浏览器外壳用到的主题色：index.html 的 theme-color 和 PWA manifest 只能写颜色字面量，
 * 统一从这里取。必须和 tokens.css 里的 --color-bg 一致（有单测核对）。
 * 全站只有浅色主题，不跟随系统切换（项目记忆 ui/theme-dark-only）。
 */
export const THEME_BACKGROUND = "#ffffff";

/**
 * 聊天里照片的尺寸（px，规范第 6.13 节，FEY-C-93）：相纸宽、相纸内边距（照片区宽 = 相纸宽 − 2 × 内边距），
 * 照片最高、最矮，长图（缩窄到不足这个宽度时）的宽。页面按这些值算出每张照片的宽高（chatPhotoBox）。
 * 必须和 tokens.css 里的 --photo-card-width、--paper-padding、--photo-chat-* 一致（有单测核对）。
 */
export const CHAT_PHOTO = {
  cardWidth: 272,
  padding: 6,
  maxHeight: 240,
  minHeight: 96,
  longWidth: 160,
} as const;
