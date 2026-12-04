import {Menu, Phone, X} from 'lucide-react';
import {useState} from 'react';
import {PWAInstallButton} from './PWAInstallButton.tsx';

interface NavbarProps {
  onOpenRequestSelector: () => void;
  onOpenAdmin: () => void;
  onOpenContactDesk: () => void;
  showAdminButton?: boolean;
}

export function Navbar({
  onOpenRequestSelector,
  onOpenAdmin,
  onOpenContactDesk,
  showAdminButton = false,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [emblemError, setEmblemError] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#06080f]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-md"
        >
          <span className="h-9 w-9 overflow-hidden rounded-lg border border-white/20 bg-white p-0.5 flex items-center justify-center shrink-0 shadow-sm">
            {!emblemError ? (
              <img
                src="/assets/aistudio/8481dc6e-7b68-4721-9c3f-02bbf2c9e849_f0391b67.png"
                alt="Team Tornado Logo"
                referrerPolicy="no-referrer"
                onError={() => setEmblemError(true)}
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="font-display text-xs font-bold text-slate-900">TT</span>
            )}
          </span>
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Team Tornado
          </span>
        </a>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-5 lg:gap-6 text-sm font-medium text-slate-300">
          <a
            href="#services"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            Services
          </a>
          <a
            href="#live-chat-bot"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            Live Chat Bot
          </a>
          <a
            href="#portfolio"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            Portfolio
          </a>
          <a
            href="#team"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            Team
          </a>
          <a
            href="#workflow"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            Workflow
          </a>
          <a
            href="#faqs"
            className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline"
          >
            FAQs
          </a>
          {showAdminButton && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0 underline-offset-4 hover:underline cursor-pointer"
            >
              Admin
            </button>
          )}
        </nav>

        {/* Zone 3: Primary CTA */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden sm:inline-flex">
            <PWAInstallButton compact />
          </div>
          <button
            type="button"
            onClick={onOpenRequestSelector}
            className="hidden sm:inline-flex items-center justify-center rounded-lg bg-gradient-to-r from-red-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-blue-950/40 hover:brightness-110 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            Submit Request
          </button>

          <button
            type="button"
            onClick={onOpenContactDesk}
            aria-label="Open HR and Admin Contact Page"
            title="HR & Admin Contact"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-md shadow-emerald-950/50 border border-emerald-400/40 hover:bg-emerald-500 active:scale-95 transition-all duration-150 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 hover:text-white"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[#080b14] px-4 py-4 space-y-2">
          <a
            href="#services"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            Services
          </a>
          <a
            href="#live-chat-bot"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            Live Chat Bot
          </a>
          <a
            href="#portfolio"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            Portfolio
          </a>
          <a
            href="#team"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            Team
          </a>
          <a
            href="#workflow"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            Workflow
          </a>
          <a
            href="#faqs"
            onClick={() => setMobileMenuOpen(false)}
            className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
          >
            FAQs
          </a>
          {showAdminButton && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenAdmin();
              }}
              className="w-full text-left rounded-lg px-3 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/5"
            >
              Admin Dashboard
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenRequestSelector();
            }}
            className="mt-2 w-full rounded-lg bg-gradient-to-r from-red-600 to-blue-600 px-4 py-3 text-sm font-semibold text-white"
          >
            Submit Request
          </button>
          <PWAInstallButton onAction={() => setMobileMenuOpen(false)} />
        </div>
      )}
    </header>
  );
}
