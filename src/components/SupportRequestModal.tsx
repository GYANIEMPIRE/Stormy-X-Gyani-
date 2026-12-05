import {
  AlertCircle,
  AtSign,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ImagePlus,
  KeyRound,
  Link2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useRef, useState, type ChangeEvent, type FormEvent} from 'react';
import {
  INSTAGRAM_BAN_REASONS,
  RECOVERY_BAN_REASONS,
  TARGET_TYPE_OPTIONS,
  type RequestCategory,
  type SubmitRequestResponse,
  type TargetType,
} from '../types/requests.ts';
import {
  getDeviceNotificationStatus,
  registerRequestPushSubscription,
  requestNotificationPermissionSync,
  saveTrackedRequestForNotification,
  syncStoredRequestsPushSubscriptions,
} from '../utils/notifications.ts';
import {apiFetch, getFriendlyNetworkError, parseApiJson} from '../utils/api.ts';

export interface DispatchedReceipt {
  requestId: string;
  requestType: RequestCategory;
  fullName: string;
  targetType: TargetType;
  supportChatUrl: string;
  submittedAt: string;
  message: string;
}

interface SupportRequestModalProps {
  activeCategory: RequestCategory | null;
  onClose: () => void;
  onDone?: (receipt: DispatchedReceipt) => void;
  onSwitchCategory: (category: RequestCategory) => void;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getTargetPlaceholder(targetType: TargetType): string {
  switch (targetType) {
    case 'Channel Link':
      return 'https://t.me/channel_name';
    case 'Group Link':
      return 'https://t.me/group_name';
    case 'Account Username':
      return '@account_username or Chat ID (e.g. 8819047150)';
    case 'Bot Username':
      return '@example_bot';
    case 'Instagram Profile':
      return 'https://instagram.com/username';
  }
}

function getRecoveryBanHeading(targetType: TargetType): {
  label: string;
  boxTitle: string;
} {
  switch (targetType) {
    case 'Channel Link':
      return {label: 'Channel Banned Reason', boxTitle: 'CHANNEL BAN REASON'};
    case 'Group Link':
      return {label: 'Group Banned Reason', boxTitle: 'GROUP BAN REASON'};
    case 'Account Username':
      return {label: 'Account Banned Reason', boxTitle: 'ACCOUNT BAN REASON'};
    case 'Bot Username':
      return {label: 'Bot Banned Reason', boxTitle: 'BOT BAN REASON'};
    case 'Instagram Profile':
      return {label: 'Instagram Banned Reason', boxTitle: 'INSTAGRAM BAN REASON'};
  }
}

async function compressScreenshotToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = objectUrl;
    });

    const maxDim = 1400;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.max(1, Math.round((height * maxDim) / width));
        width = maxDim;
      } else {
        width = Math.max(1, Math.round((width * maxDim) / height));
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas unavailable');
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface RequestFormProps {
  category: RequestCategory;
  onClose: () => void;
  onDone?: (receipt: DispatchedReceipt) => void;
}

function SupportRequestForm({category, onClose, onDone}: RequestFormProps) {
  const isRemoval = category === 'removal';

  const [fullName, setFullName] = useState('');
  const [telegramUsername, setTelegramUsername] = useState('');
  const [targetType, setTargetType] = useState<TargetType>('Channel Link');
  const [targetValue, setTargetValue] = useState('');
  const [reason, setReason] = useState('');
  const [banReason, setBanReason] = useState<string>('');
  const [bannedMessage, setBannedMessage] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotFileName, setScreenshotFileName] = useState<string | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);
  const [companyWebsite, setCompanyWebsite] = useState(''); // Honeypot
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey());

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedReceipt, setSubmittedReceipt] = useState<DispatchedReceipt | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [notifStatus, setNotifStatus] = useState(() => getDeviceNotificationStatus());
  const [pushSubscribed, setPushSubscribed] = useState(false);

  const refreshNotificationStatus = () => {
    setNotifStatus(getDeviceNotificationStatus());
  };

  const handleEnableDeviceAlerts = async () => {
    const result = await requestNotificationPermissionSync();
    refreshNotificationStatus();
    if (result === 'granted') {
      await syncStoredRequestsPushSubscriptions();
      if (submittedReceipt) {
        const registered = await registerRequestPushSubscription(submittedReceipt.requestId);
        setPushSubscribed(registered);
      }
    }
  };

  const handleScreenshotChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrorMessage('Please attach a valid image screenshot (PNG, JPG, or WEBP).');
      e.target.value = '';
      return;
    }

    try {
      const compressed = await compressScreenshotToDataUrl(file);
      setErrorMessage(null);
      setScreenshotDataUrl(compressed);
      setScreenshotFileName(file.name);
    } catch {
      setErrorMessage('Unable to read that screenshot image. Please choose another photo.');
    }
  };

  const clearScreenshot = () => {
    setScreenshotDataUrl(null);
    setScreenshotFileName(null);
    if (screenshotInputRef.current) {
      screenshotInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setErrorMessage(null);

    const trimmedName = fullName.trim();
    const trimmedUser = telegramUsername.trim().replace(/^@+/, '');
    const trimmedTarget = targetValue.trim();
    const trimmedReason = reason.trim();
    const trimmedBannedMsg = bannedMessage.trim();

    if (trimmedName.length < 2) {
      setErrorMessage('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/.test(trimmedUser)) {
      setErrorMessage(
        'Please enter a valid Telegram username (e.g. @username, 3–32 letters/numbers/underscores).'
      );
      return;
    }
    if (trimmedTarget.length < 3) {
      setErrorMessage(`Please enter a valid ${targetType.toLowerCase()}.`);
      return;
    }

    let finalReason = trimmedReason;
    if (isRemoval) {
      if (trimmedReason.length < 10) {
        setErrorMessage('Please describe your removal reason (at least 10 characters).');
        return;
      }
    } else {
      const requiresBanReason = targetType !== 'Account Username';
      if (requiresBanReason && !banReason) {
        setErrorMessage('Please select a Ban Reason from the options above.');
        return;
      }
      if (trimmedBannedMsg.length < 5) {
        setErrorMessage(
          targetType === 'Account Username'
            ? 'Please enter Send Account Details (at least 5 characters).'
            : 'Please copy & paste the banned message (at least 5 characters).'
        );
        return;
      }
      finalReason =
        requiresBanReason && banReason ? `${banReason} — ${trimmedBannedMsg}` : trimmedBannedMsg;
    }

    const permissionPromise = requestNotificationPermissionSync();

    setSubmitting(true);
    try {
      const response = await apiFetch('/api/requests', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          requestType: category,
          fullName: trimmedName,
          telegramUsername: `@${trimmedUser}`,
          targetType,
          targetValue: trimmedTarget,
          reason: finalReason,
          banReason: !isRemoval && targetType !== 'Account Username' ? banReason : undefined,
          bannedMessage: !isRemoval ? trimmedBannedMsg : undefined,
          screenshotDataUrl: !isRemoval && screenshotDataUrl ? screenshotDataUrl : undefined,
          screenshotFileName:
            !isRemoval && screenshotFileName ? screenshotFileName : undefined,
          idempotencyKey,
          companyWebsite,
        }),
      });

      const {data, diagnosticMessage} = await parseApiJson<SubmitRequestResponse>(response);
      if (!response.ok || !data?.ok || !data.requestId || !data.supportChatUrl) {
        setErrorMessage(
          data?.message ||
            diagnosticMessage ||
            'Submission failed. Please verify your details and try again.'
        );
        return;
      }

      const receipt: DispatchedReceipt = {
        requestId: data.requestId,
        requestType: data.requestType || category,
        fullName: trimmedName,
        targetType,
        supportChatUrl: data.supportChatUrl,
        submittedAt: data.submittedAt || new Date().toISOString(),
        message: data.message,
      };

      saveTrackedRequestForNotification({
        requestId: receipt.requestId,
        fullName: receipt.fullName,
        requestType: receipt.requestType,
        targetType: receipt.targetType,
      });
      setSubmittedReceipt(receipt);
      void registerRequestPushSubscription(receipt.requestId, permissionPromise).then(
        (registered) => {
          setPushSubscribed(registered);
          refreshNotificationStatus();
        }
      );
    } catch (err) {
      setErrorMessage(
        getFriendlyNetworkError(
          err,
          'Network error while reaching the Team Tornado server. Please check your connection and try again.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyId = async () => {
    if (!submittedReceipt) return;
    try {
      await navigator.clipboard.writeText(submittedReceipt.requestId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const resetForAnother = () => {
    setFullName('');
    setTelegramUsername('');
    setTargetValue('');
    setReason('');
    setBanReason('');
    setBannedMessage('');
    clearScreenshot();
    setErrorMessage(null);
    setSubmittedReceipt(null);
    setPushSubscribed(false);
    setIdempotencyKey(generateIdempotencyKey());
  };

  if (submittedReceipt) {
    return (
      <div className="p-6 sm:p-8 text-center">
        {/* Unique Emerald-Cyan-Gold Aurora Verified Emblem */}
        <div className="relative mx-auto inline-flex items-center justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-3 rounded-full bg-gradient-to-tr from-emerald-500/35 via-cyan-400/25 to-amber-400/35 blur-xl"
          />
          <div className="relative inline-flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-tr from-emerald-400 via-cyan-300 to-amber-300 p-[2px] shadow-[0_0_30px_rgba(52,211,153,0.4)]">
            <div className="flex h-full w-full items-center justify-center rounded-full bg-[#071828]/90 backdrop-blur-md">
              <CheckCircle2 className="h-8 w-8 text-emerald-300" />
            </div>
          </div>
        </div>

        <p className="mt-5 text-[11px] font-bold tracking-[0.24em] text-emerald-300 uppercase">
          Verified Dispatch
        </p>

        <h3 className="mt-1.5 font-display text-2xl font-bold bg-gradient-to-r from-white via-emerald-100 to-amber-200 bg-clip-text text-transparent">
          {isRemoval ? 'Removal Request Dispatched' : 'Recovery Request Dispatched'}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-200/85 max-w-md mx-auto">
          {submittedReceipt.message}
        </p>

        {/* Prismatic Frosted Receipt Summary */}
        <div className="mt-6 rounded-2xl bg-gradient-to-br from-emerald-400/65 via-cyan-300/35 to-amber-300/65 p-[1px] shadow-[0_18px_45px_-12px_rgba(16,185,129,0.28)]">
          <div className="rounded-[15px] bg-gradient-to-b from-[#0a1d2e]/90 via-[#081524]/95 to-[#0c172c]/95 p-4 sm:p-5 text-left space-y-3 backdrop-blur-xl">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-medium text-emerald-200/80">Request ID</span>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono-tabular text-sm font-bold bg-gradient-to-r from-emerald-200 via-white to-amber-200 bg-clip-text text-transparent break-all text-right">
                  {submittedReceipt.requestId}
                </span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-emerald-400/35 bg-emerald-400/10 text-emerald-200 hover:bg-emerald-400/20 hover:text-white cursor-pointer transition-colors"
                  aria-label="Copy Request ID"
                >
                  {copiedId ? (
                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-white/15 pt-3">
              <span className="text-xs font-medium text-cyan-200/80">Request Type</span>
              <span
                className={`text-xs font-bold uppercase tracking-wider ${
                  submittedReceipt.requestType === 'removal'
                    ? 'text-rose-300'
                    : 'text-cyan-300'
                }`}
              >
                {submittedReceipt.requestType}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-white/15 pt-3">
              <span className="text-xs font-medium text-amber-200/80">Submitted</span>
              <span className="font-mono-tabular text-xs text-amber-100/90">
                {new Date(submittedReceipt.submittedAt).toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {!pushSubscribed &&
          !notifStatus.isEmbeddedIframe &&
          ((notifStatus.isIOS && !notifStatus.isStandalone) ||
            notifStatus.permission === 'default') && (
            <div className="mt-4 rounded-2xl border border-cyan-400/35 bg-cyan-950/35 px-4 py-3 text-left text-xs text-slate-100 backdrop-blur-md">
              {notifStatus.isIOS && !notifStatus.isStandalone ? (
                <p className="text-slate-200 leading-relaxed">
                  For iPhone / iPad lock-screen push alerts after payment confirmation, tap{' '}
                  <strong>Share</strong> → <strong>Add to Home Screen</strong> in Safari.
                </p>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <span className="text-slate-200">
                    Allow device notifications to get an alert when your payment is confirmed.
                  </span>
                  <button
                    type="button"
                    onClick={handleEnableDeviceAlerts}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:brightness-110 cursor-pointer whitespace-nowrap"
                  >
                    <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Allow Notifications</span>
                  </button>
                </div>
              )}
            </div>
          )}

        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={resetForAnother}
            className="w-full sm:w-auto rounded-full border border-white/25 bg-white/[0.08] px-6 py-3 text-sm font-semibold text-white hover:bg-white/[0.16] transition-colors cursor-pointer backdrop-blur-md"
          >
            Submit Another Request
          </button>
          <button
            type="button"
            onClick={() => {
              if (onDone) {
                onDone(submittedReceipt);
              } else {
                onClose();
              }
            }}
            className="w-full sm:w-auto rounded-full bg-gradient-to-r from-emerald-300 via-teal-200 to-amber-200 px-8 py-3 text-sm font-display font-bold tracking-wide text-slate-950 shadow-[0_10px_28px_rgba(52,211,153,0.35)] hover:brightness-105 hover:scale-[1.01] active:scale-[0.99] transition-all cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5" noValidate>
      {/* Hidden Honeypot */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor={`website-${category}`}>Company Website</label>
        <input
          id={`website-${category}`}
          type="text"
          name="companyWebsite"
          tabIndex={-1}
          autoComplete="off"
          value={companyWebsite}
          onChange={(e) => setCompanyWebsite(e.target.value)}
        />
      </div>

      {/* Premium Service Portal summary */}
      <div className="flex items-start gap-3 rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-3.5 text-xs leading-relaxed text-slate-100 backdrop-blur-md">
        <ShieldCheck
          className={`mt-0.5 h-4 w-4 shrink-0 ${isRemoval ? 'text-rose-300' : 'text-sky-300'}`}
        />
        <div className="space-y-1">
          <p className="font-display text-sm font-bold tracking-wide text-white">
            Premium Service Portal
          </p>
          {isRemoval ? (
            <p className="text-xs leading-relaxed text-slate-200/90">
              All Types of Take Down Telegram &amp; Instagram Account Removal Send Removal Request
              Team Review &amp; Response Your Removal Appeal Dedicated Support Team – Team Tornado
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-slate-200/90">
              All Types of Account Recovery
              <br />
              Telegram &amp; Instagram Disabled Account Assistance Appeal &amp; Review Request
              Support Available Dedicated Support Team – Team Tornado
            </p>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-red-400/50 bg-red-950/65 px-4 py-3 text-sm text-red-100 backdrop-blur-md"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-300" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`fullName-${category}`}
            className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
          >
            Full Name <span className="text-rose-300">*</span>
          </label>
          <div className="relative">
            <input
              id={`fullName-${category}`}
              type="text"
              required
              maxLength={100}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full rounded-full border border-white/30 bg-white/[0.08] px-5 py-3 pr-11 text-sm text-white placeholder:text-slate-200/65 backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25"
            />
            <User
              className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/85"
              aria-hidden="true"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`telegramUsername-${category}`}
            className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
          >
            Telegram Username <span className="text-rose-300">*</span>
          </label>
          <div className="relative">
            <input
              id={`telegramUsername-${category}`}
              type="text"
              required
              maxLength={64}
              value={telegramUsername}
              onChange={(e) => setTelegramUsername(e.target.value)}
              placeholder="@your_username"
              className="w-full rounded-full border border-white/30 bg-white/[0.08] px-5 py-3 pr-11 text-sm text-white placeholder:text-slate-200/65 backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25"
            />
            <AtSign
              className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/85"
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`targetType-${category}`}
            className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
          >
            Target Type <span className="text-rose-300">*</span>
          </label>
          <div className="relative">
            <select
              id={`targetType-${category}`}
              value={targetType}
              onChange={(e) => {
                const nextType = e.target.value as TargetType;
                setTargetType(nextType);
                setBanReason('');
              }}
              className="w-full appearance-none rounded-full border border-white/30 bg-white/[0.08] px-5 py-3 pr-11 text-sm text-white backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25 cursor-pointer"
            >
              {(isRemoval
                ? TARGET_TYPE_OPTIONS
                : TARGET_TYPE_OPTIONS.filter((option) => option !== 'Bot Username')
              ).map((option) => (
                <option key={option} value={option} className="bg-[#0b1b33] text-white">
                  {option}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/85"
              aria-hidden="true"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor={`targetValue-${category}`}
            className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
          >
            {targetType === 'Account Username'
              ? isRemoval
                ? 'Target Account Username / Chat ID'
                : 'Send Account Username / Chat ID'
              : isRemoval
                ? `Target ${targetType}`
                : `Send ${targetType}`}{' '}
            <span className="text-rose-300">*</span>
          </label>
          <div className="relative">
            <input
              id={`targetValue-${category}`}
              type="text"
              required
              maxLength={200}
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
              placeholder={getTargetPlaceholder(targetType)}
              className="w-full rounded-full border border-white/30 bg-white/[0.08] px-5 py-3 pr-11 text-sm text-white placeholder:text-slate-200/65 backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25"
            />
            {targetType === 'Account Username' || targetType === 'Bot Username' ? (
              <AtSign
                className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/85"
                aria-hidden="true"
              />
            ) : (
              <Link2
                className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-white/85"
                aria-hidden="true"
              />
            )}
          </div>
        </div>
      </div>

      {isRemoval ? (
        <div>
          <label
            htmlFor={`reason-${category}`}
            className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
          >
            Reason for Request <span className="text-rose-300">*</span>
          </label>
          <textarea
            id={`reason-${category}`}
            required
            rows={3}
            maxLength={1200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this channel, group, account, or bot should be reviewed for removal..."
            className="w-full rounded-2xl border border-white/30 bg-white/[0.08] px-5 py-3.5 text-sm text-white placeholder:text-slate-200/65 backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25 resize-y"
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Dynamic Channel / Group Ban Reason Type Selector (hidden for Account Username) */}
          {targetType !== 'Account Username' && (
            <div>
              <p className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2">
                {getRecoveryBanHeading(targetType).label} <span className="text-rose-300">*</span>
              </p>
              <div className="rounded-2xl border border-white/25 bg-white/[0.07] p-3.5 sm:p-4 backdrop-blur-md">
                <div className="flex items-center justify-between border-b border-white/15 pb-2.5 mb-3">
                  <span className="font-display text-xs font-bold tracking-wider text-amber-200 uppercase">
                    {getRecoveryBanHeading(targetType).boxTitle}
                  </span>
                  <span className="text-[11px] text-slate-200/75">Select Ban Reason</span>
                </div>

                <div
                  role="radiogroup"
                  aria-label={getRecoveryBanHeading(targetType).boxTitle}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                >
                  {(targetType === 'Instagram Profile'
                    ? INSTAGRAM_BAN_REASONS
                    : RECOVERY_BAN_REASONS
                  ).map((option) => {
                    const selected = banReason === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setBanReason(option)}
                        className={`flex items-center justify-between gap-2 rounded-full border px-3.5 py-2 text-left text-xs font-medium transition-all cursor-pointer ${
                          selected
                            ? 'border-amber-200/80 bg-white/20 text-white shadow-sm'
                            : 'border-white/15 bg-white/[0.04] text-slate-200 hover:border-white/35 hover:bg-white/[0.1] hover:text-white'
                        }`}
                      >
                        <span>{option}</span>
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-amber-200 bg-white text-slate-900'
                              : 'border-white/30 bg-transparent'
                          }`}
                        >
                          {selected && <Check className="h-2.5 w-2.5" aria-hidden="true" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Copy-Paste Banned Message / Account Details */}
          <div>
            <label
              htmlFor={`bannedMessage-${category}`}
              className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
            >
              {targetType === 'Account Username'
                ? 'Send Account Details'
                : 'Banned Message (Copy & Paste)'}{' '}
              <span className="text-rose-300">*</span>
            </label>
            <textarea
              id={`bannedMessage-${category}`}
              required
              rows={3}
              maxLength={1200}
              value={bannedMessage}
              onChange={(e) => setBannedMessage(e.target.value)}
              placeholder={
                targetType === 'Account Username'
                  ? 'Enter your account details (e.g. phone number, recovery Gmail, or issue details)...'
                  : 'Copy & paste the ban / restriction notice message you received...'
              }
              className="w-full rounded-2xl border border-white/30 bg-white/[0.08] px-5 py-3.5 text-sm text-white placeholder:text-slate-200/65 backdrop-blur-md transition-colors focus:border-amber-200/80 focus:bg-white/[0.14] focus:outline-none focus:ring-2 focus:ring-amber-200/25 resize-y"
            />
          </div>

          {/* Screenshot Attach */}
          <div>
            <label
              htmlFor={`screenshot-${category}`}
              className="block text-xs font-semibold tracking-wide text-white/90 mb-2 pl-2"
            >
              Screenshot Attach
            </label>
            <input
              ref={screenshotInputRef}
              id={`screenshot-${category}`}
              type="file"
              accept="image/*"
              onChange={handleScreenshotChange}
              className="sr-only"
            />

            {!screenshotDataUrl ? (
              <label
                htmlFor={`screenshot-${category}`}
                className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-white/30 bg-white/[0.07] px-4 py-3.5 text-xs text-slate-200 hover:border-amber-200/70 hover:bg-white/[0.12] transition-colors cursor-pointer backdrop-blur-md"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white">
                    <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold text-white">Attach Ban Screenshot</p>
                    <p className="text-[11px] text-slate-200/75 truncate">
                      PNG, JPG or screenshot from your phone
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white">
                  Choose File
                </span>
              </label>
            ) : (
              <div className="rounded-xl border border-blue-500/35 bg-[#06080f]/85 p-3">
                <div className="flex items-center justify-between gap-3 mb-2.5">
                  <span className="text-xs font-medium text-blue-200 truncate">
                    {screenshotFileName || 'Attached screenshot'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      htmlFor={`screenshot-${category}`}
                      className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
                    >
                      Change
                    </label>
                    <button
                      type="button"
                      onClick={clearScreenshot}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/20 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
                <img
                  src={screenshotDataUrl}
                  alt="Attached ban screenshot preview"
                  className="max-h-48 w-full rounded-lg border border-white/10 object-contain bg-black/40"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {!notifStatus.isEmbeddedIframe &&
        notifStatus.supported &&
        notifStatus.permission === 'default' &&
        !notifStatus.isIOS && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs text-slate-300">
            <span>Turn on device notifications for instant confirmation alerts.</span>
            <button
              type="button"
              onClick={handleEnableDeviceAlerts}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Allow Alerts</span>
            </button>
          </div>
        )}

      <div className="pt-2">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-white px-6 py-3.5 text-sm font-display font-bold tracking-wide text-slate-900 shadow-[0_12px_30px_rgba(255,255,255,0.22)] transition-all duration-200 hover:bg-amber-50 hover:scale-[1.01] active:scale-[0.99] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-slate-900" />
              <span>DISPATCHING TO TELEGRAM...</span>
            </>
          ) : (
            <span>
              {isRemoval ? 'Submit Removal Request' : 'Submit Recovery Appeal'}
            </span>
          )}
        </button>
      </div>
    </form>
  );
}

export function SupportRequestModal({
  activeCategory,
  onClose,
  onDone,
  onSwitchCategory,
}: SupportRequestModalProps) {
  useEffect(() => {
    if (!activeCategory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCategory, onClose]);

  const isRemoval = activeCategory === 'removal';

  return (
    <AnimatePresence>
      {activeCategory && (
        <motion.div
          key="request-modal-backdrop"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.22}}
          onClick={onClose}
          className="fixed inset-0 z-50 overflow-y-auto spotlight-brick-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={isRemoval ? 'Removal Request Form' : 'Recovery Request Form'}
        >
          {/* Running-bond staggered brick mortar & vignette layers */}
          <div
            className="pointer-events-none fixed inset-0 spotlight-brick-stagger"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_50%_18%,transparent_20%,rgba(2,6,14,0.82)_92%)]"
            aria-hidden="true"
          />

          <div className="relative flex min-h-full w-full items-center justify-center px-3 py-8 sm:px-6 sm:py-12">
            <motion.div
              key={`request-modal-${activeCategory}`}
              initial={{opacity: 0, y: 24, scale: 0.98}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 16, scale: 0.98}}
              transition={{duration: 0.28, ease: [0.16, 1, 0.3, 1]}}
              onClick={(e) => e.stopPropagation()}
              className="relative my-auto w-full max-w-2xl"
            >
              {/* Overhead Architectural Wall Lamp + Warm Spotlight Cone */}
              <div
                className="pointer-events-none relative mx-auto flex flex-col items-center -mb-6 sm:-mb-7 z-10"
                aria-hidden="true"
              >
                {/* Lamp Housing */}
                <div className="relative h-7 w-28 sm:h-8 sm:w-32 rounded-t-xl border border-b-0 border-slate-400/25 bg-gradient-to-b from-[#132644] to-[#0a162b] shadow-lg">
                  <div className="mx-auto mt-1 h-1 w-14 rounded-full bg-slate-400/20" />
                  {/* Bright Warm Light Diffuser Bar */}
                  <div className="absolute inset-x-2 -bottom-1 h-2 rounded-full bg-[#fff7dc] shadow-[0_0_26px_8px_rgba(255,222,150,0.88)]" />
                </div>

                {/* Soft Downward Spotlight Cone */}
                <div className="spotlight-beam-cone -mt-1 h-28 w-72 sm:h-32 sm:w-96 opacity-90 blur-[1px]" />
              </div>

              {/* Frosted Glass Spotlight Card */}
              <div className="frosted-spotlight-card relative z-20 rounded-3xl border border-white/25 overflow-hidden">
                {/* Warm overhead catch-light line */}
                <div
                  className="pointer-events-none absolute inset-x-10 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-100/90 to-transparent"
                  aria-hidden="true"
                />

                {/* Header */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 px-6 py-5 sm:px-8">
                  <div className="flex items-center gap-3">
                    <div
                      className={`inline-flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md ${
                        isRemoval
                          ? 'border-rose-300/40 bg-rose-500/20 text-rose-200'
                          : 'border-sky-300/40 bg-sky-500/20 text-sky-200'
                      }`}
                    >
                      {isRemoval ? (
                        <ShieldAlert className="h-5 w-5" />
                      ) : (
                        <KeyRound className="h-5 w-5" />
                      )}
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-bold text-white sm:text-xl">
                        {isRemoval ? 'Removal Request Form' : 'Recovery Request Form'}
                      </h2>
                      <p className="text-xs text-slate-200/80">
                        Team Tornado · Support Intake
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Segmented pill switcher between Removal / Recovery forms */}
                    <div className="flex items-center rounded-full border border-white/20 bg-white/[0.08] p-1 backdrop-blur-md">
                      <button
                        type="button"
                        onClick={() => onSwitchCategory('removal')}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          isRemoval
                            ? 'bg-red-600 text-white shadow-sm'
                            : 'text-slate-200 hover:text-white'
                        }`}
                      >
                        Removal
                      </button>
                      <button
                        type="button"
                        onClick={() => onSwitchCategory('recovery')}
                        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          !isRemoval
                            ? 'bg-blue-600 text-white shadow-sm'
                            : 'text-slate-200 hover:text-white'
                        }`}
                      >
                        Recovery
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={onClose}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20 cursor-pointer transition-colors"
                      aria-label="Close form"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <SupportRequestForm
                  key={activeCategory}
                  category={activeCategory}
                  onClose={onClose}
                  onDone={onDone}
                />
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
