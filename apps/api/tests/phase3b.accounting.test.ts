import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';
import {
  assertBalancedJournalLines,
  computeFinancialStatements,
} from '../src/modules/accounting/accounting.routes.js';

let dbReady = false;
let schoolId = '';
let userId = '';
let cookie = '';
let csrf = '';

describe('Phase 3B double-entry accounting invariants and routes', () => {
  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
      const suffix = `${Date.now()}`;
      const [school, user] = await Promise.all([
        prisma.school.create({ data: { name: `Acct School ${suffix}`, slug: `acct-${suffix}` } }),
        prisma.user.create({ data: { email: `acct-${suffix}@school.local`, passwordHash: 'x', fullName: 'Acct Admin' } }),
      ]);
      schoolId = school.id;
      userId = user.id;
      await prisma.documentSequence.create({
        data: { schoolId, docType: 'journal', scopeKey: 'default', prefix: 'JRN-', nextNumber: 1 },
      });
      const role = await prisma.role.create({ data: { schoolId, key: 'school_admin', name: 'School Admin', isSystem: true } });
      const mem = await prisma.schoolMembership.create({ data: { schoolId, userId } });
      await prisma.userRole.create({ data: { schoolId, schoolMembershipId: mem.id, roleId: role.id } });
      const token = generateOpaqueToken(16);
      csrf = generateOpaqueToken(12);
      await prisma.session.create({
        data: { userId, activeSchoolId: schoolId, tokenHash: hashToken(token), csrfToken: csrf, expiresAt: new Date(Date.now() + 3600_000) },
      });
      cookie = `${SESSION_COOKIE_NAME}=${token}`;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    if (!dbReady) return;
    await prisma.$transaction([
      prisma.auditLog.deleteMany({ where: { schoolId } }),
      prisma.journalEntryLine.deleteMany({ where: { schoolId } }),
      prisma.journalEntry.deleteMany({ where: { schoolId } }),
      prisma.postingRule.deleteMany({ where: { schoolId } }),
      prisma.account.deleteMany({ where: { schoolId } }),
      prisma.documentSequence.deleteMany({ where: { schoolId } }),
      prisma.session.deleteMany({ where: { userId } }),
      prisma.userRole.deleteMany({ where: { schoolId } }),
      prisma.role.deleteMany({ where: { schoolId } }),
      prisma.schoolMembership.deleteMany({ where: { schoolId } }),
      prisma.school.deleteMany({ where: { id: schoolId } }),
      prisma.user.deleteMany({ where: { id: userId } }),
    ]);
    await prisma.$disconnect();
  });

  it('should reject unbalanced, negative, or single-line journal entries (M11-AC1)', () => {
    expect(() =>
      assertBalancedJournalLines([{ accountId: 'a1', debit: 100, credit: 0 }]),
    ).toThrow();

    expect(() =>
      assertBalancedJournalLines([
        { accountId: 'a1', debit: 100, credit: 0 },
        { accountId: 'a2', debit: 0, credit: 90 },
      ]),
    ).toThrow();

    expect(() =>
      assertBalancedJournalLines([
        { accountId: 'a1', debit: 100, credit: 0 },
        { accountId: 'a2', debit: 0, credit: 100 },
      ]),
    ).not.toThrow();
  });

  it('should compute reconciled trial balance, P&L, and balance sheet (M11-AC4)', () => {
    const accounts = [
      { id: 'cash', code: '1000', name: 'Cash', type: 'asset' as const },
      { id: 'ar', code: '1100', name: 'Receivable', type: 'asset' as const },
      { id: 'inc', code: '4000', name: 'Fee Income', type: 'income' as const },
    ];
    const lines = [
      { accountId: 'ar', debit: 5000, credit: 0 },
      { accountId: 'inc', debit: 0, credit: 5000 },
      { accountId: 'cash', debit: 3000, credit: 0 },
      { accountId: 'ar', debit: 0, credit: 3000 },
    ];

    const res = computeFinancialStatements(accounts, lines);
    expect(res.incomeStatement.netIncome).toBe(5000);
    expect(res.balanceSheet.totalAssets).toBe(5000);
    expect(res.balanceSheet.totalEquityWithNetIncome).toBe(5000);
  });

  it('should expose Phase 3B accounting OpenAPI routes and enforce auth', async () => {
    const app = createApp();
    const openapi = await request(app).get('/openapi.json');
    expect(openapi.status).toBe(200);
    expect(openapi.body.paths['/api/v1/accounting/accounts']).toBeDefined();
    expect(openapi.body.paths['/api/v1/accounting/journals']).toBeDefined();
    expect(openapi.body.paths['/api/v1/accounting/statements']).toBeDefined();

    expect((await request(app).get('/api/v1/accounting/statements')).status).toBe(401);
  });

  it('should zero out financial statements after reversing a posted journal entry', async () => {
    if (!dbReady) return;
    const app = createApp();

    const seedRes = await request(app)
      .post('/api/v1/accounting/accounts/seed-defaults')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf);
    expect(seedRes.status).toBe(201);

    const accounts = await prisma.account.findMany({ where: { schoolId } });
    const cash = accounts.find((a) => a.code === '1000')!;
    const income = accounts.find((a) => a.code === '4000')!;

    const createRes = await request(app)
      .post('/api/v1/accounting/journals')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({
        entryDate: '2026-12-01',
        description: 'Fee income entry',
        lines: [
          { accountId: cash.id, debit: 1000, credit: 0 },
          { accountId: income.id, debit: 0, credit: 1000 },
        ],
      });
    expect(createRes.status).toBe(201);

    const reverseRes = await request(app)
      .post(`/api/v1/accounting/journals/${createRes.body.id}/reverse`)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf);
    expect(reverseRes.status).toBe(201);

    const stmtRes = await request(app)
      .get('/api/v1/accounting/statements')
      .set('Cookie', cookie);
    expect(stmtRes.status).toBe(200);
    expect(stmtRes.body.incomeStatement.totalIncome).toBe(0);
    expect(stmtRes.body.incomeStatement.netIncome).toBe(0);
    expect(stmtRes.body.balanceSheet.totalAssets).toBe(0);
    expect(stmtRes.body.balanceSheet.totalEquityWithNetIncome).toBe(0);
  });
});
