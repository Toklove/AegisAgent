import type {
  AgentRun,
  AgentRunRequest,
  CreateWatchlistPayload,
  ExecutionResult,
  GuardrailPolicy,
  HealthResponse,
  InjectEventPayload,
  InjectEventResponse,
  OnChainEvent,
  OverviewResponse,
  SimulationResult,
  TestnetActionPayload,
  TestnetStatus,
  WatchlistItem,
} from "./types";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    let parsed: unknown = null;
    try {
      parsed = await res.json();
      if (parsed && typeof parsed === "object" && "detail" in parsed) {
        detail = String((parsed as { detail: unknown }).detail);
      }
    } catch {
      try {
        const text = await res.text();
        if (text) detail = text;
      } catch {
        // ignore text parse errors
      }
    }
    throw new ApiError(detail, res.status, parsed);
  }

  return (await res.json()) as T;
}

export const aegisApi = {
  getHealth(): Promise<HealthResponse> {
    return request<HealthResponse>("/api/health");
  },

  getOverview(): Promise<OverviewResponse> {
    return request<OverviewResponse>("/api/overview");
  },

  getWatchlist(): Promise<WatchlistItem[]> {
    return request<WatchlistItem[]>("/api/watchlist");
  },

  createWatchlistItem(payload: CreateWatchlistPayload): Promise<WatchlistItem> {
    return request<WatchlistItem>("/api/watchlist", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  deleteWatchlistItem(itemId: string): Promise<{ deleted: boolean; id: string }> {
    return request<{ deleted: boolean; id: string }>(
      `/api/watchlist/${encodeURIComponent(itemId)}`,
      {
        method: "DELETE",
      }
    );
  },

  getEvents(params?: { severity?: string; limit?: number }): Promise<OnChainEvent[]> {
    const search = new URLSearchParams();
    if (params?.severity && params.severity !== "ALL") {
      search.set("severity", params.severity);
    }
    search.set("limit", String(params?.limit ?? 50));
    return request<OnChainEvent[]>(`/api/events?${search.toString()}`);
  },

  injectEvent(payload: InjectEventPayload): Promise<InjectEventResponse> {
    return request<InjectEventResponse>("/api/events/inject", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  getAgentRuns(limit = 30): Promise<AgentRun[]> {
    return request<AgentRun[]>(`/api/agent/runs?limit=${limit}`);
  },

  runAgent(payload: AgentRunRequest): Promise<AgentRun> {
    return request<AgentRun>("/api/agent/run", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  approveAgentRun(runId: string, note?: string): Promise<AgentRun> {
    return request<AgentRun>(`/api/agent/runs/${encodeURIComponent(runId)}/approve`, {
      method: "POST",
      body: JSON.stringify(note ? { note } : {}),
    });
  },

  rejectAgentRun(runId: string, note?: string): Promise<AgentRun> {
    return request<AgentRun>(`/api/agent/runs/${encodeURIComponent(runId)}/reject`, {
      method: "POST",
      body: JSON.stringify(note ? { note } : {}),
    });
  },

  getPolicies(): Promise<GuardrailPolicy[]> {
    return request<GuardrailPolicy[]>("/api/policies");
  },

  updatePolicy(
    policyId: string,
    patch: Partial<GuardrailPolicy>
  ): Promise<GuardrailPolicy> {
    return request<GuardrailPolicy>(`/api/policies/${encodeURIComponent(policyId)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  getTestnetStatus(): Promise<TestnetStatus> {
    return request<TestnetStatus>("/api/testnet/status");
  },

  simulateTestnetAction(payload: TestnetActionPayload): Promise<SimulationResult> {
    return request<SimulationResult>("/api/testnet/simulate", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  executeTestnetAction(payload: TestnetActionPayload): Promise<ExecutionResult> {
    return request<ExecutionResult>("/api/testnet/execute", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
};
