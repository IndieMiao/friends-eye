import { useCallback, useEffect, useState } from "react";
import { clearPhotoCache, formatBytes, photoCacheBytes, photoCacheSupported } from "../state/photoCache.js";
import { useToast } from "../ui/atoms.js";
import { List, Row } from "../ui/List.js";
import { Section } from "../ui/Section.js";
import { ConfirmSheet } from "../ui/Sheet.js";

/**
 * 设置里的“存储”一段（FEY-C-91）：“清理照片缓存”，行尾是照片缓存现在占的空间。点了先确认，确认后立即清理，
 * 清完重新量一次（归零）；清理失败出错提示条，占用大小不变，可重试。浏览器没有 Cache Storage 时整段不显示。
 */
export function PhotoCacheSection() {
  const [bytes, setBytes] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, showToast] = useToast();

  const measure = useCallback(async () => {
    try {
      setBytes(await photoCacheBytes());
    } catch {
      setBytes(null);
    }
  }, []);
  useEffect(() => {
    if (photoCacheSupported()) void measure();
  }, [measure]);

  const clear = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await clearPhotoCache();
    } catch {
      setBusy(false);
      setConfirming(false);
      showToast({ text: "没清理成功", tone: "error", onRetry: () => void clear() });
      return;
    }
    await measure();
    setBusy(false);
    setConfirming(false);
    showToast("已清理");
  };

  if (!photoCacheSupported()) return null;
  return (
    <Section title="存储">
      <List>
        <Row
          title="清理照片缓存"
          trailing={bytes === null ? undefined : formatBytes(bytes)}
          disabled={busy}
          onClick={() => setConfirming(true)}
        />
      </List>
      {confirming ? (
        <ConfirmSheet
          title="清理照片缓存？"
          detail="再看照片时会重新下载。"
          confirm="清理"
          busyText="正在清理"
          busy={busy}
          error={null}
          onConfirm={() => void clear()}
          onClose={() => {
            if (!busy) setConfirming(false);
          }}
        />
      ) : null}
      {toast}
    </Section>
  );
}
