"use client";

import { useEffect, useState } from "react";
import type { AccessPolicy } from "@/lib/accessPolicyServer";

type Change = Pick<AccessPolicy, "guestsEnabled"> | Partial<Pick<AccessPolicy, "dailyLimit" | "gameDailyLimit">>;
const action = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50";

export function AccessPolicyPanel() {
  const [policy, setPolicy] = useState<AccessPolicy>();
  const [draft, setDraft] = useState("");
  const [games, setGames] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function sync(patch?: Change, signal?: AbortSignal) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch("/api/admin/access-policy", {
        signal, cache: "no-store",
        ...(patch && {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patch, reason: "guestsEnabled" in patch ? "Admin guest access" : "Admin daily training and game limits" }),
        }),
      });
      if (!response.ok) throw new Error();
      const result: AccessPolicy = await response.json();
      if (!signal?.aborted) {
        setPolicy(result);
        setGames(result.gameDailyLimit?.toString() ?? "");
        setDraft(result.dailyLimit?.toString() ?? "");
      }
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void sync(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  return <section className="mb-6 space-y-3 rounded-xl border border-slate-200 bg-white p-5" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Гостевой доступ и дневные лимиты</h2>
      <button className={action} disabled={busy} onClick={() => void sync()}>Обновить</button>
    </div>
    {failed ? <p role="alert">Не удалось подтвердить настройку. Обновите состояние перед повтором.</p>
      : policy && <>
        <p role="status">{policy.guestsEnabled ? "Гостевая проба открыта" : "Вход обязателен"} · Версия {policy.version}</p>
        <p className="text-sm text-slate-600">Изменение действует со следующего запроса. Правила регистрации и доступ вошедших пользователей сохраняются.</p>
        <button className={action} disabled={busy} onClick={() => void sync({ guestsEnabled: !policy.guestsEnabled })}>
          {policy.guestsEnabled ? "Требовать вход" : "Разрешить гостевую пробу"}
        </button>
        {policy.commercialEnabled && <form className="flex flex-wrap items-end gap-3" onSubmit={e => {
          e.preventDefault();
          const limits = { dailyLimit: draft ? Number(draft) : null, gameDailyLimit: games ? Number(games) : null };
          void sync({
            ...(limits.dailyLimit !== policy.dailyLimit && { dailyLimit: limits.dailyLimit }),
            ...(limits.gameDailyLimit !== policy.gameDailyLimit && { gameDailyLimit: limits.gameDailyLimit }),
          });
        }}>
          <p className="w-full text-sm">Чтобы отключить один из лимитов, очистите его поле и сохраните изменения.</p>
          <label className="text-sm">Упражнений в учебный день на Free
            <input className="ml-2 w-24 rounded-lg border p-2" type="number" min={1} max={2147483647}
              value={draft} disabled={busy} onChange={e => setDraft(e.target.value)} />
          </label>
          <label className="text-sm">Игровых вопросов в учебный день на Free
            <input className="ml-2 w-24 rounded-lg border p-2" type="number" min={1} max={2147483647}
              value={games} disabled={busy} onChange={e => setGames(e.target.value)} />
          </label>
          <button className={action} disabled={busy || (draft === String(policy.dailyLimit ?? "") &&
            games === String(policy.gameDailyLimit ?? ""))}>Сохранить лимиты</button>
          {policy.dailyLimit === null && <span>Лимит упражнений отключён</span>}
          {policy.gameDailyLimit === null && <span>Лимит игровых вопросов отключён</span>}
        </form>}
      </>}
  </section>;
}
