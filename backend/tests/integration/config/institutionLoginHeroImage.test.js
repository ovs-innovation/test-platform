import { describe, it, expect, vi, beforeEach } from 'vitest';

const queryMock = vi.fn();
const processAndUploadImageMock = vi.fn();

vi.mock('../../../src/config/db.js', () => ({
  query: (...args) => queryMock(...args),
  pool: { connect: vi.fn() },
  withTransaction: vi.fn(async (cb) => cb({ query: queryMock })),
  testConnection: vi.fn(),
}));

vi.mock('../../../src/services/cloudinaryService.js', () => ({
  processAndUploadImage: (...args) => processAndUploadImageMock(...args),
}));

import { createInstitution, updateInstitution, getInstitutions } from '../../../src/controllers/adminController.js';
import { getPublicInstitution, getPublicInstitutions } from '../../../src/controllers/authController.js';

function invokeHandler(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        resolve({ statusCode: this.statusCode, data });
      },
    };
    handler(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

describe('Institution Login Hero Banner Image Configuration', () => {
  beforeEach(() => {
    queryMock.mockReset();
    processAndUploadImageMock.mockReset();
    processAndUploadImageMock.mockImplementation(async (val) => {
      if (!val) return '';
      if (val.startsWith('data:image/')) return 'https://cdn.cloudinary.test/edvedum/uploaded-hero.jpg';
      return val;
    });
  });

  it('persists uploaded custom loginHeroImageUrl when updating a Partner School in adminController', async () => {
    let capturedUpdateParams = null;

    queryMock.mockImplementation(async (sql, params) => {
      if (sql.includes('ALTER TABLE institutions ADD COLUMN')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT * FROM institutions WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: 7,
            name: 'SS Classes',
            code: 'SS C-2026',
            email: 'admin@ss.test',
            password_hash: 'hash',
            raw_password: 'pass',
            question_bank_access: true,
          }],
        };
      }
      if (sql.includes('UPDATE institutions')) {
        capturedUpdateParams = params;
        return {
          rowCount: 1,
          rows: [{
            id: 7,
            schoolId: 'SS C-2026',
            name: 'SS Classes',
            loginHeroImageUrl: 'https://cdn.cloudinary.test/edvedum/uploaded-hero.jpg',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const { statusCode, data } = await invokeHandler(updateInstitution, {
      params: { id: '7' },
      body: {
        name: 'SS Classes',
        loginHeroImageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      },
    });

    expect(statusCode).toBe(200);
    expect(processAndUploadImageMock).toHaveBeenCalledWith(
      'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      'edvedum/institutions/7'
    );
    expect(capturedUpdateParams[8]).toBe('https://cdn.cloudinary.test/edvedum/uploaded-hero.jpg');
    expect(data.institution.loginHeroImageUrl).toBe('https://cdn.cloudinary.test/edvedum/uploaded-hero.jpg');
  });

  it('allows clearing custom loginHeroImageUrl back to empty string so default image restores', async () => {
    let capturedUpdateParams = null;

    queryMock.mockImplementation(async (sql, params) => {
      if (sql.includes('ALTER TABLE institutions ADD COLUMN')) return { rowCount: 0, rows: [] };
      if (sql.includes('SELECT * FROM institutions WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{ id: 7, name: 'SS Classes', password_hash: 'h', raw_password: 'p', question_bank_access: false }],
        };
      }
      if (sql.includes('UPDATE institutions')) {
        capturedUpdateParams = params;
        return { rowCount: 1, rows: [{ id: 7, loginHeroImageUrl: '' }] };
      }
      return { rowCount: 0, rows: [] };
    });

    const { data } = await invokeHandler(updateInstitution, {
      params: { id: '7' },
      body: { loginHeroImageUrl: '' },
    });

    expect(capturedUpdateParams[8]).toBe('');
    expect(data.institution.loginHeroImageUrl).toBe('');
  });

  it('includes loginHeroImageUrl in admin listing and login_hero_image_url in public auth resolvers', async () => {
    queryMock.mockImplementation(async (sql) => {
      if (sql.includes('COUNT(u.id)::int AS "activeStudents"')) {
        return {
          rowCount: 1,
          rows: [{
            id: 7,
            schoolId: 'SS C-2026',
            name: 'SS Classes',
            loginHeroImageUrl: 'https://cdn.example.com/custom-campus.jpg',
            totalLicenses: 100,
            activeStudents: 12,
          }],
        };
      }
      if (sql.includes('WHERE LOWER(code) = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: 7,
            name: 'SS Classes',
            code: 'SS C-2026',
            logo_url: 'https://cdn.example.com/logo.png',
            login_hero_image_url: 'https://cdn.example.com/custom-campus.jpg',
            is_active: true,
          }],
        };
      }
      if (sql.includes('WHERE is_active = TRUE')) {
        return {
          rowCount: 1,
          rows: [{
            id: 7,
            name: 'SS Classes',
            code: 'SS C-2026',
            logo_url: 'https://cdn.example.com/logo.png',
            login_hero_image_url: 'https://cdn.example.com/custom-campus.jpg',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const adminRes = await invokeHandler(getInstitutions, {});
    expect(adminRes.data.institutions[0].loginHeroImageUrl).toBe('https://cdn.example.com/custom-campus.jpg');

    const resolveRes = await invokeHandler(getPublicInstitution, { params: { identifier: 'SS C-2026' } });
    expect(resolveRes.data.institution.login_hero_image_url).toBe('https://cdn.example.com/custom-campus.jpg');

    const publicListRes = await invokeHandler(getPublicInstitutions, {});
    expect(publicListRes.data.institutions[0].login_hero_image_url).toBe('https://cdn.example.com/custom-campus.jpg');
  });

  it('persists loginHeroImageUrl when creating a new partner school', async () => {
    let capturedInsertParams = null;

    queryMock.mockImplementation(async (sql, params) => {
      if (sql.includes('SELECT id FROM institutions')) return { rowCount: 0, rows: [] };
      if (sql.includes('ALTER TABLE institutions ADD COLUMN')) return { rowCount: 0, rows: [] };
      if (sql.includes('INSERT INTO institutions')) {
        capturedInsertParams = params;
        return {
          rowCount: 1,
          rows: [{
            id: 9,
            schoolId: 'NEW-2026',
            name: 'New Academy',
            loginHeroImageUrl: 'https://cdn.example.com/banner.jpg',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    });

    const { statusCode, data } = await invokeHandler(createInstitution, {
      body: {
        name: 'New Academy',
        schoolId: 'NEW-2026',
        email: 'admin@new.test',
        password: 'pass',
        loginHeroImageUrl: 'https://cdn.example.com/banner.jpg',
      },
    });

    expect(statusCode).toBe(201);
    expect(capturedInsertParams[8]).toBe('https://cdn.example.com/banner.jpg');
    expect(data.institution.loginHeroImageUrl).toBe('https://cdn.example.com/banner.jpg');
  });
});
