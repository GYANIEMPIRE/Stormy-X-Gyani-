import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Send,
  Shield,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {
  REQUEST_STATUS_OPTIONS,
  type AdminAuthStatus,
  type RequestStatus,
  type SupportRequestRecord,
} from '../types/requests.ts';
import {apiFetch, getFriendlyNetworkError, parseApiJson} from '../utils/api.ts';

interface AdminDashboardModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated?: () => void;
}

function getStatusStyles(status: RequestStatus): string {
  switch (status) {
    case 'Pending':
      return 'text-amber-300';
    case 'Waiting for Admin Price':
      return 'text-sky-300';
    case 'Price Sent':
      return 'text-indigo-300';
    case 'Confirmed':
      return 'text-emerald-300';
    case 'In Review':
      return 'text-blue-300';
    case 'Resolved':
      return 'text-emerald-400';
    case 'Cancelled':
      return 'text-slate-400';
    case 'Declined':
      return 'text-red-300';
  }
}

export function AdminDashboardModal({open, onClose, onAuthenticated}: AdminDashboardModalProps) {
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [requests, setRequests] = useState<SupportRequestRecord[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [requestsError, setRequestsError] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<'all' | 'removal' | 'recovery'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | RequestStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<SupportRequestRecord | null>(null);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [telegramStatus, setTelegramStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [priceAmount, setPriceAmount] = useState('');
  const [priceNote, setPriceNote] = useState('');
  const [sendingPrice, setSendingPrice] = useState(false);
  const [replyMessage, setReplyMessage] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    apiFetch('/api/admin/status')
      .then((res) => parseApiJson<AdminAuthStatus & {ok?: boolean; message?: string}>(res))
      .then(({data}) => {
        if (!cancelled) {
          setAuthStatus(data || {configured: true, requiresBootstrap: false});
        }
      })
      .catch(() => {
        if (!cancelled) setAuthStatus({configured: true, requiresBootstrap: false});
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const fetchRequests = useCallback(
    async (activeToken: string) => {
      setLoadingRequests(true);
      setRequestsError(null);
      try {
        const params = new URLSearchParams();
        if (typeFilter !== 'all') params.set('type', typeFilter);
        if (statusFilter !== 'all') params.set('status', statusFilter);
        if (searchQuery.trim()) params.set('q', searchQuery.trim());

        const res = await apiFetch(`/api/admin/requests?${params.toString()}`, {
          headers: {Authorization: `Bearer ${activeToken}`},
        });
        const {data, diagnosticMessage} = await parseApiJson<{
          ok?: boolean;
          requests?: SupportRequestRecord[];
          message?: string;
        }>(res);

        if (res.status === 401) {
          setToken(null);
          setAuthError('Session expired. Please sign in again.');
          return;
        }
        if (!res.ok || !data?.ok || !Array.isArray(data.requests)) {
          setRequestsError(data?.message || diagnosticMessage || 'Unable to load requests.');
          return;
        }
        setRequests(data.requests);
      } catch (err) {
        setRequestsError(getFriendlyNetworkError(err, 'Network error while loading requests.'));
      } finally {
        setLoadingRequests(false);
      }
    },
    [typeFilter, statusFilter, searchQuery]
  );

  const fetchTelegramStatus = useCallback(async (activeToken: string) => {
    try {
      const res = await apiFetch('/api/admin/telegram-status', {
        headers: {Authorization: `Bearer ${activeToken}`},
      });
      const {data} = await parseApiJson<{
        ok?: boolean;
        message?: string;
      }>(res);
      if (data && typeof data.message === 'string') {
        setTelegramStatus({ok: Boolean(data.ok), message: data.message});
      }
    } catch {
      // Ignore transient status check errors
    }
  }, []);

  useEffect(() => {
    if (open && token) {
      fetchRequests(token);
      fetchTelegramStatus(token);
    }
  }, [open, token, fetchRequests, fetchTelegramStatus]);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passcode.trim().length < 8) {
      setAuthError('Choose a passcode with at least 8 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setAuthError('Passcodes do not match.');
      return;
    }

    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({passcode: passcode.trim()}),
      });
      const {data, diagnosticMessage} = await parseApiJson<{
        ok?: boolean;
        token?: string;
        message?: string;
      }>(res);
      if (!res.ok || !data?.ok || !data.token) {
        setAuthError(data?.message || diagnosticMessage || 'Unable to initialize admin passcode.');
        return;
      }
      setToken(data.token);
      setPasscode('');
      setConfirmPasscode('');
      setAuthStatus({configured: true, requiresBootstrap: false});
      onAuthenticated?.();
    } catch (err) {
      setAuthError(getFriendlyNetworkError(err, 'Network error during setup. Please try again.'));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passcode.trim()) {
      setAuthError('Please enter your admin passcode.');
      return;
    }

    setAuthLoading(true);
    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({passcode: passcode.trim()}),
      });
      const {data, diagnosticMessage} = await parseApiJson<{
        ok?: boolean;
        token?: string;
        message?: string;
      }>(res);
      if (!res.ok || !data?.ok || !data.token) {
        setAuthError(data?.message || diagnosticMessage || 'Invalid admin passcode.');
        return;
      }
      setToken(data.token);
      setPasscode('');
      onAuthenticated?.();
    } catch (err) {
      setAuthError(
        getFriendlyNetworkError(err, 'Network error while signing in. Please try again.')
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUpdateStatus = async (requestId: string, nextStatus: RequestStatus) => {
    if (!token) return;
    setUpdatingStatusId(requestId);
    try {
      const res = await apiFetch(`/api/admin/requests/${encodeURIComponent(requestId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({status: nextStatus}),
      });
      const {data} = await parseApiJson<{
        ok?: boolean;
        request?: SupportRequestRecord;
      }>(res);
      if (res.ok && data?.ok && data.request) {
        setRequests((prev) =>
          prev.map((item) => (item.requestId === requestId ? data.request! : item))
        );
        if (selectedRequest?.requestId === requestId) {
          setSelectedRequest(data.request);
        }
      }
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const syncUpdatedRecord = (updatedRecord: SupportRequestRecord) => {
    setRequests((prev) =>
      prev.map((item) => (item.requestId === updatedRecord.requestId ? updatedRecord : item))
    );
    if (selectedRequest?.requestId === updatedRecord.requestId) {
      setSelectedRequest(updatedRecord);
    }
  };

  const handleSendPrice = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !selectedRequest) return;
    if (!priceAmount.trim()) {
      setActionFeedback({ok: false, message: 'Enter a service price before sending.'});
      return;
    }

    setSendingPrice(true);
    setActionFeedback(null);
    try {
      const res = await apiFetch(
        `/api/admin/requests/${encodeURIComponent(selectedRequest.requestId)}/send-price`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            price: priceAmount.trim(),
            message: priceNote.trim(),
          }),
        }
      );
      const {data, diagnosticMessage} = await parseApiJson<{
        ok?: boolean;
        request?: SupportRequestRecord;
        message?: string;
      }>(res);

      if (!res.ok || !data?.ok || !data.request) {
        setActionFeedback({
          ok: false,
          message: data?.message || diagnosticMessage || 'Unable to deliver price quotation.',
        });
        return;
      }

      syncUpdatedRecord(data.request);
      setPriceAmount('');
      setPriceNote('');
      setActionFeedback({
        ok: true,
        message: 'Price quotation sent to user with YES, PROCEED / NO, CANCEL buttons.',
      });
    } catch (err) {
      setActionFeedback({
        ok: false,
        message: getFriendlyNetworkError(err, 'Network error while sending price quotation.'),
      });
    } finally {
      setSendingPrice(false);
    }
  };

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !selectedRequest) return;
    if (!replyMessage.trim()) {
      setActionFeedback({ok: false, message: 'Enter a message to send.'});
      return;
    }

    setSendingReply(true);
    setActionFeedback(null);
    try {
      const res = await apiFetch(
        `/api/admin/requests/${encodeURIComponent(selectedRequest.requestId)}/reply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({message: replyMessage.trim()}),
        }
      );
      const {data, diagnosticMessage} = await parseApiJson<{
        ok?: boolean;
        request?: SupportRequestRecord;
        message?: string;
      }>(res);

      if (!res.ok || !data?.ok || !data.request) {
        setActionFeedback({
          ok: false,
          message: data?.message || diagnosticMessage || 'Unable to send reply.',
        });
        return;
      }

      syncUpdatedRecord(data.request);
      setReplyMessage('');
      setActionFeedback({ok: true, message: 'Message delivered to user in Telegram.'});
    } catch (err) {
      setActionFeedback({
        ok: false,
        message: getFriendlyNetworkError(err, 'Network error while sending reply.'),
      });
    } finally {
      setSendingReply(false);
    }
  };

  const handleSignOut = () => {
    setToken(null);
    setRequests([]);
    setSelectedRequest(null);
    setActionFeedback(null);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="admin-modal-backdrop"
          initial={{opacity: 0}}
          animate={{opacity: 1}}
          exit={{opacity: 0}}
          transition={{duration: 0.2}}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Private Admin Dashboard"
        >
          <motion.div
            initial={{opacity: 0, y: 20}}
            animate={{opacity: 1, y: 0}}
            exit={{opacity: 0, y: 16}}
            transition={{duration: 0.22, ease: [0.16, 1, 0.3, 1]}}
            onClick={(e) => e.stopPropagation()}
            className="glass-surface relative my-auto w-full max-w-5xl rounded-2xl border border-white/15 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-4 border-b border-white/10 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-blue-500/30 bg-blue-500/15 text-blue-400">
                  <Shield className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-white sm:text-lg">
                    Private Admin Dashboard
                  </h2>
                  <p className="text-xs text-slate-400">
                    Team Tornado · Operations Desk
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {token && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  aria-label="Close Admin Dashboard"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {!token ? (
              <div className="mx-auto max-w-md px-6 py-10">
                <div className="mb-6 flex items-center gap-3">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200">
                    <Lock className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-display text-lg font-bold text-white">
                      {authStatus?.requiresBootstrap
                        ? 'Claim Private Admin Access'
                        : 'Admin Sign In'}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {authStatus?.requiresBootstrap
                        ? 'Set your private admin passcode for this deployment.'
                        : 'Enter your admin passcode to inspect submitted requests.'}
                    </p>
                  </div>
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="mb-4 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-xs text-red-200"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    <span>{authError}</span>
                  </div>
                )}

                {authStatus?.requiresBootstrap ? (
                  <form onSubmit={handleBootstrap} className="space-y-4">
                    <div>
                      <label
                        htmlFor="admin-setup-pass"
                        className="block text-xs font-semibold text-slate-200 mb-1.5"
                      >
                        Create Admin Passcode
                      </label>
                      <input
                        id="admin-setup-pass"
                        type="password"
                        required
                        minLength={8}
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full rounded-xl border border-white/15 bg-[#06080f] px-4 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="admin-setup-confirm"
                        className="block text-xs font-semibold text-slate-200 mb-1.5"
                      >
                        Confirm Passcode
                      </label>
                      <input
                        id="admin-setup-confirm"
                        type="password"
                        required
                        minLength={8}
                        value={confirmPasscode}
                        onChange={(e) => setConfirmPasscode(e.target.value)}
                        placeholder="Re-enter passcode"
                        className="w-full rounded-xl border border-white/15 bg-[#06080f] px-4 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-red-600 to-blue-600 px-5 py-3 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                    >
                      {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>Claim Admin Dashboard</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div>
                      <label
                        htmlFor="admin-login-pass"
                        className="block text-xs font-semibold text-slate-200 mb-1.5"
                      >
                        Admin Passcode
                      </label>
                      <input
                        id="admin-login-pass"
                        type="password"
                        required
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder="Enter passcode"
                        className="w-full rounded-xl border border-white/15 bg-[#06080f] px-4 py-2.5 text-sm text-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={authLoading}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-3 text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                    >
                      {authLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                      <span>Unlock Dashboard</span>
                    </button>
                  </form>
                )}
              </div>
            ) : (
              <div className="p-5 sm:p-6 space-y-5">
                {telegramStatus && (
                  <div
                    className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                      telegramStatus.ok
                        ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
                        : 'border-amber-500/35 bg-amber-950/35 text-amber-200'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      {telegramStatus.ok ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Send className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                      )}
                      <span>{telegramStatus.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => fetchTelegramStatus(token)}
                      className="shrink-0 font-medium underline underline-offset-2 hover:text-white cursor-pointer"
                    >
                      Recheck
                    </button>
                  </div>
                )}

                {/* Toolbar: Type Tabs, Status Filter, Search by Request ID */}
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center rounded-lg border border-white/10 bg-[#06080f] p-1">
                      {(['all', 'removal', 'recovery'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setTypeFilter(tab)}
                          className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                            typeFilter === tab
                              ? tab === 'removal'
                                ? 'bg-red-600 text-white'
                                : tab === 'recovery'
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-white/15 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {tab === 'all' ? 'All Requests' : tab}
                        </button>
                      ))}
                    </div>

                    <select
                      aria-label="Filter by status"
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(e.target.value as 'all' | RequestStatus)
                      }
                      className="rounded-lg border border-white/10 bg-[#06080f] px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="all">All Statuses</option>
                      {REQUEST_STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 sm:w-72">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search by Request ID or @user..."
                        className="w-full rounded-lg border border-white/10 bg-[#06080f] pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => fetchRequests(token)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
                      aria-label="Refresh requests"
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${loadingRequests ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                </div>

                {requestsError && (
                  <div className="rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs text-red-200">
                    {requestsError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                  {/* Requests Table */}
                  <div className="lg:col-span-7 overflow-x-auto rounded-xl border border-white/10 bg-[#06080f]/80">
                    {loadingRequests && requests.length === 0 ? (
                      <div className="p-6 space-y-3">
                        {[1, 2, 3].map((row) => (
                          <div
                            key={row}
                            className="h-10 rounded-lg bg-white/5 animate-pulse"
                          />
                        ))}
                      </div>
                    ) : requests.length === 0 ? (
                      <div className="p-8 text-center">
                        <p className="text-sm font-medium text-slate-300">
                          No matching support requests found.
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Verified requests submitted through Removal or Recovery forms
                          appear here automatically.
                        </p>
                      </div>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-white/10 text-slate-400">
                          <tr>
                            <th className="px-4 py-3 font-medium">Request ID</th>
                            <th className="px-4 py-3 font-medium">Type</th>
                            <th className="px-4 py-3 font-medium">Username</th>
                            <th className="px-4 py-3 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                          {requests.map((item) => {
                            const isSelected =
                              selectedRequest?.requestId === item.requestId;
                            return (
                              <tr
                                key={item.requestId}
                                onClick={() => setSelectedRequest(item)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'bg-blue-600/15'
                                    : 'hover:bg-white/[0.04]'
                                }`}
                              >
                                <td className="px-4 py-3 font-mono-tabular font-medium text-white whitespace-nowrap">
                                  {item.requestId}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <span
                                    className={
                                      item.requestType === 'removal'
                                        ? 'text-red-400 font-medium'
                                        : 'text-blue-400 font-medium'
                                    }
                                  >
                                    {item.requestType === 'removal'
                                      ? 'Removal'
                                      : 'Recovery'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-slate-300 truncate max-w-[140px]">
                                  {item.telegramUsername}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <span className={`font-medium ${getStatusStyles(item.status)}`}>
                                    {item.status}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Request Details Panel */}
                  <div className="lg:col-span-5 rounded-xl border border-white/10 bg-[#06080f]/80 p-5">
                    {selectedRequest ? (
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                          <div>
                            <p className="font-mono-tabular text-sm font-bold text-white">
                              {selectedRequest.requestId}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {new Date(selectedRequest.submittedAt).toLocaleString()}
                            </p>
                          </div>
                          <select
                            aria-label="Update request status"
                            disabled={updatingStatusId === selectedRequest.requestId}
                            value={selectedRequest.status}
                            onChange={(e) =>
                              handleUpdateStatus(
                                selectedRequest.requestId,
                                e.target.value as RequestStatus
                              )
                            }
                            className="rounded-lg border border-white/15 bg-[#0b101f] px-2.5 py-1.5 text-xs font-medium text-white focus:border-blue-500 focus:outline-none"
                          >
                            {REQUEST_STATUS_OPTIONS.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        </div>

                        <dl className="space-y-3 text-xs">
                          <div>
                            <dt className="text-slate-400">Applicant</dt>
                            <dd className="mt-0.5 font-medium text-white">
                              {selectedRequest.fullName} ·{' '}
                              <span className="text-blue-300">
                                {selectedRequest.telegramUsername}
                              </span>
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">
                              Target ({selectedRequest.targetType})
                            </dt>
                            <dd className="mt-0.5 font-mono-tabular text-slate-200 break-all">
                              {selectedRequest.targetValue}
                            </dd>
                          </div>
                          <div>
                            <dt className="text-slate-400">Reason</dt>
                            <dd className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-200">
                              {selectedRequest.reason}
                            </dd>
                          </div>
                          {selectedRequest.additionalDetails && (
                            <div>
                              <dt className="text-slate-400">Additional Details</dt>
                              <dd className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-300">
                                {selectedRequest.additionalDetails}
                              </dd>
                            </div>
                          )}
                          {selectedRequest.supportChatUrl && (
                            <div>
                              <dt className="text-slate-400">Support Chat Link</dt>
                              <dd className="mt-0.5 font-mono-tabular break-all">
                                <a
                                  href={selectedRequest.supportChatUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-300 underline underline-offset-2 hover:text-white"
                                >
                                  {selectedRequest.supportChatUrl}
                                </a>
                              </dd>
                            </div>
                          )}

                          <div>
                            <dt className="text-slate-400">Telegram Bot Link Status</dt>
                            <dd className="mt-0.5 text-slate-200">
                              {selectedRequest.userChatId ? (
                                <span className="text-emerald-300 font-medium">
                                  Connected ({selectedRequest.userTelegramHandle || selectedRequest.userTelegramFirstName || selectedRequest.userChatId})
                                </span>
                              ) : (
                                <span className="text-amber-300">
                                  Waiting for user to start @HelpLine24x7bot
                                </span>
                              )}
                            </dd>
                          </div>

                          {selectedRequest.priceQuote && (
                            <div>
                              <dt className="text-slate-400">Quoted Price</dt>
                              <dd className="mt-0.5 font-medium text-white">
                                {selectedRequest.priceQuote}
                                {selectedRequest.priceDecision && (
                                  <span
                                    className={`ml-2 font-semibold ${
                                      selectedRequest.priceDecision === 'proceed'
                                        ? 'text-emerald-300'
                                        : 'text-red-300'
                                    }`}
                                  >
                                    ({selectedRequest.priceDecision === 'proceed' ? 'Accepted' : 'Cancelled'})
                                  </span>
                                )}
                              </dd>
                            </div>
                          )}
                        </dl>

                        {actionFeedback && (
                          <div
                            className={`rounded-lg border px-3 py-2 text-xs ${
                              actionFeedback.ok
                                ? 'border-emerald-500/35 bg-emerald-950/35 text-emerald-200'
                                : 'border-red-500/35 bg-red-950/35 text-red-200'
                            }`}
                          >
                            {actionFeedback.message}
                          </div>
                        )}

                        {/* Step 3: Send Custom Service Price & Message */}
                        <div className="border-t border-white/10 pt-4 space-y-3">
                          <p className="text-xs font-semibold text-white">
                            Send Service Price Quote
                          </p>
                          <form onSubmit={handleSendPrice} className="space-y-2.5">
                            <input
                              type="text"
                              value={priceAmount}
                              onChange={(e) => setPriceAmount(e.target.value)}
                              placeholder="Service price (e.g. $50 / ₹1500)"
                              disabled={!selectedRequest.userChatId || sendingPrice}
                              className="w-full rounded-lg border border-white/15 bg-[#0b101f] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50"
                            />
                            <textarea
                              rows={2}
                              value={priceNote}
                              onChange={(e) => setPriceNote(e.target.value)}
                              placeholder="Message to user (timeline, terms, instructions)..."
                              disabled={!selectedRequest.userChatId || sendingPrice}
                              className="w-full rounded-lg border border-white/15 bg-[#0b101f] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50 resize-y"
                            />
                            <button
                              type="submit"
                              disabled={!selectedRequest.userChatId || sendingPrice}
                              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-red-600 to-blue-600 px-3 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                            >
                              {sendingPrice && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              <span>Send Price to User</span>
                            </button>
                          </form>
                        </div>

                        {/* Follow-up Admin Reply */}
                        <div className="border-t border-white/10 pt-4 space-y-2.5">
                          <p className="text-xs font-semibold text-white">
                            Send Direct Bot Message
                          </p>
                          <form onSubmit={handleSendReply} className="flex gap-2">
                            <input
                              type="text"
                              value={replyMessage}
                              onChange={(e) => setReplyMessage(e.target.value)}
                              placeholder="Write a message to user..."
                              disabled={!selectedRequest.userChatId || sendingReply}
                              className="flex-1 rounded-lg border border-white/15 bg-[#0b101f] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none disabled:opacity-50"
                            />
                            <button
                              type="submit"
                              disabled={!selectedRequest.userChatId || sendingReply}
                              className="inline-flex items-center justify-center rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed shrink-0"
                            >
                              {sendingReply ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                'Send'
                              )}
                            </button>
                          </form>
                        </div>

                        {/* Conversation History */}
                        {selectedRequest.conversation && selectedRequest.conversation.length > 0 && (
                          <div className="border-t border-white/10 pt-4 space-y-2">
                            <p className="text-xs font-semibold text-white">
                              Conversation History
                            </p>
                            <div className="max-h-44 overflow-y-auto space-y-2 pr-1">
                              {selectedRequest.conversation.map((entry) => (
                                <div
                                  key={entry.id}
                                  className="rounded-lg border border-white/10 bg-[#0b101f]/80 px-3 py-2 text-[11px]"
                                >
                                  <div className="flex items-center justify-between gap-2 text-slate-400">
                                    <span
                                      className={`font-semibold uppercase ${
                                        entry.sender === 'admin'
                                          ? 'text-red-300'
                                          : entry.sender === 'user'
                                            ? 'text-blue-300'
                                            : 'text-slate-300'
                                      }`}
                                    >
                                      {entry.sender}
                                    </span>
                                    <span className="font-mono-tabular">
                                      {new Date(entry.timestamp).toLocaleTimeString()}
                                    </span>
                                  </div>
                                  <p className="mt-1 whitespace-pre-wrap text-slate-200">
                                    {entry.text}
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex h-full min-h-[220px] items-center justify-center text-center">
                        <p className="text-xs text-slate-400 max-w-xs">
                          Select a request row on the left to inspect its full details and
                          update its resolution status.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
