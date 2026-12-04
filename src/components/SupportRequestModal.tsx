import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  ImagePlus,
  KeyRound,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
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
        <div
          className={`mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl border ${
            isRemoval
              ? 'border-red-500/30 bg-red-500/15 text-red-400'
              : 'border-blue-500/30 bg-blue-500/15 text-blue-400'
          }`}
        >
          <CheckCircle2 className="h-7 w-7" />
        </div>

        <h3 className="mt-5 font-display text-2xl font-bold text-white">
          {isRemoval ? 'Removal Request Dispatched' : 'Recovery Request Dispatched'}
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-300 max-w-md mx-auto">
          {submittedReceipt.message}
        </p>

        <div className="mt-6 rounded-xl border border-white/10 bg-[#06080f]/80 p-4 text-left space-y-3">
          <div className="flex items-center justify-between gap-4">
            <span className="text-xs font-medium text-slate-400">Request ID</span>
            <div className="flex items-center gap-2">
              <span className="font-mono-tabular text-sm font-semibold text-white">
                {submittedReceipt.requestId}
              </span>
              <button
                type="button"
                onClick={handleCopyId}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                aria-label="Copy Request ID"
              >
                {copiedId ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-3">
            <span className="text-xs font-medium text-slate-400">Request Type</span>
            <span
              className={`text-xs font-semibold uppercase tracking-wide ${
                submittedReceipt.requestType === 'removal' ? 'text-red-300' : 'text-blue-300'
              }`}
            >
              {submittedReceipt.requestType}
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-white/10 pt-3">
            <span className="text-xs font-medium text-slate-400">Submitted</span>
            <span className="font-mono-tabular text-xs text-slate-300">
              {new Date(submittedReceipt.submittedAt).toLocaleString()}
            </span>
          </div>
        </div>

        {!pushSubscribed &&
          !notifStatus.isEmbeddedIframe &&
          ((notifStatus.isIOS && !notifStatus.isStandalone) ||
            notifStatus.permission === 'default') && (
            <div className="mt-4 rounded-xl border border-blue-500/25 bg-blue-950/30 px-4 py-3 text-left text-xs text-slate-200">
              {notifStatus.isIOS && !notifStatus.isStandalone ? (
                <p className="text-slate-300 leading-relaxed">
                  For iPhone / iPad lock-screen push alerts after payment confirmation, tap{' '}
                  <strong>Share</strong> → <strong>Add to Home Screen</strong> in Safari.
                </p>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <span className="text-slate-300">
                    Allow device notifications to get an alert when your payment is confirmed.
                  </span>
                  <button
                    type="button"
                    onClick={handleEnableDeviceAlerts}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap"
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
            className="w-full sm:w-auto rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/10 cursor-pointer"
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
            className="w-full sm:w-auto rounded-xl border border-white/10 bg-white/[0.03] px-6 py-2.5 text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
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
      <div className="flex items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3.5 text-xs leading-relaxed text-slate-300">
        <ShieldCheck
          className={`mt-0.5 h-4 w-4 shrink-0 ${isRemoval ? 'text-red-400' : 'text-blue-400'}`}
        />
        <div className="space-y-1">
          <p className="font-display text-sm font-bold tracking-wide text-white">
            Premium Service Portal
          </p>
          {isRemoval ? (
            <p className="text-xs leading-relaxed text-slate-300">
              All Types of Take Down Telegram &amp; Instagram Account Removal Send Removal Request
              Team Review &amp; Response Your Removal Appeal Dedicated Support Team – Team Tornado
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-slate-300">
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
          className="flex items-start gap-3 rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`fullName-${category}`}
            className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
          >
            Full Name <span className="text-red-400">*</span>
          </label>
          <input
            id={`fullName-${category}`}
            type="text"
            required
            maxLength={100}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Rivera"
            className="w-full rounded-xl border border-white/15 bg-[#06080f]/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>

        <div>
          <label
            htmlFor={`telegramUsername-${category}`}
            className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
          >
            Telegram Username <span className="text-red-400">*</span>
          </label>
          <input
            id={`telegramUsername-${category}`}
            type="text"
            required
            maxLength={64}
            value={telegramUsername}
            onChange={(e) => setTelegramUsername(e.target.value)}
            placeholder="@your_username"
            className="w-full rounded-xl border border-white/15 bg-[#06080f]/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`targetType-${category}`}
            className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
          >
            Target Type <span className="text-red-400">*</span>
          </label>
          <select
            id={`targetType-${category}`}
            value={targetType}
            onChange={(e) => {
              const nextType = e.target.value as TargetType;
              setTargetType(nextType);
              setBanReason('');
            }}
            className="w-full rounded-xl border border-white/15 bg-[#06080f] px-4 py-3 text-sm text-white focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            {(isRemoval
              ? TARGET_TYPE_OPTIONS
              : TARGET_TYPE_OPTIONS.filter((option) => option !== 'Bot Username')
            ).map((option) => (
              <option key={option} value={option} className="bg-[#0b101f] text-white">
                {option}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor={`targetValue-${category}`}
            className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
          >
            {targetType === 'Account Username'
              ? isRemoval
                ? 'Target Account Username / Chat ID'
                : 'Send Account Username / Chat ID'
              : isRemoval
                ? `Target ${targetType}`
                : `Send ${targetType}`}{' '}
            <span className="text-red-400">*</span>
          </label>
          <input
            id={`targetValue-${category}`}
            type="text"
            required
            maxLength={200}
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            placeholder={getTargetPlaceholder(targetType)}
            className="w-full rounded-xl border border-white/15 bg-[#06080f]/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>

      {isRemoval ? (
        <div>
          <label
            htmlFor={`reason-${category}`}
            className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
          >
            Reason for Request <span className="text-red-400">*</span>
          </label>
          <textarea
            id={`reason-${category}`}
            required
            rows={3}
            maxLength={1200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this channel, group, account, or bot should be reviewed for removal..."
            className="w-full rounded-xl border border-white/15 bg-[#06080f]/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Dynamic Channel / Group Ban Reason Type Selector (hidden for Account Username) */}
          {targetType !== 'Account Username' && (
            <div>
              <p className="block text-xs font-semibold tracking-wide text-slate-200 mb-2">
                {getRecoveryBanHeading(targetType).label} <span className="text-red-400">*</span>
              </p>
              <div className="rounded-xl border border-white/15 bg-[#06080f]/85 p-3.5 sm:p-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-2.5 mb-3">
                  <span className="font-display text-xs font-bold tracking-wider text-blue-300 uppercase">
                    {getRecoveryBanHeading(targetType).boxTitle}
                  </span>
                  <span className="text-[11px] text-slate-400">Select Ban Reason</span>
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
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-all cursor-pointer ${
                          selected
                            ? 'border-blue-500 bg-blue-600/20 text-white shadow-sm shadow-blue-950/50'
                            : 'border-white/10 bg-white/[0.02] text-slate-300 hover:border-white/25 hover:bg-white/[0.05] hover:text-white'
                        }`}
                      >
                        <span>{option}</span>
                        <span
                          className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-blue-400 bg-blue-500 text-white'
                              : 'border-white/25 bg-transparent'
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
              className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
            >
              {targetType === 'Account Username'
                ? 'Send Account Details'
                : 'Banned Message (Copy & Paste)'}{' '}
              <span className="text-red-400">*</span>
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
              className="w-full rounded-xl border border-white/15 bg-[#06080f]/80 px-4 py-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
            />
          </div>

          {/* Screenshot Attach */}
          <div>
            <label
              htmlFor={`screenshot-${category}`}
              className="block text-xs font-semibold tracking-wide text-slate-200 mb-2"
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
                className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-white/20 bg-[#06080f]/75 px-4 py-3.5 text-xs text-slate-300 hover:border-blue-400/60 hover:bg-blue-950/20 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/15 text-blue-300">
                    <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-semibold text-white">Attach Ban Screenshot</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      PNG, JPG or screenshot from your phone
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200">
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
          className={`inline-flex w-full items-center justify-center gap-2.5 rounded-xl px-6 py-3.5 text-sm font-semibold tracking-wide text-white shadow-xl transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 ${
            isRemoval
              ? 'bg-gradient-to-r from-red-600 to-rose-600 shadow-red-950/50 hover:brightness-110 focus-visible:ring-red-400'
              : 'bg-gradient-to-r from-blue-600 to-indigo-600 shadow-blue-950/50 hover:brightness-110 focus-visible:ring-blue-400'
          }`}
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>DISPATCHING TO TELEGRAM...</span>
            </>
          ) : (
            <span>
              {isRemoval ? 'SUBMIT REMOVAL REQUEST' : 'SUBMIT RECOVERY APPEAL'}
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
          transition={{duration: 0.2}}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={isRemoval ? 'Removal Request Form' : 'Recovery Request Form'}
        >
          <motion.div
            key={`request-modal-${activeCategory}`}
            initial={{opacity: 0, y: 24, scale: 0.98}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, y: 16, scale: 0.98}}
            transition={{duration: 0.25, ease: [0.16, 1, 0.3, 1]}}
            onClick={(e) => e.stopPropagation()}
            className={`relative my-auto w-full max-w-2xl rounded-2xl p-[1px] shadow-2xl ${
              isRemoval
                ? 'bg-gradient-to-br from-red-500/60 via-white/15 to-rose-900/40'
                : 'bg-gradient-to-br from-blue-500/60 via-white/15 to-indigo-900/40'
            }`}
          >
            <div className="glass-surface rounded-[15px] overflow-hidden">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 px-6 py-5 sm:px-8">
                <div className="flex items-center gap-3">
                  <div
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-xl border ${
                      isRemoval
                        ? 'border-red-500/30 bg-red-500/15 text-red-400'
                        : 'border-blue-500/30 bg-blue-500/15 text-blue-400'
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
                    <p className="text-xs text-slate-400">
                      Team Tornado · Support Intake
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {/* Segmented switcher between separate Removal / Recovery forms */}
                  <div className="flex items-center rounded-lg border border-white/10 bg-[#06080f] p-1">
                    <button
                      type="button"
                      onClick={() => onSwitchCategory('removal')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        isRemoval
                          ? 'bg-red-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Removal
                    </button>
                    <button
                      type="button"
                      onClick={() => onSwitchCategory('recovery')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        !isRemoval
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Recovery
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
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
        </motion.div>
      )}
    </AnimatePresence>
  );
}
