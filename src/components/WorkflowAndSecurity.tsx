import {ChevronDown} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useRef, useState} from 'react';

import type {PolicyId} from './LegalCenterPage.tsx';

interface WorkflowAndSecurityProps {
  onOpenLegal?: (policy?: PolicyId) => void;
  onSecretAdminTrigger?: () => void;
}

interface FaqItem {
  id: string;
  question: string;
  answer: string;
  accent: 'red' | 'blue';
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'submit-request',
    question: 'How do I submit a Removal or Recovery Request?',
    answer:
      'Choose either the Removal Request or Recovery Request card, click Request Now, and complete your name, Telegram username, target type, target link or username, and case reason. After verified Telegram delivery, you receive a unique Request ID.',
    accent: 'red',
  },
  {
    id: 'supported-services',
    question: 'Which Telegram and Instagram services are supported?',
    answer:
      'Team Tornado handles Telegram Account Removal, Telegram Channel Removal, Telegram Group Removal, Instagram Account Removal, Instagram Account Recovery, Telegram Account Unfreeze, Telegram Channel Recovery, and Telegram Group Recovery.',
    accent: 'blue',
  },
  {
    id: 'zero-passwords',
    question: 'Do I ever need to share my password, OTP, or 2FA code?',
    answer:
      'No. Team Tornado never asks for your Telegram or Instagram password, SMS OTP, or two-factor login codes. Submissions containing credentials or login codes are automatically rejected.',
    accent: 'red',
  },
  {
    id: 'admin-followup',
    question: 'How will the Team Tornado admin team contact me?',
    answer:
      'Every verified request is sent immediately to our Admin Chat with your Telegram username and Request ID. A Team Tornado specialist will follow up with you directly on Telegram.',
    accent: 'blue',
  },
  {
    id: 'duplicate-guard',
    question: 'Why does the portal block duplicate submissions?',
    answer:
      'To keep our admin queue accurate and spam-free, identical repeat submissions within a short window and excessive requests from the same connection are automatically prevented.',
    accent: 'red',
  },
];

export function WorkflowAndSecurity({onOpenLegal, onSecretAdminTrigger}: WorkflowAndSecurityProps) {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);
  const tapStateRef = useRef<{count: number; resetTimer: number | null}>({
    count: 0,
    resetTimer: null,
  });

  const handleCopyrightTap = () => {
    if (!onSecretAdminTrigger) return;
    const state = tapStateRef.current;
    state.count += 1;
    if (state.resetTimer !== null) {
      window.clearTimeout(state.resetTimer);
    }
    if (state.count >= 5) {
      state.count = 0;
      state.resetTimer = null;
      onSecretAdminTrigger();
      return;
    }
    state.resetTimer = window.setTimeout(() => {
      state.count = 0;
      state.resetTimer = null;
    }, 2500);
  };

  const toggleItem = (id: string) => {
    setOpenId((prev) => (prev === id ? null : id));
  };

  return (
    <>
      {/* Workflow Section */}
      <section id="workflow" className="relative border-t border-white/10 py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wider text-red-400">
              End-to-End Execution
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
              How Your Request Is Handled
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
              Every removal and recovery case follows a verified relay pipeline directly
              to Team Tornado administrators.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
            <motion.div
              initial={{opacity: 0, y: 16}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true, amount: 0.2}}
              transition={{duration: 0.4}}
              className="rounded-2xl border border-white/10 bg-[#0b101d]/80 p-6"
            >
              <p className="font-mono-tabular text-xs font-semibold text-red-400">
                01. Structured Intake
              </p>
              <h3 className="mt-3 font-display text-lg font-bold text-white">
                Validated Submission
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Target links, usernames, and case rationale are sanitized and checked on
                the server with duplicate-submission protection.
              </p>
            </motion.div>

            <motion.div
              initial={{opacity: 0, y: 16}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true, amount: 0.2}}
              transition={{duration: 0.4, delay: 0.08}}
              className="rounded-2xl border border-white/10 bg-[#0b101d]/80 p-6"
            >
              <p className="font-mono-tabular text-xs font-semibold text-slate-200">
                02. Immediate Dispatch
              </p>
              <h3 className="mt-3 font-display text-lg font-bold text-white">
                Verified Telegram Relay
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Our backend delivers the formatted request immediately to our private
                Telegram Admin Chat before confirming your Request ID.
              </p>
            </motion.div>

            <motion.div
              initial={{opacity: 0, y: 16}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true, amount: 0.2}}
              transition={{duration: 0.4, delay: 0.16}}
              className="rounded-2xl border border-white/10 bg-[#0b101d]/80 p-6"
            >
              <p className="font-mono-tabular text-xs font-semibold text-blue-400">
                03. Case Tracking
              </p>
              <h3 className="mt-3 font-display text-lg font-bold text-white">
                Specialist Review
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                Team Tornado reviews your Request ID and follows up directly via your
                submitted Telegram username.
              </p>
            </motion.div>
          </div>
        </div>
      </section>

      {/* FAQs Section */}
      <section id="faqs" className="relative border-t border-white/10 py-16 sm:py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-xs font-semibold tracking-[0.2em] text-blue-400 uppercase">
              Support Questions
            </p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
              Frequently Asked Questions
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
              Quick answers about submitting Telegram and Instagram removal or recovery
              requests with Team Tornado.
            </p>
          </div>

          <div className="mt-10 space-y-4">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openId === item.id;
              return (
                <motion.div
                  key={item.id}
                  initial={{opacity: 0, y: 14}}
                  whileInView={{opacity: 1, y: 0}}
                  viewport={{once: true, amount: 0.2}}
                  transition={{duration: 0.35, delay: idx * 0.04}}
                  className={`rounded-2xl p-[1px] transition-colors ${
                    isOpen
                      ? item.accent === 'red'
                        ? 'bg-gradient-to-r from-red-500/50 via-white/15 to-blue-500/30'
                        : 'bg-gradient-to-r from-blue-500/50 via-white/15 to-red-500/30'
                      : 'bg-white/10 hover:bg-white/20'
                  }`}
                >
                  <div className="glass-surface rounded-[15px]">
                    <button
                      type="button"
                      onClick={() => toggleItem(item.id)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left sm:px-6 sm:py-5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 rounded-[15px]"
                    >
                      <span className="font-display text-sm font-semibold text-white sm:text-base">
                        {item.question}
                      </span>
                      <ChevronDown
                        className={`h-5 w-5 shrink-0 text-slate-300 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-white' : ''
                        }`}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{opacity: 0, height: 0}}
                          animate={{opacity: 1, height: 'auto'}}
                          exit={{opacity: 0, height: 0}}
                          transition={{duration: 0.22, ease: [0.16, 1, 0.3, 1]}}
                          className="overflow-hidden"
                        >
                          <div className="border-t border-white/10 px-5 py-4 text-sm leading-relaxed text-slate-300 sm:px-6">
                            {item.answer}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Disclaimer Section */}
      <section id="disclaimer" className="relative border-t border-white/10 py-14 sm:py-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <motion.div
            initial={{opacity: 0, y: 14}}
            whileInView={{opacity: 1, y: 0}}
            viewport={{once: true, amount: 0.15}}
            transition={{duration: 0.35}}
            className="rounded-2xl bg-gradient-to-br from-red-500/30 via-white/10 to-blue-500/30 p-[1px]"
          >
            <div className="glass-surface rounded-[15px] p-6 sm:p-8 lg:p-10">
              <div className="border-b border-white/10 pb-6">
                <h2 className="font-display text-lg font-bold tracking-wider text-red-400 sm:text-xl">
                  DISCLAIMER
                </h2>
                <h3 className="mt-2 font-display text-2xl font-bold tracking-tight text-white text-balance sm:text-3xl">
                  Welcome to TEAM TORNADO
                </h3>
                <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                  Team Tornado is an independent digital service platform specializing in social media
                  assistance, account recovery support, channel and group-related services, and
                  advanced digital solutions.
                </p>
              </div>

              <div className="border-b border-white/10 py-6">
                <h3 className="font-display text-sm font-bold tracking-wider text-blue-400 sm:text-base">
                  OUR SERVICE COMMITMENT
                </h3>
                <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                  <p>
                    At Team Tornado, your target is our priority. Whether you need a Take Down or
                    Recovery service simply submit your target and requirements to our team.
                  </p>
                  <p>
                    Our commitment is to review every request carefully, provide professional
                    assistance, and work towards completing your requested service with dedication,
                    efficiency, and confidentiality.
                  </p>
                  <p>
                    You bring us the target. We bring the expertise, strategy, and dedicated support
                    to handle your request.
                  </p>
                  <p>
                    We aim to deliver a smooth, professional, and reliable service experience from
                    request submission to completion.
                  </p>
                </div>
              </div>

              <div className="border-b border-white/10 py-6">
                <h3 className="font-display text-sm font-bold tracking-wider text-red-400 sm:text-base">
                  INDEPENDENCE &amp; THIRD-PARTY NOTICE
                </h3>
                <div className="mt-3 space-y-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                  <p>
                    Team Tornado is an independent service platform and is not affiliated with,
                    sponsored by, authorized by, or officially connected to Telegram, Instagram,
                    Meta, or any other third-party company or platform.
                  </p>
                  <p>
                    All third-party names, logos, and trademarks belong to their respective owners
                    and are used solely for identification and reference purposes.
                  </p>
                  <p>
                    All services are handled in accordance with applicable laws and relevant
                    platform policies.
                  </p>
                  <p>
                    By accessing or using our website, you acknowledge that you have read and
                    understood this Disclaimer.
                  </p>
                </div>
              </div>

              <div className="pt-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="font-display text-base font-bold tracking-wide text-white">
                    TEAM TORNADO
                  </p>
                  <p className="mt-0.5 text-sm text-slate-300">
                    Professional Digital Solutions.
                  </p>
                </div>
                <p className="text-xs font-medium text-slate-400 sm:text-sm">
                  © 2026 Team Tornado. All Rights Reserved.
                </p>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Social Links & Copyright Footer */}
      <footer className="relative border-t border-white/10 bg-[#05070d] py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-center px-4 text-center sm:px-6 lg:px-8">
          <div className="flex items-center justify-center gap-6">
            {/* Instagram */}
            <a
              href="https://instagram.com"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Team Tornado on Instagram"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-slate-300 transition-all duration-200 hover:-translate-y-0.5 hover:border-red-500/40 hover:text-white"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
              </svg>
            </a>

            {/* Telegram */}
            <a
              href="https://t.me/HelpLine24x7bot"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Team Tornado on Telegram"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-slate-300 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-500/40 hover:text-white"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M21.94 3.47a1.1 1.1 0 0 0-1.15-.18L2.7 10.67a1.08 1.08 0 0 0 .06 2.02l4.46 1.46 1.72 5.42a1.02 1.02 0 0 0 1.72.42l2.5-2.55 4.63 3.4a1.12 1.12 0 0 0 1.76-.66l3.08-15.46a1.1 1.1 0 0 0-.69-1.25ZM9.62 14.33l-.44 3.44-1.2-3.79 10.22-6.75-8.58 7.1Z" />
              </svg>
            </a>

            {/* Facebook */}
            <a
              href="https://facebook.com"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Team Tornado on Facebook"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-slate-300 transition-all duration-200 hover:-translate-y-0.5 hover:border-blue-500/40 hover:text-white"
            >
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                className="h-5 w-5"
                aria-hidden="true"
              >
                <path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z" />
              </svg>
            </a>
          </div>

          <p
            onClick={handleCopyrightTap}
            className="mt-6 select-none text-xs font-medium tracking-wide text-slate-300 sm:text-sm"
          >
            © 2022-2026 TEAM TORNADO | TECHNOLOGIES.
          </p>
          <p className="mt-1.5 text-xs text-slate-400">
            All Rights Reserved.
          </p>
          <div className="mt-4">
            <a
              href="#legal/terms"
              onClick={(e) => {
                if (onOpenLegal) {
                  e.preventDefault();
                  onOpenLegal('terms');
                }
              }}
              className="text-[11px] font-medium tracking-wide text-slate-400 hover:text-blue-400 underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
            >
              terms of service - policy
            </a>
          </div>
        </div>
      </footer>
    </>
  );
}
