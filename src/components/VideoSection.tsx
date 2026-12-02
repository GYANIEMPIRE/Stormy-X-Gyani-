import {motion} from 'motion/react';

export function VideoSection() {
  return (
    <section id="video" className="relative border-t border-white/10 py-16 sm:py-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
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
