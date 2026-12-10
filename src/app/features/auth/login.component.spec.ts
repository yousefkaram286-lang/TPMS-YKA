// ============================================================
// TPMS — Login: an ended session says so
// ------------------------------------------------------------
// The auth guard sends a user whose session ended to
// /login?reason=expired. Landing on a silent form leaves them
// believing they mistyped something, so the page states what
// happened instead.
// ============================================================
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { LoginComponent } from './login.component';
import { AuthService } from '../../core/services/auth.service';
import { EN } from '../../core/i18n/en';

describe('LoginComponent session expiry', () => {
  function setup(reason: string | null) {
    TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        { provide: AuthService, useValue: { isLoading: () => false, signIn: () => Promise.resolve({ error: null }), isAuthenticated: () => false } },
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(reason ? { reason } : {}) }, queryParams: of({}) },
        },
      ],
    });
    const fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('explains that the session ended when it arrives with reason=expired', () => {
    const fixture = setup('expired');
    expect(fixture.componentInstance.errorMessage()).toBe('auth.sessionExpired');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(EN['auth.sessionExpired']);
  });

  it('shows no message when the user simply opens the page', () => {
    const fixture = setup(null);
    expect(fixture.componentInstance.errorMessage()).toBe('');
  });
});
