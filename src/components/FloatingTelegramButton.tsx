import {Send} from 'lucide-react';
import {motion, useReducedMotion} from 'motion/react';

const TELEGRAM_BUTTON_URL = 'https://t.me/TXGTAKEDOWN';

export function FloatingTelegramButton() {
  const prefersReducedMotion = useReducedMotion();

  return (
    <motion.div
      initial={prefersReducedMotion ? {opacity: 1} : {opacity: 0, scale: 0.75, y: 18}}
      animate={prefersReducedMotion ? {opacity: 1} : {opacity: 1, scale: 1, y: 0}}
      transition={{duration: 0.4, ease: [0.16, 1, 0.3, 1]}}
      className="fixed bottom-5 left-5 sm:bottom-6 sm:left-6 z-40"
    >
      <motion.div
        animate={prefersReducedMotion ? undefined : {y: [0, -6, 0]}}
        transition={{duration: 3.2, repeat: Infinity, ease: 'easeInOut'}}
        className="relative inline-flex items-center justify-center"
      >
        {!prefersReducedMotion && (
          <motion.span
            aria-hidden="true"
            animate={{scale: [1, 1.24, 1], opacity: [0.55, 0, 0.55]}}
            transition={{duration: 2.4, repeat: Infinity, ease: 'easeOut'}}
            className="pointer-events-none absolute inset-0 rounded-full bg-emerald-400/45 blur-[2px]"
          />
        )}

        <motion.a
          href={TELEGRAM_BUTTON_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Message @TXGTAKEDOWN on Telegram"
          title="Telegram · @TXGTAKEDOWN"
          whileHover={prefersReducedMotion ? undefined : {scale: 1.08, y: -2}}
          whileTap={prefersReducedMotion ? undefined : {scale: 0.94}}
          transition={{type: 'spring', stiffness: 360, damping: 22}}
          className="group relative inline-flex items-center justify-center rounded-full bg-emerald-950/75 p-[3px] ring-1 ring-emerald-400/55 shadow-[0_10px_30px_-4px_rgba(16,185,129,0.55)] transition-shadow duration-200 hover:ring-emerald-300/85 hover:shadow-[0_14px_34px_-4px_rgba(16,185,129,0.8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
        >
          <span className="inline-flex h-13 w-13 sm:h-14 sm:w-14 items-center justify-center rounded-full bg-gradient-to-br from-green-400 via-emerald-400 to-emerald-600 text-[#06080f] shadow-inner shadow-white/25 transition-all duration-200 group-hover:brightness-110">
            <Send
              className="h-6 w-6 sm:h-[26px] sm:w-[26px] -translate-x-[1px] translate-y-[1px] transition-transform duration-200 group-hover:translate-x-[1px] group-hover:-translate-y-[1px]"
              strokeWidth={2.2}
              aria-hidden="true"
            />
          </span>
        </motion.a>
      </motion.div>
    </motion.div>
  );
}
