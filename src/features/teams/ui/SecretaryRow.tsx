"use client";

import { Headset } from "lucide-react";
import { useState } from "react";
import { openSecretary, secretaryOf } from "@/shell/secretary";
import { useShell } from "@/shell/shellContext";
import { useWorkbench } from "@/shell/workbenchContext";
import { useT } from "@/ui/i18n/useT";
import { ROW_HOVER, SELECTED_ROW } from "@/ui/selection";

/**
 * ### SecretaryRow
 *
 * The secretary at the top of the Teams section: the one session you talk
 * to, which hands your requests to the teams below. A click opens its tab
 * (making the secretary the first time); the line under its name says
 * whether it is working and how many questions wait for you across all teams.
 */
export function SecretaryRow() {
  const t = useT();
  const { agents, questions } = useShell();
  const workbench = useWorkbench();
  const [opening, setOpening] = useState(false);
  const secretary = secretaryOf(agents);
  const waiting = questions.filter((question) => question.status === "open").length;
  const selected = secretary !== undefined && workbench.active?.tab.kind === "session" && workbench.active.tab.agentId === secretary.id;
  const detail =
    secretary === undefined
      ? t("secretary.row.notStarted")
      : waiting > 0
        ? t(waiting === 1 ? "secretary.row.waiting.one" : "secretary.row.waiting.other", { count: waiting })
        : secretary.status === "running"
          ? t("secretary.row.working")
          : (secretary.statusNote ?? t("secretary.row.idle"));

  return (
    <button
      type="button"
      disabled={opening}
      onClick={() => {
        setOpening(true);
        void openSecretary(agents, workbench.open, t).finally(() => setOpening(false));
      }}
      className={`mb-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${selected ? SELECTED_ROW : ROW_HOVER}`}
    >
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300 ${secretary?.status === "running" ? "animate-pulse" : ""}`}>
        <Headset size={13} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{t("secretary.name")}</span>
        <span className={`block truncate text-[11px] ${waiting > 0 && secretary !== undefined ? "text-amber-600 dark:text-amber-400" : "text-zinc-500"}`}>{detail}</span>
      </span>
    </button>
  );
}
