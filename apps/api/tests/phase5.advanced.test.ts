import vm from 'node:vm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { autoGradeObjectiveAnswer, isAttemptExpired } from '../src/modules/onlineExams/onlineExams.routes.js';
import { buildDashboardSummary } from '../src/modules/dashboards/dashboards.routes.js';
import { sanitizeRichHtml } from '../src/modules/website/website.routes.js';
import { renderPublicSchoolSite } from '../src/modules/website/website.template.js';

let dbReady = false;

describe('Phase 5 online exams, SSR website, and role dashboards', () => {
  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    if (dbReady) {
      await prisma.$disconnect();
    }
  });
  it('should enforce server-side online exam expiry and objective auto-grading (M08-AC2/AC4)', () => {
    const now = new Date('2026-11-25T10:00:00Z');
    expect(isAttemptExpired(new Date('2026-11-25T10:05:00Z'), now)).toBe(false);
    expect(isAttemptExpired(new Date('2026-11-25T09:59:59Z'), now)).toBe(true);

    const opts = [
      { id: 'o1', isCorrect: true },
      { id: 'o2', isCorrect: false },
      { id: 'o3', isCorrect: true },
    ];
    expect(autoGradeObjectiveAnswer('msq', opts, ['o1', 'o3'], 4)).toBe(4);
    expect(autoGradeObjectiveAnswer('msq', opts, ['o1'], 4)).toBe(0);
    expect(autoGradeObjectiveAnswer('descriptive', opts, [], 10)).toBeNull();
  });

  it('should sanitize website rich HTML against XSS payloads (M17-AC6)', () => {
    const dirty =
      '<p onclick="alert(1)">Hello</p><svg/onload=alert(1)><script>steal()</script><script src=//evil.com><a href="javascript:alert(2)">Link</a><a href="data:text/html,<svg/onload=1>">Bad</a>';
    const clean = sanitizeRichHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onload');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('data:text/html');
    expect(clean).toContain('<p >Hello</p>');

    const bypassed =
      '<p title="x"onmouseover="alert(1)">Hi</p><a href="&#x110000;javascript:alert(2)">Bad</a><p>Entity&#99999999;</p>';
    const cleanBypass = sanitizeRichHtml(bypassed);
    expect(cleanBypass).not.toMatch(/onmouseover/i);
    expect(cleanBypass).not.toContain('javascript:');
    expect(cleanBypass).toContain('title="x"');
  });

  it('should expose Phase 5 OpenAPI routes and enforce auth', async () => {
    const app = createApp();
    const openapi = await request(app).get('/openapi.json');
    expect(openapi.status).toBe(200);
    expect(openapi.body.paths['/api/v1/online-exams']).toBeDefined();
    expect(openapi.body.paths['/api/v1/website/pages']).toBeDefined();
    expect(openapi.body.paths['/api/v1/dashboards/summary']).toBeDefined();

    expect((await request(app).get('/api/v1/online-exams')).status).toBe(401);
    expect((await request(app).get('/api/v1/website')).status).toBe(401);
    expect((await request(app).get('/api/v1/dashboards/summary')).status).toBe(401);
  });

  it('should render modern public SSR landing page with SEO tags and escaped content (M17-AC5/AC6)', () => {
    const html = renderPublicSchoolSite({
      school: { name: 'Demo <High> School', slug: 'demo-school' },
      pageSlug: 'home',
      stats: { students: 120, teachers: 15, classes: 10, books: 500 },
      teachers: [{ fullName: 'Priya Sharma', specialization: 'Mathematics' }],
      classes: [{ name: 'Grade 1', code: 'G1' }],
      announcements: [{ title: 'PTM <script>alert(1)</script>', body: 'Friday 10 AM', createdAt: new Date('2026-11-18') }],
      events: [{ title: 'Sports Day', eventDate: new Date('2026-12-02'), description: 'School Ground' }],
      loginUrl: 'http://localhost:5173/login',
    });

    expect(html).toContain('Learning Today, Leading Tomorrow');
    expect(html).toContain('<meta name="description"');
    expect(html).toContain('<link rel="canonical" href="/public/demo-school"');
    expect(html).toContain('Priya Sharma');
    expect(html).toContain('Sports Day');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('should render public admissions page form and escape error alerts', () => {
    const html = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'admissions',
      stats: { students: 8, teachers: 3, classes: 6, books: 4 },
      teachers: [],
      classes: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Class 6', code: 'C6' }],
      announcements: [],
      events: [],
      admissionFeedback: { error: '<script>xss()</script>Bad input' },
      loginUrl: '/login',
    });

    expect(html).toContain('Online Admission Application');
    expect(html).toContain('action="/public/demo-school/admissions/apply"');
    expect(html).toContain('Class 6');
    expect(html).not.toContain('<script>xss()</script>');
  });

  it('should render public contact page form and school contact cards', () => {
    const html = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'contact',
      settings: {
        tagline: null,
        principalMessage: null,
        contactEmail: 'info@demo-school.edu',
        contactPhone: '+977-1-5551234',
        address: '12 Knowledge Avenue',
        seoDescription: null,
      },
      stats: { students: 8, teachers: 3, classes: 6, books: 4 },
      teachers: [],
      classes: [],
      announcements: [],
      events: [],
      admissionFeedback: { submitted: true },
      loginUrl: '/login',
    });

    expect(html).toContain('Contact Us');
    expect(html).toContain('We would love to hear from you');
    expect(html).toContain('action="/public/demo-school/contact/submit"');
    expect(html).toContain('12 Knowledge Avenue');
    expect(html).toContain('Your message has been sent');
  });

  it('should render classes, news & notices, and detailed teacher cards', () => {
    const classesHtml = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'classes',
      stats: { students: 8, teachers: 3, classes: 1, books: 4 },
      teachers: [],
      classes: [{ id: '1', name: 'Class 9', code: 'C9', studentCount: 2, sections: ['A', 'B'], subjects: ['Mathematics', 'Science'] }],
      announcements: [],
      events: [],
      loginUrl: '/login',
    });
    expect(classesHtml).toContain('2 students');
    expect(classesHtml).toContain('Sections: A, B');
    expect(classesHtml).toContain('Mathematics');

    const newsHtml = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'news',
      stats: { students: 8, teachers: 3, classes: 1, books: 4 },
      teachers: [],
      classes: [],
      announcements: [{ title: 'Staff Workshop', body: 'Monday 2 PM', createdAt: new Date('2026-11-20') }],
      events: [],
      loginUrl: '/login',
    });
    expect(newsHtml).toContain('News &amp; Notices');
    expect(newsHtml).toContain('Staff Workshop');

    const teachersHtml = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'teachers',
      stats: { students: 8, teachers: 3, classes: 1, books: 4 },
      teachers: [{ fullName: 'David Miller', designation: 'Senior Teacher', specialization: 'Science', qualifications: 'M.Sc. Physics', experienceYears: 8 }],
      classes: [],
      announcements: [],
      events: [],
      loginUrl: '/login',
    });
    expect(teachersHtml).toContain('Our Teachers');
    expect(teachersHtml).toContain('Senior Teacher');
    expect(teachersHtml).toContain('M.Sc. Physics');
    expect(teachersHtml).toContain('8 years experience');

    const pricingHtml = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'pricing',
      stats: { students: 8, teachers: 3, classes: 1, books: 4 },
      teachers: [],
      classes: [],
      announcements: [],
      events: [],
      plans: [
        {
          code: 'PRO<script>',
          name: 'Pro Plan',
          maxStudents: 500,
          maxStaff: 60,
          enabledModules: ['students', 'fees', 'online_exams'],
          priceMonthlyInr: 2999,
        },
      ],
      loginUrl: '/login',
    });
    expect(pricingHtml).toContain('Subscription Plans');
    expect(pricingHtml).toContain('Pro Plan');
    expect(pricingHtml).toContain('PRO&lt;script&gt;');
    expect(pricingHtml).toContain('2,999');
    expect(pricingHtml).toContain('Up to 500 active students');
    expect(pricingHtml).toContain('online exams');

    const emptyPricingHtml = renderPublicSchoolSite({
      school: { name: 'Demo High School', slug: 'demo-school' },
      pageSlug: 'pricing',
      stats: { students: 8, teachers: 3, classes: 1, books: 4 },
      teachers: [],
      classes: [],
      announcements: [],
      events: [],
      plans: [],
      loginUrl: '/login',
    });
    expect(emptyPricingHtml).toContain('No public subscription tiers are published yet.');
  });

  it('should reject cross-origin public form submissions and ignore arbitrary query error text', async () => {
    const app = createApp();
    const evilPost = await request(app)
      .post('/public/demo-school/contact/submit')
      .set('Origin', 'https://evil.example')
      .type('form')
      .send({ name: 'Test', email: 'a@b.com', message: 'Hello' });
    expect(evilPost.status).toBe(403);

    const evilAdmission = await request(app)
      .post('/public/demo-school/admissions/apply')
      .set('Origin', 'https://evil.example')
      .type('form')
      .send({ studentName: 'Test' });
    expect(evilAdmission.status).toBe(403);

    if (!dbReady) return;

    const res = await request(app).get('/public/demo-school/admissions?error=Phishing+link');
    if (res.status === 200) {
      expect(res.headers['referrer-policy']).toBe('same-origin');
      expect(res.text).not.toContain('Phishing link');
    } else {
      expect(res.status).toBe(404);
    }

    const pricingRes = await request(app).get('/public/demo-school/pricing');
    if (pricingRes.status === 200) {
      expect(pricingRes.text).toContain('Subscription Plans');
    } else {
      expect(pricingRes.status).toBe(404);
    }

    const badDate = await request(app)
      .post('/public/demo-school/admissions/apply')
      .type('form')
      .send({
        studentName: 'Test Student',
        dob: '2026-02-30',
        guardianName: 'Guardian',
        phone: '9800000000',
        email: 'parent@example.com',
      });
    expect([303, 404]).toContain(badDate.status);
  });

  it('should filter dashboard summary metrics by permission and enabled module', async () => {
    const fakeDb = {
      student: { count: async () => 12 },
      staff: { count: async () => 5 },
      leaveRequest: { count: async () => 2 },
      invoice: { aggregate: async () => ({ _sum: { totalAmount: 1000, discountAmount: 0, paidAmount: 400 } }) },
      payment: { aggregate: async () => ({ _sum: { amount: 400 } }) },
      book: { count: async () => 9 },
      bookCopy: { count: async () => 7 },
      transportRoute: { count: async () => 3 },
      hostelBed: { count: async () => 4 },
    } as never;

    const driverSummary = await buildDashboardSummary(
      {
        sessionId: 's1',
        userId: 'u1',
        email: 'driver@school.local',
        fullName: 'Demo Driver',
        isPlatformAdmin: false,
        activeSchoolId: 'school-1',
        csrfToken: 'csrf',
        roles: ['driver'],
        permissions: new Set(['transport.view']),
        enabledModules: new Set(['students', 'staff', 'fees', 'library', 'transport', 'hostel']),
      },
      fakeDb,
    );
    expect(driverSummary.metrics).toEqual({
      totalStudents: 0,
      totalStaff: 0,
      pendingLeaves: 0,
      feeCollected: 0,
      feeOutstanding: 0,
      totalBooks: 0,
      availableBookCopies: 0,
      activeRoutes: 3,
      occupiedBeds: 0,
      totalBeds: 0,
    });

    const adminSummary = await buildDashboardSummary(
      {
        sessionId: 's2',
        userId: 'u2',
        email: 'admin@school.local',
        fullName: 'Admin',
        isPlatformAdmin: false,
        activeSchoolId: 'school-1',
        csrfToken: 'csrf',
        roles: ['school_admin'],
        permissions: new Set(),
        enabledModules: new Set(['students', 'transport']),
      },
      fakeDb,
    );
    expect(adminSummary.metrics.totalStudents).toBe(12);
    expect(adminSummary.metrics.activeRoutes).toBe(3);
    expect(adminSummary.metrics.totalStaff).toBe(0);
  });

  it('should render CSP-safe theme toggle assets across public pages and support light/dark toggling', async () => {
    const html = renderPublicSchoolSite({
      school: { name: 'Demo School', slug: 'demo-school' },
      pageSlug: 'home',
      stats: { students: 10, teachers: 2, classes: 3, books: 50 },
      teachers: [],
      classes: [],
      announcements: [],
      events: [],
      loginUrl: '/login',
    });

    expect(html).toContain('<script src="/public/assets/js/public-theme.js?v=1"></script>');
    expect(html).toContain('href="/public/assets/css/theme.css?v=8"');
    expect(html).toContain('id="public-theme-toggle"');
    expect(html).not.toContain('bg-white');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/\bonclick\s*=/i);

    const app = createApp();
    const jsRes = await request(app).get('/public/assets/js/public-theme.js');
    expect(jsRes.status).toBe(200);
    expect(jsRes.text).toContain('akai-theme');

    const cssRes = await request(app).get('/public/assets/css/theme.css');
    expect(cssRes.status).toBe(200);
    expect(cssRes.text).toContain('[data-bs-theme="dark"]');

    const listeners: Record<string, () => void> = {};
    const icon = { className: 'bi bi-moon-stars-fill' };
    const attrs: Record<string, string> = {};
    const toggleBtn = {
      dataset: {} as Record<string, string>,
      setAttribute: (k: string, v: string) => { attrs[k] = v; },
      querySelector: () => icon,
      addEventListener: (ev: string, fn: () => void) => { listeners[ev] = fn; },
    };
    const fakeDoc = {
      readyState: 'complete',
      documentElement: { dataset: {} as Record<string, string> },
      getElementById: (id: string) => (id === 'public-theme-toggle' ? toggleBtn : null),
      addEventListener: vi.fn(),
    };
    const store: Record<string, string> = {};
    const fakeStorage = {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
    };
    const sandbox: Record<string, unknown> = {
      document: fakeDoc,
      localStorage: fakeStorage,
      matchMedia: () => ({ matches: false }),
    };
    sandbox.window = sandbox;
    vm.runInNewContext(jsRes.text, sandbox);

    const themeApi = sandbox.__akaiPublicTheme as {
      STORAGE_KEY: string;
      resolveTheme: (stored: string | null, prefersDark: boolean) => 'light' | 'dark';
    };
    expect(themeApi.resolveTheme('dark', false)).toBe('dark');
    expect(themeApi.resolveTheme('light', true)).toBe('light');
    expect(themeApi.resolveTheme(null, true)).toBe('dark');
    expect(themeApi.resolveTheme(null, false)).toBe('light');
    expect(fakeDoc.documentElement.dataset.bsTheme).toBe('light');
    expect(attrs['aria-pressed']).toBe('false');

    listeners.click?.();
    expect(fakeDoc.documentElement.dataset.bsTheme).toBe('dark');
    expect(store[themeApi.STORAGE_KEY]).toBe('dark');
    expect(icon.className).toBe('bi bi-sun-fill');
    expect(attrs['aria-pressed']).toBe('true');
  });
});
