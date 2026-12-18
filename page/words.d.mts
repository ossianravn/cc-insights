export const titles: Readonly<Record<string, string>>;
export function count(value: number): string;
export function plural(n: number, word: string): string;
export function minus(text: string): string;
export function figure(value: number | null | undefined, unit: string, short?: boolean): string;
export function moved(by: { by: number; percent: number | null } | null, unit: string): string;
export function dayName(date: Date, options?: Intl.DateTimeFormatOptions): string;
export function daysName(from: Date, to: Date): string;
export function modelName(id: string | null): string;
