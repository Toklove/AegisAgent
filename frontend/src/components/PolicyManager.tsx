"use client";

import {
  Check,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { GuardrailPolicy } from "@/lib/types";
import { cn } from "@/lib/utils";

interface PolicyManagerProps {
  policies: GuardrailPolicy[];
  onSavePolicy: (
    policyId: string,
    patch: Partial<GuardrailPolicy>
  ) => Promise<GuardrailPolicy>;
}

const ALL_GUARDIAN_ACTIONS = [
  "PAUSE_VAULT",
  "REVOKE_APPROVAL",
  "EMERGENCY_RESCUE",
] as const;

export function PolicyManager({ policies, onSavePolicy }: PolicyManagerProps) {
  const [drafts, setDrafts] = useState<Record<string, GuardrailPolicy>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  useEffect(() => {
    const next: Record<string, GuardrailPolicy> = {};
    for (const p of policies) {
      next[p.id] = {
        ...p,
        allowed_actions: [...(p.allowed_actions || [])],
      };
    }
    setDrafts(next);
  }, [policies]);

  const updateDraft = (id: string, updater: (prev: GuardrailPolicy) => GuardrailPolicy) => {
    setDrafts((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: updater(current),
      };
    });
  };

  const toggleAllowedAction = (policyId: string, action: string) => {
    updateDraft(policyId, (prev) => {
      const exists = prev.allowed_actions.includes(action);
      return {
        ...prev,
        allowed_actions: exists
          ? prev.allowed_actions.filter((a) => a !== action)
          : [...prev.allowed_actions, action],
      };
    });
  };

  const handleReset = (policy: GuardrailPolicy) => {
    setDrafts((prev) => ({
      ...prev,
      [policy.id]: {
        ...policy,
        allowed_actions: [...(policy.allowed_actions || [])],
      },
    }));
  };

  const handleSave = async (policyId: string) => {
    const draft = drafts[policyId];
    if (!draft) return;
    setSavingId(policyId);
    try {
      await onSavePolicy(policyId, {
        enabled: draft.enabled,
        max_transfer_eth: draft.max_transfer_eth,
        block_unlimited_approval: draft.block_unlimited_approval,
        auto_pause_threshold: draft.auto_pause_threshold,
        hitl_threshold: draft.hitl_threshold,
        auto_execute: draft.auto_execute,
        allowed_actions: draft.allowed_actions,
      });
      setSavedId(policyId);
      setTimeout(() => {
        setSavedId((curr) => (curr === policyId ? null : curr));
      }, 2200);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="aegis-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
              Autonomous Guardrail Policies
            </h2>
            <p className="text-xs text-slate-400">
              Configure LangGraph policy_guard thresholds, HITL interrupt rules, and permitted on-chain defensive actions
            </p>
          </div>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
            {policies.filter((p) => p.enabled).length} / {policies.length} Enabled
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {policies.map((original) => {
          const draft = drafts[original.id] ?? original;
          const isDirty = JSON.stringify(draft) !== JSON.stringify(original);
          const isSaving = savingId === original.id;
          const isJustSaved = savedId === original.id;

          return (
            <div
              key={original.id}
              className={cn(
                "aegis-card flex flex-col justify-between rounded-2xl p-5 transition",
                draft.enabled
                  ? "border-[#1b2538]"
                  : "border-slate-800/80 opacity-75"
              )}
            >
              <div className="space-y-5">
                {/* Header + Master Toggle */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-cyan-400" />
                      <h3 className="text-base font-semibold text-white">
                        {draft.name}
                      </h3>
                      {isDirty && (
                        <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                          UNSAVED
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {draft.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.enabled}
                    onClick={() =>
                      updateDraft(original.id, (p) => ({
                        ...p,
                        enabled: !p.enabled,
                      }))
                    }
                    className={cn(
                      "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
                      draft.enabled
                        ? "border-emerald-400/50 bg-emerald-500/30"
                        : "border-slate-700 bg-slate-800"
                    )}
                  >
                    <span
                      className={cn(
                        "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
                        draft.enabled ? "translate-x-6 bg-emerald-300" : "translate-x-1 bg-slate-400"
                      )}
                    />
                  </button>
                </div>

                {/* Boolean Guardrail Toggles */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-200">
                        Block Unlimited Approvals
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Flag MAX_UINT256 ERC-20 grants
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.block_unlimited_approval}
                      onChange={(e) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          block_unlimited_approval: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-400"
                    />
                  </label>

                  <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-200">
                        Autonomous Execution
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Bypass HITL above auto-pause score
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={draft.auto_execute}
                      onChange={(e) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          auto_execute: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-emerald-400"
                    />
                  </label>
                </div>

                {/* Numeric Threshold Controls */}
                <div className="space-y-3.5 rounded-xl border border-[#1b2538] bg-[#070b15] p-4">
                  {/* Max Transfer ETH */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">Max Single Transfer (ETH)</span>
                      <input
                        type="number"
                        step="0.5"
                        min="0.1"
                        max="500"
                        value={draft.max_transfer_eth}
                        onChange={(e) =>
                          updateDraft(original.id, (p) => ({
                            ...p,
                            max_transfer_eth: Math.max(0.1, Number(e.target.value) || 0.1),
                          }))
                        }
                        className="w-24 rounded-lg border border-[#1b2538] bg-[#0b111e] px-2 py-1 text-right font-mono text-xs text-cyan-300 focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <input
                      type="range"
                      min="0.5"
                      max="50"
                      step="0.5"
                      value={Math.min(50, draft.max_transfer_eth)}
                      onChange={(e) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          max_transfer_eth: Number(e.target.value),
                        }))
                      }
                      className="h-1.5 w-full cursor-pointer accent-cyan-400"
                    />
                  </div>

                  {/* HITL Threshold */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">HITL Gate Risk Threshold</span>
                      <span className="font-mono font-semibold text-amber-300">
                        {draft.hitl_threshold} / 100
                      </span>
                    </div>
                    <input
                      type="range"
                      min="10"
                      max="95"
                      step="1"
                      value={draft.hitl_threshold}
                      onChange={(e) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          hitl_threshold: Number(e.target.value),
                        }))
                      }
                      className="h-1.5 w-full cursor-pointer accent-amber-400"
                    />
                  </div>

                  {/* Auto-Pause Threshold */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-300">Auto-Pause Critical Threshold</span>
                      <span className="font-mono font-semibold text-rose-300">
                        {draft.auto_pause_threshold} / 100
                      </span>
                    </div>
                    <input
                      type="range"
                      min="50"
                      max="100"
                      step="1"
                      value={draft.auto_pause_threshold}
                      onChange={(e) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          auto_pause_threshold: Number(e.target.value),
                        }))
                      }
                      className="h-1.5 w-full cursor-pointer accent-rose-400"
                    />
                  </div>
                </div>

                {/* Allowed Actions Chips */}
                <div>
                  <div className="mb-2 text-xs font-medium text-slate-300">
                    Permitted Guardian Actions
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ALL_GUARDIAN_ACTIONS.map((act) => {
                      const active = draft.allowed_actions.includes(act);
                      return (
                        <button
                          key={act}
                          type="button"
                          onClick={() => toggleAllowedAction(original.id, act)}
                          className={cn(
                            "rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition",
                            active
                              ? "border-cyan-400/50 bg-cyan-500/15 text-cyan-200"
                              : "border-[#1b2538] bg-[#070b15] text-slate-500 hover:text-slate-300"
                          )}
                        >
                          {active ? "✓ " : "+ "}
                          {act}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Action Footer */}
              <div className="mt-5 flex items-center justify-between border-t border-[#1b2538] pt-4">
                <button
                  type="button"
                  disabled={!isDirty || isSaving}
                  onClick={() => handleReset(original)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1b2538] bg-[#070b15] px-3 py-1.5 text-xs text-slate-400 transition hover:text-white disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>

                <button
                  type="button"
                  disabled={!isDirty || isSaving}
                  onClick={() => handleSave(original.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-xl border px-4 py-2 text-xs font-semibold transition disabled:opacity-45",
                    isJustSaved
                      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                      : "border-cyan-400/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25"
                  )}
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Saving…
                    </>
                  ) : isJustSaved ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      Policy Saved
                    </>
                  ) : (
                    <>
                      <Save className="h-3.5 w-3.5" />
                      Save Changes
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}

        {policies.length === 0 && (
          <div className="aegis-card col-span-full rounded-2xl p-10 text-center text-xs text-slate-500">
            No guardrail policies loaded from backend.
          </div>
        )}
      </div>
    </div>
  );
}
