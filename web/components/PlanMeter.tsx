import { useState, useEffect } from "react";
import { api, message } from "@/lib/api";
type Plan = {
  provider: string;
  model: string;
  windows?: {
    windowDurationMins: number;
    usedPercent: number;
    resetsAt: number;
  }[];
};
export function PlanMeter({ id = "" }: { id?: string }) {
  const [plan, set] = useState<Plan>();
  const [status, say] = useState("Checking connection…");
  useEffect(() => {
    let live = true;
    function refresh() {
      api<Plan>("/ai/plan?id=" + encodeURIComponent(id))
        .then((p) => {
          if (live) set(p);
        })
        .catch((e) => {
          if (live) {
            set(undefined);
            say(message(e));
          }
        });
    }
    refresh();
    window.addEventListener("studioPlan", refresh);
    const timer = setInterval(refresh, 120000);
    return () => {
      window.removeEventListener("studioPlan", refresh);
      live = false;
      clearInterval(timer);
    };
  }, [id]);
  if (!plan) return <small>{status}</small>;
  return (
    <div>
      <strong>{plan.provider}</strong> {plan.model}
      <div className="mt-2 flex gap-4">
        {[300, 10080].map((m) => {
          const w = plan.windows?.find(
            (t) => t.windowDurationMins === m && t.resetsAt * 1000 > Date.now(),
          );
          const left = w ? Math.max(0, 100 - w.usedPercent) : 0;
          return (
            <div className="flex-1" key={m}>
              <small>{m === 300 ? "Session" : "Weekly"} left</small>
              {w ? (
                <>
                  <div className="flex items-center gap-2">
                    <progress
                      max="100"
                      value={left}
                      className="h-2 w-14"
                      style={{ accentColor: m === 300 ? "#36ba98" : "#9988ef" }}
                    />
                    {Math.round(left)}%
                  </div>
                  <small>
                    Resets{" "}
                    {new Date(w.resetsAt * 1000).toLocaleString(undefined, {
                      weekday: "short",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                </>
              ) : (
                <div>Unavailable</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
