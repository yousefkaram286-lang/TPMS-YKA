export class InjectionToken { constructor(name) { this.name = name; } }
export const Injectable = () => (target) => target;
export const Component = () => (target) => target;
export const computed = (fn) => ({ value: fn() });
export const signal = (v) => ({ value: v });
export const LOCALE_ID = 'LOCALE_ID';
export function inject() { return undefined; }
export const ChangeDetectionStrategy = { Eager: 0, Default: 1, OnPush: 2 };
export class ChangeDetectorRef { detectChanges() {} markForCheck() {} }
export const effect = () => undefined;
export const DestroyRef = class {};
export const ElementRef = class {};
export const ViewChild = () => () => undefined;
export const Input = () => () => undefined;
export const Output = () => () => undefined;
export const EventEmitter = class { emit() {} };
export const NgZone = class {};
export const ApplicationRef = class {};
export const PLATFORM_ID = 'PLATFORM_ID';
export const isDevMode = () => true;
