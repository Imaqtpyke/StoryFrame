import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Minimize2,
  ShieldCheck,
} from 'lucide-react';
import { ActivePage } from '../types';

const StoryboardScene3D = lazy(() => import('./landing/StoryboardScene3D'));

interface LandingPageProps {
  onOpenStudio: () => void;
  onNavigate: (page: ActivePage) => void;
}

type PreviewMode = 'image' | 'video';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const COMPATIBLE_TOOLS = [
  'Google Flow',
  'Midjourney',
  'Flux',
  'Kling',
  'Runway',
  'CapCut',
  'ElevenLabs',
];

const PIPELINE_STEPS = [
  {
    number: '01',
    title: 'Paste Script',
    detail: 'Drop a story idea or full narration. Let pacing split automatically or mark manual beats.',
  },
  {
    number: '02',
    title: 'Lock Story Bible',
    detail: 'Cast traits, outfits, interior/exterior lighting, and props lock once before prompts write.',
  },
  {
    number: '03',
    title: 'Export Beats',
    detail: 'Copy single beats, rewrite any frame inline, or download the full Markdown storyboard.',
  },
];

const CONTRAST_ROWS = [
  {
    problem: 'Character & outfit drift',
    solution: 'One Story Bible keeps cast traits, props, and lighting locked across every beat.',
  },
  {
    problem: 'Awkward mid-sentence cuts',
    solution: 'Phrase-safe splitting keeps every narration line intact inside 3s-15s clips.',
  },
  {
    problem: 'Messy prompt formatting',
    solution: 'Synced framing headers, clean --ar flags, and optional locked subtitle overlays.',
  },
];

const FAQ_ITEMS = [
  {
    question: 'Is StoryFrame free to use?',
    answer: 'Yes. StoryFrame has no subscription or paywall. You supply your own Google Gemini API key and control usage directly.',
  },
  {
    question: 'Does it render images or videos?',
    answer: 'No. StoryFrame writes production-ready prompts, narration beats, and continuity sheets for tools like Google Flow, Midjourney, Flux, and Kling.',
  },
  {
    question: 'Where are my scripts and API key stored?',
    answer: 'Locally in your browser. Requests go straight to Google Gemini over HTTPS with no StoryFrame database storing your scripts or keys.',
  },
  {
    question: 'Can I use exported storyboards commercially?',
    answer: 'Yes. You keep full ownership of your scripts, prompts, and Markdown exports for personal or client work.',
  },
];

interface FrameBlueprint {
  tag: string;
  title: string;
  badge: string;
  accent: 'emerald' | 'amber' | 'ivory';
  leftLabel: string;
  leftText: string;
  leftIsCode: boolean;
  leftFlag?: string;
  rightLabel: string;
  rightText: string;
  rightFlag: string;
}

const FRAME_COUNT = 5;

const IMAGE_BLUEPRINTS: FrameBlueprint[] = [
  {
    tag: 'S1 · B1',
    title: 'Wide Establishing',
    badge: 'Story Bible Synced',
    accent: 'emerald',
    leftLabel: 'Locked Continuity',
    leftText: 'Cast: Clockmaker · Timber Workshop (Interior) · North window overcast',
    leftIsCode: false,
    rightLabel: 'Image Prompt Format',
    rightText: '[Wide Establishing + Eye-Level] + [Clockmaker at workbench] + [Overcast north light] + [Art Style]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'S1 · B2',
    title: 'Medium Shot',
    badge: 'Cast & Outfit Sync',
    accent: 'ivory',
    leftLabel: 'Locked Continuity',
    leftText: 'Linen apron, rolled sleeves, brass spectacles, and warm oak tones remain locked',
    leftIsCode: false,
    rightLabel: 'Image Prompt Format',
    rightText: '[Medium Shot + Eye-Level] + [Hands inspecting brass gear] + [Overcast north light] + [Art Style]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'S1 · B3',
    title: 'Close-Up',
    badge: 'Prop State Locked',
    accent: 'ivory',
    leftLabel: 'Locked Continuity',
    leftText: 'Pocket watch stays cracked open on left bench corner across consecutive beats',
    leftIsCode: false,
    rightLabel: 'Image Prompt Format',
    rightText: '[Close-Up + Slight High Angle] + [Cracked watch and calipers] + [Soft side key] + [Art Style]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'S2 · B1',
    title: 'Extreme Close-Up',
    badge: 'Light Direction Locked',
    accent: 'ivory',
    leftLabel: 'Locked Continuity',
    leftText: 'Key light holds from screen-left with faint dust motes in a cool north shaft',
    leftIsCode: false,
    rightLabel: 'Image Prompt Format',
    rightText: '[Extreme Close-Up] + [Mainspring held in tweezers] + [Key left, deep shadow] + [Art Style]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'S2 · B2',
    title: 'Wide Shot',
    badge: 'Markdown Ready',
    accent: 'ivory',
    leftLabel: 'Locked Continuity',
    leftText: 'Complete Scene 1-2 sheet exports as clean numbered Markdown with headers',
    leftIsCode: false,
    rightLabel: 'Image Prompt Format',
    rightText: '[Wide Shot + Pull Back] + [Clockmaker beneath wall clocks] + [Quiet dusk window] + [Art Style]',
    rightFlag: '--ar 9:16',
  },
];

const VIDEO_BLUEPRINTS: FrameBlueprint[] = [
  {
    tag: 'CLIP 01',
    title: 'Start Frame',
    badge: 'Frozen Keyframe',
    accent: 'amber',
    leftLabel: 'Start Frame (0:00-0:03)',
    leftText: '[Subject-First Pose] + [Setting & Overcast Light] + [Art Style]',
    leftIsCode: true,
    leftFlag: '--ar 9:16',
    rightLabel: 'Motion Prompt (Continuous Clip)',
    rightText: '(~3s clip) [Still opening frame, subtle dust drift] + [Quiet workshop room tone]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'CLIP 02',
    title: 'Motion · Push-In',
    badge: 'Ambient + Voiceover',
    accent: 'emerald',
    leftLabel: 'Start Frame (0:03-0:06)',
    leftText: '[Medium frame, Clockmaker leaning over brass gear] + [North window key]',
    leftIsCode: true,
    leftFlag: '--ar 9:16',
    rightLabel: 'Motion Prompt (Continuous Clip)',
    rightText: '(~3s clip) [Slow push-in toward brass gear] + [Soft clock ticks + Voiceover line]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'CLIP 03',
    title: 'Start Frame',
    badge: 'Angle Varied',
    accent: 'ivory',
    leftLabel: 'Start Frame (0:06-0:09)',
    leftText: '[High-angle close-up, cracked pocket watch resting on oak]',
    leftIsCode: true,
    leftFlag: '--ar 9:16',
    rightLabel: 'Motion Prompt (Continuous Clip)',
    rightText: '(~3s clip) [Fingers lift watch casing slightly, steady frame] + [Metal clink SFX]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'CLIP 04',
    title: 'Motion · Static',
    badge: 'Locked Subtitle',
    accent: 'ivory',
    leftLabel: 'Start Frame (0:09-0:12)',
    leftText: '[Static macro frame, tweezers steady over mainspring]',
    leftIsCode: true,
    leftFlag: '--ar 9:16',
    rightLabel: 'Motion Prompt (Continuous Clip)',
    rightText: '(~3s clip) [Locked camera, crisp tick motion] + [Lower-third subtitle kept clear]',
    rightFlag: '--ar 9:16',
  },
  {
    tag: 'CLIP 05',
    title: 'Motion · Pull Back',
    badge: 'Clean Cut Out',
    accent: 'ivory',
    leftLabel: 'Start Frame (0:12-0:15)',
    leftText: '[Wide dusk workshop, Clockmaker pauses beside window]',
    leftIsCode: true,
    leftFlag: '--ar 9:16',
    rightLabel: 'Motion Prompt (Continuous Clip)',
    rightText: '(~3s clip) [Gentle pull back to full wall of clocks] + [Soft chime fade]',
    rightFlag: '--ar 9:16',
  },
];

export default function LandingPage({ onOpenStudio, onNavigate }: LandingPageProps) {
  const [previewMode, setPreviewMode] = useState<PreviewMode>('image');
  const [activeFrameIndex, setActiveFrameIndex] = useState<number>(0);
  const [isFanned, setIsFanned] = useState<boolean>(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const heroRef = useRef<HTMLElement | null>(null);
  const pipelineRef = useRef<HTMLElement | null>(null);
  const heroScrollValueRef = useRef<number>(0);

  const { scrollYProgress: pageProgress } = useScroll();
  const smoothPageProgress = useSpring(pageProgress, {
    stiffness: 220,
    damping: 32,
    restDelta: 0.001,
  });

  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const stageY = useTransform(heroScroll, [0, 1], [0, -24]);

  useEffect(() => {
    const unsubscribe = heroScroll.on('change', (latest) => {
      heroScrollValueRef.current = latest;
    });
    return () => unsubscribe();
  }, [heroScroll]);

  const { scrollYProgress: pipelineScroll } = useScroll({
    target: pipelineRef,
    offset: ['start 80%', 'end 55%'],
  });
  const railScale = useSpring(pipelineScroll, {
    stiffness: 180,
    damping: 28,
    restDelta: 0.001,
  });

  const handleOpenDoc = (page: ActivePage) => {
    onNavigate(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStepFrame = (delta: number) => {
    setActiveFrameIndex((prev) => (prev + delta + FRAME_COUNT) % FRAME_COUNT);
  };

  const activeBlueprints = previewMode === 'video' ? VIDEO_BLUEPRINTS : IMAGE_BLUEPRINTS;
  const activeBlueprint = activeBlueprints[activeFrameIndex] ?? activeBlueprints[0];
  const frameNumber = String(activeFrameIndex + 1).padStart(2, '0');
  const totalFrames = String(FRAME_COUNT).padStart(2, '0');
  const blueprintBadgeClass =
    activeBlueprint.accent === 'amber'
      ? 'text-amber-400'
      : activeBlueprint.accent === 'emerald'
        ? 'text-emerald-400'
        : 'text-[#D4D4D0]';

  return (
    <div className="w-full font-narrative text-[#F5F5F0]">
      {/* Subtle top scroll progress hairline */}
      <motion.div
        aria-hidden="true"
        style={{ scaleX: smoothPageProgress }}
        className="fixed top-0 left-0 right-0 h-[1.5px] bg-white/75 origin-left z-50 pointer-events-none"
      />

      {/* Hero Section */}
      <section
        ref={heroRef}
        className="pt-6 sm:pt-10 lg:pt-12 pb-12 sm:pb-16 lg:pb-20"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
          {/* Left: Direct Value Proposition + Live 3D Mode Switcher */}
          <div className="lg:col-span-5 flex flex-col justify-center space-y-6">
            <motion.h1
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
              style={{ textWrap: 'balance' }}
              className="font-display text-[clamp(2.25rem,4.2vw,3.65rem)] leading-[1.06] font-normal tracking-[-0.03em] text-white"
            >
              Continuity-locked storyboards from any script.
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.08, ease: EASE_OUT_EXPO }}
              className="text-base sm:text-lg text-[#C4C4BE] leading-relaxed max-w-lg"
            >
              Turn raw narration into structured Text-to-Image or Text-to-Video prompts with locked cast, lighting, props, and phrase-safe beats.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.16, ease: EASE_OUT_EXPO }}
              className="flex flex-wrap items-center gap-5 pt-1"
            >
              <button
                type="button"
                id="landing-hero-open-studio"
                onClick={onOpenStudio}
                className="group inline-flex items-center justify-center gap-2.5 min-h-[44px] px-6 py-2.5 bg-white text-black hover:bg-[#EAEAE5] font-display text-sm font-medium rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open Studio</span>
                <ArrowRight
                  size={15}
                  className="transition-transform duration-200 ease-out group-hover:translate-x-0.5"
                />
              </button>

              <button
                type="button"
                id="landing-hero-guide-link"
                onClick={() => handleOpenDoc('guide')}
                className="sf-nav-link inline-flex items-center min-h-[40px] py-1.5 text-sm font-display text-[#C4C4BE] hover:text-white transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Help &amp; Guide
              </button>
            </motion.div>

            {/* Interactive Mode Control linked to the 3D Stage & Blueprint */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.22, ease: EASE_OUT_EXPO }}
              className="pt-3 flex flex-col gap-2.5"
            >
              <span className="text-xs font-display text-[#8C8C86]">
                Preview mode (morphs 3D frame stack)
              </span>
              <div
                role="tablist"
                aria-label="Preview storyboard mode"
                className="inline-flex self-start items-center p-1 bg-[#141412] border border-white/10 rounded-[3px]"
              >
                {(
                  [
                    { id: 'image', label: 'Text to Image' },
                    { id: 'video', label: 'Text to Video' },
                  ] as const
                ).map((tab) => {
                  const active = previewMode === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPreviewMode(tab.id)}
                      className={`relative px-3.5 py-1.5 text-xs font-display rounded-[2px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0 cursor-pointer ${
                        active ? 'text-black' : 'text-[#9C9C96] hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="preview-mode-active"
                          transition={{ duration: 0.22, ease: EASE_OUT_EXPO }}
                          className="absolute inset-0 bg-white rounded-[2px]"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>

            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.45, delay: 0.28, ease: EASE_OUT_EXPO }}
              className="text-xs sm:text-sm text-[#8C8C86] font-display tracking-[0.01em]"
            >
              Bring your own Gemini key
              <span className="mx-2 text-white/20" aria-hidden="true">·</span>
              Local browser storage
              <span className="mx-2 text-white/20" aria-hidden="true">·</span>
              No account required
            </motion.p>
          </div>

          {/* Right: Live Three.js 3D Storyboard Frame Stack (lazy-loaded on / only) */}
          <motion.div
            style={{ y: stageY }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.7, delay: 0.1, ease: EASE_OUT_EXPO }}
            className="lg:col-span-7 flex flex-col"
          >
            <div className="relative w-full h-[360px] sm:h-[430px] lg:h-[500px] touch-pan-y">
              <Suspense
                fallback={
                  <div className="w-full h-full flex items-center justify-center">
                    <div className="w-56 h-72 bg-[#121211] border border-white/10 rounded-[3px]" />
                  </div>
                }
              >
                <StoryboardScene3D
                  mode={previewMode}
                  activeIndex={activeFrameIndex}
                  onActiveIndexChange={setActiveFrameIndex}
                  fanned={isFanned}
                  scrollProgressRef={heroScrollValueRef}
                />
              </Suspense>
            </div>
            <div className="mt-2 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs font-display text-[#8C8C86]">
              <div className="flex items-center gap-2.5">
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    id="landing-deck-prev"
                    aria-label="Previous frame"
                    onClick={() => handleStepFrame(-1)}
                    className="inline-flex items-center justify-center w-8 h-8 bg-[#121211] hover:bg-[#1B1B19] border border-white/15 hover:border-white/30 rounded-[3px] text-[#C4C4BE] hover:text-white transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span
                    aria-live="polite"
                    className="min-w-[54px] text-center font-mono text-xs tabular-nums text-[#D4D4D0]"
                  >
                    {frameNumber} / {totalFrames}
                  </span>
                  <button
                    type="button"
                    id="landing-deck-next"
                    aria-label="Next frame"
                    onClick={() => handleStepFrame(1)}
                    className="inline-flex items-center justify-center w-8 h-8 bg-[#121211] hover:bg-[#1B1B19] border border-white/15 hover:border-white/30 rounded-[3px] text-[#C4C4BE] hover:text-white transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
                <span className="hidden sm:inline text-[#8C8C86]">
                  Swipe, drag, or click any card
                </span>
              </div>

              <button
                type="button"
                id="landing-deck-fan-toggle"
                aria-pressed={isFanned}
                onClick={() => setIsFanned((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 border rounded-[3px] text-xs font-display transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0 cursor-pointer ${
                  isFanned
                    ? 'bg-white text-black border-white hover:bg-[#EAEAE5]'
                    : 'bg-[#121211] text-[#D4D4D0] border-white/15 hover:bg-[#1B1B19] hover:border-white/30 hover:text-white'
                }`}
              >
                {isFanned ? <Minimize2 size={13} /> : <Layers size={13} />}
                <span>{isFanned ? 'Stack' : 'Fan Out'}</span>
              </button>
            </div>
          </motion.div>
        </div>

        {/* Synced Output Structure Blueprint Strip */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.2, ease: EASE_OUT_EXPO }}
          className="sf-bracket-card mt-10 sm:mt-12 bg-[#121211] border border-white/15 rounded-[3px] p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-white/10">
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-display">
              <span className="text-white">Output Structure</span>
              <span className="text-white/20" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#C4C4BE]">{activeBlueprint.tag}</span>
              <span className="text-white/20" aria-hidden="true">·</span>
              <span className="text-[#9C9C96]">{activeBlueprint.title}</span>
            </div>
            <span className={`text-xs font-display ${blueprintBadgeClass}`}>
              {activeBlueprint.badge}
            </span>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={`${previewMode}-${activeFrameIndex}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
              className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start"
            >
              <div className="md:col-span-5 space-y-1">
                <p className="text-xs font-display text-[#9C9C96]">{activeBlueprint.leftLabel}</p>
                {activeBlueprint.leftIsCode ? (
                  <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] px-3.5 py-2.5 text-xs font-mono text-[#C4C4BE] leading-relaxed">
                    {activeBlueprint.leftText}
                    {activeBlueprint.leftFlag && (
                      <>
                        {' '}
                        <span className="text-white">{activeBlueprint.leftFlag}</span>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="text-xs font-mono text-[#D4D4D0] leading-relaxed">
                    {activeBlueprint.leftText}
                  </p>
                )}
              </div>
              <div className="md:col-span-7 space-y-1">
                <p className="text-xs font-display text-[#9C9C96]">{activeBlueprint.rightLabel}</p>
                <div className="bg-[#0C0C0B] border border-white/10 rounded-[3px] px-3.5 py-2.5 text-xs font-mono text-[#C4C4BE] leading-relaxed">
                  {activeBlueprint.rightText}{' '}
                  <span className="text-white">{activeBlueprint.rightFlag}</span>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </motion.div>

        {/* Quiet Compatible Tools Line */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.45, ease: EASE_OUT_EXPO }}
          className="mt-12 sm:mt-16 pt-6 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm font-display"
        >
          <span className="text-[#8C8C86] shrink-0">Built for prompts used in</span>
          <p className="text-[#C4C4BE] flex flex-wrap items-center gap-x-2.5 gap-y-1">
            {COMPATIBLE_TOOLS.map((tool, index) => (
              <span key={tool} className="inline-flex items-center gap-2.5 whitespace-nowrap">
                {index > 0 && (
                  <span className="text-white/20" aria-hidden="true">·</span>
                )}
                <span>{tool}</span>
              </span>
            ))}
          </p>
        </motion.div>
      </section>

      {/* How It Works: Scroll-Linked Pipeline Rail */}
      <section
        id="how-it-works"
        ref={pipelineRef}
        className="sf-section-anchor py-14 sm:py-20 border-t border-white/10"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-10">
          <div className="space-y-2">
            <p className="text-xs font-display text-[#9C9C96]">How It Works</p>
            <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
              Three steps from script to export.
            </h2>
          </div>
          <p className="text-sm text-[#9C9C96] max-w-xs">
            No prompt engineering templates to juggle between scenes.
          </p>
        </div>

        {/* Scroll-linked 1px progress rail (desktop) */}
        <div className="hidden md:block relative h-px w-full bg-white/10 mb-8">
          <motion.div
            aria-hidden="true"
            style={{ scaleX: railScale }}
            className="absolute inset-0 bg-white origin-left"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 md:gap-10">
          {PIPELINE_STEPS.map((step, idx) => (
            <motion.div
              key={step.number}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.5, delay: idx * 0.08, ease: EASE_OUT_EXPO }}
              className="space-y-3"
            >
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-xs tabular-nums text-[#8C8C86]">
                  {step.number}.
                </span>
                <h3 className="font-display text-lg font-medium text-white">
                  {step.title}
                </h3>
              </div>
              <p className="text-sm sm:text-base text-[#C4C4BE] leading-relaxed">
                {step.detail}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* Why StoryFrame: Compact Problem -> Fix Split */}
      <section className="py-12 sm:py-16 border-t border-white/10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.35 }}
            transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
            className="lg:col-span-4 space-y-2"
          >
            <p className="text-xs font-display text-[#9C9C96]">Why StoryFrame</p>
            <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
              Fixes where raw prompting breaks.
            </h2>
          </motion.div>

          <div className="lg:col-span-8 divide-y divide-white/10 border-t border-b border-white/10">
            {CONTRAST_ROWS.map((row, idx) => (
              <motion.div
                key={row.problem}
                initial={{ opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ duration: 0.45, delay: idx * 0.06, ease: EASE_OUT_EXPO }}
                className="py-5 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-6 items-baseline"
              >
                <span className="sm:col-span-5 font-display text-sm text-[#8C8C86]">
                  {row.problem}
                </span>
                <p className="sm:col-span-7 text-sm sm:text-base text-[#F5F5F0] leading-relaxed">
                  {row.solution}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Modes & Controls Bento Grid */}
      <section
        id="modes"
        className="sf-section-anchor py-14 sm:py-20 border-t border-white/10"
      >
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
          className="space-y-2 mb-10"
        >
          <p className="text-xs font-display text-[#9C9C96]">Modes &amp; Controls</p>
          <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
            Built for image frames and video clips.
          </h2>
        </motion.div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          {/* Card 1: Text to Image (Wide) */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
            className="sf-bracket-card lg:col-span-7 bg-[#121211] hover:bg-[#171715] border border-white/15 hover:border-white/25 rounded-[3px] p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-display text-[#9C9C96]">
                  <ImageIcon size={14} className="text-white" />
                  <span>Still Storyboards</span>
                </span>
                <span className="text-xs font-mono text-[#8C8C86]">9:16 &middot; 16:9</span>
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-normal text-white">
                Text to Image
              </h3>
              <p className="text-sm sm:text-base text-[#C4C4BE] leading-relaxed max-w-lg">
                Clean, self-contained still prompts synced to narration phrases with locked cast traits, lighting direction, year-stamp rules, and optional embedded subtitles.
              </p>
            </div>
            <p className="text-xs font-display text-[#8C8C86] pt-4 border-t border-white/10">
              Automatic or manual beat markers &middot; Inline beat rewrite
            </p>
          </motion.div>

          {/* Card 2: Text to Video (Narrow) */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: 0.06, ease: EASE_OUT_EXPO }}
            className="sf-bracket-card lg:col-span-5 bg-[#121211] hover:bg-[#171715] border border-white/15 hover:border-white/25 rounded-[3px] p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-display text-[#9C9C96]">
                  <Film size={14} className="text-white" />
                  <span>Motion Clips</span>
                </span>
                <span className="text-xs font-mono text-[#8C8C86]">3s-15s</span>
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-normal text-white">
                Text to Video
              </h3>
              <p className="text-sm sm:text-base text-[#C4C4BE] leading-relaxed">
                Multi-beat scenes with paired Start Frame and Motion prompts, ambient SFX, optional voiceover lines, and locked subtitles.
              </p>
            </div>
            <p className="text-xs font-display text-[#8C8C86] pt-4 border-t border-white/10">
              Tuned for Google Flow &amp; I2V clips
            </p>
          </motion.div>

          {/* Card 3: Built-In Continuity (Narrow) */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: 0.08, ease: EASE_OUT_EXPO }}
            className="sf-bracket-card lg:col-span-5 bg-[#121211] hover:bg-[#171715] border border-white/15 hover:border-white/25 rounded-[3px] p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <span className="inline-flex items-center gap-2 text-xs font-display text-[#9C9C96]">
                <Layers size={14} className="text-white" />
                <span>Consistency</span>
              </span>
              <h3 className="font-display text-xl sm:text-2xl font-normal text-white">
                Built-In Continuity
              </h3>
              <p className="text-sm sm:text-base text-[#C4C4BE] leading-relaxed">
                Tracks cast changes, interior vs exterior lighting, prop states, and modern analogy vignettes across the whole script.
              </p>
            </div>
            <p className="text-xs font-display text-[#8C8C86] pt-4 border-t border-white/10">
              Includes Assistant Thumbnail &amp; Outro tools
            </p>
          </motion.div>

          {/* Card 4: Your Key, Your Browser (Wide) */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: 0.12, ease: EASE_OUT_EXPO }}
            className="sf-bracket-card lg:col-span-7 bg-[#121211] hover:bg-[#171715] border border-white/15 hover:border-white/25 rounded-[3px] p-6 sm:p-7 flex flex-col justify-between gap-6"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-display text-[#9C9C96]">
                  <KeyRound size={14} className="text-amber-400" />
                  <span>BYOK Architecture</span>
                </span>
                <span className="text-xs font-display text-amber-300/90">Direct HTTPS</span>
              </div>
              <h3 className="font-display text-xl sm:text-2xl font-normal text-white">
                Your Key, Your Browser
              </h3>
              <p className="text-sm sm:text-base text-[#C4C4BE] leading-relaxed max-w-lg">
                StoryFrame talks directly to Google Gemini from your browser. History, presets, and checkpoints live locally in IndexedDB with no StoryFrame database.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleOpenDoc('byok-security')}
              className="group self-start inline-flex items-center gap-1.5 text-xs sm:text-sm font-display text-[#E6E6E1] hover:text-white pt-4 border-t border-white/10 w-full transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px]"
            >
              <span>Read BYOK Security</span>
              <ArrowUpRight
                size={14}
                className="text-[#9C9C96] group-hover:text-white transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              />
            </button>
          </motion.div>
        </div>
      </section>

      {/* Docs & Trust Strip (Surfaces updated Help, Security, Privacy, Terms directly) */}
      <section className="py-12 sm:py-16 border-t border-white/10">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.35 }}
          transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
          className="space-y-2 mb-8"
        >
          <p className="text-xs font-display text-[#9C9C96]">Documentation &amp; Policies</p>
          <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
            Clear rules, open guide.
          </h2>
        </motion.div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {(
            [
              {
                page: 'guide' as ActivePage,
                title: 'Help & Guide',
                summary: 'Workflow, modes, and compatible tools.',
                icon: <BookOpen size={15} className="text-[#C4C4BE]" />,
              },
              {
                page: 'byok-security' as ActivePage,
                title: 'BYOK Security',
                summary: 'Key storage and recommended restrictions.',
                icon: <KeyRound size={15} className="text-amber-400" />,
              },
              {
                page: 'privacy' as ActivePage,
                title: 'Privacy Policy',
                summary: 'Zero server database, local storage only.',
                icon: <ShieldCheck size={15} className="text-[#C4C4BE]" />,
              },
              {
                page: 'terms' as ActivePage,
                title: 'Terms & Conditions',
                summary: 'Full ownership and simple usage terms.',
                icon: <FileText size={15} className="text-[#C4C4BE]" />,
              },
            ]
          ).map((item, idx) => (
            <motion.button
              key={item.page}
              type="button"
              id={`landing-doc-${item.page}`}
              onClick={() => handleOpenDoc(item.page)}
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.35 }}
              transition={{ duration: 0.42, delay: idx * 0.05, ease: EASE_OUT_EXPO }}
              className="group text-left bg-[#121211] hover:bg-[#171715] border border-white/10 hover:border-white/25 rounded-[3px] p-5 flex flex-col justify-between gap-4 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white cursor-pointer"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  {item.icon}
                  <ArrowUpRight
                    size={14}
                    className="text-[#8C8C86] group-hover:text-white transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  />
                </div>
                <h3 className="font-display text-base font-medium text-white">
                  {item.title}
                </h3>
                <p className="text-xs sm:text-sm text-[#9C9C96] leading-relaxed">
                  {item.summary}
                </p>
              </div>
            </motion.button>
          ))}
        </div>
      </section>

      {/* Compact 4-Item FAQ Accordion */}
      <section className="py-12 sm:py-16 border-t border-white/10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          <div className="lg:col-span-4 space-y-2">
            <p className="text-xs font-display text-[#9C9C96]">Quick Answers</p>
            <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
              Common questions.
            </h2>
          </div>

          <div className="lg:col-span-8 divide-y divide-white/10 border-t border-b border-white/10">
            {FAQ_ITEMS.map((faq, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div key={faq.question}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    className="w-full py-4 sm:py-5 flex items-center justify-between gap-4 text-left font-display text-sm sm:text-base text-white hover:text-[#EAEAE5] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white rounded-[2px] cursor-pointer"
                  >
                    <span>{faq.question}</span>
                    <ChevronDown
                      size={16}
                      className={`shrink-0 text-[#9C9C96] transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-white' : ''
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.24, ease: EASE_OUT_EXPO }}
                        className="overflow-hidden"
                      >
                        <p className="pb-5 text-sm sm:text-base text-[#C4C4BE] leading-relaxed max-w-2xl">
                          {faq.answer}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Closing CTA Band */}
      <section className="pt-14 sm:pt-20 pb-8 sm:pb-12 border-t border-white/10">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.45 }}
          transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
          className="sf-bracket-card bg-[#121211] border border-white/15 rounded-[3px] px-6 sm:px-10 py-10 sm:py-12 flex flex-col sm:flex-row sm:items-center justify-between gap-6"
        >
          <div className="space-y-1.5">
            <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-[-0.02em] text-white">
              Ready to break down a script?
            </h2>
            <p className="text-sm sm:text-base text-[#9C9C96]">
              Open Studio, add your Gemini key, and generate your first beat sheet.
            </p>
          </div>

          <button
            type="button"
            id="landing-bottom-open-studio"
            onClick={onOpenStudio}
            className="group inline-flex items-center justify-center gap-2.5 min-h-[44px] px-6 py-2.5 bg-white text-black hover:bg-[#EAEAE5] font-display text-sm font-medium rounded-[3px] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Open Studio</span>
            <ArrowRight
              size={15}
              className="transition-transform duration-200 ease-out group-hover:translate-x-0.5"
            />
          </button>
        </motion.div>
      </section>
    </div>
  );
}
