// Webhook event types documented on docs.kemypay.com, and sample events for local tests.
// Crypto first, then payment sessions, cards and mobile money.

export interface EventGroup {
  name: string;
  /** Where KemyPay sends these events. */
  destination: string;
  types: string[];
}

export const EVENT_GROUPS: EventGroup[] = [
  {
    name: 'Crypto payments',
    destination: 'webhook endpoints of your account (Developers → Webhooks)',
    types: [
      'crypto.payment.created',
      'crypto.payment.seen',
      'crypto.payment.accepted',
      'crypto.payment.reversed',
      'crypto.payment.wrong_amount_waiting',
      'crypto.payment.paid',
      'crypto.payment.paid_over',
      'crypto.payment.wrong_amount',
      'crypto.payment.expired',
      'crypto.payment.paid_late',
      'crypto.payment.cancelled',
      'crypto.payment.received',
      'crypto.payment.under_review',
    ],
  },
  {
    name: 'Crypto withdrawals',
    destination: 'webhook endpoints of your account (Developers → Webhooks)',
    types: ['crypto.withdrawal.requested', 'crypto.withdrawal.completed', 'crypto.withdrawal.failed'],
  },
  {
    name: 'Payment sessions',
    destination: 'webhook endpoints of your account (Developers → Webhooks)',
    types: [
      'payment_session.completed',
      'payment_session.expired',
      'payment_session.cancelled',
      'payment_session.payment_failed',
    ],
  },
  {
    name: 'Cards',
    destination: 'webhook endpoints of your account (Developers → Webhooks)',
    types: [
      'card.activated',
      'card.creation_failed',
      'card.topup.completed',
      'card.topup.failed',
      'card.transaction',
      'card.3ds_request',
      'card.wallet_activation_code',
      'card.frozen',
      'card.unfrozen',
      'card.withdrawal.completed',
      'card.withdrawal.failed',
      'card.termination_pending',
      'card.terminated',
      'card.annual_fee_charged',
    ],
  },
  {
    name: 'Mobile money',
    destination: 'webhook_url of the payment or of its service (signed with the webhook_secret of the service)',
    types: [
      'mobile_money.collection.completed',
      'mobile_money.collection.failed',
      'mobile_money.payout.completed',
      'mobile_money.payout.failed',
    ],
  },
];

export const ALL_EVENT_TYPES: string[] = EVENT_GROUPS.flatMap((g) => g.types);

/**
 * Events that `POST /v1/webhooks/{code}/test-event` is documented to send
 * (docs: Payment sessions → Webhooks, Checkout → Testing).
 */
export const TEST_EVENT_TYPES: string[] = ['payment_session.completed', 'payment_session.expired', 'payment_session.cancelled'];

/** Fields of `data` the docs show as overridable in a test event. */
export const TEST_EVENT_DATA_FIELDS = ['reference', 'amount'] as const;

export interface KemyPayEvent {
  id: string;
  type: string;
  created_at: string;
  data: Record<string, unknown>;
  mode: 'live' | 'test';
}

const CRYPTO_STATUS: Record<string, string> = {
  'crypto.payment.created': 'created',
  'crypto.payment.seen': 'seen',
  'crypto.payment.accepted': 'accepted',
  'crypto.payment.reversed': 'created',
  'crypto.payment.wrong_amount_waiting': 'wrong_amount_waiting',
  'crypto.payment.paid': 'paid',
  'crypto.payment.paid_over': 'paid_over',
  'crypto.payment.wrong_amount': 'wrong_amount',
  'crypto.payment.expired': 'expired',
  'crypto.payment.paid_late': 'paid_late',
  'crypto.payment.cancelled': 'cancelled',
  'crypto.payment.received': 'wrong_amount_waiting',
  'crypto.payment.under_review': 'under_review',
};

const FINAL_CRYPTO = new Set(['paid', 'paid_over', 'wrong_amount', 'expired', 'paid_late', 'cancelled']);

function cryptoPayment(type: string, createdAt: string): Record<string, unknown> {
  const status = CRYPTO_STATUS[type] ?? 'created';
  const received: Record<string, string> = {
    paid: '26.000000',
    paid_over: '30.000000',
    paid_late: '26.000000',
    wrong_amount_waiting: '20.000000',
    wrong_amount: '20.000000',
    under_review: '26.000000',
    accepted: '26.000000',
    seen: '0.000000',
  };
  const amountReceived = received[status] ?? '0.000000';
  const withTransfer = ['crypto.payment.paid', 'crypto.payment.paid_over', 'crypto.payment.paid_late', 'crypto.payment.received', 'crypto.payment.wrong_amount_waiting'].includes(type);
  const data: Record<string, unknown> = {
    object: 'crypto_payment',
    object_version: 18342,
    id: '019b3c2e-7a41-7d10-9c3e-5f2a8b6d1e40',
    order_id: 'order-2026-12-20-0001',
    service_code: null,
    link_id: null,
    status,
    is_final: FINAL_CRYPTO.has(status),
    currency: 'USDT',
    network: 'TRON',
    address: 'TQx8sV3mKp2nR7wYc4bJ6dF9eH1gL5aZt',
    amount: '25.000000',
    network_fee: '1.000000',
    amount_to_pay: '26.000000',
    amount_received: amountReceived,
    fee: '1.000000',
    network_fee_charged: '1.000000',
    underpaid_tolerance_percent: '0.50',
    expires_at: '2026-12-20T10:30:00+00:00',
    created_at: createdAt,
    checkout_url: 'https://pay.kemypay.com/pay/crypto/019b3c2e-7a41-7d10-9c3e-5f2a8b6d1e40',
  };
  if (withTransfer) {
    const amount = type === 'crypto.payment.wrong_amount_waiting' || type === 'crypto.payment.received' ? '20.000000' : amountReceived;
    data.transfer = {
      txid: '7c1e5b0f9a3d4c2b8e6f1a0d9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b',
      amount,
      network_fee: '1.000000',
      fee: '1.000000',
      net: (Number(amount) - 2).toFixed(6),
    };
  }
  return data;
}

function cryptoWithdrawal(type: string, createdAt: string): Record<string, unknown> {
  const status = type.endsWith('completed') ? 'completed' : type.endsWith('failed') ? 'failed' : 'processing';
  return {
    object: 'crypto_withdrawal',
    object_version: 18350,
    id: '019b3c77-5d2e-7f10-8a4b-3c9e1f0d6b52',
    status,
    currency: 'USDT',
    network: 'TRON',
    amount: '150.000000',
    fee: '1.000000',
    total_debited: status === 'failed' ? '0.000000' : '151.000000',
    address: 'TJr6pYq8mV2nX4wB7cK9dH3eF5gL1sZaQu',
    reference: 'withdrawal-2026-12-20-0001',
    txid: status === 'completed' ? '3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e' : null,
    testnet: 'TRON_NILE',
    created_at: createdAt,
    completed_at: status === 'completed' ? createdAt : null,
  };
}

function paymentSession(type: string, createdAt: string): Record<string, unknown> {
  const status = type === 'payment_session.payment_failed' ? 'open' : type.slice('payment_session.'.length);
  const data: Record<string, unknown> = {
    id: '6f1c0c3e-8f0a-4a57-9a0e-1f4c3b2a9d10',
    object: 'payment_session',
    status,
    amount: '49.00',
    currency: 'USD',
    reference: 'order-1042',
    metadata: { order_id: '1042' },
    payment:
      type === 'payment_session.payment_failed'
        ? { method: 'mobile_money', mobile_money_payment: '019a9c41-7e2d-4b8f-a1c3-5d6e7f8a9b0c', crypto_status: null }
        : status === 'completed'
          ? { method: 'crypto', mobile_money_payment: null, crypto_status: 'paid' }
          : { method: null, mobile_money_payment: null, crypto_status: null },
    completed_at: status === 'completed' ? createdAt : null,
  };
  if (type === 'payment_session.payment_failed') data.failure_code = 'insufficient_balance';
  return data;
}

function mobileMoney(type: string, createdAt: string): Record<string, unknown> {
  const failed = type.endsWith('.failed');
  if (type.startsWith('mobile_money.payout.')) {
    return {
      code: '0f6f7a3c-2b1e-4c5d-9a8b-7c6d5e4f3a2b',
      reference: 'payout-0001',
      service_code: '019a8f2e-4c1b-7d3a-9e55-2b6f0c1d8a47',
      status: failed ? 'failed' : 'completed',
      country: 'CMR',
      operator: 'MTN_CMR',
      phone_number: '237670000789',
      currency: 'XAF',
      amount: '9775.00',
      fee: '225.00',
      total_debited: '10000.00',
      customer_message: 'Acme Shop',
      failure_code: failed ? 'unknown_error' : null,
      failure_message: null,
      refunded: failed,
      operator_transaction_id: failed ? null : 'MP261120.0905.B54321',
      created_at: createdAt,
      completed_at: failed ? null : createdAt,
    };
  }
  return {
    code: '019a9c41-7e2d-4b8f-a1c3-5d6e7f8a9b0c',
    reference: 'order-2026-10-29-0001',
    service_code: '019a8f2e-4c1b-7d3a-9e55-2b6f0c1d8a47',
    status: failed ? 'failed' : 'completed',
    currency: 'XAF',
    value: '1000.00',
    amount: '1000.00',
    fee: failed ? '0.00' : '33.00',
    net_amount: failed ? '0.00' : '967.00',
    failure_code: failed ? 'insufficient_balance' : null,
    metadata: { user_id: '42' },
    operator_transaction_id: failed ? null : 'MP261029.1001.A12345',
  };
}

/** Types for which the CLI has a sample event (from the payloads shown in the docs). */
export function hasSample(type: string): boolean {
  return /^(crypto\.payment\.|crypto\.withdrawal\.|payment_session\.|mobile_money\.)/.test(type) && ALL_EVENT_TYPES.includes(type);
}

/** A sample event, shaped like the docs. `data` overrides are merged on top. */
export function sampleEvent(type: string, { now = new Date(), overrides = {} as Record<string, unknown>, id }: { now?: Date; overrides?: Record<string, unknown>; id?: string } = {}): KemyPayEvent {
  const createdAt = now.toISOString().replace(/\.\d{3}Z$/, '+00:00');
  let data: Record<string, unknown>;
  if (type.startsWith('crypto.payment.')) data = cryptoPayment(type, createdAt);
  else if (type.startsWith('crypto.withdrawal.')) data = cryptoWithdrawal(type, createdAt);
  else if (type.startsWith('payment_session.')) data = paymentSession(type, createdAt);
  else if (type.startsWith('mobile_money.')) data = mobileMoney(type, createdAt);
  else data = {};
  return {
    id: id ?? `evt_local_${Math.floor(now.getTime() / 1000)}_${Math.random().toString(16).slice(2, 10)}`,
    type,
    created_at: createdAt,
    data: { ...data, ...overrides },
    mode: 'test',
  };
}
