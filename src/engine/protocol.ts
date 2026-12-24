import type { ModelStatus, StreamStepItem } from "../types.ts";
import type { Engine } from "./ops.ts";

/** Requests that are one question and one answer. */
export interface Calls {
  probe: { args: Parameters<Engine["probe"]>[0]; result: ReturnType<Engine["probe"]> };
  horizon: { args: Parameters<Engine["horizon"]>[0]; result: Awaited<ReturnType<Engine["horizon"]>> };
  cone: { args: Parameters<Engine["cone"]>[0]; result: Awaited<ReturnType<Engine["cone"]>> };
  score: { args: Parameters<Engine["score"]>[0]; result: Awaited<ReturnType<Engine["score"]>> };
  generate: {
    args: Parameters<Engine["generate"]>[0];
    result: Awaited<ReturnType<Engine["generate"]>>;
  };
}

export type ToWorker =
  | { type: "load"; baseUrl: string }
  | { type: "cancel"; id: number }
  | { [K in keyof Calls]: { type: "call"; id: number; op: K; args: Calls[K]["args"] } }[keyof Calls];

export type FromWorker =
  | { type: "status"; status: ModelStatus }
  | { type: "steps"; id: number; steps: StreamStepItem[][] }
  | { type: "result"; id: number; result: unknown }
  | { type: "failure"; id: number; message: string };
