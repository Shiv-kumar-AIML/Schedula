import { z } from 'zod';
import { isValidTimeZone } from './OrganizationService';
import { daySchema } from './SchedulingService';

// The one definition of what an HR change may contain. Routes and Pimon's approvable actions
// (HrApprovalActions.ts) both parse with these, so a change proposed by Pimon is validated exactly
// like the same change made by hand.

export const optionalId = z.string().uuid().nullish();
export const text = (max: number) => z.string().trim().max(max);

export const employmentType = z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'CONSULTANT']);

export const createEmployeeSchema = z
  .object({
    firstName: text(80).min(1, 'First name is required'),
    lastName: text(80).optional().default(''),
    workEmail: z.string().trim().toLowerCase().email('Enter a valid work email').max(254),
    employeeCode: text(40).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Use letters, numbers and - _ . /').nullish(),
    designation: text(120).nullish(),
    departmentId: optionalId,
    managerId: optionalId,
    locationId: optionalId,
    employmentType: employmentType.optional().default('FULL_TIME'),
    joiningDate: daySchema,
    probationEndsOn: daySchema.nullish(),
    teamIds: z.array(z.string().uuid()).max(10).optional().default([]),
    role: z.enum(['ADMIN', 'HR', 'MANAGER', 'MEMBER']).optional().default('MEMBER'),
  })
  .strict();

export const updateEmployeeSchema = z
  .object({
    firstName: text(80).min(1).optional(),
    lastName: text(80).optional(),
    employeeCode: text(40).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'Use letters, numbers and - _ . /').nullish(),
    designation: text(120).nullish(),
    departmentId: optionalId,
    managerId: optionalId,
    locationId: optionalId,
    employmentType: employmentType.optional(),
    joiningDate: daySchema.optional(),
    probationEndsOn: daySchema.nullish(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const nameField = z.string().trim().min(1, 'Name is required').max(80);

// The company's name, shown everywhere (joining links say "Welcome to <name>") — never an email.
export const companyNameField = z
  .string()
  .trim()
  .min(2, 'Company name is too short')
  .max(120)
  .refine((v) => !v.includes('@'), 'Use your company’s name (like Shiva Roots), not an email address.');

export const settingsSchema = z
  .object({
    name: companyNameField.optional(),
    timezone: z.string().max(64).refine(isValidTimeZone, 'Invalid timezone').optional(),
    leaveYearStartMonth: z.number().int().min(1).max(12).optional(),
    weekendDays: z.array(z.number().int().min(0).max(6)).max(6).optional().transform((v) => (v ? [...new Set(v)].sort() : v)),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const departmentSchema = z
  .object({
    name: nameField,
    code: z.string().trim().max(20).nullish(),
    parentId: z.string().uuid().nullish(),
    headId: z.string().uuid().nullish(),
  })
  .strict();
export const departmentUpdateSchema = departmentSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const locationSchema = z
  .object({
    name: nameField,
    timezone: z.string().max(64).refine(isValidTimeZone, 'Invalid timezone').optional(),
    countryCode: z.string().trim().length(2).toUpperCase().nullish(),
    city: z.string().trim().max(80).nullish(),
  })
  .strict();
export const locationUpdateSchema = locationSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');

