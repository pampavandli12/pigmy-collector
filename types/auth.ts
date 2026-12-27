/**
 * Zod schemas and inferred types for everything auth-related: the stored
 * `AuthUser`, login/refresh/authenticate response shapes, and
 * `legacyAuthUserSchema`, which upgrades a pre-multi-account, single-`token`
 * session into the current shape.
 *
 * Server response schemas are deliberately not `.strict()`: they drop unknown
 * fields, so a backend that adds one cannot lock agents out.
 */
import { z } from 'zod';

export const agentSchemeSchema = z
  .object({
    schemeId: z.string().min(1),
    schemeName: z.string().min(1),
  })
  .strict();

export type AgentScheme = z.infer<typeof agentSchemeSchema>;

const loginSchemeSchema = z
  .object({
    schemeID: z.string().min(1),
    schemeName: z.string().min(1),
  })
  .transform(({ schemeID, schemeName }) => ({
    schemeId: schemeID,
    schemeName,
  }));

export const authUserSchema = z
  .object({
    agentCode: z.number().int(),
    agentName: z.string().min(1),
    bankCode: z.string().min(1),
    bankName: z.string().min(4),
    phoneNumber: z.string().min(1),
    lastDepositDate: z.string().min(1).nullable(),
    limitAmount: z.number().nonnegative().nullable(),
    graceDays: z.number().int().nonnegative().nullable(),
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1).nullable(),
    bankType: z.string(),
    schemes: z.array(agentSchemeSchema),
    // Defaults to null (rather than being required) because this schema also
    // re-validates sessions persisted before this field existed; without a
    // default, every such stored session would fail to parse on app launch.
    offlineTransactionLimit: z.number().int().nonnegative().nullable().default(null),
    transactionLimitPerUser: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();

export type AuthUser = z.infer<typeof authUserSchema>;

export type AgentAccountStatus = 'available' | 'loginRequired';

export type AgentAccountProfile = Omit<
  AuthUser,
  'accessToken' | 'refreshToken'
>;

export interface AgentAccountSummary extends AgentAccountProfile {
  accountId: string;
  status: AgentAccountStatus;
  lastUsedAt: number;
}

export const tokenRefreshResponseSchema = z
  .object({
    refreshToken: z.string().min(1),
    accessToken: z.string().min(1),
  });

export type TokenRefreshResponse = z.infer<typeof tokenRefreshResponseSchema>;

export const authenticateMeResponseSchema = z
  .object({
    limitAmount: z.number().nonnegative().nullable(),
    isAgentRevoked: z.boolean(),
    lastDepositDate: z.string().min(1).nullable(),
    graceDays: z.number().int().nonnegative().nullable(),
    // Optional: older backends omit this field; absent means "no cap" (fail open).
    offlineTransactionLimit: z.number().int().nonnegative().nullable().default(null),
    transactionLimitPerUser: z.number().int().nonnegative().nullable().default(null),
  });

export type AuthenticateMeResponse = z.infer<typeof authenticateMeResponseSchema>;

// lastDepositDate/limitAmount/graceDays are nullable here to match
// authUserSchema: a brand-new agent with no deposit history gets null for all
// three from the backend, and this schema must accept that shape or every such
// agent's login throws and surfaces as a misleading "check your credentials".
export const loginResponseSchema = z
  .object({
    agentName: z.string().min(1),
    agentCode: z.number().int(),
    bankCode: z.string().min(1),
    bankName: z.string().min(4),
    phoneNumber: z.string().min(1),
    lastDepositDate: z.string().min(1).nullable(),
    limitAmount: z.number().nonnegative().nullable(),
    graceDays: z.number().int().nonnegative().nullable(),
    // Optional: older backends omit this field; absent means "no cap" (fail open).
    offlineTransactionLimit: z.number().int().nonnegative().nullable().default(null),
    transactionLimitPerUser: z.number().int().nonnegative().nullable().default(null),
    refreshToken: z.string().min(1),
    accessToken: z.string().min(1),
    bankType: z.string().min(1),
    schemes: z.array(loginSchemeSchema),
  });

export const legacyAuthUserSchema = z
  .object({
    agentCode: z.number().int(),
    agentName: z.string().min(1),
    bankCode: z.string().min(1),
    bankName: z.string().min(4),
    token: z.string().min(1),
    phoneNumber: z.string().min(1),
  })
  .strict()
  .transform(
    ({ token, ...user }): AuthUser => ({
      ...user,
      lastDepositDate: null,
      limitAmount: null,
      graceDays: null,
      offlineTransactionLimit: null,
      transactionLimitPerUser: null,
      accessToken: token,
      refreshToken: null,
      bankType: '',
      schemes: [],
    }),
  );
