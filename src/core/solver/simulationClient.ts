import { solveSchedules } from './solverEngine';
import type { SolverInput, SolverOutput } from '../types';
import SimulationWorker from './simulation.worker.ts?worker';

let simWorker: Worker | null = null;
let simSeq = 0;

export function cancelSimulation() {
  if (simWorker) {
    simWorker.terminate();
    simWorker = null;
  }
  simSeq++;
}

/**
 * Runs a bounded simulation solve on a dedicated Web Worker (independent of the main solver).
 * Starting a new simulation cancels the previous one. Falls back to sync solve in Node/Vitest.
 */
export function runSimulation(input: SolverInput): Promise<SolverOutput> {
  const bounded: SolverInput = {
    ...input,
    topK: input.topK ?? 20,
    timeLimitMs: input.timeLimitMs ?? 1500,
  };

  if (typeof Worker === 'undefined') {
    return Promise.resolve(solveSchedules(bounded));
  }

  cancelSimulation();
  const requestId = ++simSeq;

  return new Promise<SolverOutput>((resolve, reject) => {
    try {
      simWorker = new SimulationWorker();
    } catch {
      resolve(solveSchedules(bounded));
      return;
    }

    const w = simWorker;
    w.onmessage = (ev: MessageEvent) => {
      const data = ev.data as { requestId: number; output?: SolverOutput; error?: string };
      if (data.requestId !== requestId) return;
      if (data.error || !data.output) {
        reject(new Error(data.error || 'Simulation failed'));
        return;
      }
      resolve(data.output);
    };
    w.onerror = (ev) => {
      if (requestId !== simSeq) return;
      reject(new Error(ev.message || 'Simulation worker error'));
    };
    w.postMessage({ requestId, input: bounded });
  });
}
