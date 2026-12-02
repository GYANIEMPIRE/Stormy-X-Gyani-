import {ArrowUpRight, Bot, MessageCircle} from 'lucide-react';
import {motion, useReducedMotion} from 'motion/react';
import {useState, type MouseEvent} from 'react';

const SUPPORT_BOT_URL = 'https://t.me/HelpLine24x7bot';

export function LiveChatBotSection() {
  const prefersReducedMotion = useReducedMotion();
  const [tilt, setTilt] = useState({rx: 0, ry: 0});

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (prefersReducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-py * 8).toFixed(2)),
      ry: Number((px * 8).toFixed(2)),
    });
  };

  const handleMouseLeave = () => {
    setTilt({rx: 0, ry: 0});
  };

  return (
    <section
      id="live-chat-bot"
      className="relative overflow-hidden border-t border-white/10 bg-[#06080f] py-16 sm:py-20"
    >
      {/* Red & Electric Blue Ambient Gradient Lighting */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div className="absolute -left-24 top-6 h-64 w-64 rounded-full bg-red-600/20 blur-[110px]" />
        <div className="absolute -right-24 bottom-6 h-64 w-64 rounded-full bg-blue-600/20 blur-[110px]" />
        <div className="absolute left-1/2 top-1/2 h-56 w-80 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-red-600/10 to-blue-600/10 blur-[120px]" />
      </div>

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 perspective-1200">
        <motion.div
          initial={
            prefersReducedMotion
              ? {opacity: 1}
              : {opacity: 0, y: 30, rotateX: 12, scale: 0.96}
          }
          whileInView={
            prefersReducedMotion
              ? {opacity: 1}
              : {opacity: 1, y: 0, rotateX: 0, scale: 1}
          }
          viewport={{once: true, amount: 0.2}}
          transition={{duration: 0.55, ease: [0.16, 1, 0.3, 1]}}
          className="perspective-1200"
        >
          <motion.div
            animate={
              prefersReducedMotion
                ? undefined
                : {y: [0, -6, 0], rotateX: [0, 1.5, 0], rotateY: [0, -1.5, 0]}
            }
            transition={{
              duration: 4.8,
              repeat: Infinity,
              ease: 'easeInOut',
            }}
            whileHover={
              prefersReducedMotion ? undefined : {y: -8, scale: 1.01}
            }
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            style={
              prefersReducedMotion
                ? undefined
                : {
                    transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                    transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
                  }
            }
            className="group preserve-3d relative rounded-2xl bg-gradient-to-br from-red-500/75 via-blue-400/65 to-red-500/50 p-[1px] shadow-2xl"
          >
            {/* Ambient Outer 3D Glow */}
            <div
              className="pointer-events-none absolute -inset-1 rounded-2xl bg-gradient-to-br from-red-600/30 via-blue-600/30 to-indigo-600/25 opacity-50 blur-xl transition-opacity duration-300 group-hover:opacity-95"
              aria-hidden="true"
            />

            <div className="glass-surface relative overflow-hidden rounded-[15px] p-6 sm:p-8 lg:p-10">
              {/* Top Radial Glint */}
              <div
                className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/[0.07] to-transparent"
                aria-hidden="true"
              />

              {/* Diagonal Light Shimmer Sweep on Hover */}
              <div
                className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent skew-x-[-20deg] transition-transform duration-700 ease-out group-hover:translate-x-[180%]"
                aria-hidden="true"
              />

              <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
                <div className="max-w-2xl">
                  <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-red-600 via-indigo-600 to-blue-600 text-white shadow-lg shadow-indigo-950/60 transition-transform duration-300 group-hover:scale-110">
                    <Bot className="h-7 w-7" aria-hidden="true" />
                  </div>

                  <h2 className="mt-5 flex items-center gap-2.5 font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.9)]" />
                    </span>
                    <span>Live Chat Bot</span>
                  </h2>

                  <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
                    Connect directly with our official Telegram Live Chat Bot to message our support, track your active order with <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs text-blue-300">/myoder</code>, and receive real-time replies.
                  </p>
                </div>

                <div className="shrink-0">
                  <div className="group/btn relative inline-flex w-full sm:w-auto rounded-xl p-[1px] bg-gradient-to-r from-red-500/80 via-blue-400/90 to-indigo-500/80 shadow-[0_10px_35px_-8px_rgba(59,130,246,0.65)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_40px_-6px_rgba(59,130,246,0.85)]">
                    <div
                      className="pointer-events-none absolute -inset-1 rounded-2xl bg-gradient-to-r from-red-600/25 via-blue-500/30 to-indigo-600/25 opacity-75 blur-lg transition-opacity duration-300 group-hover/btn:opacity-100"
                      aria-hidden="true"
                    />
                    <a
                      href={SUPPORT_BOT_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="relative inline-flex w-full sm:w-auto items-center justify-center gap-3 overflow-hidden rounded-[11px] bg-gradient-to-r from-[#0e1730] via-[#172554] to-[#1e1b4b] px-7 py-4 text-sm font-display font-bold tracking-[0.16em] text-white uppercase shadow-inner shadow-white/15 transition-all duration-200 group-hover/btn:from-[#17203f] group-hover/btn:via-[#1d3373] group-hover/btn:to-[#272364] active:scale-[0.99] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <span className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/45 to-transparent" />
                      <MessageCircle className="h-4 w-4 shrink-0 text-blue-300" />
                      <span>CHAT BOT</span>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-blue-300 transition-transform duration-200 group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-0.5" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}
