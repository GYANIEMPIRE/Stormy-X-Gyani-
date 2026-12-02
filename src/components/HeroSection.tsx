import {ArrowDown} from 'lucide-react';
import {motion, useReducedMotion} from 'motion/react';
import {useEffect, useState} from 'react';

interface HeroSectionProps {
  onExploreServices: () => void;
}

interface HeadlineLine {
  text: string;
  tone: 'brand' | 'removal' | 'recovery';
}

const HEADLINE_LINES: HeadlineLine[] = [
  {text: 'WE PROVIDE SOLUTIONS.', tone: 'brand'},
  {text: 'Telegram Account Removal', tone: 'removal'},
  {text: 'Telegram Channel Removal', tone: 'removal'},
  {text: 'Telegram Group Removal', tone: 'removal'},
  {text: 'Instagram Account Removal', tone: 'removal'},
  {text: 'Instagram Account Recovery', tone: 'recovery'},
  {text: 'Telegram Account Unfreeze', tone: 'recovery'},
  {text: 'Telegram Channel Recovery', tone: 'recovery'},
  {text: 'Telegram Group Recovery', tone: 'recovery'},
];

export function HeroSection({onExploreServices}: HeroSectionProps) {
  const prefersReducedMotion = useReducedMotion();

  const [lineIndex, setLineIndex] = useState(0);
  const [charCount, setCharCount] = useState(() =>
    prefersReducedMotion ? HEADLINE_LINES[0].text.length : 1
  );
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion) {
      setLineIndex(0);
      setCharCount(HEADLINE_LINES[0].text.length);
      return;
    }

    const currentFull = HEADLINE_LINES[lineIndex].text;

    if (!isDeleting && charCount < currentFull.length) {
      const timer = window.setTimeout(() => {
        setCharCount((c) => c + 1);
      }, 48);
      return () => window.clearTimeout(timer);
    }

    if (!isDeleting && charCount === currentFull.length) {
      const pauseTimer = window.setTimeout(() => {
        setIsDeleting(true);
      }, 1500);
      return () => window.clearTimeout(pauseTimer);
    }

    if (isDeleting && charCount > 0) {
      const eraseTimer = window.setTimeout(() => {
        setCharCount((c) => c - 1);
      }, 24);
      return () => window.clearTimeout(eraseTimer);
    }

    const nextTimer = window.setTimeout(() => {
      setIsDeleting(false);
      setLineIndex((idx) => (idx + 1) % HEADLINE_LINES.length);
    }, 180);

    return () => window.clearTimeout(nextTimer);
  }, [charCount, isDeleting, lineIndex, prefersReducedMotion]);

  const currentLine = HEADLINE_LINES[lineIndex];
  const visibleText = currentLine.text.slice(0, charCount);

  const gradientClass =
    currentLine.tone === 'removal'
      ? 'from-red-400 via-rose-200 to-white'
      : currentLine.tone === 'recovery'
        ? 'from-blue-400 via-sky-200 to-white'
        : 'from-red-400 via-slate-100 to-blue-400';

  const cursorColor =
    currentLine.tone === 'removal'
      ? 'bg-red-400'
      : currentLine.tone === 'recovery'
        ? 'bg-blue-400'
        : 'bg-slate-200';

  return (
    <section
      id="top"
      className="relative overflow-hidden pt-12 pb-14 sm:pt-16 sm:pb-20 lg:pt-20 lg:pb-24"
    >
      {/* Atmospheric Red & Blue Radial Glows */}
      <div
        className="pointer-events-none absolute -top-24 -left-28 h-[420px] w-[420px] rounded-full bg-red-600/20 blur-[130px]"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -bottom-24 -right-28 h-[440px] w-[440px] rounded-full bg-blue-600/20 blur-[140px]"
        aria-hidden="true"
      />

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{opacity: 0, y: 16}}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.55, ease: [0.16, 1, 0.3, 1]}}
          className="max-w-3xl space-y-6"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium tracking-wider text-slate-300">
            <span className="font-semibold text-red-400">TEAM TORNADO</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>Official Support Portal</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-blue-400">Direct Telegram Dispatch</span>
          </div>

          <div className="min-h-[5.5rem] sm:min-h-[6.8rem] lg:min-h-[8rem] flex items-center">
            <h1
              aria-label="WE PROVIDE SOLUTIONS. Telegram and Instagram Removal & Recovery Services"
              className="font-display text-4xl font-extrabold tracking-tight text-white text-balance sm:text-5xl lg:text-6xl leading-[1.08]"
            >
              <span
                className={`bg-gradient-to-r ${gradientClass} bg-clip-text text-transparent`}
              >
                {visibleText}
              </span>
              {!prefersReducedMotion && (
                <span
                  aria-hidden="true"
                  className={`ml-1.5 inline-block h-[0.85em] w-[3px] align-middle ${cursorColor} animate-pulse rounded-full`}
                />
              )}
            </h1>
          </div>

          <p className="max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
            Professional Telegram and Social Media Support Requests. Submit verified
            removal or recovery cases directly to Team Tornado specialists with immediate
            Telegram admin routing.
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onExploreServices}
              className="group inline-flex items-center gap-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-blue-600 px-6 py-3.5 text-sm font-semibold text-white shadow-xl shadow-blue-950/40 transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            >
              <span>Select Support Service</span>
              <ArrowDown className="h-4 w-4 transition-transform duration-200 group-hover:translate-y-0.5" />
            </button>

            <a
              href="#workflow"
              className="inline-flex items-center justify-center rounded-xl border border-white/15 bg-white/5 px-5 py-3.5 text-sm font-medium text-slate-200 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap shrink-0"
            >
              How Dispatch Works
            </a>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
