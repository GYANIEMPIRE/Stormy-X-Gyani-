import {motion, useReducedMotion} from 'motion/react';
import {useEffect, useState} from 'react';

interface TeamMember {
  id: string;
  name: string;
  role: string;
  bio: string;
  image?: string;
  accent: 'red' | 'blue';
}

const TEAM_MEMBERS: TeamMember[] = [
  {
    id: 'gyani-baba',
    name: 'Gyani baba',
    role: 'CEO & Co-Founder',
    bio: 'Send Removal & Recovery Cases,\nAny Paid Deals : Contact @HelpLine24x7bot\n\nManages team activities, handles support, solves issues, and maintains discipline.',
    image: '/assets/aistudio/8d84db4b-7137-4cb3-b16b-60f36f81afbd_378312b8.png',
    accent: 'red',
  },
  {
    id: 'captain',
    name: 'Captain',
    role: 'CEO & Founder',
    bio: 'Send Removal & Recovery Cases,\n\nManages team activities, handles support, solves issues, and maintains discipline.',
    image: '/assets/aistudio/IMG_20261127_155316_658_d3c8b1aa.jpg',
    accent: 'blue',
  },
  {
    id: 'txg-ego',
    name: 'Txg Ego',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    image: '/assets/aistudio/IMG_20261129_215607_907_ca1f211e.jpg',
    accent: 'blue',
  },
  {
    id: 'mr-apple',
    name: 'Mr Apple',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    accent: 'red',
  },
  {
    id: 'maximilian-bauer',
    name: 'Maximilian Bauer',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    accent: 'red',
  },
  {
    id: 'adam',
    name: 'Adam',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    image: '/assets/aistudio/IMG_20261129_215117_348_757b074b.jpg',
    accent: 'blue',
  },
  {
    id: 'himanshu',
    name: 'Himanshu',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    accent: 'blue',
  },
  {
    id: 'killer',
    name: 'Killer',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    accent: 'red',
  },
  {
    id: 'maneger',
    name: 'Manager',
    role: 'India 🇮🇳',
    bio: 'Manages team activities, handles support, solves issues, and maintains discipline.',
    accent: 'blue',
  },
];

function UniformMemberAvatar() {
  return (
    <svg
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="h-20 w-20"
      aria-hidden="true"
    >
      {/* Head */}
      <path
        d="M60 22C47.8 22 39 30.8 39 43C39 55.2 47.8 64 60 64C72.2 64 81 55.2 81 43C81 30.8 72.2 22 60 22Z"
        fill="#0F172A"
      />
      <path
        d="M60 27C50.6 27 44 33.6 44 43C44 52.4 50.6 59 60 59C69.4 59 76 52.4 76 43C76 33.6 69.4 27 60 27Z"
        fill="#FFFFFF"
      />
      {/* Hair / Top Crown */}
      <path
        d="M42.5 39C44 28.5 51.2 22 60.5 22C69.8 22 76.5 28.5 77.5 38C72.5 33 66 31.5 59.5 32.5C52.5 33.5 47 36 42.5 39Z"
        fill="#0F172A"
      />
      {/* Shoulders & Suit */}
      <path
        d="M24 98C24 79.5 38.5 68 60 68C81.5 68 96 79.5 96 98V103H24V98Z"
        fill="#0F172A"
      />
      {/* White Shirt V-Neck */}
      <path d="M49 69L60 93L71 69H49Z" fill="#FFFFFF" />
      {/* Tie */}
      <path d="M57 70H63L61.5 76L63.5 93L60 98L56.5 93L58.5 76L57 70Z" fill="#0F172A" />
    </svg>
  );
}

function MemberCard({member, index}: {member: TeamMember; index: number}) {
  const prefersReducedMotion = useReducedMotion();
  const [imgError, setImgError] = useState(false);
  const [pulseCount, setPulseCount] = useState(0);

  return (
    <motion.article
      initial={
        prefersReducedMotion
          ? {opacity: 1}
          : {opacity: 0, y: 24, scale: 0.97}
      }
      whileInView={{opacity: 1, y: 0, scale: 1}}
      viewport={{once: true, amount: 0.15}}
      transition={{duration: 0.45, delay: index * 0.06, ease: [0.16, 1, 0.3, 1]}}
      whileHover={prefersReducedMotion ? undefined : {y: -6}}
      whileTap={prefersReducedMotion ? undefined : {scale: 0.97}}
      onClick={() => setPulseCount((c) => c + 1)}
      className={`group relative w-full sm:w-[calc(50%-0.75rem)] lg:w-[calc(33.333%-1rem)] rounded-2xl p-[1px] cursor-pointer select-none ${
        member.accent === 'red'
          ? 'bg-gradient-to-b from-red-500/55 via-white/10 to-blue-500/20'
          : 'bg-gradient-to-b from-blue-500/55 via-white/10 to-red-500/20'
      }`}
    >
      {/* Ambient Hover Glow */}
      <div
        className={`pointer-events-none absolute -inset-0.5 rounded-2xl opacity-0 blur-xl transition-opacity duration-300 group-hover:opacity-100 ${
          member.accent === 'red' ? 'bg-red-600/25' : 'bg-blue-600/25'
        }`}
        aria-hidden="true"
      />

      <div className="glass-surface relative flex h-full flex-col items-center overflow-hidden rounded-[15px] px-6 py-8 text-center sm:px-7 sm:py-9">
        {/* Diagonal Light Shimmer Sweep on Hover */}
        <div
          className="pointer-events-none absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-white/10 to-transparent skew-x-[-20deg] transition-transform duration-700 ease-out group-hover:translate-x-[180%]"
          aria-hidden="true"
        />

        {/* Expanding Ripple Ring on Tap */}
        {pulseCount > 0 && !prefersReducedMotion && (
          <motion.span
            key={pulseCount}
            initial={{scale: 0.75, opacity: 0.65}}
            animate={{scale: 2.2, opacity: 0}}
            transition={{duration: 0.55, ease: 'easeOut'}}
            className={`pointer-events-none absolute top-14 h-24 w-24 rounded-full border-2 ${
              member.accent === 'red' ? 'border-red-400/70' : 'border-blue-400/70'
            }`}
            aria-hidden="true"
          />
        )}
        {/* Floating Animated Executive Profile Avatar */}
        <motion.div
          animate={
            prefersReducedMotion
              ? undefined
              : {
                  y: [0, -4, 0],
                }
          }
          transition={{
            duration: 3.4 + (index % 3) * 0.4,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
          className={`relative h-28 w-28 overflow-hidden rounded-2xl p-[2px] shadow-lg transition-transform duration-300 group-hover:scale-105 ${
            member.accent === 'red'
              ? 'bg-gradient-to-br from-red-500 to-rose-700 shadow-red-950/50'
              : 'bg-gradient-to-br from-blue-500 to-indigo-700 shadow-blue-950/50'
          }`}
        >
          <div
            className={`flex h-full w-full items-center justify-center overflow-hidden rounded-[14px] ${
              member.image && !imgError ? 'bg-[#090d18]' : 'bg-white'
            }`}
          >
            {member.image && !imgError ? (
              <img
                src={member.image}
                alt={member.name}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <UniformMemberAvatar />
            )}
          </div>
        </motion.div>

        {/* Name & Role */}
        <h3 className="mt-6 font-display text-xl font-bold tracking-tight text-white transition-transform duration-200 group-hover:scale-[1.02]">
          {member.name}
        </h3>
        <p
          className={`mt-1 text-sm font-medium ${
            member.accent === 'red' ? 'text-red-300' : 'text-blue-300'
          }`}
        >
          {member.role}
        </p>

        {/* Animated Gradient Divider */}
        <div
          className={`my-5 h-px w-full origin-center scale-x-75 transition-transform duration-300 group-hover:scale-x-100 ${
            member.accent === 'red'
              ? 'bg-gradient-to-r from-transparent via-red-400/60 to-transparent'
              : 'bg-gradient-to-r from-transparent via-blue-400/60 to-transparent'
          }`}
          aria-hidden="true"
        />

        {/* Centered Bio */}
        <p className="whitespace-pre-line text-sm leading-relaxed text-slate-300">
          {member.bio}
        </p>
      </div>
    </motion.article>
  );
}

const HEADER_LINE_1 = 'OUR TEAM';
const HEADER_LINE_2 = 'Admin & Team Member';

type HeaderPhase = 'type1' | 'type2' | 'pause' | 'erase2' | 'erase1' | 'rest';

function TeamSectionHeader() {
  const prefersReducedMotion = useReducedMotion();

  const [phase, setPhase] = useState<HeaderPhase>('type1');
  const [line1Count, setLine1Count] = useState(() =>
    prefersReducedMotion ? HEADER_LINE_1.length : 1
  );
  const [line2Count, setLine2Count] = useState(() =>
    prefersReducedMotion ? HEADER_LINE_2.length : 0
  );

  useEffect(() => {
    if (prefersReducedMotion) {
      setLine1Count(HEADER_LINE_1.length);
      setLine2Count(HEADER_LINE_2.length);
      return;
    }

    if (phase === 'type1') {
      if (line1Count < HEADER_LINE_1.length) {
        const t = window.setTimeout(() => setLine1Count((c) => c + 1), 55);
        return () => window.clearTimeout(t);
      }
      const t = window.setTimeout(() => setPhase('type2'), 160);
      return () => window.clearTimeout(t);
    }

    if (phase === 'type2') {
      if (line2Count < HEADER_LINE_2.length) {
        const t = window.setTimeout(() => setLine2Count((c) => c + 1), 50);
        return () => window.clearTimeout(t);
      }
      const t = window.setTimeout(() => setPhase('pause'), 1600);
      return () => window.clearTimeout(t);
    }

    if (phase === 'pause') {
      setPhase('erase2');
      return;
    }

    if (phase === 'erase2') {
      if (line2Count > 0) {
        const t = window.setTimeout(() => setLine2Count((c) => c - 1), 24);
        return () => window.clearTimeout(t);
      }
      const t = window.setTimeout(() => setPhase('erase1'), 80);
      return () => window.clearTimeout(t);
    }

    if (phase === 'erase1') {
      if (line1Count > 0) {
        const t = window.setTimeout(() => setLine1Count((c) => c - 1), 28);
        return () => window.clearTimeout(t);
      }
      const t = window.setTimeout(() => setPhase('rest'), 180);
      return () => window.clearTimeout(t);
    }

    const t = window.setTimeout(() => setPhase('type1'), 120);
    return () => window.clearTimeout(t);
  }, [phase, line1Count, line2Count, prefersReducedMotion]);

  const showLine1Cursor =
    !prefersReducedMotion && (phase === 'type1' || phase === 'erase1' || phase === 'rest');
  const showLine2Cursor =
    !prefersReducedMotion && (phase === 'type2' || phase === 'pause' || phase === 'erase2');

  return (
    <div className="mx-auto max-w-2xl text-center">
      <p
        aria-label={HEADER_LINE_1}
        className="min-h-[1.25rem] text-xs font-semibold tracking-[0.2em] text-red-400 uppercase"
      >
        <span>{HEADER_LINE_1.slice(0, line1Count)}</span>
        {showLine1Cursor && (
          <span
            aria-hidden="true"
            className="ml-1 inline-block h-[0.95em] w-[2px] align-middle bg-red-400 animate-pulse rounded-full"
          />
        )}
      </p>

      <h2
        aria-label={HEADER_LINE_2}
        className="mt-2 min-h-[2.4rem] sm:min-h-[2.75rem] font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl"
      >
        <span>{HEADER_LINE_2.slice(0, line2Count)}</span>
        {showLine2Cursor && (
          <span
            aria-hidden="true"
            className="ml-1.5 inline-block h-[0.85em] w-[3px] align-middle bg-blue-400 animate-pulse rounded-full"
          />
        )}
      </h2>

      <div className="mx-auto mt-6 h-px w-full max-w-md bg-white/10" aria-hidden="true" />
    </div>
  );
}

export function TeamMembersSection() {
  return (
    <section id="team" className="relative border-t border-white/10 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <TeamSectionHeader />

        {/* Centered Flex Grid with 3D perspective */}
        <div className="mt-10 flex flex-wrap justify-center gap-6 perspective-1200">
          {TEAM_MEMBERS.map((member, index) => (
            <MemberCard key={member.id} member={member} index={index} />
          ))}
        </div>
      </div>
    </section>
  );
}
