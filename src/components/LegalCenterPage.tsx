import {ArrowLeft, ArrowRight, ChevronDown, ExternalLink} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';

export type PolicyId = 'privacy' | 'terms' | 'refund' | 'disclaimer' | 'contact';

interface PolicyClause {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

interface PolicyDocument {
  id: PolicyId;
  index: string;
  shortLabel: string;
  title: string;
  lead: string;
  notice?: {
    title: string;
    body: string;
  };
  clauses: PolicyClause[];
}

const LAST_UPDATED_DATE = 'December 4, 2026';
const SUPPORT_HANDLE = '@GyaniXStormy';
const SUPPORT_URL = 'https://t.me/GyaniXStormy';

export const POLICY_DOCUMENTS: PolicyDocument[] = [
  {
    id: 'privacy',
    index: '01',
    shortLabel: 'Privacy',
    title: 'Privacy Policy',
    lead: 'How Team Tornado collects, uses, safeguards, and limits the information you provide when submitting Telegram or Instagram ban, removal, or recovery assistance requests.',
    notice: {
      title: 'Zero-Password & Zero-OTP Security Standard',
      body: 'Team Tornado never requests, collects, or stores Telegram or Instagram passwords, SMS verification codes, recovery backup keys, or two-factor authentication (2FA) codes. Any form submission containing login credentials is automatically blocked.',
    },
    clauses: [
      {
        heading: 'Information You Voluntarily Provide',
        paragraphs: [
          'When you submit an assistance request through the Team Tornado Portal or interact with our support intake workflow, we collect only the details necessary to identify your case and follow up with you on Telegram:',
        ],
        bullets: [
          'Contact information you submit, such as your full name and Telegram username (@handle).',
          'Case details, including target type (account, channel, group, bot, or Instagram profile), target link or handle, reason for assistance, and ban-related context.',
          'Optional screenshot attachments uploaded to help illustrate a restriction notice or case background.',
          'Telegram chat identifiers and message logs created when you voluntarily start our support bot with your Request ID.',
        ],
      },
      {
        heading: 'How We Use Collected Information',
        paragraphs: [
          'Submitted information is used strictly to evaluate your request, assign a unique Request ID, deliver your ticket to Team Tornado administrators, provide pricing or status updates, and maintain basic anti-spam and duplicate-submission protections.',
          'We do not sell, rent, trade, or distribute your personal details or case files to third-party advertisers, data brokers, or unrelated marketing networks.',
        ],
      },
      {
        heading: 'Data Handling & Third-Party Infrastructure',
        paragraphs: [
          'Your request data is transmitted over encrypted HTTPS connections and processed using our hosting, database, and Telegram Bot delivery infrastructure solely to operate the support portal and respond to your ticket.',
          'Because Team Tornado assists with third-party platforms (Telegram and Instagram), please share only the public or case-specific details relevant to your appeal or review.',
        ],
      },
      {
        heading: 'Data Retention & Deletion Requests',
        paragraphs: [
          'Active and historical case records are retained only as long as reasonably required to manage ongoing requests, track prior order confirmations or cancellations, and handle individual support or refund inquiries.',
          'You may request access to, correction of, or deletion of your submitted request information at any time by contacting our official support handle on Telegram.',
        ],
      },
    ],
  },
  {
    id: 'terms',
    index: '02',
    shortLabel: 'Terms',
    title: 'Terms & Conditions',
    lead: 'The rules, scope of services, user responsibilities, and service boundaries governing your use of the Team Tornado Portal and assistance services.',
    notice: {
      title: 'No Guaranteed Outcomes & Independent Scope',
      body: 'Team Tornado provides structured appeal preparation, guidance, and account ban/recovery assistance. Because final enforcement decisions are controlled exclusively by Telegram and Instagram/Meta, no 100% recovery, unban, or removal outcome is ever promised or guaranteed.',
    },
    clauses: [
      {
        heading: 'Acceptance of Terms',
        paragraphs: [
          'By accessing the Team Tornado Portal, submitting a removal or recovery request, or communicating with our support channels, you acknowledge and agree to these Terms & Conditions and all linked policies in this Legal Center.',
        ],
      },
      {
        heading: 'Scope of Team Tornado Services',
        paragraphs: [
          'Team Tornado provides independent support for Telegram and Instagram account ban and recovery assistance, appeal support, and channel, group, or profile-related case submissions.',
          'All case assessments, recommendations, and quoted service fees are provided on a per-request basis after reviewing the details submitted under your Request ID.',
        ],
      },
      {
        heading: 'User Accuracy & Authorized Submissions',
        paragraphs: [
          'You agree to provide truthful, accurate, and complete information when submitting a request. You confirm that your submission does not violate applicable laws and does not involve stolen credentials, unauthorized account takeovers, extortion, or harassment.',
        ],
        bullets: [
          'Do not submit duplicate spam entries or automated bot requests.',
          'Never include passwords, OTP codes, session strings, or private 2FA secrets in any field.',
          'Team Tornado reserves the right to decline, pause, or close any request that appears fraudulent, abusive, or outside lawful guidelines.',
        ],
      },
      {
        heading: 'Pricing Quotes & Explicit Confirmation',
        paragraphs: [
          'Before any paid service work begins, applicable pricing details are communicated directly through our official Telegram workflow. Processing proceeds only after you explicitly confirm the request and agree to the quoted terms.',
        ],
      },
      {
        heading: 'Limitation of Liability',
        paragraphs: [
          'To the maximum extent permitted by applicable law, Team Tornado shall not be liable for indirect, incidental, or consequential damages arising from third-party platform moderation actions, account suspensions, delayed platform responses, or changes in Telegram or Instagram policies.',
        ],
      },
    ],
  },
  {
    id: 'refund',
    index: '03',
    shortLabel: 'Refunds',
    title: 'Refund & Cancellation Policy',
    lead: 'Clear guidelines on cancelling pending requests and refund eligibility when a confirmed deal is not completed.',
    notice: {
      title: 'Refund Eligibility: Only If Deal Is Not Completed',
      body: 'A refund is only applicable when the agreed deal or requested service is not completed. Once a deal is completed, payments are final and non-refundable. All refund requests for incomplete deals are reviewed individually based on verifiable ticket history.',
    },
    clauses: [
      {
        heading: 'Core Refund Condition (Incomplete Deals Only)',
        paragraphs: [
          'Refunds are strictly limited to cases where the confirmed deal or service could not be completed. Once the requested action or deal has been completed and delivered, no refund will be issued.',
          'Each refund request submitted for an incomplete deal is reviewed individually by our team rather than processed automatically.',
        ],
      },
      {
        heading: 'Cancelling Before Processing Starts',
        paragraphs: [
          'If you change your mind after submitting a request, you may cancel before confirming work or payment using the inline cancellation options in our Telegram bot or by sending the /OrderCancel command with your Request ID.',
          'Requests cancelled prior to active case work or payment confirmation are closed promptly with no obligation to proceed.',
        ],
      },
      {
        heading: 'How Refund Requests Are Reviewed',
        paragraphs: [
          'When a paid order cannot be completed, refund eligibility is assessed individually on a case-by-case basis. During an individual review, our team checks:',
        ],
        bullets: [
          'The exact Request ID and timestamped completion status in our system.',
          'Confirmation that the agreed deal remained incomplete and was not resolved.',
          'Verifiable payment confirmation details and direct correspondence with Team Tornado support.',
          'Any duplicate payment or factual discrepancy affecting the same Request ID.',
        ],
      },
      {
        heading: 'Third-Party Platform Decisions',
        paragraphs: [
          'Because Telegram and Instagram maintain sole authority over account bans, freezes, unbans, and appeal outcomes, third-party moderation outcomes and processing timelines cannot be guaranteed in advance.',
        ],
      },
      {
        heading: 'Submitting a Refund Review Request',
        paragraphs: [
          'If your deal was not completed and you would like to request an individual refund review, message official support at @GyaniXStormy (https://t.me/GyaniXStormy) with your Request ID, a brief explanation, and your payment reference screenshot.',
        ],
      },
    ],
  },
  {
    id: 'disclaimer',
    index: '04',
    shortLabel: 'Disclaimer',
    title: 'Disclaimer',
    lead: 'Important disclosures regarding Team Tornado’s independent status, third-party platform trademarks, and realistic expectations for appeal and recovery support.',
    clauses: [
      {
        heading: 'No Affiliation with Telegram, Instagram, or Meta',
        paragraphs: [
          'Team Tornado is an independent digital assistance service. Team Tornado is not affiliated with, endorsed by, sponsored by, authorized by, or officially connected to Telegram FZ-LLC, Instagram, Meta Platforms, Inc., or any of their subsidiaries or partners.',
          'All third-party company names, service marks, logos, and trademarks appearing in case categories or reference links belong strictly to their respective owners and are used solely to identify the platforms to which user inquiries relate.',
        ],
      },
      {
        heading: 'No 100% Recovery Guarantee or Platform Control',
        paragraphs: [
          'Team Tornado assists users with Telegram and Instagram account ban, restriction, removal, and recovery workflows, including appeal support. However, we do not control platform trust-and-safety teams, automated enforcement systems, or internal review queues.',
          'Accordingly, Team Tornado makes no promise, warranty, or guarantee of 100% account recovery, permanent unbanning, or fixed platform turnaround times.',
        ],
      },
      {
        heading: 'No Invented Certifications or Official Badges',
        paragraphs: [
          'Team Tornado does not claim third-party security certifications, official platform partner designations, or government endorsements. Information presented on the portal describes our independent workflow and user-submitted case handling.',
        ],
      },
      {
        heading: 'User Responsibility & Platform Rules',
        paragraphs: [
          'You remain solely responsible for maintaining compliance with applicable laws as well as the Terms of Service and Community Guidelines of Telegram, Instagram, and any other online service you use.',
        ],
      },
    ],
  },
  {
    id: 'contact',
    index: '05',
    shortLabel: 'Support',
    title: 'Contact & Support Policy',
    lead: 'How to reach verified Team Tornado support, protect yourself from impersonators, and reference your Request ID for faster case assistance.',
    notice: {
      title: 'Verified Official Support Channel',
      body: 'Official direct human support for Team Tornado is handled through @GyaniXStormy (https://t.me/GyaniXStormy). Automated Request ID intake and order status updates operate through @HelpLine24x7bot.',
    },
    clauses: [
      {
        heading: 'Official Communication Channels',
        paragraphs: [
          'Always initiate direct support conversations using our verified Telegram link so your inquiry reaches authorized Team Tornado staff:',
        ],
        bullets: [
          'Direct Support Handle: @GyaniXStormy (https://t.me/GyaniXStormy)',
          'Portal Request Intake & Status Updates: Submit a request via the Team Tornado Portal to generate a unique Request ID before connecting.',
        ],
      },
      {
        heading: 'Impersonation & Credential Safety',
        paragraphs: [
          'Online scammers occasionally mimic support handles or display names. Before discussing any case or payment, carefully verify the exact Telegram username (@GyaniXStormy) rather than relying on a profile photo or display name.',
          'Neither Team Tornado nor any legitimate support representative will ever ask for your Telegram password, Instagram password, SMS OTP, or two-factor authentication codes.',
        ],
      },
      {
        heading: 'Faster Case Resolution Guidelines',
        paragraphs: [
          'When messaging support regarding an existing case, cancellation, or individual refund inquiry, please include your complete Request ID (for example, #RECOVERY-... or #REMOVAL-...) in your opening message so our team can locate your ticket accurately.',
        ],
      },
      {
        heading: 'Respectful Support Standards',
        paragraphs: [
          'We aim to respond clearly, professionally, and confidentially to every legitimate inquiry. Abusive language, repeated spam flooding, or deceptive claims may result in suspension or refusal of support access.',
        ],
      },
    ],
  },
];

interface LegalCenterPageProps {
  activePolicy: PolicyId;
  onSelectPolicy: (policyId: PolicyId) => void;
  onBackToPortal: () => void;
}

export function LegalCenterPage({
  activePolicy,
  onSelectPolicy,
  onBackToPortal,
}: LegalCenterPageProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [emblemError, setEmblemError] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  const currentIndex = Math.max(
    0,
    POLICY_DOCUMENTS.findIndex((doc) => doc.id === activePolicy)
  );
  const currentDoc = POLICY_DOCUMENTS[currentIndex] || POLICY_DOCUMENTS[0];
  const prevDoc = currentIndex > 0 ? POLICY_DOCUMENTS[currentIndex - 1] : null;
  const nextDoc =
    currentIndex < POLICY_DOCUMENTS.length - 1 ? POLICY_DOCUMENTS[currentIndex + 1] : null;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setMobileMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [mobileMenuOpen]);

  const handleChoosePolicy = (policyId: PolicyId) => {
    onSelectPolicy(policyId);
    setMobileMenuOpen(false);
    if (panelRef.current) {
      const rect = panelRef.current.getBoundingClientRect();
      if (rect.top < 80 || rect.top > window.innerHeight * 0.6) {
        window.scrollTo({top: 0, behavior: 'smooth'});
      }
    }
  };

  return (
    <div className="min-h-screen bg-white text-neutral-950 antialiased selection:bg-blue-600/15 selection:text-blue-950">
      {/* Zone 1 / Zone 2 / Zone 3 Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-neutral-200/80 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={onBackToPortal}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <span className="h-8 w-8 overflow-hidden rounded-lg border border-neutral-200 bg-white p-0.5 flex items-center justify-center shrink-0">
              {!emblemError ? (
                <img
                  src="/assets/aistudio/8481dc6e-7b68-4721-9c3f-02bbf2c9e849_f0391b67.png"
                  alt="Team Tornado"
                  referrerPolicy="no-referrer"
                  onError={() => setEmblemError(true)}
                  className="h-full w-full object-contain"
                />
              ) : (
                <span className="font-display text-xs font-bold text-neutral-950">TT</span>
              )}
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-neutral-950 whitespace-nowrap shrink-0">
              Team Tornado
            </span>
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav
            aria-label="Legal sections"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-neutral-600"
          >
            {POLICY_DOCUMENTS.map((doc) => {
              const isActive = doc.id === currentDoc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => handleChoosePolicy(doc.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors underline-offset-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                    isActive
                      ? 'text-blue-600 font-semibold underline decoration-blue-600 decoration-2'
                      : 'text-neutral-600 hover:text-neutral-950 hover:underline decoration-neutral-300'
                  }`}
                >
                  {doc.shortLabel}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onBackToPortal}
              className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-950 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-600 hover:border-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Portal</span>
            </button>
          </div>
        </div>
      </header>

      {/* Editorial Header Band */}
      <section className="border-b border-neutral-200/70 bg-gradient-to-b from-slate-50/80 to-white">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-neutral-500">
            <span className="text-blue-600 font-semibold">Team Tornado Legal Center</span>
            <span aria-hidden="true">·</span>
            <span>Last Updated: {LAST_UPDATED_DATE}</span>
          </div>
          <h1 className="mt-2.5 font-display text-3xl font-bold tracking-tight text-neutral-950 text-balance sm:text-4xl">
            Terms of Service &amp; Policy Documentation
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-neutral-600 sm:text-base">
            Clear standards covering Telegram and Instagram account ban and recovery assistance,
            appeal support, user data protection, independent disclaimers, and individual refund
            reviews.
          </p>
        </div>
      </section>

      {/* Main Two-Column Legal Center */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        {/* Mobile Responsive Policy Selector Dropdown */}
        <div ref={dropdownRef} className="relative mb-6 lg:hidden">
          <label
            htmlFor="mobile-policy-trigger"
            className="mb-2 block text-xs font-medium text-neutral-500"
          >
            Select Policy Document
          </label>
          <button
            id="mobile-policy-trigger"
            type="button"
            aria-expanded={mobileMenuOpen}
            aria-haspopup="listbox"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="flex min-h-[46px] w-full items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-left shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-colors hover:border-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 cursor-pointer"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono-tabular text-xs font-semibold text-blue-600 shrink-0">
                {currentDoc.index}
              </span>
              <span className="truncate text-sm font-semibold text-neutral-950">
                {currentDoc.title}
              </span>
            </span>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform duration-150 ${
                mobileMenuOpen ? 'rotate-180 text-blue-600' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {mobileMenuOpen && (
            <div
              role="listbox"
              aria-label="Policy Documents"
              className="absolute left-0 right-0 z-30 mt-2 rounded-xl border border-neutral-200 bg-white p-1.5 shadow-[0_14px_34px_rgba(15,23,42,0.10)]"
            >
              {POLICY_DOCUMENTS.map((doc) => {
                const isSelected = doc.id === currentDoc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => handleChoosePolicy(doc.id)}
                    className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-left text-sm transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/90 font-semibold text-blue-700'
                        : 'font-medium text-neutral-700 hover:bg-neutral-50 hover:text-neutral-950'
                    }`}
                  >
                    <span
                      className={`font-mono-tabular text-xs shrink-0 ${
                        isSelected ? 'text-blue-600 font-semibold' : 'text-neutral-400'
                      }`}
                    >
                      {doc.index}
                    </span>
                    <span className="truncate">{doc.title}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
          {/* Desktop Left Policy Sidebar */}
          <aside className="hidden lg:block lg:w-72 shrink-0">
            <div className="sticky top-24 space-y-5">
              <nav
                aria-label="Policy Navigation"
                className="rounded-2xl border border-neutral-200/90 bg-white p-2.5 shadow-[0_6px_24px_rgba(15,23,42,0.04)]"
              >
                <p className="px-3 pb-2 pt-1.5 text-xs font-medium text-neutral-400">
                  Policy Directory
                </p>
                <div className="space-y-1">
                  {POLICY_DOCUMENTS.map((doc) => {
                    const isActive = doc.id === currentDoc.id;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => handleChoosePolicy(doc.id)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                          isActive
                            ? 'bg-blue-50/85 font-semibold text-blue-700 ring-1 ring-blue-200/80 shadow-xs'
                            : 'font-medium text-neutral-700 hover:bg-neutral-50 hover:text-neutral-950'
                        }`}
                      >
                        <span
                          className={`font-mono-tabular text-xs shrink-0 ${
                            isActive ? 'text-blue-600 font-semibold' : 'text-neutral-400'
                          }`}
                        >
                          {doc.index}
                        </span>
                        <span className="truncate">{doc.title}</span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              {/* Direct Support Card */}
              <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_6px_20px_rgba(15,23,42,0.03)]">
                <p className="font-display text-sm font-semibold text-neutral-950">
                  Official Support
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">
                  Questions about a policy, active Request ID, or individual refund review? Reach
                  verified support directly on Telegram.
                </p>
                <a
                  href={SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 underline underline-offset-4 transition-colors"
                >
                  <span>{SUPPORT_HANDLE}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          </aside>

          {/* Right Content Panel */}
          <article
            ref={panelRef}
            className="flex-1 min-w-0 rounded-2xl border border-neutral-200/90 bg-white p-6 shadow-[0_8px_30px_rgba(15,23,42,0.04)] sm:p-10 lg:p-12"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
              <span className="font-mono-tabular font-medium text-blue-600">
                Policy {currentDoc.index} of 0{POLICY_DOCUMENTS.length}
              </span>
              <span aria-hidden="true">·</span>
              <span>Last Updated: {LAST_UPDATED_DATE}</span>
            </div>

            <h2 className="mt-2.5 font-display text-2xl font-bold tracking-tight text-neutral-950 text-balance sm:text-3xl">
              {currentDoc.title}
            </h2>
            <p className="mt-3 max-w-[70ch] text-sm leading-relaxed text-neutral-600 sm:text-base">
              {currentDoc.lead}
            </p>

            {currentDoc.notice && (
              <div className="mt-6 rounded-xl border border-blue-200/80 bg-blue-50/45 p-5">
                <p className="font-display text-sm font-semibold text-neutral-950">
                  {currentDoc.notice.title}
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-neutral-700">
                  {currentDoc.notice.body}
                </p>
              </div>
            )}

            <hr className="my-8 border-neutral-200/80" />

            <div className="space-y-8 max-w-[70ch]">
              {currentDoc.clauses.map((clause, idx) => (
                <section key={clause.heading} className="space-y-3">
                  <h3 className="flex items-baseline gap-2.5 font-display text-base font-semibold text-neutral-950 sm:text-lg">
                    <span className="font-mono-tabular text-sm font-semibold text-blue-600 shrink-0">
                      {idx + 1}.
                    </span>
                    <span>{clause.heading}</span>
                  </h3>

                  {clause.paragraphs.map((paragraph, pIdx) => (
                    <p
                      key={pIdx}
                      className="text-[15px] leading-[1.75] text-neutral-700"
                    >
                      {paragraph}
                    </p>
                  ))}

                  {clause.bullets && clause.bullets.length > 0 && (
                    <ul className="space-y-2 pt-1 pl-5 list-disc marker:text-blue-600">
                      {clause.bullets.map((bullet, bIdx) => (
                        <li
                          key={bIdx}
                          className="text-[15px] leading-[1.7] text-neutral-700"
                        >
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>

            {/* Mobile Support Reminder */}
            <div className="mt-8 rounded-xl border border-neutral-200 bg-neutral-50/70 p-4 lg:hidden">
              <p className="text-xs font-semibold text-neutral-950">Official Support</p>
              <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                Contact{' '}
                <a
                  href={SUPPORT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-blue-600 underline underline-offset-4"
                >
                  {SUPPORT_HANDLE}
                </a>{' '}
                on Telegram for questions or individual refund review.
              </p>
            </div>

            {/* Bottom Policy Switcher Footer */}
            <div className="mt-10 flex flex-col items-stretch justify-between gap-3 border-t border-neutral-200/80 pt-6 sm:flex-row sm:items-center">
              {prevDoc ? (
                <button
                  type="button"
                  onClick={() => handleChoosePolicy(prevDoc.id)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-2 text-xs font-semibold text-neutral-800 hover:border-blue-300 hover:text-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{prevDoc.title}</span>
                </button>
              ) : (
                <div className="hidden sm:block" />
              )}

              {nextDoc ? (
                <button
                  type="button"
                  onClick={() => handleChoosePolicy(nextDoc.id)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-neutral-950 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-600 hover:border-blue-600 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Next: {nextDoc.title}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onBackToPortal}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-neutral-950 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-600 hover:border-blue-600 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Return to Team Tornado Portal</span>
                </button>
              )}
            </div>
          </article>
        </div>
      </main>

      {/* Clean Minimal White Footer */}
      <footer className="border-t border-neutral-200/80 bg-white py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-neutral-500 sm:flex-row sm:px-6 lg:px-8">
          <p>© 2022-2026 Team Tornado. All Rights Reserved.</p>
          <div className="flex flex-wrap items-center gap-5">
            <a
              href={SUPPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-neutral-700 hover:text-blue-600 transition-colors"
            >
              Support: {SUPPORT_HANDLE}
            </a>
            <button
              type="button"
              onClick={onBackToPortal}
              className="font-medium text-neutral-700 hover:text-blue-600 transition-colors cursor-pointer"
            >
              Back to Portal
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
