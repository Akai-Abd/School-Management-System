import { z } from 'zod';
import { CONFIGURABLE_MODULE_KEYS } from './common.js';

export const createPlanSchema = z.object({
  code: z.string().trim().min(2).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(100),
  maxStudents: z.coerce.number().int().positive().default(1000),
  maxStaff: z.coerce.number().int().positive().default(200),
  enabledModules: z.array(z.enum(CONFIGURABLE_MODULE_KEYS)).min(1),
  priceMonthlyInr: z.coerce.number().nonnegative().default(0),
  razorpayPlanId: z.string().trim().min(3).max(100).optional(),
});

export const updatePlanSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  maxStudents: z.coerce.number().int().positive().optional(),
  maxStaff: z.coerce.number().int().positive().optional(),
  enabledModules: z.array(z.enum(CONFIGURABLE_MODULE_KEYS)).min(1).optional(),
  priceMonthlyInr: z.coerce.number().nonnegative().optional(),
  razorpayPlanId: z.string().trim().min(3).max(100).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const onboardSchoolSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/),
  adminEmail: z.string().trim().email().toLowerCase(),
  adminName: z.string().trim().min(2).max(120),
  adminPassword: z.string().min(10).max(128),
  planId: z.string().uuid().optional(),
  trialDays: z.coerce.number().int().min(0).max(365).optional(),
});

export const updatePlatformSchoolSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  slug: z.string().trim().min(2).max(60).regex(/^[a-z0-9-]+$/).optional(),
  timezone: z.string().trim().min(2).max(64).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
  archive: z.boolean().optional(),
});

export const updateSchoolStatusSchema = z.object({
  status: z.enum(['active', 'inactive', 'suspended']),
});

export const updateSchoolSubscriptionSchema = z.object({
  planId: z.string().uuid(),
  status: z.enum(['trial', 'active', 'past_due', 'cancelled']).default('active'),
  endsAt: z.string().datetime().nullable().optional(),
});

export const billingCheckoutSchema = z.object({
  planId: z.string().uuid(),
});

export const createSupportGrantSchema = z.object({
  reason: z.string().trim().min(5).max(300),
  durationMinutes: z.coerce.number().int().min(5).max(1440).default(60),
});

export const verifyLicenseSchema = z.object({
  payload: z.string().min(10).optional(),
  signature: z.string().min(16).optional(),
  licenseKey: z.string().min(16).optional(),
}).refine((v) => Boolean(v.licenseKey || (v.payload && v.signature)), {
  message: 'Provide licenseKey or both payload and signature',
});

export const installationIdRegex = /^(ARS|SMS)-INST(-[A-Z0-9]{4}){3}$/;

export const whatsappCheckoutRequestSchema = z.object({
  planId: z.string().uuid(),
  durationMonths: z.union([z.literal(1), z.literal(6), z.literal(12)]).default(1),
  contactPhone: z.string().trim().min(7).max(24).optional(),
  notes: z.string().trim().max(240).optional(),
});

export const activateLicenseSchema = z.object({
  licenseKey: z.string().trim().min(20).max(4096),
});

export const issuePlatformLicenseSchema = z.object({
  installationId: z.string().trim().regex(installationIdRegex, 'Invalid Installation ID format'),
  planId: z.string().uuid().optional(),
  planName: z.string().trim().min(2).max(100).optional(),
  durationDays: z.coerce.number().int().min(1).max(3650).default(31),
  customExpiry: z.string().datetime().optional(),
  clientDetails: z.string().trim().max(200).optional(),
  requestId: z.string().uuid().optional(),
}).refine((v) => Boolean(v.planId || v.planName), {
  message: 'Select a subscription plan or provide a planName',
});

export const transferPlatformLicenseSchema = z.object({
  deactivationCode: z.string().trim().min(20).max(8192),
  newInstallationId: z.string().trim().regex(installationIdRegex, 'Invalid new Installation ID format'),
  transferPolicy: z.enum(['keep', 'reset']).default('keep'),
});

export const updateWhatsappConfigSchema = z.object({
  whatsappNumber: z.string().trim().min(7).max(24).or(z.literal('')),
  paymentInstructions: z.string().trim().max(500).default(''),
});
