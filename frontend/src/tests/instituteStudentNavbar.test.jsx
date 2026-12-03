import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

let mockUser = null;

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: () => ({ user: mockUser, logout: vi.fn() }),
}));

vi.mock('../context/ThemeContext.jsx', () => ({
  useTheme: () => ({ theme: 'dark', toggleTheme: vi.fn() }),
}));

vi.mock('../lib/services.js', () => ({
  notificationService: {
    unreadCount: vi.fn().mockResolvedValue(0),
    list: vi.fn().mockResolvedValue([]),
  },
  adminService: {
    search: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../lib/api.js', () => ({
  tokenStore: { get: vi.fn(() => null) },
}));

import Layout from '../components/Layout.jsx';

describe('Layout Institute Student Navbar', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  it('places larger borderless institute logo at middle top of navbar and removes search bar for institutional students', () => {
    mockUser = {
      id: 42,
      name: 'Saurabh Dhami',
      role: 'candidate',
      institution_id: 12,
      institution: {
        id: 12,
        name: 'Vedantu Coaching',
        logo_url: 'https://example.com/vedantu-nav.png',
        logo_badge: 'VED',
      },
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Layout>
          <div>Dashboard Body</div>
        </Layout>
      </MemoryRouter>
    );

    expect(html).not.toContain('Search tests, series, eBooks, results...');
    expect(html).not.toContain('Search tests, eBooks...');
    expect(html).not.toContain('Ctrl K');
    expect(html).toContain('https://example.com/vedantu-nav.png');
    expect(html).toContain('h-11 sm:h-14 w-auto max-w-[160px] object-contain rounded-xl');
    expect(html).toContain('lg:absolute lg:left-1/2 lg:-translate-x-1/2');
    // Logo appears only once (in the top navbar center), not in the sidebar top
    expect(html.split('https://example.com/vedantu-nav.png').length - 1).toBe(1);
  });

  it('keeps navbar search bar for non-institutional direct students', () => {
    mockUser = {
      id: 99,
      name: 'Direct Student',
      role: 'candidate',
    };

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Layout>
          <div>Dashboard Body</div>
        </Layout>
      </MemoryRouter>
    );

    expect(html).toContain('Search tests, series, eBooks, results...');
    expect(html).toContain('Ctrl K');
  });
});
