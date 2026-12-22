// What code outside the page uses of it. The page's own data has the type PageData in helper/page.mts.
export type Session = { day: number; requests: number; level: string | number | null; experiment: string | null; project: string | null; version: string | null; values: Record<string, number | null> };
export type Group = { name: string | number; sessions: Session[]; marker?: boolean; against?: Group; where?: 'same' | 'before' | 'after' };
export type Difference = { by: number; percent: number | null; apart: number; enough: boolean; clear: boolean };
export type PageMeasure = { key: string; group: string; name: string; compare: string; unit: string; axis: string; about: string; mean?: boolean; start?: boolean };
export const least: number;
export const few: number;
export const measures: readonly PageMeasure[];
export function middle(values: readonly (number | null | undefined)[]): number | null;
export function sessionsOf(data: any, filters?: { model?: string | null; level?: string | null; project?: string | null; levels?: boolean }, fewest?: number): { sessions: Session[]; short: Session[] };
export function byPeriod(sessions: readonly Session[], split: number): Group[];
export function byLevel(sessions: readonly Session[]): Group[];
export function byExperiment(sessions: readonly Session[], from: number, to: number): Group[];
export function difference(item: { key: string; unit: string }, before: Group, after: Group): Difference | null;
export function startsApart(groups: readonly Group[], named?: { before: Group; after: Group } | null): { before: Group; after: Group; from: number; to: number }[];
export function taggedApart(before: Group, after: Group): { before: Group; after: Group; from: { tagged: number; of: number }; to: { tagged: number; of: number } } | null;
export function updatesApart(groups: readonly Group[], named?: { before: Group; after: Group } | null): { before: Group; after: Group; version: string; newest: boolean; from: { since: number; of: number }; to: { since: number; of: number } }[];
export function strongest(item: { key: string; unit: string }, groups: readonly Group[]): (Difference & { before: Group; after: Group }) | null;
