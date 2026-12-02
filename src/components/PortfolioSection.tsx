import {ArrowUpRight, CheckCircle2, Play, Youtube} from 'lucide-react';
import {motion} from 'motion/react';
import {useState} from 'react';

const YOUTUBE_CHANNEL_URL = 'https://youtube.com/@gyanibabatg1?si=bR4jfdUF-A01UX5Y';

interface PortfolioWorkItem {
  id: string;
  indexLabel: string;
  title: string;
  category?: string;
  summary: string;
  highlights: string[];
  accent: 'red' | 'blue';
}

const PORTFOLIO_ITEMS: PortfolioWorkItem[] = [
  {
    id: 'takedown-cases',
    indexLabel: '01. Takedown Operations',
    title: 'Telegram & Instagram Removal',
    category: 'Accounts · Channels · Groups',
    summary:
      'Structured removal escalations for impersonation profiles, scam Telegram channels, and abusive groups.',
    highlights: [
      'Telegram Account, Channel & Group Removal',
      'Instagram Impersonation & Fake Account Takedown',
    ],
    accent: 'red',
  },
  {
    id: 'recovery-cases',
    indexLabel: '02. Recovery Operations',
    title: 'Account & Asset Restoration',
    category: 'Unfreeze · Recovery · Review',
    summary:
      'Dedicated recovery handling for frozen Telegram accounts, disabled channels, and restricted Instagram handles.',
    highlights: [
      'Telegram Account Unfreeze & Channel Recovery',
      'Instagram Account & Group Restoration Support',
    ],
    accent: 'blue',
  },
  {
    id: 'youtube-showcase',
    indexLabel: '03. Official Channel',
    title: 'Gyani Baba YouTube Updates',
    summary:
      'Watch service walkthroughs, official announcements, and verified case insights directly on our YouTube channel.',
    highlights: [
      'Official Team Tornado Video Updates',
      'Direct Community Guides & Channel Access',
    ],
    accent: 'red',
  },
];

export function PortfolioSection() {
  const [avatarError, setAvatarError] = useState(false);

  return (
    <section id="portfolio" className="relative border-t border-white/10 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{opacity: 0, y: 16}}
          whileInView={{opacity: 1, y: 0}}
          viewport={{once: true, amount: 0.2}}
          transition={{duration: 0.45, ease: [0.16, 1, 0.3, 1]}}
          className="max-w-2xl"
        >
          <p className="text-xs font-semibold tracking-wider text-red-400">
            Portfolio
          </p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-white text-balance sm:text-4xl">
            Our Work &amp; Official YouTube Channel
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">
            Explore Team Tornado&apos;s specialized Telegram and Instagram case work and
            visit our official YouTube channel for guides and updates.
          </p>
        </motion.div>

        {/* Featured YouTube Channel Banner Card */}
        <motion.div
          initial={{opacity: 0, y: 20}}
          whileInView={{opacity: 1, y: 0}}
          viewport={{once: true, amount: 0.15}}
          transition={{duration: 0.45, ease: [0.16, 1, 0.3, 1]}}
          className="mt-10 rounded-2xl p-[1px] bg-gradient-to-r from-red-500/60 via-white/15 to-blue-500/60 shadow-2xl shadow-black/60"
        >
          <div className="glass-surface flex flex-col justify-between gap-6 rounded-[15px] p-6 sm:p-8 lg:flex-row lg:items-center">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
              <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl p-[2px] bg-gradient-to-br from-red-500 to-blue-600 shadow-lg shadow-red-950/40">
                <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-[14px] bg-[#090d18]">
                  {!avatarError ? (
                    <img
                      src="/assets/aistudio/8d84db4b-7137-4cb3-b16b-60f36f81afbd_378312b8.png"
                      alt="Gyani Baba YouTube Channel"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarError(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Youtube className="h-9 w-9 text-red-400" />
                  )}
                </div>
              </div>

              <div className="min-w-0">
                <p className="text-xs font-semibold text-red-400">
                  YouTube Channel
                </p>
                <h3 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-white">
                  Gyani Baba — Official Channel
                </h3>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-300">
                  Subscribe to our official YouTube channel for Telegram &amp; Instagram
                  removal showcases, recovery case insights, and verified Team Tornado
                  announcements.
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <a
                href={YOUTUBE_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-red-950/50 transition-all duration-200 hover:brightness-110 hover:-translate-y-0.5 active:translate-y-0 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Open YouTube Channel</span>
                <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </motion.div>

        {/* Portfolio Case Work Grid */}
        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3 items-stretch">
          {PORTFOLIO_ITEMS.map((item, idx) => (
            <motion.article
              key={item.id}
              initial={{opacity: 0, y: 18}}
              whileInView={{opacity: 1, y: 0}}
              viewport={{once: true, amount: 0.15}}
              transition={{duration: 0.4, delay: idx * 0.06, ease: [0.16, 1, 0.3, 1]}}
              className={`flex flex-col rounded-2xl p-[1px] ${
                item.accent === 'red'
                  ? 'bg-gradient-to-b from-red-500/45 via-white/10 to-white/5'
                  : 'bg-gradient-to-b from-blue-500/45 via-white/10 to-white/5'
              }`}
            >
              <div className="glass-surface flex flex-1 flex-col justify-between rounded-[15px] p-6">
                <div>
                  <p
                    className={`font-mono-tabular text-xs font-semibold ${
                      item.accent === 'red' ? 'text-red-400' : 'text-blue-400'
                    }`}
                  >
                    {item.indexLabel}
                  </p>
                  <h3 className="mt-2.5 font-display text-xl font-bold tracking-tight text-white">
                    {item.title}
                  </h3>
                  {item.category && (
                    <p className="mt-1 text-xs text-slate-400">{item.category}</p>
                  )}
                  <p className="mt-3 text-sm leading-relaxed text-slate-300">
                    {item.summary}
                  </p>

                  <ul className="mt-5 space-y-2 text-xs text-slate-300 sm:text-sm">
                    {item.highlights.map((point) => (
                      <li key={point} className="flex items-start gap-2">
                        <CheckCircle2
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            item.accent === 'red' ? 'text-red-400' : 'text-blue-400'
                          }`}
                        />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {item.id === 'youtube-showcase' && (
                  <div className="mt-6 border-t border-white/10 pt-4">
                    <a
                      href={YOUTUBE_CHANNEL_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-300 transition-colors hover:text-white whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 rounded"
                    >
                      <span>YouTube</span>
                      <ArrowUpRight className="h-4 w-4" />
                    </a>
                  </div>
                )}
              </div>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}
