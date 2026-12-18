// What code outside the page uses of it. The page's own data has the type PageData in helper/page.mts.
export type PageMeasure = { key: string; name: string; compare: string; unit: string; of: string; value: (side: any) => { n: number; mean: number | null; median: number | null } };
export const few: number;
export const measures: readonly PageMeasure[];
export function filtered(data: any, filters?: { model?: string | null; project?: string | null }): any[];
export function gather(data: any, days: any[], from: number, to: number): any;
