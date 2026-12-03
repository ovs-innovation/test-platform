import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import AuthShell from '../components/AuthShell.jsx';

describe('AuthShell Institute Login Card Branding', () => {
  it('places larger institute logo at top center of login card and removes heading and small text', () => {
    const institution = {
      id: 12,
      name: 'Vedantu Coaching',
      code: 'VEDANTU-12',
      logo_url: 'https://example.com/vedantu-logo.png',
      logo_badge: 'VED',
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institute/VEDANTU-12/login']}>
        <AuthShell
          title="Vedantu Coaching Student Login"
          subtitle="Sign in with your enrollment credentials to access exams and mocks for Vedantu Coaching."
          institution={institution}
        >
          <div>Login Form Content</div>
        </AuthShell>
      </MemoryRouter>
    );

    expect(html).not.toContain('Vedantu Coaching Student Login');
    expect(html).not.toContain('Sign in with your enrollment credentials');
    expect(html).toContain('https://example.com/vedantu-logo.png');
    expect(html).toContain('class="h-20 w-20 sm:h-24 sm:w-24 object-contain rounded-2xl"');
    expect(html).toContain('flex flex-col items-center justify-center mb-4');
  });

  it('keeps heading and small subtitle for non-institute standard login pages', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/student-login']}>
        <AuthShell
          title="Student Login"
          subtitle="Sign in to your account to access tests, eBooks, and performance reports."
          institution={null}
        >
          <div>Login Form Content</div>
        </AuthShell>
      </MemoryRouter>
    );

    expect(html).toContain('Student Login');
    expect(html).toContain('Sign in to your account to access tests, eBooks, and performance reports.');
  });
});
