/**
 * 照片流（底部“照片”入口和 /photos 页）先隐藏（FEY-C-66）：构建时设 `VITE_FEY_PHOTO_FEED=on` 恢复。
 * 关着时底部只有群聊、拍照、关于我，首页改为群聊，直接打开 /photos 跳到群聊；照片流页面的代码保留。
 * 每次调用时读，单测用 `vi.stubEnv` 切换开和关。
 */
export function photoFeedEnabled(): boolean {
  return import.meta.env.VITE_FEY_PHOTO_FEED === "on";
}
