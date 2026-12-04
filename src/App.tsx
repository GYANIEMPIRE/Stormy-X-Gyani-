import {ArrowUpRight, Phone, X} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useState} from 'react';
import {AdminDashboardModal} from './components/AdminDashboardModal.tsx';
import {FloatingTelegramButton} from './components/FloatingTelegramButton.tsx';
import {HeroSection} from './components/HeroSection.tsx';
import {LegalCenterPage, type PolicyId} from './components/LegalCenterPage.tsx';
import {LiveChatBotSection} from './components/LiveChatBotSection.tsx';
import {Navbar} from './components/Navbar.tsx';
import {OfflineIndicator} from './components/OfflineIndicator.tsx';
import {PortfolioSection} from './components/PortfolioSection.tsx';
import {ServiceCardsSection} from './components/ServiceCardsSection.tsx';
import {StatisticsSection} from './components/StatisticsSection.tsx';
import {
  SupportRequestModal,
  type DispatchedReceipt,
} from './components/SupportRequestModal.tsx';
import {TeamMembersSection} from './components/TeamMembersSection.tsx';
import {VideoSection} from './components/VideoSection.tsx';
import {WelcomeScreen} from './components/WelcomeScreen.tsx';
import {WorkflowAndSecurity} from './components/WorkflowAndSecurity.tsx';
import type {RequestCategory} from './types/requests.ts';
import {
  checkAndTriggerConfirmedNotifications,
  markRequestNotificationDelivered,
  requestNotificationPermissionSync,
  syncStoredRequestsPushSubscriptions,
} from './utils/notifications.ts';

const SUPPORT_BOT_FALLBACK_URL = 'https://t.me/HelpLine24x7bot';
const VALID_POLICIES: ReadonlySet<PolicyId> = new Set([
  'privacy',
  'terms',
  'refund',
  'disclaimer',
  'contact',
]);

function parseLegalHash(rawHash: string): {open: boolean; policy: PolicyId} {
  const cleaned = rawHash.replace(/^#\/?/, '').trim().toLowerCase();
  if (cleaned === 'legal' || cleaned.startsWith('legal/')) {
    const maybePolicy = cleaned.split('/')[1] as PolicyId | undefined;
    if (maybePolicy && VALID_POLICIES.has(maybePolicy)) {
      return {open: true, policy: maybePolicy};
    }
    return {open: true, policy: 'terms'};
  }
  return {open: false, policy: 'terms'};
}

const OWNER_UI_STORAGE_KEY = 'tt_owner_ui';

function readStoredOwnerUi(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(OWNER_UI_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function isAdminEntryUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const searchAdmin = new URLSearchParams(window.location.search).get('admin');
  const hashClean = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  return searchAdmin === '1' || hashClean === 'admin';
}

function isAdminHideUrl(): boolean {
  if (typeof window === 'undefined') return false;
  const searchAdmin = new URLSearchParams(window.location.search).get('admin');
  const hashClean = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  return searchAdmin === '0' || hashClean === 'admin-off';
}

export default function App() {
  const initialLegal = typeof window !== 'undefined' ? parseLegalHash(window.location.hash) : {open: false, policy: 'terms' as PolicyId};
  const initialAdminOpen = typeof window !== 'undefined' ? isAdminEntryUrl() : false;
  const [showWelcome, setShowWelcome] = useState(!initialLegal.open && !initialAdminOpen);
  const [legalOpen, setLegalOpen] = useState(initialLegal.open);
  const [activePolicy, setActivePolicy] = useState<PolicyId>(initialLegal.policy);
  const [activeRequestForm, setActiveRequestForm] = useState<RequestCategory | null>(null);
  const [isOwnerUiEnabled, setIsOwnerUiEnabled] = useState<boolean>(() => readStoredOwnerUi());
  const [adminOpen, setAdminOpen] = useState(initialAdminOpen);
  const [doneReceipt, setDoneReceipt] = useState<DispatchedReceipt | null>(null);
  const [showDirectDeskPage, setShowDirectDeskPage] = useState(false);
  const [showContactDeskPage, setShowContactDeskPage] = useState(false);

  const openOwnerAdminModal = () => {
    setShowWelcome(false);
    setLegalOpen(false);
    setAdminOpen(true);
  };

  const handleOwnerAuthenticated = () => {
    setIsOwnerUiEnabled(true);
    try {
      window.localStorage.setItem(OWNER_UI_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    if (isAdminHideUrl()) {
      setIsOwnerUiEnabled(false);
      setAdminOpen(false);
      try {
        window.localStorage.removeItem(OWNER_UI_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }

    const syncFromHash = () => {
      if (isAdminHideUrl()) {
        setIsOwnerUiEnabled(false);
        setAdminOpen(false);
        try {
          window.localStorage.removeItem(OWNER_UI_STORAGE_KEY);
        } catch {
          // Ignore storage errors
        }
        return;
      }
      if (isAdminEntryUrl()) {
        setShowWelcome(false);
        setLegalOpen(false);
        setAdminOpen(true);
        return;
      }
      const parsed = parseLegalHash(window.location.hash);
      setLegalOpen(parsed.open);
      if (parsed.open) {
        setActivePolicy(parsed.policy);
        setShowWelcome(false);
        window.scrollTo({top: 0, behavior: 'auto'});
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setShowWelcome(false);
        setLegalOpen(false);
        setAdminOpen(true);
      }
    };

    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const openLegalCenter = (policy: PolicyId = 'terms') => {
    setActivePolicy(policy);
    setLegalOpen(true);
    setShowWelcome(false);
    const targetHash = `#legal/${policy}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({top: 0, behavior: 'auto'});
  };

  const selectLegalPolicy = (policy: PolicyId) => {
    setActivePolicy(policy);
    const targetHash = `#legal/${policy}`;
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash);
    }
  };

  const closeLegalCenter = () => {
    setLegalOpen(false);
    if (window.location.hash.startsWith('#legal')) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
    window.scrollTo({top: 0, behavior: 'auto'});
  };

  useEffect(() => {
    if (!showDirectDeskPage && !showContactDeskPage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowDirectDeskPage(false);
        setShowContactDeskPage(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showDirectDeskPage, showContactDeskPage]);

  const handleReceiptDone = (receipt: DispatchedReceipt) => {
    setDoneReceipt(receipt);
    setActiveRequestForm(null);
    setShowDirectDeskPage(true);
  };

  const scrollToServices = () => {
    const el = document.getElementById('services');
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  };

  const isRemovalReceipt = doneReceipt?.requestType === 'removal';
  const supportBotHref = doneReceipt?.supportChatUrl || SUPPORT_BOT_FALLBACK_URL;

  useEffect(() => {
    void syncStoredRequestsPushSubscriptions();
    void checkAndTriggerConfirmedNotifications();

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void syncStoredRequestsPushSubscriptions();
        void checkAndTriggerConfirmedNotifications();
      }
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    const pollTimer = window.setInterval(() => {
      void checkAndTriggerConfirmedNotifications();
    }, 8000);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('tt-push-sync');
        bc.onmessage = (event: MessageEvent<{type?: string; requestId?: string}>) => {
          if (event.data?.type === 'TT_PUSH_SHOWN' && event.data.requestId) {
            markRequestNotificationDelivered(event.data.requestId);
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.clearInterval(pollTimer);
      bc?.close();
    };
  }, []);

  if (legalOpen) {
    return (
      <>
        <LegalCenterPage
          activePolicy={activePolicy}
          onSelectPolicy={selectLegalPolicy}
          onBackToPortal={closeLegalCenter}
        />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#06080f] text-slate-100">
      <WelcomeScreen
        visible={showWelcome}
        onEnterPortal={() => {
          setShowWelcome(false);
          void requestNotificationPermissionSync().then((perm) => {
            if (perm === 'granted') {
              void syncStoredRequestsPushSubscriptions();
              void checkAndTriggerConfirmedNotifications();
            }
          });
        }}
      />

      <Navbar
        onOpenRequestSelector={scrollToServices}
        onOpenAdmin={() => setAdminOpen(true)}
        onOpenContactDesk={() => setShowContactDeskPage(true)}
        showAdminButton={isOwnerUiEnabled}
      />

      <main>
        <HeroSection onExploreServices={scrollToServices} />
        <ServiceCardsSection onSelectService={(cat) => setActiveRequestForm(cat)} />
        <LiveChatBotSection />
        <VideoSection />
        <PortfolioSection />
        <TeamMembersSection />
        <StatisticsSection />
        <WorkflowAndSecurity
          onOpenLegal={openLegalCenter}
          onSecretAdminTrigger={openOwnerAdminModal}
        />
      </main>

      <SupportRequestModal
        activeCategory={activeRequestForm}
        onClose={() => setActiveRequestForm(null)}
        onDone={handleReceiptDone}
        onSwitchCategory={(cat) => setActiveRequestForm(cat)}
      />

      {/* Dedicated Direct Support Desk Page opened when user clicks Done */}
      <AnimatePresence>
        {showDirectDeskPage && doneReceipt && (
          <motion.div
            key="direct-support-desk-page"
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.2}}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080f]/95 backdrop-blur-xl p-4 sm:p-6 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="Direct Support Desk"
          >
            <motion.div
              initial={{opacity: 0, y: 20, scale: 0.98}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 12, scale: 0.98}}
              transition={{duration: 0.24, ease: [0.16, 1, 0.3, 1]}}
              className={`relative w-full max-w-lg rounded-2xl p-[1px] shadow-2xl ${
                isRemovalReceipt
                  ? 'bg-gradient-to-br from-red-500/60 via-white/15 to-blue-600/40'
                  : 'bg-gradient-to-br from-blue-500/60 via-white/15 to-red-600/40'
              }`}
            >
              <div
                className={`glass-surface relative rounded-[15px] p-6 sm:p-8 text-center ${
                  isRemovalReceipt
                    ? 'bg-gradient-to-b from-red-950/35 via-[#090d1b] to-[#06080f]'
                    : 'bg-gradient-to-b from-blue-950/35 via-[#090d1b] to-[#06080f]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setShowDirectDeskPage(false)}
                  className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
                  aria-label="Close Direct Support Desk"
                >
                  <X className="h-4 w-4" />
                </button>

                <p className="mt-2 text-sm font-semibold tracking-wider text-slate-100 uppercase">
                  Direct Support Desk
                </p>

                <p className="mt-3 text-sm leading-relaxed text-slate-300 max-w-md mx-auto">
                  Continue directly on Telegram with @HelpLine24x7bot and tap Start to attach your
                  Request ID automatically.
                </p>

                <div className="mt-6 flex flex-col items-center">
                  <a
                    href={supportBotHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`inline-flex w-full items-center justify-center gap-3 rounded-xl px-6 py-4 text-sm font-semibold tracking-wide text-white shadow-lg transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 ${
                      isRemovalReceipt
                        ? 'bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 shadow-red-950/50 focus-visible:ring-red-400'
                        : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-red-600 shadow-blue-950/50 focus-visible:ring-blue-400'
                    }`}
                  >
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/20 ring-1 ring-white/35 shadow-inner shadow-white/20">
                      <svg
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        className="h-3.5 w-3.5 text-white"
                        aria-hidden="true"
                      >
                        <path d="M12 2C6.477 2 2 5.915 2 10.745c0 2.662 1.365 5.043 3.516 6.647-.145 1.158-.593 2.411-1.39 3.433a.5.5 0 0 0 .516.787c1.803-.435 3.47-1.157 4.74-2.081.832.199 1.713.306 2.618.306 5.523 0 10-3.915 10-8.745C22 5.915 17.523 2 12 2Zm-3.75 9.75a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm3.75 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Zm3.75 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5Z" />
                      </svg>
                    </span>
                    <span>CHAT WITH SUPPORT</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0" />
                  </a>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Department Contact Page opened from green Call button */}
      <AnimatePresence>
        {showContactDeskPage && (
          <motion.div
            key="department-contact-page"
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.2}}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06080f]/95 backdrop-blur-xl p-4 sm:p-6 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label="HR and Admin Department Contacts"
          >
            <motion.div
              initial={{opacity: 0, y: 20, scale: 0.98}}
              animate={{opacity: 1, y: 0, scale: 1}}
              exit={{opacity: 0, y: 12, scale: 0.98}}
              transition={{duration: 0.24, ease: [0.16, 1, 0.3, 1]}}
              className="relative w-full max-w-lg rounded-2xl bg-gradient-to-br from-emerald-500/50 via-white/15 to-blue-500/40 p-[1px] shadow-2xl"
            >
              <div className="glass-surface relative rounded-[15px] bg-gradient-to-b from-emerald-950/30 via-[#090d1b] to-[#06080f] p-6 sm:p-8">
                <button
                  type="button"
                  onClick={() => setShowContactDeskPage(false)}
                  className="absolute right-4 top-4 inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  aria-label="Close Department Contacts"
                >
                  <X className="h-4 w-4" />
                </button>

                <div className="flex items-center gap-3 pb-5 border-b border-white/10 pr-10">
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600/20 border border-emerald-500/40 text-emerald-400">
                    <Phone className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h2 className="font-display text-lg font-bold tracking-wide text-white sm:text-xl">
                    Department Contacts
                  </h2>
                </div>

                <div className="py-6 border-b border-white/10">
                  <p className="font-display text-xs font-bold tracking-wider text-emerald-400 sm:text-sm">
                    FOR HR DEPARTMENT
                  </p>
                  <div className="mt-3">
                    <a
                      href="https://t.me/GyaniXStormy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-emerald-950/40 hover:bg-emerald-500 transition-colors whitespace-nowrap"
                    >
                      <span>Contact Us</span>
                    </a>
                  </div>
                </div>

                <div className="pt-6">
                  <p className="font-display text-xs font-bold tracking-wider text-blue-400 sm:text-sm">
                    FOR ADMIN DEPARTMENT
                  </p>
                  <div className="mt-3">
                    <a
                      href="https://t.me/TXGTAKEDOWN"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-md shadow-blue-950/40 hover:bg-blue-500 transition-colors whitespace-nowrap"
                    >
                      <span>Contact Admin</span>
                    </a>
                  </div>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AdminDashboardModal
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        onAuthenticated={handleOwnerAuthenticated}
      />

      <FloatingTelegramButton />

      <OfflineIndicator />
    </div>
  );
}
