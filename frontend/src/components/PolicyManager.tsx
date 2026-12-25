"use client";

import {
  Button,
  Card,
  Checkbox,
  Empty,
  InputNumber,
  Slider,
  Switch,
  Tag,
} from "antd";
import {
  Check,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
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
  const { t, format } = useI18n();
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

  const updateDraft = (
    id: string,
    updater: (prev: GuardrailPolicy) => GuardrailPolicy
  ) => {
    setDrafts((prev) => {
      const current = prev[id];
      if (!current) return prev;
      return {
        ...prev,
        [id]: updater(current),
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
      <Card className="aegis-card" styles={{ body: { padding: 20 } }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
              <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
              {t.policies.title}
            </h2>
            <p className="text-xs text-slate-400">{t.policies.subtitle}</p>
          </div>
          <Tag color="success" className="!m-0 !font-mono">
            {format(t.policies.enabledCount, {
              enabled: policies.filter((p) => p.enabled).length,
              total: policies.length,
            })}
          </Tag>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {policies.map((original) => {
          const draft = drafts[original.id] ?? original;
          const isDirty = JSON.stringify(draft) !== JSON.stringify(original);
          const isSaving = savingId === original.id;
          const isJustSaved = savedId === original.id;

          return (
            <Card
              key={original.id}
              className={cn("aegis-card", !draft.enabled && "opacity-75")}
              styles={{
                body: {
                  padding: 20,
                  height: "100%",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                },
              }}
            >
              <div className="space-y-5">
                {/* Header + Master Switch */}
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-cyan-400" />
                      <h3 className="text-base font-semibold text-white">
                        {draft.name}
                      </h3>
                      {isDirty && (
                        <Tag color="warning" className="!m-0 !font-mono !text-[10px]">
                          {t.common.unsaved}
                        </Tag>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {draft.description}
                    </p>
                  </div>

                  <Switch
                    checked={draft.enabled}
                    onChange={(checked) =>
                      updateDraft(original.id, (p) => ({
                        ...p,
                        enabled: checked,
                      }))
                    }
                  />
                </div>

                {/* Boolean Guardrail Switches */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-200">
                        {t.policies.blockUnlimited}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {t.policies.blockUnlimitedSub}
                      </div>
                    </div>
                    <Switch
                      size="small"
                      checked={draft.block_unlimited_approval}
                      onChange={(checked) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          block_unlimited_approval: checked,
                        }))
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[#1b2538] bg-[#070b15] px-3.5 py-2.5">
                    <div>
                      <div className="text-xs font-medium text-slate-200">
                        {t.policies.autoExecute}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {t.policies.autoExecuteSub}
                      </div>
                    </div>
                    <Switch
                      size="small"
                      checked={draft.auto_execute}
                      onChange={(checked) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          auto_execute: checked,
                        }))
                      }
                    />
                  </div>
                </div>

                {/* Numeric Threshold Controls — Ant Design InputNumber + Slider */}
                <div className="space-y-4 rounded-xl border border-[#1b2538] bg-[#070b15] p-4">
                  {/* Max Transfer ETH */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">
                        {t.policies.maxTransfer}
                      </span>
                      <InputNumber
                        size="small"
                        step={0.5}
                        min={0.1}
                        max={500}
                        value={draft.max_transfer_eth}
                        onChange={(val) =>
                          updateDraft(original.id, (p) => ({
                            ...p,
                            max_transfer_eth: Math.max(0.1, Number(val) || 0.1),
                          }))
                        }
                        className="!w-28 !font-mono"
                      />
                    </div>
                    <Slider
                      min={0.5}
                      max={50}
                      step={0.5}
                      value={Math.min(50, draft.max_transfer_eth)}
                      onChange={(val) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          max_transfer_eth: val,
                        }))
                      }
                    />
                  </div>

                  {/* HITL Threshold */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">
                        {t.policies.hitlThreshold}
                      </span>
                      <span className="font-mono font-semibold text-amber-300">
                        {draft.hitl_threshold} / 100
                      </span>
                    </div>
                    <Slider
                      min={10}
                      max={95}
                      step={1}
                      value={draft.hitl_threshold}
                      onChange={(val) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          hitl_threshold: val,
                        }))
                      }
                      styles={{ track: { background: "#f59e0b" } }}
                    />
                  </div>

                  {/* Auto-Pause Threshold */}
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-300">
                        {t.policies.autoPauseThreshold}
                      </span>
                      <span className="font-mono font-semibold text-rose-300">
                        {draft.auto_pause_threshold} / 100
                      </span>
                    </div>
                    <Slider
                      min={50}
                      max={100}
                      step={1}
                      value={draft.auto_pause_threshold}
                      onChange={(val) =>
                        updateDraft(original.id, (p) => ({
                          ...p,
                          auto_pause_threshold: val,
                        }))
                      }
                      styles={{ track: { background: "#fb7185" } }}
                    />
                  </div>
                </div>

                {/* Allowed Actions Checkbox Group */}
                <div>
                  <div className="mb-2 text-xs font-medium text-slate-300">
                    {t.policies.permittedActions}
                  </div>
                  <Checkbox.Group
                    value={draft.allowed_actions}
                    onChange={(values) =>
                      updateDraft(original.id, (p) => ({
                        ...p,
                        allowed_actions: values.map(String),
                      }))
                    }
                    options={ALL_GUARDIAN_ACTIONS.map((act) => ({
                      label: <span className="font-mono text-xs">{act}</span>,
                      value: act,
                    }))}
                  />
                </div>
              </div>

              {/* Action Footer */}
              <div className="mt-5 flex items-center justify-between border-t border-[#1b2538] pt-4">
                <Button
                  disabled={!isDirty || isSaving}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() => handleReset(original)}
                >
                  {t.common.reset}
                </Button>

                <Button
                  type="primary"
                  disabled={!isDirty}
                  loading={isSaving}
                  icon={
                    isJustSaved ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => handleSave(original.id)}
                >
                  {isSaving
                    ? t.common.saving
                    : isJustSaved
                    ? t.common.saved
                    : t.common.save}
                </Button>
              </div>
            </Card>
          );
        })}

        {policies.length === 0 && (
          <Card className="aegis-card col-span-full">
            <Empty description={t.policies.noPolicies} />
          </Card>
        )}
      </div>
    </div>
  );
}
