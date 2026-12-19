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
        subtitle: 'Your Gemini API key stays in this browser and talks directly to Google Gemini.',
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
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

        <div className="lg:col-span-8 space-y-6">
          <div className="space-y-1.5 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2 text-xs font-mono text-[#9C9C96]">
              {pageMeta.icon}
              <span>{pageMeta.eyebrow}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-normal text-white font-display tracking-tight">
              {pageMeta.title}
            </h1>
            <p className="text-sm text-[#A0A09A] leading-relaxed">{pageMeta.subtitle}</p>
            <p className="text-[11px] font-mono text-[#787872]">Last updated: December 18, 2026</p>
          </div>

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
                      Add, switch, or remove your Google Gemini key inside Model &amp; API Settings.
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
                    <span>1. Direct Browser-to-Gemini Execution</span>
                  </h2>
                  <p className="text-sm text-[#C4C4BE] leading-relaxed">
                    Your API key and story scripts never pass through a StoryFrame backend server. Every generation call travels directly over HTTPS from your browser to Google Gemini.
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
                      href="https://aistudio.google.com/usage"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-amber-300 hover:text-amber-200 underline underline-offset-2"
                    >
                      <span>Quota &amp; Usage Dashboard</span>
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
                        body: 'Enter a premise or full script. Switch Beat Pacing to Manual Beats if you want exact cut boundaries marked with tags such as (beat 1) and (beat 2).',
                      },
                      {
                        num: '02',
                        title: 'Choose Text to Image or Text to Video',
                        body: 'Pick Text to Image for still storyboard frames or Text to Video for motion clips. Setting a clip window such as 3s or 5s splits spoken narration cleanly to fit each clip.',
                      },
                      {
                        num: '03',
                        title: 'Select Gemini Model',
                        body: 'Pick one active Gemini model under Model & API Settings (Gemini Helium, Gemini 4 Hydrogen, Gemini 3.8 Flash, Gemini 3.5 Flash Lite, Gemini 3.1 Flash Lite, or Gemini 3.1 Pro Preview) to run your full breakdown consistently.',
                      },
                      {
                        num: '04',
                        title: 'Character & Location Continuity',
                        body: 'StoryFrame locks a Story Bible with cast, locations, props, state timeline, and your exact requested visual style once and carries those references across every beat.',
                      },
                      {
                        num: '05',
                        title: 'Copy Beats, Download Markdown, or Ask Assistant',
                        body: 'Click any beat to copy or rewrite it, download the full Markdown storyboard (.md) including continuity sheets, overlay text-card notes, and beat issue notes, or open the AI Assistant for one-click Cover Thumbnail and CTA Outro prompts.',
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
                            <p className="text-sm text-[#C4C4BE] leading-relaxed">{step.body}</p>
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
                        1. Narration &amp; Clip Split
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Deterministically splits your exact story words to match your selected clip duration without clipping sentences awkwardly.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        2. Story Bible Lock
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Locks plain-English character traits, locations, chronological plot order, and your requested art style once per story.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        3. Direct Shot Prompts
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Writes clean, copy-ready Text to Image or Google Flow Start Frame + Motion prompts directly from the Story Bible.
                      </p>
                    </div>

                    <div className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-2">
                      <span className="font-display font-medium text-white text-sm block">
                        4. Thumbnail, CTA &amp; Quick Rewrites
                      </span>
                      <p className="text-xs sm:text-sm text-[#B0B0A8] leading-relaxed">
                        Use Quick Rewrite on any single beat or open the Assistant drawer for one-click Thumbnail and CTA Outro prompts.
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
                        a: 'StoryFrame locks character faces, outfits, locations, props, and style cues in a single Story Bible and applies them to every beat. For Image-to-Video tools such as Google Flow, generate your Start Frame images first before animating motion.',
                      },
                      {
                        q: 'How does Clip Duration work in Text to Video mode?',
                        a: 'When you select a 3s, 4s, or 5s clip window, spoken words are split to fit comfortably inside each clip without cramped voiceover timing.',
                      },
                      {
                        q: 'Where can I get Thumbnail and CTA Outro prompts?',
                        a: 'Open the AI Assistant drawer from the top bar or the Results page and click Write Thumbnail Prompt or Write CTA Outro Prompt.',
                      },
                      {
                        q: 'Why did I hit a rate limit error?',
                        a: 'Gemini free tiers enforce per-model requests-per-minute quotas. Wait briefly and click Resume Breakdown, or switch to a faster Flash Lite model under Model & API Settings.',
                      },
                    ].map((item) => (
                      <div
                        key={item.q}
                        className="p-4 bg-[#0C0C0B] border border-white/10 rounded-[3px] space-y-1.5"
                      >
                        <h3 className="font-display text-white text-sm sm:text-base font-medium">
                          {item.q}
                        </h3>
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
                    title: 'BYOK Costs, Quotas & Model Availability',
                    body: 'Because you supply your own Google Gemini API key, any API billing, rate limits, and quota enforcement are between you and Google. Available model options may change over time as Google deprecates or updates endpoints.',
                  },
                  {
                    num: '04',
                    title: 'Acceptable Use',
                    body: 'You agree not to generate unlawful, abusive, non-consensual, or deceptive material, or to misuse Google Gemini APIs.',
                  },
                  {
                    num: '05',
                    title: 'As-Is Service & Liability',
                    body: 'StoryFrame is provided as-is. You are responsible for reviewing generated prompts, dialogue, and timings before publishing. Third-party AI requests are governed by Google Gemini terms.',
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
                    body: 'StoryFrame does not store your scripts, prompts, history, or API keys on StoryFrame servers. Everything runs locally in your browser.',
                  },
                  {
                    num: '02',
                    title: 'Local Browser Storage (IndexedDB, localStorage & Session Keys)',
                    body: 'Saved storyboards, style presets, and checkpoints live in IndexedDB. Local token usage counters and copied-beat progress are stored in localStorage. If you choose to remember your API key for the tab, it and your selected model tier stay in sessionStorage until cleared or closed.',
                  },
                  {
                    num: '03',
                    title: 'Direct Gemini API Requests & Third-Party Processing',
                    body: 'When you generate a storyboard, rewrite a beat, or attach reference images/video frames in the Assistant, your browser sends those inputs directly to Google Gemini over HTTPS with no intermediary relay. Google’s Gemini API terms and privacy policy govern how those requests are processed (note that Free Tier vs. Paid Tier API usage rules differ).',
                  },
                  {
                    num: '04',
                    title: 'No Tracking or Ad Cookies',
                    body: 'StoryFrame does not embed third-party advertising trackers, behavioral fingerprinting scripts, or social tracking pixels. You can remove all saved data at any time by clearing site data in your browser or resetting usage counters.',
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
