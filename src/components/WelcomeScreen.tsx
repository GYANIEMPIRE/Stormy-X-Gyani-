import {ArrowRight} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {useEffect, useState, type MouseEvent} from 'react';

interface WelcomeScreenProps {
  visible: boolean;
  onEnterPortal: () => void;
}

export function WelcomeScreen({visible, onEnterPortal}: WelcomeScreenProps) {
  const [ready, setReady] = useState(false);
  const [imgError, setImgError] = useState(false);
  const [tilt, setTilt] = useState({rotateX: 0, rotateY: 0});

  useEffect(() => {
    if (!visible) return;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setReady(true), prefersReduced ? 100 : 550);
    return () => window.clearTimeout(timer);
  }, [visible]);

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rotateX: Number((-y * 6).toFixed(2)),
      rotateY: Number((x * 7).toFixed(2)),
    });
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="tornado-welcome-screen"
          initial={{opacity: 1}}
          exit={{
            opacity: 0,
            scale: 1.02,
            transition: {duration: 0.4, ease: [0.16, 1, 0.3, 1]},
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#06080f] px-4 py-8 sm:px-6"
          role="region"
          aria-label="Welcome to Team Tornado"
        >
          {/* Red & Blue Atmospheric Backdrop */}
          <div
            className="pointer-events-none fixed -top-28 -left-28 h-[420px] w-[420px] rounded-full bg-red-600/20 blur-[140px]"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none fixed -bottom-28 -right-28 h-[440px] w-[440px] rounded-full bg-blue-600/20 blur-[140px]"
            aria-hidden="true"
          />

          <div className="relative my-auto w-full max-w-2xl perspective-1200">
            <motion.div
              initial={{opacity: 0, y: 18}}
              animate={{opacity: 1, y: 0}}
              transition={{duration: 0.45, ease: [0.16, 1, 0.3, 1]}}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setTilt({rotateX: 0, rotateY: 0})}
              style={{
                transform: `rotateX(${tilt.rotateX}deg) rotateY(${tilt.rotateY}deg)`,
              }}
              className="preserve-3d rounded-3xl p-[1px] bg-gradient-to-br from-red-500/60 via-white/15 to-blue-500/60 shadow-2xl shadow-black/80 transition-transform duration-200 ease-out"
            >
              <div className="glass-surface rounded-[23px] px-6 py-10 text-center sm:px-12 sm:py-12">
                {/* 3D Orbital Emblem */}
                <div className="relative mx-auto flex h-28 w-28 items-center justify-center">
                  <div
                    className="absolute -inset-5 rounded-full bg-gradient-to-tr from-red-600/35 via-transparent to-blue-600/35 blur-2xl"
                    aria-hidden="true"
                  />
                  <div className="relative h-28 w-28 rounded-full p-[2.5px] bg-gradient-to-tr from-red-500 via-slate-600 to-blue-500 animate-orbit-slow">
                    <div className="h-full w-full rounded-full bg-[#06080f]" />
                  </div>
                  <div className="absolute inset-2 overflow-hidden rounded-full border border-white/25 bg-white p-2 flex items-center justify-center shadow-lg">
                    {!imgError ? (
                      <img
                        src="/assets/aistudio/8481dc6e-7b68-4721-9c3f-02bbf2c9e849_f0391b67.png"
                        alt="Team Tornado Community Logo"
                        referrerPolicy="no-referrer"
                        onError={() => setImgError(true)}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <span className="font-display text-xl font-bold bg-gradient-to-r from-red-600 to-blue-600 bg-clip-text text-transparent">
                        TT
                      </span>
                    )}
                  </div>
                </div>

                {!ready ? (
                  <div className="mt-7 space-y-2">
                    <p className="font-display text-lg font-bold tracking-wider text-white">
                      TEAM TORNADO
                    </p>
                    <p className="text-xs tracking-widest text-slate-400">
                      INITIALIZING SUPPORT PORTAL...
                    </p>
                  </div>
                ) : (
                  <motion.div
                    initial={{opacity: 0, y: 12}}
                    animate={{opacity: 1, y: 0}}
                    transition={{duration: 0.4, ease: [0.16, 1, 0.3, 1]}}
                    className="mt-7"
                  >
                    <div className="flex flex-wrap items-center justify-center gap-2 text-xs font-medium tracking-wider text-slate-300">
                      <span className="font-semibold text-red-400">TEAM TORNADO</span>
                      <span aria-hidden="true" className="text-slate-600">·</span>
                      <span className="text-blue-400">Official Support Portal</span>
                    </div>

                    <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-white text-balance sm:text-5xl leading-[1.08]">
                      Welcome to{' '}
                      <span className="bg-gradient-to-r from-red-400 via-slate-100 to-blue-400 bg-clip-text text-transparent">
                        Team Tornado
                      </span>
                    </h1>

                    <p className="mt-3 font-display text-sm font-semibold tracking-widest text-slate-200 sm:text-base">
                      WE PROVIDE SOLUTIONS.
                    </p>

                    <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-slate-300">
                      Professional Telegram and Social Media Support Requests. Submit
                      verified removal or recovery requests directly to our admin team.
                    </p>

                    <div className="mt-8 flex flex-col items-center">
                      <button
                        type="button"
                        onClick={onEnterPortal}
                        className="group inline-flex w-full sm:w-auto items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 px-8 py-3.5 text-sm font-semibold text-white shadow-xl shadow-blue-950/50 transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                      >
                        <span>Enter Portal</span>
                        <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                      </button>
                    </div>
                  </motion.div>
                )}
              </div>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
