import type { StageMonitorApi } from '../shared/types';

declare global {
  interface Window {
    stageMonitor: StageMonitorApi;
  }
}

export {};
