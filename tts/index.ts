export type SpeakMode = 'Chat + Events' | 'Events Only' | 'Chat Only';
export type NameMode = 'Always' | 'Start of Block' | 'Never';

export interface TtsSettings {
  voice: string;
  speakMode: SpeakMode;
  nameMode: NameMode;
  skipCommands: boolean;
  customAbbreviations: Record<string, string>;
}

export interface ModuleStorage<T extends Record<string, unknown> = Record<string, unknown>> {
  getAll(): T;
  get<K extends keyof T>(key: K): T[K] | undefined;
  set<K extends keyof T>(key: K, value: T[K]): void;
}

export interface EventBus {
  on<T = unknown>(event: string, handler: (payload: T) => void | Promise<void>): () => void;
  once<T = unknown>(event: string, handler: (payload: T) => void | Promise<void>): () => void;
  emit<T = unknown>(event: string, payload?: T): void;
}

export interface HubContext {
  coreVersion: string;
  paths: { root: string; modules: string; data: string; cache: string };
  bus: EventBus;
  streamerbot: {
    on(eventName: string, cb: (data: unknown) => void): void;
    doAction(action: { id?: string; name?: string }, args?: Record<string, unknown>): Promise<unknown>;
  };
  obs: {
    call(requestType: string, requestData?: Record<string, unknown>): Promise<unknown>;
    on(eventName: string, cb: (data: unknown) => void): void;
  };
  vts: {
    readonly connected: boolean;
    sendRequest(messageType: string, data?: Record<string, unknown>): Promise<unknown>;
  };
  getModuleStorage<T extends Record<string, unknown> = Record<string, unknown>>(
    moduleId?: string,
    defaults?: T
  ): ModuleStorage<T>;
}

export interface StreamModule {
  onLoad(ctx: HubContext): void | Promise<void>;
  onUnload?(): void | Promise<void>;
}

const VOICES: Record<string, string> = {
  'CA Female (Clara)': 'en-CA-ClaraNeural',
  'CA Male (Liam)': 'en-CA-LiamNeural',
  'US Female (Jenny)': 'en-US-JennyNeural',
  'US Male (Guy)': 'en-US-GuyNeural',
  'UK Female (Sonia)': 'en-GB-SoniaNeural',
  'UK Male (Ryan)': 'en-GB-RyanNeural',
};

const DEFAULT_ABBREVIATIONS: Record<string, string> = {
  brb: 'be right back',
  gtg: 'got to go',
  g2g: 'got to go',
  afk: 'away from keyboard',
  omw: 'on my way',
  idk: "I don't know",
  idc: "I don't care",
  ikr: 'I know right',
  imo: 'in my opinion',
  imho: 'in my humble opinion',
  tbh: 'to be honest',
  ngl: 'not gonna lie',
  smh: 'shaking my head',
  fr: 'for real',
  frfr: 'for real for real',
  rn: 'right now',
  btw: 'by the way',
  fyi: 'for your information',
  np: 'no problem',
  ty: 'thank you',
  thx: 'thanks',
  pls: 'please',
  plz: 'please',
  alr: 'alright',
  omg: 'oh my god',
  wtf: 'what the fuck',
  wth: 'what the heck',
  tf: 'the fuck',
  stfu: 'shut the fuck up',
  lmao: 'laughing my ass off',
  lmfao: 'laughing my fucking ass off',
  lol: 'laugh out loud',
  rofl: 'rolling on the floor laughing',
  gg: 'good game',
  ggs: 'good games',
  gl: 'good luck',
  hf: 'have fun',
  glhf: 'good luck have fun',
  irl: 'in real life',
  dm: 'direct message',
  pm: 'private message',
  asap: 'as soon as possible',
  bc: 'because',
  'b/c': 'because',
  'w/': 'with',
  'w/o': 'without',
  u: 'you',
  ur: 'your',
  r: 'are',
  y: 'why',
  cya: 'see ya',
  ttyl: 'talk to you later',
  afaik: 'as far as I know',
  iirc: 'if I recall correctly',
  pov: 'point of view',
  'tl;dr': "too long didn't read",
  tldr: "too long didn't read",
};

const DEFAULT_SETTINGS: TtsSettings = {
  voice: 'CA Female (Clara)',
  speakMode: 'Chat + Events',
  nameMode: 'Always',
  skipCommands: true,
  customAbbreviations: {},
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAbbreviationMatcher(abbreviations: Record<string, string>) {
  const map = new Map<string, string>();
  for (const [key, val] of Object.entries(abbreviations)) {
    const cleanKey = key.trim().toLowerCase();
    if (cleanKey && typeof val === 'string') {
      map.set(cleanKey, val);
    }
  }
  const sortedKeys = Array.from(map.keys()).sort((a, b) => b.length - a.length);
  const pattern =
    sortedKeys.length > 0
      ? new RegExp(`(?<!\\w)(?:${sortedKeys.map(escapeRegExp).join('|')})(?!\\w)`, 'gi')
      : null;

  return (text: string): string => {
    if (!pattern) return text;
    return text.replace(pattern, (match) => map.get(match.toLowerCase()) ?? match);
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function extractUserName(data: Record<string, unknown>, msgObj: Record<string, unknown>): string {
  const userObj = asRecord(data.user);
  const candidate =
    msgObj.displayName ??
    msgObj.userName ??
    data.displayName ??
    data.userName ??
    userObj.name;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : 'Someone';
}

function formatEventLine(etype: string, data: Record<string, unknown>, user: string): string | null {
  if (etype === 'Follow') {
    return `${user} just followed!`;
  }
  if (etype === 'Sub' || etype === 'ReSub' || etype === 'NewSponsor' || etype === 'Subscription') {
    const rawMonths = data.months ?? data.cumulativeMonths;
    const months = typeof rawMonths === 'number' ? rawMonths : Number(rawMonths);
    if (months > 1) {
      return `${user} resubscribed for ${months} months!`;
    }
    return `${user} just subscribed!`;
  }
  if (etype === 'GiftSub' || etype === 'GiftBomb' || etype === 'GiftPurchase' || etype === 'GiftSubscription') {
    const rawCount = data.gifts ?? data.total ?? 1;
    const count = typeof rawCount === 'number' ? rawCount : Number(rawCount) || 1;
    return `${user} gifted ${count} subs!`;
  }
  if (etype === 'Raid') {
    const viewers = data.viewers ?? data.viewerCount;
    if (viewers !== undefined && viewers !== null && String(viewers).trim() !== '') {
      return `${user} is raiding with ${String(viewers)} viewers!`;
    }
    return `${user} is raiding!`;
  }
  if (etype === 'Cheer' || etype === 'SuperChat') {
    const amount = data.bits ?? data.amount ?? '';
    const msg = typeof data.message === 'string' ? data.message.trim() : '';
    const prefix =
      etype === 'Cheer'
        ? `${user} cheered ${String(amount)} bits`.trim()
        : `${user} sent a superchat`;
    return msg ? `${prefix}: ${msg}` : `${prefix}!`;
  }
  if (etype === 'RewardRedemption') {
    const rewardObj = asRecord(data.reward);
    const reward =
      (typeof rewardObj.title === 'string' && rewardObj.title) ||
      (typeof data.rewardTitle === 'string' && data.rewardTitle) ||
      'a reward';
    const rawPrompt = data.user_input ?? data.input;
    const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
    return prompt ? `${user} redeemed ${reward}: ${prompt}` : `${user} redeemed ${reward}`;
  }
  return null;
}

class TtsController {
  private lastSpeaker: string | null = null;
  private queue: Array<{ text: string; voiceLabel: string; voiceId: string }> = [];
  private processingQueue = false;
  private active = false;
  private unsubs: Array<() => void> = [];

  constructor(
    private readonly ctx: HubContext,
    private readonly storage: ModuleStorage<Record<string, unknown>>
  ) {}

  private getSettings(): TtsSettings {
    const all = this.storage.getAll();
    const voice =
      typeof all.voice === 'string' && all.voice in VOICES ? all.voice : DEFAULT_SETTINGS.voice;
    const speakMode: SpeakMode =
      all.speakMode === 'Chat + Events' ||
      all.speakMode === 'Events Only' ||
      all.speakMode === 'Chat Only'
        ? all.speakMode
        : DEFAULT_SETTINGS.speakMode;
    const nameMode: NameMode =
      all.nameMode === 'Always' || all.nameMode === 'Start of Block' || all.nameMode === 'Never'
        ? all.nameMode
        : DEFAULT_SETTINGS.nameMode;
    const skipCommands =
      typeof all.skipCommands === 'boolean' ? all.skipCommands : DEFAULT_SETTINGS.skipCommands;
    const customAbbreviations =
      all.customAbbreviations && typeof all.customAbbreviations === 'object'
        ? (all.customAbbreviations as Record<string, string>)
        : {};

    return { voice, speakMode, nameMode, skipCommands, customAbbreviations };
  }

  public updateSettings(patch: Partial<TtsSettings>): TtsSettings {
    const current = this.getSettings();
    const next: TtsSettings = {
      ...current,
      ...patch,
      customAbbreviations: {
        ...current.customAbbreviations,
        ...(patch.customAbbreviations ?? {}),
      },
    };
    this.storage.set('voice', next.voice);
    this.storage.set('speakMode', next.speakMode);
    this.storage.set('nameMode', next.nameMode);
    this.storage.set('skipCommands', next.skipCommands);
    this.storage.set('customAbbreviations', next.customAbbreviations);

    if (patch.nameMode !== undefined) {
      this.lastSpeaker = null;
    }

    this.ctx.bus.emit('tts:settings-changed', next);
    return next;
  }

  private formatChatLine(user: string, text: string, nameMode: NameMode): string {
    const userKey = user.trim().toLowerCase();

    if (nameMode === 'Never') {
      this.lastSpeaker = null;
      return text;
    }

    if (nameMode === 'Start of Block') {
      const isNewBlock = this.lastSpeaker !== userKey;
      this.lastSpeaker = userKey;
      return isNewBlock ? `${user} says: ${text}` : text;
    }

    this.lastSpeaker = userKey;
    return `${user} says: ${text}`;
  }

  public enqueueSpeak(rawText: string): void {
    if (!this.active) return;
    const trimmed = rawText.trim();
    if (!trimmed) return;

    const settings = this.getSettings();
    const expand = buildAbbreviationMatcher({
      ...DEFAULT_ABBREVIATIONS,
      ...settings.customAbbreviations,
    });
    const spoken = expand(trimmed).trim();
    if (!spoken) return;

    const voiceId = VOICES[settings.voice] ?? VOICES[DEFAULT_SETTINGS.voice];
    this.queue.push({ text: spoken, voiceLabel: settings.voice, voiceId });
    this.ctx.bus.emit('tts:queued', {
      text: spoken,
      voiceLabel: settings.voice,
      voiceId,
      queueLength: this.queue.length,
    });

    void this.drainQueue();
  }

  private async drainQueue(): Promise<void> {
    if (this.processingQueue) return;
    this.processingQueue = true;

    try {
      while (this.active && this.queue.length > 0) {
        const item = this.queue.shift()!;
        this.ctx.bus.emit('tts:speaking', { speaking: true, ...item });
        try {
          this.ctx.bus.emit('tts:speak', {
            source: 'tts',
            text: item.text,
            voiceLabel: item.voiceLabel,
            voiceId: item.voiceId,
          });
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, Math.min(8000, Math.max(900, item.text.length * 65)));
            const offDone = this.ctx.bus.once('tts:speak-complete', () => {
              clearTimeout(timer);
              resolve();
            });
            if (!this.active) {
              clearTimeout(timer);
              offDone();
              resolve();
            }
          });
        } finally {
          this.ctx.bus.emit('tts:speaking', { speaking: false, ...item });
        }
      }
    } finally {
      this.processingQueue = false;
    }
  }

  public handleStreamerbotEvent(rawEvent: unknown): void {
    if (!this.active) return;
    const envelope = asRecord(rawEvent);
    const eventInfo = asRecord(envelope.event);
    const data = asRecord(envelope.data);

    const source =
      (typeof eventInfo.source === 'string' && eventInfo.source) ||
      (typeof envelope.source === 'string' && envelope.source) ||
      '';
    const etype =
      (typeof eventInfo.type === 'string' && eventInfo.type) ||
      (typeof envelope.type === 'string' && envelope.type) ||
      '';
    const payloadData = Object.keys(data).length > 0 ? data : envelope;

    if (!etype) return;

    const settings = this.getSettings();
    const isChat =
      (source === 'Twitch' && etype === 'ChatMessage') ||
      (source === 'YouTube' && etype === 'Message') ||
      (source === 'Kick' && etype === 'ChatMessage') ||
      etype === 'ChatMessage';

    if (isChat) {
      if (settings.speakMode === 'Events Only') return;
      const msgObj = asRecord(payloadData.message);
      const rawText =
        (typeof msgObj.message === 'string' && msgObj.message) ||
        (typeof payloadData.text === 'string' && payloadData.text) ||
        '';
      const text = rawText.trim();
      if (!text || (settings.skipCommands && text.startsWith('!'))) return;

      const user = extractUserName(payloadData, msgObj);
      this.enqueueSpeak(this.formatChatLine(user, text, settings.nameMode));
      return;
    }

    if (settings.speakMode === 'Chat Only') return;

    this.lastSpeaker = null;
    const user = extractUserName(payloadData, {});
    const eventLine = formatEventLine(etype, payloadData, user);
    if (eventLine) {
      this.enqueueSpeak(eventLine);
    }
  }

  public start(): void {
    this.active = true;
    const initial = this.getSettings();
    this.updateSettings(initial);

    const eventNames = [
      'ChatMessage',
      'Message',
      'Follow',
      'Sub',
      'ReSub',
      'NewSponsor',
      'Subscription',
      'GiftSub',
      'GiftBomb',
      'GiftPurchase',
      'GiftSubscription',
      'Raid',
      'Cheer',
      'SuperChat',
      'RewardRedemption',
    ];

    for (const evt of eventNames) {
      this.ctx.streamerbot.on(evt, (payload) => {
        this.handleStreamerbotEvent(payload);
      });
    }

    this.unsubs.push(
      this.ctx.bus.on('tts:set-config', (patch) => {
        if (patch && typeof patch === 'object') {
          this.updateSettings(patch as Partial<TtsSettings>);
        }
      }),
      this.ctx.bus.on('tts:say', (payload) => {
        if (typeof payload === 'string') {
          this.enqueueSpeak(payload);
        } else if (payload && typeof payload === 'object') {
          const text = (payload as { text?: unknown }).text;
          if (typeof text === 'string') {
            this.enqueueSpeak(text);
          }
        }
      })
    );
  }

  public stop(): void {
    this.active = false;
    this.queue.length = 0;
    for (const off of this.unsubs) {
      off();
    }
    this.unsubs = [];
  }
}

let controller: TtsController | null = null;

const ttsModule: StreamModule = {
  onLoad(ctx: HubContext) {
    const storage = ctx.getModuleStorage<Record<string, unknown>>('tts', {
      ...DEFAULT_SETTINGS,
    });
    controller = new TtsController(ctx, storage);
    controller.start();
  },
  onUnload() {
    controller?.stop();
    controller = null;
  },
};

export default ttsModule;
