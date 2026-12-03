import {motion, useReducedMotion} from 'motion/react';
import {useEffect, useState} from 'react';

const LINE_ONE = 'Watch Now Video Instagram';
const LINE_TWO = 'non appeal id Recover method';
const TOTAL_CHARS = LINE_ONE.length + LINE_TWO.length;

export function VideoSection() {
  const prefersReducedMotion = useReducedMotion();
  const [typedCount, setTypedCount] = useState(() => (prefersReducedMotion ? TOTAL_CHARS : 0));

  useEffect(() => {
    if (prefersReducedMotion) {
      setTypedCount(TOTAL_CHARS);
      return;
    }

    if (typedCount < TOTAL_CHARS) {
      const delay = typedCount === LINE_ONE.length ? 320 : 48;
      const timer = window.setTimeout(() => {
        setTypedCount((prev) => prev + 1);
      }, delay);
      return () => window.clearTimeout(timer);
    }

    const resetTimer = window.setTimeout(() => {
      setTypedCount(0);
    }, 2600);
    return () => window.clearTimeout(resetTimer);
  }, [prefersReducedMotion, typedCount]);

  const lineOneText = LINE_ONE.slice(0, Math.min(typedCount, LINE_ONE.length));
  const lineTwoChars = Math.max(0, typedCount - LINE_ONE.length);
  const lineTwoText = LINE_TWO.slice(0, lineTwoChars);
  const typingLineOne = !prefersReducedMotion && typedCount <= LINE_ONE.length;
  const typingLineTwo = !prefersReducedMotion && typedCount > LINE_ONE.length;

  return (
    <section id="video" className="relative border-t border-white/10 py-16 sm:py-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 sm:mb-8 text-center">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl lg:text-4xl">
            Tech x Gyani
          </h2>

          <div
            aria-label={`${LINE_ONE} ${LINE_TWO}`}
            className="mt-2.5 min-h-[3.25rem] sm:min-h-[3.75rem] flex flex-col items-center justify-start space-y-1 font-display text-base font-semibold tracking-wide sm:text-xl"
          >
            <p className="min-h-[1.5rem] sm:min-h-[1.75rem] bg-gradient-to-r from-red-400 via-slate-100 to-blue-400 bg-clip-text text-transparent">
              {lineOneText}
              {typingLineOne && (
                <span
                  aria-hidden="true"
                  className="ml-1 inline-block h-[0.9em] w-[2.5px] align-middle bg-red-400 animate-pulse rounded-full"
                />
              )}
            </p>
            <p className="min-h-[1.5rem] sm:min-h-[1.75rem] text-blue-300">
              {lineTwoText}
              {typingLineTwo && (
                <span
                  aria-hidden="true"
                  className="ml-1 inline-block h-[0.9em] w-[2.5px] align-middle bg-blue-400 animate-pulse rounded-full"
                />
              )}
            </p>
          </div>
        </div>

        <motion.div
          initial={{opacity: 0, y: 20}}
          whileInView={{opacity: 1, y: 0}}
          viewport={{once: true, amount: 0.2}}
          transition={{duration: 0.5, ease: [0.16, 1, 0.3, 1]}}
          className="rounded-2xl p-[1px] bg-gradient-to-br from-red-500/55 via-white/15 to-blue-500/55 shadow-2xl shadow-black/70"
        >
          <div className="glass-surface overflow-hidden rounded-[15px] p-2 sm:p-3">
            <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
              <iframe
                src="https://www.youtube.com/embed/UcIBE1AlviM?rel=0"
                title="Team Tornado Featured Video"
                loading="lazy"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                className="h-full w-full border-0"
              />
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
