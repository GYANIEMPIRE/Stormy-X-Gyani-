import {CheckCircle2, TrendingUp, Users, type LucideIcon} from 'lucide-react';
import {motion, useInView, useReducedMotion} from 'motion/react';
import {useEffect, useRef, useState, type MouseEvent} from 'react';

interface StatCardConfig {
  id: 'cases-closed' | 'success-rate' | 'happy-clients';
  title: string;
  subtitle: string;
  target: number;
  suffix: string;
  formatNumber?: boolean;
  icon: LucideIcon;
  imageSrc?: string;
  accent: 'red' | 'dual' | 'blue';
  durationMs: number;
}

const STAT_CARDS: StatCardConfig[] = [
  {
    id: 'cases-closed',
    title: 'CASES CLOSED',
    subtitle: 'Successfully Handled Cases',
    target: 1000,
    suffix: '+',
    formatNumber: true,
    icon: CheckCircle2,
    imageSrc: '/assets/aistudio/deal_0f44ae5e.svg',
    accent: 'red',
    durationMs: 1900,
  },
  {
    id: 'success-rate',
    title: 'SUCCESS RATE',
    subtitle: 'Dedicated Service Performance',
    target: 100,
    suffix: '%',
    formatNumber: false,
    icon: TrendingUp,
    accent: 'dual',
    durationMs: 1700,
  },
  {
    id: 'happy-clients',
    title: 'HAPPY CLIENTS',
    subtitle: 'Client Satisfaction',
    target: 100,
    suffix: '+',
    formatNumber: false,
    icon: Users,
    accent: 'blue',
    durationMs: 1700,
  },
];

function useAnimatedCounter(
  target: number,
  active: boolean,
  durationMs: number,
  prefersReducedMotion: boolean | null
): number {
  const [value, setValue] = useState(() => (prefersReducedMotion ? target : 1));

  useEffect(() => {
    if (prefersReducedMotion) {
      setValue(target);
      return;
    }

    if (!active) return;

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / durationMs, 1);
      // Smooth cubic ease-out starting from 1
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = Math.max(1, Math.round(1 + (target - 1) * eased));
      setValue(nextValue);

      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setValue(target);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [active, durationMs, prefersReducedMotion, target]);

  return value;
}

function getCardAccentStyles(accent: StatCardConfig['accent']) {
  if (accent === 'red') {
    return {
      borderGradient: 'from-red-500/75 via-white/15 to-blue-500/40',
      ambientGlow: 'bg-gradient-to-br from-red-600/30 via-rose-500/15 to-blue-600/20',
      iconColor: 'text-red-600',
      iconRing: 'ring-red-500/25 shadow-[0_12px_28px_-6px_rgba(239,68,68,0.4)]',
      titleColor: 'text-red-300',
      numberGradient: 'from-white via-white to-red-200',
    };
  }
  if (accent === 'blue') {
    return {
      borderGradient: 'from-blue-500/75 via-white/15 to-red-500/40',
      ambientGlow: 'bg-gradient-to-br from-blue-600/30 via-indigo-500/15 to-red-600/20',
      iconColor: 'text-blue-600',
      iconRing: 'ring-blue-500/25 shadow-[0_12px_28px_-6px_rgba(59,130,246,0.4)]',
      titleColor: 'text-blue-300',
      numberGradient: 'from-white via-white to-blue-200',
    };
  }
  return {
    borderGradient: 'from-red-500/75 via-blue-400/65 to-red-500/50',
    ambientGlow: 'bg-gradient-to-br from-red-600/25 via-blue-600/25 to-indigo-600/25',
    iconColor: 'text-indigo-600',
    iconRing: 'ring-indigo-500/25 shadow-[0_12px_28px_-6px_rgba(99,102,241,0.45)]',
    titleColor: 'text-slate-100',
    numberGradient: 'from-red-200 via-white to-blue-200',
  };
}

function getDistinct3DMotion(
  id: StatCardConfig['id'],
  index: number,
  prefersReducedMotion: boolean | null
) {
  if (prefersReducedMotion) {
    return {
      initial: {opacity: 1},
      whileInView: {opacity: 1},
      floatAnimate: undefined,
      hoverPose: undefined,
      floatDuration: 4,
    };
  }

  if (id === 'cases-closed') {
    return {
      initial: {opacity: 0, x: -24, y: 24, rotateY: -12, rotateX: 6, scale: 0.96},
      whileInView: {opacity: 1, x: 0, y: 0, rotateY: 0, rotateX: 0, scale: 1},
      floatAnimate: {y: [0, -5, 0], rotateY: [0, 2, 0]},
      hoverPose: {y: -7, rotateY: 5, rotateX: -3, scale: 1.02},
      floatDuration: 4.6 + index * 0.2,
    };
  }

  if (id === 'success-rate') {
    return {
      initial: {opacity: 0, y: 30, rotateX: 14, scale: 0.95},
      whileInView: {opacity: 1, y: 0, rotateX: 0, scale: 1},
      floatAnimate: {y: [0, -6, 0], rotateX: [0, 2, 0]},
      hoverPose: {y: -8, rotateX: 4, scale: 1.02},
      floatDuration: 4.1 + index * 0.2,
    };
  }

  return {
    initial: {opacity: 0, x: 24, y: 24, rotateY: 12, rotateX: 6, scale: 0.96},
    whileInView: {opacity: 1, x: 0, y: 0, rotateY: 0, rotateX: 0, scale: 1},
    floatAnimate: {y: [0, -5, 0], rotateY: [0, -2, 0]},
    hoverPose: {y: -7, rotateY: -5, rotateX: -3, scale: 1.02},
    floatDuration: 4.9 + index * 0.2,
  };
}

function StatisticCard({
  card,
  index,
}: {
  card: StatCardConfig;
  index: number;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const inView = useInView(cardRef, {once: true, amount: 0.15});
  const prefersReducedMotion = useReducedMotion();
  const count = useAnimatedCounter(
    card.target,
    inView,
    card.durationMs,
    prefersReducedMotion
  );
  const styles = getCardAccentStyles(card.accent);
  const motionSpec = getDistinct3DMotion(card.id, index, prefersReducedMotion);
  const Icon = card.icon;

  const [tilt, setTilt] = useState({rx: 0, ry: 0});
  const [imgError, setImgError] = useState(false);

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

  const displayNumber = card.formatNumber ? count.toLocaleString('en-US') : String(count);

  return (
    <motion.div
      ref={cardRef}
      initial={motionSpec.initial}
      whileInView={motionSpec.whileInView}
      viewport={{once: true, amount: 0.15}}
      transition={{
        duration: 0.55,
        delay: index * 0.12,
        ease: [0.16, 1, 0.3, 1],
      }}
      className="perspective-1200"
    >
      <motion.div
        animate={motionSpec.floatAnimate}
        transition={{
          duration: motionSpec.floatDuration,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        whileHover={motionSpec.hoverPose}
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
        className={`group preserve-3d relative h-full rounded-2xl bg-gradient-to-br p-[1px] shadow-2xl ${styles.borderGradient}`}
      >
        {/* Ambient Outer 3D Glow */}
        <div
          className={`pointer-events-none absolute -inset-1 rounded-2xl opacity-45 blur-xl transition-opacity duration-300 group-hover:opacity-95 ${styles.ambientGlow}`}
          aria-hidden="true"
        />

        <div className="glass-surface relative flex h-full items-center gap-5 overflow-hidden rounded-[15px] px-5 py-5 sm:px-6 sm:py-6">
          {/* Top Radial Glint */}
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-white/[0.06] to-transparent"
            aria-hidden="true"
          />

          {/* Shimmer Sweep on Hover */}
          <div
            className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent skew-x-[-20deg] transition-transform duration-700 ease-out group-hover:translate-x-[180%]"
            aria-hidden="true"
          />

          {/* Left Asymmetric Leaf-Squircle 3D Icon Container */}
          <div
            className={`relative flex h-20 w-20 shrink-0 items-center justify-center rounded-tl-[28px] rounded-tr-[8px] rounded-br-[28px] rounded-bl-[8px] bg-white p-3 ring-1 transition-transform duration-300 group-hover:scale-105 ${styles.iconRing}`}
          >
            {card.imageSrc && !imgError ? (
              <img
                src={card.imageSrc}
                alt={card.title}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-contain"
              />
            ) : (
              <Icon className={`h-9 w-9 stroke-[2.1] ${styles.iconColor}`} aria-hidden="true" />
            )}
          </div>

          {/* Right Animated Number, Title & Subtitle */}
          <div className="relative min-w-0 text-left">
            <p
              className={`font-display text-3xl font-extrabold leading-none tracking-tight tabular-nums bg-gradient-to-b bg-clip-text text-transparent sm:text-4xl ${styles.numberGradient}`}
            >
              {displayNumber}
              <span>{card.suffix}</span>
            </p>

            <h3
              className={`mt-2 font-display text-xs font-bold tracking-[0.16em] uppercase sm:text-sm ${styles.titleColor}`}
            >
              {card.title}
            </h3>

            <p className="mt-1 text-xs leading-snug text-slate-300 sm:text-sm">
              {card.subtitle}
            </p>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export function StatisticsSection() {
  return (
    <section
      id="statistics"
      className="relative overflow-hidden border-t border-white/10 bg-[#06080f] py-16 sm:py-20"
    >
      {/* Red & Electric Blue Ambient Gradient Lighting */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <div className="absolute -left-24 top-8 h-72 w-72 rounded-full bg-red-600/20 blur-[110px]" />
        <div className="absolute -right-24 bottom-8 h-72 w-72 rounded-full bg-blue-600/20 blur-[110px]" />
        <div className="absolute left-1/2 top-1/2 h-64 w-96 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-r from-red-600/10 to-blue-600/10 blur-[120px]" />
      </div>

      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        {/* Branding Header */}
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-semibold tracking-[0.2em] text-blue-400 uppercase">
            TEAM TORNADO · VERIFIED PERFORMANCE
          </p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
            Proven Track Record &amp; Service Results
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
            Consistent execution, confidential case handling, and dedicated client support
            across every removal and recovery mission.
          </p>
        </div>

        {/* 3 Glassmorphism 3D Statistic Cards */}
        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3 lg:gap-8">
          {STAT_CARDS.map((card, index) => (
            <StatisticCard
              key={card.id}
              card={card}
              index={index}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
