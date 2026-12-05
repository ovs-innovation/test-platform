import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import AuthShell from '../components/AuthShell.jsx';

describe('AuthShell Institute Student Portal Layout', () => {
  it('renders dedicated showcase layout and frosted Student Sign In card when institution is provided', () => {
    const institution = {
      id: 12,
      name: 'SS Classes',
      code: 'SS C-2026',
      city: 'Ghaziabad',
      logo_url: 'https://example.com/ss-logo.png',
      logo_badge: 'SSC',
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institute/SS%20C-2026/login']}>
        <AuthShell
          title="SS Classes Student Login"
          subtitle="Sign in with your enrollment credentials to access exams and mocks for SS Classes."
          institution={institution}
        >
          <div>Login Form Content</div>
        </AuthShell>
      </MemoryRouter>
    );

    expect(html).toContain('lg:h-dvh lg:overflow-hidden');
    expect(html).toContain('Back to Home');
    expect(html).toContain('https://example.com/ss-logo.png');
    expect(html).toContain('SS Classes');
    expect(html).toContain('Ghaziabad');
    expect(html).toContain('NEET • JEE • FOUNDATION');
    expect(html).toContain('Student Portal');
    expect(html).toContain("Your institute&#x27;s trusted place for assessments and progress.");
    expect(html).toContain('/edvedum/institute-classroom-hero.jpg');
    expect(html).toContain('Online Assessments');
    expect(html).toContain('Test Results');
    expect(html).toContain('Learning Progress');
    expect(html).toContain('Student Sign In');
    expect(html).toContain('Login Form Content');
    expect(html).not.toContain('SS Classes Student Login');
  });

  it('uses custom login_hero_image_url when configured on institution', () => {
    const institution = {
      id: 12,
      name: 'SS Classes',
      code: 'SS C-2026',
      city: 'Ghaziabad',
      login_hero_image_url: 'https://cdn.example.com/ss-custom-campus.jpg',
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/institute/SS%20C-2026/login']}>
        <AuthShell institution={institution}>
          <div>Login Form Content</div>
        </AuthShell>
      </MemoryRouter>
    );

    expect(html).toContain('https://cdn.example.com/ss-custom-campus.jpg');
    expect(html).not.toContain('/edvedum/institute-classroom-hero.jpg');
  });

  it('keeps heading and standard subtitle for non-institute login pages', () => {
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
    expect(html).not.toContain('Student Sign In');
  });
});
