export type RequestCategory = 'removal' | 'recovery';

export type TargetType =
  | 'Channel Link'
  | 'Group Link'
  | 'Account Username'
  | 'Bot Username'
  | 'Instagram Profile';

export type RequestStatus =
  | 'Pending'
  | 'Waiting for Admin Price'
  | 'Price Sent'
  | 'Confirmed'
  | 'In Review'
  | 'Resolved'
  | 'Cancelled'
  | 'Declined';

export const TARGET_TYPE_OPTIONS: TargetType[] = [
  'Channel Link',
  'Group Link',
  'Account Username',
  'Bot Username',
  'Instagram Profile',
];

export const RECOVERY_BAN_REASONS = [
  '1. Copyright Violation',
  '2. Local Laws Violation',
  '3. Terms of Service Violation',
  '4. Spam & Scam Violation',
  '5. Illegal Content Violation',
  '6. Other Restrictions',
] as const;

export const INSTAGRAM_BAN_REASONS = [
  '1. Copyright Violation',
  '2. Illegal Content Violation',
  '3. Other Restrictions',
] as const;

export type RecoveryBanReason =
  | (typeof RECOVERY_BAN_REASONS)[number]
  | (typeof INSTAGRAM_BAN_REASONS)[number];

export const REQUEST_STATUS_OPTIONS: RequestStatus[] = [
  'Pending',
  'Waiting for Admin Price',
  'Price Sent',
  'Confirmed',
  'In Review',
  'Resolved',
  'Cancelled',
  'Declined',
];

export interface ConversationMessage {
  id: string;
  sender: 'system' | 'user' | 'admin';
  text: string;
  timestamp: string;
  action?: string;
}

export interface SupportRequestPayload {
  requestType: RequestCategory;
  fullName: string;
  telegramUsername: string;
  targetType: TargetType;
  targetValue: string;
  reason: string;
  banReason?: string;
  bannedMessage?: string;
  screenshotDataUrl?: string;
  screenshotFileName?: string;
  additionalDetails?: string;
  idempotencyKey: string;
  companyWebsite?: string; // Honeypot field
}

export interface SupportRequestRecord {
  requestId: string;
  requestType: RequestCategory;
  fullName: string;
  telegramUsername: string;
  targetType: TargetType;
  targetValue: string;
  reason: string;
  banReason?: string;
  bannedMessage?: string;
  hasScreenshot?: boolean;
  additionalDetails?: string;
  status: RequestStatus;
  submittedAt: string;
  telegramDelivered: boolean;
  supportChatUrl?: string;
  userChatId?: string;
  userTelegramId?: number;
  userTelegramFirstName?: string;
  userTelegramFullName?: string;
  userTelegramHandle?: string;
  userConfirmedStart?: boolean;
  priceQuote?: string;
  priceMessage?: string;
  priceSentAt?: string;
  priceDecision?: 'proceed' | 'cancel';
  priceDecidedAt?: string;
  paymentConfirmedAt?: string;
  cancelledAt?: string;
  conversation?: ConversationMessage[];
}

export interface SubmitRequestResponse {
  ok: boolean;
  requestId?: string;
  requestType?: RequestCategory;
  supportChatUrl?: string;
  submittedAt?: string;
  message: string;
}

export interface AdminAuthStatus {
  configured: boolean;
  requiresBootstrap: boolean;
}
