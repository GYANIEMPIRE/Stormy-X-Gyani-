import {ArrowRight, CheckCircle2, KeyRound, ShieldAlert} from 'lucide-react';
import {motion} from 'motion/react';
import {useState, type MouseEvent} from 'react';
import type {RequestCategory} from '../types/requests.ts';

interface ServiceCardsSectionProps {
  onSelectService: (category: RequestCategory) => void;
}

interface TiltState {
  rotateX: number;
  rotateY: number;
}

export function ServiceCardsSection({onSelectService}: ServiceCardsSectionProps) {
  const [removalTilt, setRemovalTilt] = useState<TiltState>({rotateX: 0, rotateY: 0});
  const [recoveryTilt, setRecoveryTilt] = useState<TiltState>({rotateX: 0, rotateY: 0});

  const computeTilt = (e: MouseEvent<HTMLDivElement>): TiltState => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    return {
      rotateX: Number((-y * 7).toFixed(2)),
      rotateY: Number((x * 8).toFixed(2)),
    };
  };

  return (
    <section id="services" className="relative py-14 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mb-10 max-w-2xl">
          <p className="text-xs font-semibold tracking-wider text-blue-400">
            Support Intake Desk
          </p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
            Choose Your Request Type
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
            Select the dedicated request channel below. Each submission is validated and
            dispatched straight to our Telegram Admin Desk with a unique Request ID.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 items-stretch perspective-1200">
          {/* Card 1: REMOVAL REQUEST */}
          <motion.div
            initial={{opacity: 0, y: 20}}
            whileInView={{opacity: 1, y: 0}}
            viewport={{once: true, amount: 0.2}}
            transition={{duration: 0.45, ease: [0.16, 1, 0.3, 1]}}
            onMouseMove={(e) => setRemovalTilt(computeTilt(e))}
            onMouseLeave={() => setRemovalTilt({rotateX: 0, rotateY: 0})}
            style={{
              transform: `rotateX(${removalTilt.rotateX}deg) rotateY(${removalTilt.rotateY}deg)`,
            }}
            className="preserve-3d group relative flex flex-col rounded-2xl p-[1px] bg-gradient-to-br from-red-500/60 via-red-900/20 to-white/10 transition-transform duration-200 ease-out"
          >
            <div
              className="pointer-events-none absolute -inset-px rounded-2xl bg-red-600/15 opacity-0 blur-xl transition-opacity duration-300 group-hover:opacity-100"
              aria-hidden="true"
            />
            <div className="glass-surface relative flex flex-1 flex-col justify-between rounded-[15px] p-6 sm:p-8">
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-red-500/20 to-rose-700/20 border border-red-500/30 text-red-400">
                    <ShieldAlert className="h-6 w-6" />
                  </div>
                  <span className="text-xs font-medium text-red-300/90">
                    01 · Takedown Support
                  </span>
                </div>

                <h3 className="mt-6 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  REMOVAL REQUEST
                </h3>

                <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                  Professional assistance for reporting impersonation, fraudulent activity, and policy violations.
                </p>

                <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-red-400" />
                    <span>Telegram Account Removal</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-red-400" />
                    <span>Telegram Channel Removal</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-red-400" />
                    <span>Telegram Group Removal</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-red-400" />
                    <span>Telegram Bot Removal</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-red-400" />
                    <span>Instagram Account Removal</span>
                  </li>
                </ul>

                <p className="mt-6 text-sm font-semibold text-red-300">
                  Report Responsibly. Resolve Professionally.
                </p>
              </div>

              <div className="mt-8 pt-6 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => onSelectService('removal')}
                  className="group/btn inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-red-950/50 transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  <span>SUBMIT TAKE DOWN FORM</span>
                  <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover/btn:translate-x-1" />
                </button>
              </div>
            </div>
          </motion.div>

          {/* Card 2: RECOVERY REQUEST */}
          <motion.div
            initial={{opacity: 0, y: 20}}
            whileInView={{opacity: 1, y: 0}}
            viewport={{once: true, amount: 0.2}}
            transition={{duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1]}}
            onMouseMove={(e) => setRecoveryTilt(computeTilt(e))}
            onMouseLeave={() => setRecoveryTilt({rotateX: 0, rotateY: 0})}
            style={{
              transform: `rotateX(${recoveryTilt.rotateX}deg) rotateY(${recoveryTilt.rotateY}deg)`,
            }}
            className="preserve-3d group relative flex flex-col rounded-2xl p-[1px] bg-gradient-to-br from-blue-500/60 via-blue-900/20 to-white/10 transition-transform duration-200 ease-out"
          >
            <div
              className="pointer-events-none absolute -inset-px rounded-2xl bg-blue-600/15 opacity-0 blur-xl transition-opacity duration-300 group-hover:opacity-100"
              aria-hidden="true"
            />
            <div className="glass-surface relative flex flex-1 flex-col justify-between rounded-[15px] p-6 sm:p-8">
              <div>
                <div className="flex items-start justify-between gap-4">
                  <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500/20 to-indigo-700/20 border border-blue-500/30 text-blue-400">
                    <KeyRound className="h-6 w-6" />
                  </div>
                  <span className="text-xs font-medium text-blue-300/90">
                    02 · Recovery Support
                  </span>
                </div>

                <h3 className="mt-6 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                  RECOVERY REQUEST
                </h3>

                <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                  Lost access? Let’s help you find your way back.
                </p>

                <ul className="mt-6 space-y-2.5 text-sm text-slate-300">
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-400" />
                    <span>Telegram Account Recovery</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-400" />
                    <span>Telegram Channel Recovery</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-400" />
                    <span>Telegram Groups Recovery</span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-blue-400" />
                    <span>Instagram Account Recovery</span>
                  </li>
                </ul>

                <p className="mt-6 text-sm leading-relaxed text-slate-300">
                  Need Your Account Back? Submit a Recovery Request Today,
                </p>
                <p className="mt-1 text-sm font-semibold text-blue-300">
                  Reclaim Your Digital Identity.
                </p>
              </div>

              <div className="mt-8 pt-6 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => onSelectService('recovery')}
                  className="group/btn inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-blue-950/50 transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                >
                  <span>SUBMIT RECOVERY FORM</span>
                  <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover/btn:translate-x-1" />
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
