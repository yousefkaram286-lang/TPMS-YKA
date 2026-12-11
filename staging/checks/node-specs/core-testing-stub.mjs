export const TestBed = {
  configureTestingModule() {},
  overrideProvider() {},
  inject() { return {}; },
  createComponent() { throw new Error('TestBed is not available outside the Angular test runner'); },
  runInInjectionContext(fn) { return fn(); }
};
export const fakeAsync = (fn) => fn;
export const tick = () => undefined;
