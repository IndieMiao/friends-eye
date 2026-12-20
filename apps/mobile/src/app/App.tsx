import { useEffect, useState } from "react";
import { fetchHealth, type HealthState } from "../api/health.js";

const LABELS: Record<HealthState, string> = {
  checking: "正在连接后端",
  ok: "后端正常",
  down: "连不上后端",
};

export function App() {
  const [health, setHealth] = useState<HealthState>("checking");

  useEffect(() => {
    let active = true;
    void fetchHealth().then((state) => {
      if (active) setHealth(state);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="home">
      <h1>朋友眼里的我</h1>
      <p className={`health health--${health}`} role="status" data-state={health}>
        {LABELS[health]}
      </p>
    </main>
  );
}
