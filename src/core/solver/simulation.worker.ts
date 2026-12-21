/// <reference lib="webworker" />
import { solveSchedules } from './solverEngine';
import type { SolverInput } from '../types';

export interface SimulationRequest {
  requestId: number;
  input: SolverInput;
}

self.onmessage = (event: MessageEvent<SimulationRequest>) => {
  const { requestId, input } = event.data;
  try {
    const output = solveSchedules(input);
    self.postMessage({ requestId, output });
  } catch (err) {
    self.postMessage({
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
