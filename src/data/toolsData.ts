export interface ToolItem {
  name: string;
  url: string;
  pricingTag: string;
  description: string;
}

export const FREE_IMAGE_TOOLS: ToolItem[] = [
  {
    name: 'Google Gemini Image',
    url: 'https://gemini.google.com',
    pricingTag: 'Free tier',
    description: 'Generates photorealistic and stylized images directly inside Google Gemini chat.',
  },
  {
    name: 'Microsoft Designer (Bing Image Creator)',
    url: 'https://www.bing.com/create',
    pricingTag: 'Daily credits',
    description: 'Provides free access to OpenAI image models with daily fast generation boosts.',
  },
  {
    name: 'Leonardo.ai',
    url: 'https://leonardo.ai',
    pricingTag: 'Daily credits',
    description: 'Image generation suite with daily refreshing credits, canvas editing, and upscaling.',
  },
  {
    name: 'Ideogram AI',
    url: 'https://ideogram.ai',
    pricingTag: 'Daily credits',
    description: 'Renders crisp typography on images alongside graphic novel, anime, and poster styles.',
  },
  {
    name: 'Krea AI',
    url: 'https://www.krea.ai',
    pricingTag: 'Free tier',
    description: 'Real-time canvas that previews visual prompts live as you sketch shapes and colors.',
  },
  {
    name: 'SeaArt AI',
    url: 'https://www.seaart.ai',
    pricingTag: 'Daily credits',
    description: 'Generation platform offering daily credits and community checkpoints for anime and film styles.',
  },
  {
    name: 'Recraft AI',
    url: 'https://www.recraft.ai',
    pricingTag: 'Free tier',
    description: 'Infinite canvas designed for stylistic consistency across vectors, 3D clay, and illustration.',
  },
  {
    name: 'Adobe Firefly',
    url: 'https://firefly.adobe.com',
    pricingTag: 'Monthly credits',
    description: 'Generative image tool with controls for composition, lighting temperature, and camera angle.',
  },
];

export const FREE_VIDEO_TOOLS: ToolItem[] = [
  {
    name: 'Google Flow & Veo',
    url: 'https://labs.google/fx/tools/flow',
    pricingTag: 'Free tier',
    description: 'Google Labs video workspace powered by Veo for cinematic clips and Frames-to-Video animation.',
  },
  {
    name: 'Kling AI',
    url: 'https://klingai.com',
    pricingTag: 'Daily credits',
    description: 'Generates fluid 5-second and 10-second clips from Text-to-Video or Image-to-Video prompts.',
  },
  {
    name: 'Luma Dream Machine',
    url: 'https://lumalabs.ai/dream-machine',
    pricingTag: 'Monthly credits',
    description: 'Produces smooth video shots with controlled camera pans, zooms, and natural lighting.',
  },
  {
    name: 'Vibes AI',
    url: 'https://vibes.ai',
    pricingTag: 'Free tier',
    description: 'Turns short text prompts into animated scenes and stylized motion clips quickly.',
  },
  {
    name: 'Hailuo AI (MiniMax Video)',
    url: 'https://hailuoai.video',
    pricingTag: 'Free tier',
    description: 'Delivers smooth motion physics, expressive character faces, and dynamic cloth or water simulation.',
  },
  {
    name: 'Vidu Studio',
    url: 'https://www.vidu.studio',
    pricingTag: 'Daily credits',
    description: 'Generates multi-second anime and live-action clips with reference subject continuity.',
  },
  {
    name: 'PixVerse AI',
    url: 'https://pixverse.ai',
    pricingTag: 'Daily credits',
    description: 'Video creator featuring subject consistency controls, camera motion presets, and upscaling.',
  },
  {
    name: 'Pika',
    url: 'https://pika.art',
    pricingTag: 'Daily credits',
    description: 'Video generator with explicit camera direction controls for pans, tilts, and zoom shots.',
  },
  {
    name: 'Runway (Gen-3 & Gen-4)',
    url: 'https://runwayml.com',
    pricingTag: 'Trial credits',
    description: 'Video generation suite with camera choreography and Image-to-Video motion controls.',
  },
  {
    name: 'CapCut AI Video & Effects',
    url: 'https://www.capcut.com',
    pricingTag: 'Built-in tools',
    description: 'Video editor with built-in captions, audio tools, and timeline assembly for exported shot lists.',
  },
];

export const FREE_TTS_TOOLS: ToolItem[] = [
  {
    name: 'ElevenLabs',
    url: 'https://elevenlabs.io',
    pricingTag: 'Monthly credits',
    description: 'Text-to-speech engine offering natural pauses, emotional delivery, and character voice selection.',
  },
  {
    name: 'Google AI Studio & Gemini Audio',
    url: 'https://aistudio.google.com',
    pricingTag: 'Free tier',
    description: 'Generates human-sounding speech, multi-speaker dialogue, and narration via Gemini audio models.',
  },
  {
    name: 'Kokoro TTS (Open Source / Hugging Face)',
    url: 'https://huggingface.co/spaces/hexgrad/Kokoro-TTS',
    pricingTag: 'Open source',
    description: 'Open-weights voice model producing clear narration cadence with no subscription paywalls.',
  },
  {
    name: 'Fish Audio',
    url: 'https://fish.audio',
    pricingTag: 'Daily credits',
    description: 'Fast voice generator supporting zero-shot cloning and a large community voice library.',
  },
  {
    name: 'Microsoft Edge Read Aloud & Azure Speech',
    url: 'https://speech.microsoft.com',
    pricingTag: 'Monthly free tier',
    description: 'Consistent neural voices with punctuation awareness and steady broadcast pacing.',
  },
  {
    name: 'PlayHT',
    url: 'https://play.ht',
    pricingTag: 'Free tier',
    description: 'AI voice generator offering voice cloning, emotion presets, and multi-language narration.',
  },
  {
    name: 'CapCut AI Voiceover',
    url: 'https://www.capcut.com',
    pricingTag: 'Built-in tools',
    description: 'Built-in AI voice generator inside CapCut that aligns spoken tracks directly to your timeline.',
  },
  {
    name: 'Clipchamp AI Voiceover (Microsoft)',
    url: 'https://clipchamp.com',
    pricingTag: 'Free tier',
    description: 'Browser-based editor featuring hundreds of neural voices with speed and pitch controls.',
  },
];
