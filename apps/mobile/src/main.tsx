import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App.js";
import { installNativeVibrate } from "./native/vibrate.js";
import { requestPersistentStorage } from "./state/photoCache.js";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("缺少 #root 节点");

// 照片长期缓存在本机（FEY-C-91），尽量不让浏览器在空间紧张时清掉。
void requestPersistentStorage();
installNativeVibrate();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
