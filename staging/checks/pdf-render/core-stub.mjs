export class InjectionToken { constructor(name) { this.name = name; } }
export const Injectable = () => (target) => target;
export const Component = () => (target) => target;
export const computed = (fn) => ({ value: fn() });
export const signal = (v) => ({ value: v });
export const LOCALE_ID = 'LOCALE_ID';
export const TRANSLATION = Symbol('translation');
export function inject(token) { return globalThis.__translation ?? undefined; }
export const ChangeDetectionStrategy = { Eager: 0, Default: 1, OnPush: 2 };
export class ChangeDetectorRef { detectChanges() {} markForCheck() {} }
export const effect = () => undefined;
export const DestroyRef = class {};
export const ElementRef = class {};
export const PLATFORM_ID = 'PLATFORM_ID';
export const isDevMode = () => true;
