import { useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Shield,
  FileText,
  BookOpen,
  Clapperboard,
  Image as ImageIcon,
  Volume2,
  ExternalLink,
  Zap,
  KeyRound,
  Lock,
  ShieldAlert,
  Film,
  ShieldCheck,
  Scale,
  HelpCircle,
} from 'lucide-react';
import { ActivePage } from '../types';
import { FREE_IMAGE_TOOLS, FREE_VIDEO_TOOLS, FREE_TTS_TOOLS } from '../data/toolsData';

interface LegalViewProps {
  page: 'terms' | 'privacy' | 'guide' | 'byok-security';
  onBack: () => void;
  onNavigate?: (page: ActivePage) => void;
  onOpenModelOptions?: () => void;
}

type GuideSubSection = 'workflow' | 'pipeline' | 'image-tools' | 'video-tools' | 'tts-tools' | 'faq';

export default function LegalView({
  page,
  onBack,
  onNavigate,
  onOpenModelOptions,
}: LegalViewProps) {
  const [guideSubSection, setGuideSubSection] = useState<GuideSubSection>('workflow');

  const isTerms = page === 'terms';
  const isPrivacy = page === 'privacy';
  const isGuide = page === 'guide';
  const isSecurity = page === 'byok-security';

  const currentDomain = typeof window !== 'undefined' ? window.location.origin : 'this domain';

  const handleSwitchTab = (newPage: ActivePage) => {
    if (onNavigate) {
      onNavigate(newPage);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const pageMeta = isSecurity
    ? {
        icon: <KeyRound size={15} className="text-amber-400" />,
        eyebrow: 'Security & API Keys',
        title: 'BYOK Security',
        subtitle: 'Your API keys stay in this browser and talk directly to your selected AI provider.',
      }
    : isGuide
      ? {
          icon: <BookOpen size={15} className="text-white" />,
          eyebrow: 'Documentation',
          title: 'Help & Production Guide',
          subtitle: 'Workflow basics, Image vs Video modes, and compatible external tools.',
        }
      : isTerms
        ? {
            icon: <Scale size={15} className="text-white" />,
            eyebrow: 'Legal',
            title: 'Terms & Conditions',
            subtitle: 'Ownership of your outputs and basic usage terms.',
          }
        : {
            icon: <ShieldCheck size={15} className="text-white" />,
            eyebrow: 'Privacy',
            title: 'Privacy Policy',
            subtitle: 'No server database. Scripts, keys, and history remain in your browser.',
          };

  const toolSectionHeader = (title: string, count: number) => (
    <div className="flex items-center justify-between pb-2 border-b border-white/10">
      <span className="font-display text-sm text-white font-medium">{title}</span>
      <span className="text-xs font-mono text-[#8C8C86]">{count} tools</span>
    </div>
  );

  const renderToolGrid = (tools: typeof FREE_IMAGE_TOOLS) => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      {tools.map((tool) => (
        <div
          key={tool.name}
          className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] flex flex-col justify-between space-y-3"
        >
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <span className="font-display font-medium text-white text-sm leading-snug">
                {tool.name}
              </span>
              <span className="stamp-chip text-[9px] text-emerald-400 border-emerald-500/30 shrink-0">
                {tool.pricingTag}
              </span>
            </div>
            <p className="text-xs text-[#9C9C96] leading-relaxed">{tool.description}</p>
          </div>
          <div className="pt-2 border-t border-white/10 flex justify-end">
            <a
              href={tool.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-xs font-display text-white hover:underline"
            >
              <span>Open</span>
              <ExternalLink size={11} className="ml-1" />
            </a>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="w-full space-y-6 font-narrative text-[#F5F5F0]"
    >
      {/* Top Bar */}
      <div className="flex items-center pb-4 border-b border-white/10">
        <button
          type="button"
          id="legal-back-button"
          onClick={onBack}
          className="inline-flex items-center text-xs sm:text-sm text-[#A0A09A] hover:text-white transition-colors py-1 font-display cursor-pointer"
        >
          <ArrowLeft size={14} className="mr-1.5 shrink-0" />
          <span>Back to Generator</span>
        </button>
      </div>

      {/* Desktop 2-Column Layout: Sticky Left Sidebar (4/12) + Reading Workspace (8/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
        {/* LEFT NAVIGATION COLUMN */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20">
          <div className="bg-[#121211] border border-white/15 rounded-[3px] p-3 lg:p-4 space-y-3">
            <span className="font-editorial-meta text-[10px] text-[#8E8E88] block">
              DOCUMENTATION &amp; POLICIES
            </span>
            <nav
              className="flex lg:flex-col gap-1.5 lg:gap-1 font-display text-xs sm:text-sm overflow-x-auto lg:overflow-visible scrollbar-hide pb-0.5 lg:pb-0"
              aria-label="Documentation sections"
            >
              <button
                type="button"
                id="tab-security-btn"
                onClick={() => handleSwitchTab('byok-security')}
                className={`shrink-0 lg:w-full flex items-center gap-2 lg:gap-2.5 px-3 py-2 lg:py-2.5 rounded-[3px] text-left transition-colors cursor-pointer whitespace-nowrap ${
                  isSecurity
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#C4C4BE] hover:text-white bg-[#171715] lg:bg-transparent hover:bg-white/[0.05]'
                }`}
              >
                <KeyRound size={14} className={isSecurity ? 'text-black' : 'text-amber-400'} />
                <span>BYOK Security</span>
              </button>

              <button
                type="button"
                id="tab-guide-btn"
                onClick={() => handleSwitchTab('guide')}
                className={`shrink-0 lg:w-full flex items-center gap-2 lg:gap-2.5 px-3 py-2 lg:py-2.5 rounded-[3px] text-left transition-colors cursor-pointer whitespace-nowrap ${
                  isGuide
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#C4C4BE] hover:text-white bg-[#171715] lg:bg-transparent hover:bg-white/[0.05]'
                }`}
              >
                <BookOpen size={14} />
                <span>Help &amp; Guide</span>
              </button>

              <button
                type="button"
                id="tab-terms-btn"
                onClick={() => handleSwitchTab('terms')}
                className={`shrink-0 lg:w-full flex items-center gap-2 lg:gap-2.5 px-3 py-2 lg:py-2.5 rounded-[3px] text-left transition-colors cursor-pointer whitespace-nowrap ${
                  isTerms
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#C4C4BE] hover:text-white bg-[#171715] lg:bg-transparent hover:bg-white/[0.05]'
                }`}
              >
                <FileText size={14} />
                <span>Terms &amp; Conditions</span>
              </button>

              <button
                type="button"
                id="tab-privacy-btn"
                onClick={() => handleSwitchTab('privacy')}
                className={`shrink-0 lg:w-full flex items-center gap-2 lg:gap-2.5 px-3 py-2 lg:py-2.5 rounded-[3px] text-left transition-colors cursor-pointer whitespace-nowrap ${
                  isPrivacy
                    ? 'bg-white text-black font-semibold'
                    : 'text-[#C4C4BE] hover:text-white bg-[#171715] lg:bg-transparent hover:bg-white/[0.05]'
                }`}
              >
                <Shield size={14} />
                <span>Privacy Policy</span>
              </button>
            </nav>

            {isGuide && (
              <div className="pt-3 border-t border-white/10 space-y-2">
                <span className="font-editorial-meta text-[10px] text-[#8E8E88] block">
                  GUIDE TOPICS
                </span>
                <div className="flex lg:flex-col gap-1.5 lg:gap-1 font-display text-xs sm:text-sm overflow-x-auto lg:overflow-visible scrollbar-hide pb-0.5 lg:pb-0">
                  {(
                    [
                      { id: 'workflow', label: 'Core Workflow', icon: <Zap size={13} /> },
                      { id: 'pipeline', label: 'Production Pipeline', icon: <Film size={13} /> },
                      { id: 'image-tools', label: 'Free Image AI Tools', icon: <ImageIcon size={13} /> },
                      { id: 'video-tools', label: 'Free Video AI Tools', icon: <Clapperboard size={13} /> },
                      { id: 'tts-tools', label: 'Free Voice / TTS Tools', icon: <Volume2 size={13} /> },
                      { id: 'faq', label: 'FAQ & Tips', icon: <HelpCircle size={13} /> },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setGuideSubSection(item.id)}
                      className={`shrink-0 lg:w-full flex items-center gap-2 px-3 py-2 rounded-[3px] text-left transition-colors cursor-pointer whitespace-nowrap ${
                        guideSubSection === item.id
                          ? 'bg-white/12 text-white font-medium border border-white/20'
                          : 'text-[#9C9C96] hover:text-white bg-[#171715] lg:bg-transparent hover:bg-white/[0.04] border border-transparent'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT CONTENT COLUMN */}
        <div className="lg:col-span-8 space-y-6">
          {/* Header Block */}
          <div className="space-y-1.5 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-xs font-mono text-[#9C9C96]">
              {pageMeta.icon}
              <span>{pageMeta.eyebrow}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal text-white font-display tracking-tight">
              {pageMeta.title}
            </h1>
            <p className="text-sm text-[#A0A09A] leading-relaxed">
              {pageMeta.subtitle}
            </p>
          </div>

          {/* Main Content Panel */}
          <div className="bg-[#121211] border border-white/15 rounded-[3px] p-5 sm:p-7 space-y-6 text-[#D4D4D0] text-sm sm:text-base leading-relaxed font-narrative">
            {isSecurity ? (
              <>
                <div className="p-4 sm:p-5 bg-[#0C0C0B] border border-white/15 rounded-[3px] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="font-display text-sm font-medium text-white flex items-center gap-2">
                      <KeyRound size={15} className="text-amber-400" />
                      <span>Configure or Update Your API Key</span>
                    </span>
                    <p className="text-xs text-[#9C9C96]">
                      Add, switch, or remove your Google Gemini or Groq Cloud key inside Model &amp; API Settings.
                    </p>
                  </div>
                  <button
                    type="button"
                    id="byok-open-model-settings-btn"
                    onClick={() => {
                      if (onOpenModelOptions) {
                        onOpenModelOptions();
                      } else {
                        onBack();
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-white text-black hover:bg-[#EAEAE5] font-display text-xs font-semibold rounded-[3px] transition-colors shrink-0 cursor-pointer"
                  >
                    <span>Open Model &amp; API Settings</span>
                    <ArrowRight size={13} />
                  </button>
                </div>

                <section className="space-y-2.5">
                  <h2 className="text-base font-medium font-display text-white flex items-center gap-2">
                    <Lock size={15} className="text-amber-400" />
                    <span>1. Direct Browser-to-Provider Execution</span>
                  </h2>
                  <p className="text-sm text-[#C4C4BE] leading-relaxed">
                    Your API key and story scripts never pass through a StoryFrame backend server. Every generation call travels directly over HTTPS from your browser to Google Gemini or Groq Cloud.
                  </p>
                </section>

                <div className="border-t border-white/10" />

                <section className="space-y-2.5">
                  <h2 className="text-base font-medium font-display text-white flex items-center gap-2">
                    <Zap size={15} className="text-amber-400" />
                    <span>2. Key Storage &amp; Removal</span>
                  </h2>
                  <ul className="space-y-2 text-sm text-[#C4C4BE] list-disc pl-5">
                    <li>
                      <strong className="text-white">Session or Memory Only:</strong> Keys are held either in memory for the current view or in browser session storage until you close the tab.
                    </li>
                    <li>
                      <strong className="text-white">Instant Removal:</strong> Clearing your key under Model &amp; API Settings deletes it immediately from memory and session storage.
                    </li>
                  </ul>
                </section>

                <div className="border-t border-white/10" />

                <section className="p-4 bg-amber-950/20 border border-amber-500/30 rounded-[3px] space-y-3">
                  <div className="flex items-center gap-2 text-amber-300 font-display font-medium text-sm">
                    <ShieldAlert size={16} className="shrink-0" />
                    <span>Recommended Key Restrictions</span>
                  </div>
                  <p className="text-xs sm:text-sm text-amber-100/85 leading-relaxed">
                    In Google Cloud, restrict your Gemini key to the Generative Language API and allow only this workspace URL:
                  </p>
                  <code className="block text-white font-mono text-xs bg-black/60 px-3 py-2 border border-white/10 rounded-[3px] break-all">
                    {currentDomain}/*
                  </code>
                  <div className="flex flex-wrap gap-4 pt-1 text-xs font-display">
                    <a
                      href="https://aistudio.google.com/app/apikey"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-amber-300 hover:text-amber-200 underline underline-offset-2"
                    >
                      <span>Google AI Studio Keys</span>
                      <ExternalLink size={12} className="ml-1" />
                    </a>
                    <a
                      href="https://console.groq.com/keys"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                    >
                      <span>Groq Cloud Keys</span>
                      <ExternalLink size={12} className="ml-1" />
                    </a>
                  </div>
                </section>
              </>
            ) : isGuide ? (
              <>
                {guideSubSection === 'workflow' && (
                  <div className="space-y-6">
                    {[
                      {
                        num: '01',
                        title: 'Write or Paste Your Story',
                        body: 'Enter a premise, full script, or structured outline. Switch Beat Pacing to Manual Beats if you want exact cut boundaries marked with tags such as (beat 1) and (beat 2).',
                      },
                      {
                        num: '02',
                        title: 'Choose Text to Image or Text to Video',
                        body: 'Pick Text to Image for still storyboard frames or Text to Video for motion clips. Setting a clip window such as 4s or 5s keeps narration pacing aligned to each clip.',
                      },
                      {
                        num: '03',
                        title: 'Select AI Provider & Model',
                        body: 'Choose Google Gemini or Groq Cloud under Model & API Settings based on whether you prefer deeper reasoning or fast turnaround.',
                      },
                      {
                        num: '04',
                        title: 'Character & Location Continuity',
                        body: 'StoryFrame generates a locked Style Profile, Character Sheet, and Location Sheet once and carries those details across every scene and beat.',
                      },
                      {
                        num: '05',
                        title: 'Inspect Beats & Export',
                        body: 'Click any beat card to inspect framing, dialogue, and prompts, or export your timeline as EDL, SRT subtitles, CSV shot lists, Markdown, or JSON.',
                      },
                    ].map((step, idx) => (
                      <div key={step.num}>
                        {idx > 0 && <div className="border-t border-white/10 mb-5" />}
                        <div className="flex items-start gap-3">
                          <span className="px-2 py-0.5 rounded-[3px] bg-white/10 text-white font-mono text-xs shrink-0 mt-0.5 tabular-nums">
                            {step.num}
                          </span>
                          <div className="space-y-1.5">
                            <h2 className="text-base font-medium font-display text-white">
                              {step.title}
                            </h2>
                            <p className="text-sm text-[#C4C4BE] leading-relaxed">
                              {step.body}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {guideSubSection === 'pipeline' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        1. Story Framing
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Break your script into timed scenes, camera beats, and narration lines.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        2. Visual Plates
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Render still frames or Start Frame plates using locked character and setting descriptions.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        3. Motion Synthesis
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Generate clips from Text to Video prompts or pair Start Frames with Image-to-Video motion prompts.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        4. Audio &amp; Edit
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Generate voiceovers from the Narrator Script and import SRT or EDL timing files into your editor.
                      </p>
                    </div>
                  </div>
                )}

                {guideSubSection === 'image-tools' && (
                  <div className="space-y-4">
                    {toolSectionHeader('Compatible Image Generators', FREE_IMAGE_TOOLS.length)}
                    {renderToolGrid(FREE_IMAGE_TOOLS)}
                  </div>
                )}

                {guideSubSection === 'video-tools' && (
                  <div className="space-y-4">
                    {toolSectionHeader('Compatible Video Generators', FREE_VIDEO_TOOLS.length)}
                    {renderToolGrid(FREE_VIDEO_TOOLS)}
                  </div>
                )}

                {guideSubSection === 'tts-tools' && (
                  <div className="space-y-4">
                    {toolSectionHeader('Compatible Voice & TTS Tools', FREE_TTS_TOOLS.length)}
                    {renderToolGrid(FREE_TTS_TOOLS)}
                  </div>
                )}

                {guideSubSection === 'faq' && (
                  <div className="space-y-4">
                    {[
                      {
                        q: 'How do I keep characters consistent across every clip?',
                        a: 'StoryFrame injects locked facial, hair, and wardrobe descriptions into each prompt. For Image-to-Video tools, generate Reference Plates and Start Frame images first before animating motion.',
                      },
                      {
                        q: 'How does Clip Duration work in Text to Video mode?',
                        a: 'When you select a 4s or 5s clip window, spoken words and visual actions are paced to fit inside each clip without cramped timing.',
                      },
                      {
                        q: 'Why did I hit a rate limit error?',
                        a: 'Provider free tiers enforce requests-per-minute quotas. Wait briefly and retry, or switch models or providers under Model & API Settings.',
                      },
                      {
                        q: 'How is narration duration calculated?',
                        a: 'Narration timing uses a conversational pace of 130 to 150 words per minute so spoken lines match planned scene and beat durations.',
                      },
                    ].map((item) => (
                      <div key={item.q} className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-1.5">
                        <h3 className="font-display text-white text-sm sm:text-base font-medium">{item.q}</h3>
                        <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">{item.a}</p>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : isTerms ? (
              <div className="space-y-6">
                {[
                  {
                    num: '01',
                    title: 'Acceptance of Terms',
                    body: 'By using StoryFrame, you agree to these terms and confirm that you meet the minimum legal age to use AI services in your region.',
                  },
                  {
                    num: '02',
                    title: 'Ownership & Commercial Use',
                    body: 'You retain full ownership over every script, character concept, and generated storyboard. All prompts, narrator scripts, and exports may be used royalty-free for personal or commercial projects.',
                  },
                  {
                    num: '03',
                    title: 'Acceptable Use',
                    body: 'You agree not to generate unlawful, abusive, non-consensual, or deceptive material, or to misuse third-party AI APIs.',
                  },
                  {
                    num: '04',
                    title: 'As-Is Service & Liability',
                    body: 'StoryFrame is provided as-is. You are responsible for reviewing generated prompts, dialogue, and timings before publishing. Third-party AI requests are governed by your selected provider’s terms.',
                  },
                ].map((sec, idx) => (
                  <section key={sec.num}>
                    {idx > 0 && <div className="border-t border-white/10 mb-5" />}
                    <div className="flex items-start gap-3">
                      <span className="px-2 py-0.5 rounded-[3px] bg-white/10 text-white font-mono text-xs shrink-0 mt-0.5 tabular-nums">
                        {sec.num}
                      </span>
                      <div className="space-y-1.5">
                        <h2 className="text-base font-medium font-display text-white">{sec.title}</h2>
                        <p className="text-sm text-[#C4C4BE] leading-relaxed">{sec.body}</p>
                      </div>
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="space-y-6">
                {[
                  {
                    num: '01',
                    title: 'Zero Server Storage',
                    body: 'StoryFrame does not store your scripts, prompts, history, or API keys on external servers. Everything runs locally in your browser.',
                  },
                  {
                    num: '02',
                    title: 'Local Browser Storage (IndexedDB & Session Keys)',
                    body: 'Saved storyboards, style presets, checkpoints, and series continuity live in IndexedDB inside your browser, while API keys stay in memory or session storage until cleared.',
                  },
                  {
                    num: '03',
                    title: 'Direct AI Provider Requests',
                    body: 'When you generate a storyboard or open the Assistant, your browser sends requests directly to Google Gemini or Groq Cloud with no intermediary relay.',
                  },
                  {
                    num: '04',
                    title: 'No Tracking or Ad Cookies',
                    body: 'StoryFrame does not embed third-party advertising trackers, behavioral fingerprinting scripts, or social tracking pixels.',
                  },
                ].map((sec, idx) => (
                  <section key={sec.num}>
                    {idx > 0 && <div className="border-t border-white/10 mb-5" />}
                    <div className="flex items-start gap-3">
                      <span className="px-2 py-0.5 rounded-[3px] bg-white/10 text-white font-mono text-xs shrink-0 mt-0.5 tabular-nums">
                        {sec.num}
                      </span>
                      <div className="space-y-1.5">
                        <h2 className="text-base font-medium font-display text-white">{sec.title}</h2>
                        <p className="text-sm text-[#C4C4BE] leading-relaxed">{sec.body}</p>
                      </div>
                    </div>
                  </section>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
