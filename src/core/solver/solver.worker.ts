/// <reference lib="webworker" />
import { solveSchedules } from './solverEngine';
import type { SolverInput } from '../types';

export interface WorkerRequest {
  requestId: number;
  input: SolverInput;
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { requestId, input } = event.data;
  try {
    const output = solveSchedules(input, (progress) => self.postMessage({ requestId, progress }));
    self.postMessage({ requestId, output });
  } catch (err) {
    self.postMessage({
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
