import type { Metric } from './trends.ts';

export type HistorySelection = {
  period: '7'|'30'|'all'|'custom'; start?:string; end?:string;
  model?:string; metric:Metric; thinking:'all'|'effective';
  origin?:string; project?:string; source?:string; group?:string; date?:string;
  page?:number; compare?:boolean; boundary?:number;
};
export function initialHistory():HistorySelection {
  return {period:'30',metric:'output',thinking:'all'};
}
export function thinkingGroup(row:{effort:unknown; observed_effort:unknown; effort_state:string}) {
  if (row.effort_state==='conflict') return 'Conflicting';
  const value=row.effort ?? row.observed_effort;
  if (value==null) return 'Unknown';
  const evidence=row.effort_state.includes('inferred')?'inferred':row.effort!=null?'effective':'observed';
  return String(value).replace(/^./,c=>c.toUpperCase())+' · '+evidence;
}
export const dayMs=86400000;
export function isoDay(t:number) { return new Date(t).toISOString().slice(0,10); }
export function midnight(date:string) {
  const t=Date.parse(date+'T00:00:00Z');
  if (!Number.isFinite(t) || isoDay(t)!==date) throw Error('Use a calendar date in YYYY-MM-DD format.');
  return t;
}
