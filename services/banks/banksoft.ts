/**
 * The `banksoft` bank adapter — the default/fallback bank type. Requires
 * `agentName`, same as the other bank adapters; see
 * `services/banks/registry.ts` for how adapters are selected.
 */
import { API_ENDPOINTS } from '@/utils/constants';
import { BankTransactionAdapter, commonTransactionFields } from './types';

export const BANKSOFT = 'banksoft' as const;

export const banksoftAdapter: BankTransactionAdapter = {
  bankType: BANKSOFT,
  endpoint: API_ENDPOINTS.ADD_TRANSACTION,
  buildPayload(draft) {
    const agentName = draft.agentName?.trim() ?? '';
    if (!agentName) {
      throw new Error('Banksoft transaction is missing agent name.');
    }

    return {
      ...commonTransactionFields(draft),
      bankType: BANKSOFT,
      agentName,
    };
  },
  toRequest(payload) {
    if (!payload.agentName) {
      throw new Error('Banksoft transaction is missing agent name.');
    }

    return {
      userId: payload.userId,
      agentCode: payload.agentCode,
      agentName: payload.agentName,
      bankCode: payload.bankCode,
      collectedAmount: payload.collectedAmount,
      schemename: payload.schemename,
      schemeId: payload.schemeId,
      collectiontype: payload.collectiontype,
      customerName: payload.customerName,
      accountNumber: payload.accountNumber,
      transactionId: payload.transactionId,
    };
  },
};
