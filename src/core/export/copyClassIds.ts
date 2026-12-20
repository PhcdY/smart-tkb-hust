import type { RankedSchedule } from '../types';

export type CopyFormat = 'comma' | 'newline';

export function formatClassIds(schedule: RankedSchedule, format: CopyFormat = 'comma'): string {
  const ids = schedule.metrics.allClassIds;
  return format === 'newline' ? ids.join('\n') : ids.join(', ');
}
